import { seedDriveFolders } from '#/components/design-system'
import { mergeReloadedWorkspaceDocs } from '#/components/workspace/template-workspace-helpers'
import {
  fetchDocChatHistories,
  fetchDriveChatThreads,
} from '#/lib/ai/chat-history-client'
import type {
  DriveFolder,
  DriveSettings,
  MarbleDocumentFile,
} from '#/lib/types'
import {
  createBlankChatThread,
  LEGACY_FAVORITE_MODELS_STORAGE_KEY,
} from '../workspace-model'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindServerSync(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.populateFallbackTemplatesIfEmpty =
    function populateFallbackTemplatesIfEmpty() {
      if (
        deps.foldersRef.current.length > 0 ||
        deps.allDocsRef.current.length > 0
      )
        return
      const fallback = seedDriveFolders(deps.seededTemplateList)
      deps.foldersRef.current = fallback.folders
      deps.allDocsRef.current = fallback.docs
      deps.setFolders(fallback.folders)
      deps.setDocs(fallback.docs)
    }

  api.reloadWorkspaceFromServer =
    async function reloadWorkspaceFromServer(options?: {
      ignorePendingRenameDocIds?: ReadonlySet<string>
    }): Promise<readonly MarbleDocumentFile[] | null> {
      if (!deps.syncWithServer) return null
      try {
        const response = await fetch('/api/marble?action=workspace', {
          cache: 'no-store',
        })
        if (!response.ok) {
          api.populateFallbackTemplatesIfEmpty()
          return null
        }
        const data = (await response.json()) as {
          ok?: boolean
          folders?: DriveFolder[]
          docs?: MarbleDocumentFile[]
          settings?: DriveSettings
        }
        if (
          !data.ok ||
          !Array.isArray(data.folders) ||
          !Array.isArray(data.docs)
        ) {
          api.populateFallbackTemplatesIfEmpty()
          return null
        }
        for (const doc of data.docs) {
          deps.suppressedLocalDocIdsRef.current.delete(doc.id)
        }
        const pendingSaveDocIds = new Set<string>()
        for (const [docId, count] of deps.pendingSaveCountsRef.current) {
          if (count > 0) pendingSaveDocIds.add(docId)
        }
        for (const docId of deps.whiteboardUncommittedRef.current) {
          pendingSaveDocIds.add(docId)
        }
        const mergedDocs = mergeReloadedWorkspaceDocs({
          reloadedDocs: data.docs,
          currentDocs: deps.allDocsRef.current,
          pendingRenameDocIds: deps.pendingRenameDocIdsRef.current,
          heldDocEdits: deps.heldDocEditsRef.current,
          pendingMoveDocIds: deps.pendingMoveDocIdsRef.current,
          pendingSaveDocIds,
          pendingTrashDocIds: deps.pendingTrashDocIdsRef.current,
          pendingRestoreDocIds: deps.pendingRestoreDocIdsRef.current,
          pendingPermanentDeleteDocIds:
            deps.pendingPermanentDeleteDocIdsRef.current,
          pendingSaveAsTemplateDocIds:
            deps.pendingSaveAsTemplateDocIdsRef.current,
          ignorePendingRenameDocIds: options?.ignorePendingRenameDocIds,
        }).filter((doc) => !deps.suppressedLocalDocIdsRef.current.has(doc.id))
        deps.foldersRef.current = data.folders
        deps.allDocsRef.current = mergedDocs
        for (const doc of mergedDocs) {
          if (!doc.trashedAt) {
            deps.sourceRef.current.set(doc.id, doc.source)
          }
        }
        deps.setFolders(data.folders)
        deps.setDocs(mergedDocs)

        if (data.settings) {
          if (
            typeof data.settings.trashRetentionDays === 'number' &&
            data.settings.trashRetentionDays > 0
          ) {
            deps.setEffectiveTrashRetentionDays(
              data.settings.trashRetentionDays,
            )
          }
          if (data.settings.defaultModelId) {
            deps.setModelId(data.settings.defaultModelId)
          }
          if (data.settings.roleAssignments) {
            deps.setRoles(data.settings.roleAssignments)
          }
          if (data.settings.viewMode) {
            deps.setLocalViewMode(data.settings.viewMode)
          }
          if (data.settings.sortBy) {
            deps.setLocalSortBy(data.settings.sortBy)
          }
          if (Array.isArray(data.settings.favoriteModelIds)) {
            deps.setFavoriteModelIds(data.settings.favoriteModelIds)
          } else if (typeof window !== 'undefined') {
            try {
              const rawLegacy = window.localStorage.getItem(
                LEGACY_FAVORITE_MODELS_STORAGE_KEY,
              )
              if (rawLegacy) {
                const parsed: unknown = JSON.parse(rawLegacy)
                if (Array.isArray(parsed)) {
                  const migrated = parsed.filter(
                    (item): item is string => typeof item === 'string',
                  )
                  deps.setFavoriteModelIds(migrated)
                  void api
                    .syncDriveApi({
                      action: 'update_settings',
                      settings: { favoriteModelIds: migrated },
                    })
                    .then((saved) => {
                      if (saved) {
                        window.localStorage.removeItem(
                          LEGACY_FAVORITE_MODELS_STORAGE_KEY,
                        )
                      }
                    })
                } else {
                  window.localStorage.removeItem(
                    LEGACY_FAVORITE_MODELS_STORAGE_KEY,
                  )
                }
              }
            } catch {
              // Ignore legacy localStorage migration failures.
            }
          }
        }
        return data.docs
      } catch {
        // Static/Storybook environments do not expose /api/marble.
        api.populateFallbackTemplatesIfEmpty()
        return null
      } finally {
        deps.setDriveLoading(false)
      }
    }

  api.handleDriveRestored = async function handleDriveRestored() {
    const restoredDocs = await api.reloadWorkspaceFromServer()
    if (restoredDocs) {
      const activeIds = new Set(
        restoredDocs.filter((doc) => !doc.trashedAt).map((doc) => doc.id),
      )
      deps.setOpenTabIds((prev) => prev.filter((id) => activeIds.has(id)))
      deps.setLocalCurrentFolderId((prev) =>
        prev && !deps.foldersRef.current.some((folder) => folder.id === prev)
          ? null
          : prev,
      )
    }
    const [serverThreads, serverDocHistories] = await Promise.all([
      fetchDriveChatThreads(),
      fetchDocChatHistories(),
    ])
    if (serverThreads) {
      deps.persistedChatIdsRef.current = new Set(serverThreads.map((t) => t.id))
      const draft = createBlankChatThread(
        deps.modelId,
        deps.chatReasoningEffort,
        deps.chatMode,
      )
      const nextThreads = [draft, ...serverThreads]
      api.updateChatThreads(() => nextThreads)
      deps.setLocalActiveChatThreadId(serverThreads[0]?.id ?? draft.id)
    }
    if (serverDocHistories) {
      api.updateDocThreads(() => serverDocHistories)
    }
  }
}
