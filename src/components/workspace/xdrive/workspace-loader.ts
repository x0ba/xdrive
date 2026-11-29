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
} from './chat-threads'
import type { XDriveWorkspaceContext } from './context'

export function bindWorkspaceLoader(ctx: XDriveWorkspaceContext) {
  ctx.populateFallbackTemplatesIfEmpty =
    function populateFallbackTemplatesIfEmpty() {
      const {
        allDocsRef,
        foldersRef,
        seededTemplateList,
        setDocs,
        setFolders,
      } = ctx

      if (foldersRef.current.length > 0 || allDocsRef.current.length > 0) return
      const fallback = seedDriveFolders(seededTemplateList)
      foldersRef.current = fallback.folders
      allDocsRef.current = fallback.docs
      setFolders(fallback.folders)
      setDocs(fallback.docs)
    }

  ctx.reloadWorkspaceFromServer =
    async function reloadWorkspaceFromServer(options?: {
      ignorePendingRenameDocIds?: ReadonlySet<string>
    }): Promise<readonly MarbleDocumentFile[] | null> {
      const {
        allDocsRef,
        foldersRef,
        heldDocEditsRef,
        pendingMoveDocIdsRef,
        pendingPermanentDeleteDocIdsRef,
        pendingRenameDocIdsRef,
        pendingRestoreDocIdsRef,
        pendingSaveAsTemplateDocIdsRef,
        pendingSaveCountsRef,
        pendingTrashDocIdsRef,
        populateFallbackTemplatesIfEmpty,
        setDocs,
        setDriveLoading,
        setEffectiveTrashRetentionDays,
        setFavoriteModelIds,
        setFolders,
        setLocalSortBy,
        setLocalViewMode,
        setModelId,
        setRoles,
        sourceRef,
        suppressedLocalDocIdsRef,
        syncDriveApi,
        syncWithServer,
        whiteboardUncommittedRef,
      } = ctx

      if (!syncWithServer) return null
      try {
        const response = await fetch('/api/marble?action=workspace', {
          cache: 'no-store',
        })
        if (!response.ok) {
          populateFallbackTemplatesIfEmpty()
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
          populateFallbackTemplatesIfEmpty()
          return null
        }
        for (const doc of data.docs) {
          suppressedLocalDocIdsRef.current.delete(doc.id)
        }
        const pendingSaveDocIds = new Set<string>()
        for (const [docId, count] of pendingSaveCountsRef.current) {
          if (count > 0) pendingSaveDocIds.add(docId)
        }
        for (const docId of whiteboardUncommittedRef.current) {
          pendingSaveDocIds.add(docId)
        }
        const mergedDocs = mergeReloadedWorkspaceDocs({
          reloadedDocs: data.docs,
          currentDocs: allDocsRef.current,
          pendingRenameDocIds: pendingRenameDocIdsRef.current,
          heldDocEdits: heldDocEditsRef.current,
          pendingMoveDocIds: pendingMoveDocIdsRef.current,
          pendingSaveDocIds,
          pendingTrashDocIds: pendingTrashDocIdsRef.current,
          pendingRestoreDocIds: pendingRestoreDocIdsRef.current,
          pendingPermanentDeleteDocIds: pendingPermanentDeleteDocIdsRef.current,
          pendingSaveAsTemplateDocIds: pendingSaveAsTemplateDocIdsRef.current,
          ignorePendingRenameDocIds: options?.ignorePendingRenameDocIds,
        }).filter((doc) => !suppressedLocalDocIdsRef.current.has(doc.id))
        foldersRef.current = data.folders
        allDocsRef.current = mergedDocs
        for (const doc of mergedDocs) {
          if (!doc.trashedAt) {
            sourceRef.current.set(doc.id, doc.source)
          }
        }
        setFolders(data.folders)
        setDocs(mergedDocs)

        if (data.settings) {
          if (
            typeof data.settings.trashRetentionDays === 'number' &&
            data.settings.trashRetentionDays > 0
          ) {
            setEffectiveTrashRetentionDays(data.settings.trashRetentionDays)
          }
          if (data.settings.defaultModelId) {
            setModelId(data.settings.defaultModelId)
          }
          if (data.settings.roleAssignments) {
            setRoles(data.settings.roleAssignments)
          }
          if (data.settings.viewMode) {
            setLocalViewMode(data.settings.viewMode)
          }
          if (data.settings.sortBy) {
            setLocalSortBy(data.settings.sortBy)
          }
          if (Array.isArray(data.settings.favoriteModelIds)) {
            setFavoriteModelIds(data.settings.favoriteModelIds)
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
                  setFavoriteModelIds(migrated)
                  void syncDriveApi({
                    action: 'update_settings',
                    settings: { favoriteModelIds: migrated },
                  }).then((saved) => {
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
        populateFallbackTemplatesIfEmpty()
        return null
      } finally {
        setDriveLoading(false)
      }
    }

  ctx.handleDriveRestored = async function handleDriveRestored() {
    const {
      chatMode,
      chatReasoningEffort,
      foldersRef,
      modelId,
      persistedChatIdsRef,
      reloadWorkspaceFromServer,
      setLocalActiveChatThreadId,
      setLocalCurrentFolderId,
      setOpenTabIds,
      updateChatThreads,
      updateDocThreads,
    } = ctx

    const restoredDocs = await reloadWorkspaceFromServer()
    if (restoredDocs) {
      const activeIds = new Set(
        restoredDocs.filter((doc) => !doc.trashedAt).map((doc) => doc.id),
      )
      setOpenTabIds((prev) => prev.filter((id) => activeIds.has(id)))
      setLocalCurrentFolderId((prev) =>
        prev && !foldersRef.current.some((folder) => folder.id === prev)
          ? null
          : prev,
      )
    }
    const [serverThreads, serverDocHistories] = await Promise.all([
      fetchDriveChatThreads(),
      fetchDocChatHistories(),
    ])
    if (serverThreads) {
      persistedChatIdsRef.current = new Set(serverThreads.map((t) => t.id))
      const draft = createBlankChatThread(
        modelId,
        chatReasoningEffort,
        chatMode,
      )
      const nextThreads = [draft, ...serverThreads]
      updateChatThreads(() => nextThreads)
      setLocalActiveChatThreadId(serverThreads[0]?.id ?? draft.id)
    }
    if (serverDocHistories) {
      updateDocThreads(() => serverDocHistories)
    }
  }
}
