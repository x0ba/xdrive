import { canMarkPersistedSourceSaved } from '#/components/apps/whiteboard/save-gate'
import type { DriveViewMode, SortOption } from '#/components/design-system'
import { docEditDisposition } from '#/components/workspace/template-workspace-helpers'
import { byteSizeOf, countMarbleNodes } from '#/lib/marble'
import { isWhiteboardMarbleSource } from '#/lib/marble/whiteboard-document'
import { serializeSelectedNodeIds } from '#/lib/routing'
import type {
  AIMessage,
  DriveSettings,
  MarbleDocumentFile,
  MarbleOp,
  MarbleOpProposal,
  SelectedMarbleElement,
} from '#/lib/types'
import { folderDiskPath, serializeDocMeta, YOU } from '../workspace-model'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindDriveSync(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.enqueueDriveMutation = function enqueueDriveMutation<T>(
    task: () => Promise<T>,
  ): Promise<T> {
    const next = deps.driveSyncQueueRef.current.then(task, task)
    deps.driveSyncQueueRef.current = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  api.syncDriveApi = function syncDriveApi(
    bodyOrFactory:
      Record<string, unknown> | (() => Record<string, unknown> | null),
    options?: {
      reloadOnError?: boolean
      onSuccess?: (data: Record<string, unknown>) => void | Promise<void>
      onError?: (
        message: string,
        recoveredDocs?: readonly MarbleDocumentFile[] | null,
      ) => void | Promise<void>
    },
  ) {
    return api.enqueueDriveMutation(async () => {
      const reportError = async (message: string) => {
        let recoveredDocs: readonly MarbleDocumentFile[] | null = null
        if (deps.syncWithServer && options?.reloadOnError) {
          recoveredDocs = await api.reloadWorkspaceFromServer()
        }
        await options?.onError?.(message, recoveredDocs)
      }
      try {
        const body =
          typeof bodyOrFactory === 'function' ? bodyOrFactory() : bodyOrFactory
        if (body === null) {
          return null
        }
        const response = await fetch('/api/marble', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        const data = (await response.json().catch(() => null)) as {
          ok?: boolean
          error?: string
          [key: string]: unknown
        } | null
        if (!response.ok || !data || data.ok === false) {
          const message =
            data?.error ?? `Drive sync failed (${response.status})`
          if (deps.syncWithServer) {
            deps.setAgentStatus(message)
          }
          await reportError(message)
          return null
        }
        await options?.onSuccess?.(data)
        return data
      } catch (error) {
        const message =
          error instanceof Error && error.message
            ? error.message
            : 'Drive sync failed'
        if (deps.syncWithServer) {
          deps.setAgentStatus(message)
        }
        await reportError(message)
        return null
      }
    })
  }

  api.persistDriveSettings = function persistDriveSettings(
    patch: Partial<DriveSettings>,
  ) {
    if (!deps.syncWithServer) return
    void api.syncDriveApi({
      action: 'update_settings',
      settings: patch,
    })
  }

  api.handleSelectModel = function handleSelectModel(nextModelId: string) {
    deps.setModelId(nextModelId)
    api.persistDriveSettings({ defaultModelId: nextModelId })
  }

  api.handleSelectSort = function handleSelectSort(nextSort: SortOption) {
    deps.setLocalSortBy(nextSort)
    api.persistDriveSettings({ sortBy: nextSort })
    if (deps.isRouted) {
      api.updateRouteSearch(
        (prev) => ({
          ...prev,
          sort: nextSort,
        }),
        { replace: true },
      )
    }
  }

  api.handleChangeViewMode = function handleChangeViewMode(
    nextViewMode: DriveViewMode,
  ) {
    deps.setLocalViewMode(nextViewMode)
    api.persistDriveSettings({ viewMode: nextViewMode })
    if (deps.isRouted) {
      api.updateRouteSearch(
        (prev) => ({
          ...prev,
          view: nextViewMode,
        }),
        { replace: true },
      )
    }
  }

  api.handleFavoriteModelIdsChange = function handleFavoriteModelIdsChange(
    nextIds: string[],
  ) {
    deps.setFavoriteModelIds(nextIds)
    api.persistDriveSettings({ favoriteModelIds: nextIds })
  }

  api.docWriteSettled = function docWriteSettled(id: string): boolean {
    return (
      !deps.pendingRenameDocIdsRef.current.has(id) &&
      !deps.pendingMoveDocIdsRef.current.has(id) &&
      !deps.pendingTrashDocIdsRef.current.has(id) &&
      !deps.pendingRestoreDocIdsRef.current.has(id) &&
      !deps.pendingPermanentDeleteDocIdsRef.current.has(id) &&
      !deps.pendingSaveAsTemplateDocIdsRef.current.has(id) &&
      (deps.pendingSaveCountsRef.current.get(id) ?? 0) === 0 &&
      (deps.heldDocEditsRef.current.get(id)?.length ?? 0) === 0 &&
      !deps.whiteboardUncommittedRef.current.has(id)
    )
  }

  api.markDocSavedIfSettled = function markDocSavedIfSettled(id: string) {
    if (!api.docWriteSettled(id)) return
    api.patchFile(id, (item) =>
      item.syncState === 'saving' ? { ...item, syncState: 'saved' } : item,
    )
  }

  api.upsertDoc = function upsertDoc(doc: MarbleDocumentFile) {
    if (deps.suppressedLocalDocIdsRef.current.has(doc.id)) return
    deps.sourceRef.current.set(doc.id, doc.source)
    deps.allDocsRef.current = deps.allDocsRef.current.some(
      (item) => item.id === doc.id,
    )
      ? deps.allDocsRef.current.map((item) => (item.id === doc.id ? doc : item))
      : [doc, ...deps.allDocsRef.current]
    deps.setDocs((prev) =>
      prev.some((item) => item.id === doc.id)
        ? prev.map((item) => (item.id === doc.id ? doc : item))
        : [doc, ...prev],
    )
  }

  api.placePendingFirstSave = function placePendingFirstSave(
    doc: MarbleDocumentFile,
  ): MarbleDocumentFile {
    if (!deps.syncWithServer || doc.syncState === 'saving') return doc
    return { ...doc, syncState: 'saving' }
  }

  api.persist = function persist(
    id: string,
    slug: string,
    prior: string,
    ops: MarbleOp[],
    nextSource: string,
    docOverride?: MarbleDocumentFile,
  ) {
    if (docEditDisposition(id, api.currentLifecyclePending()) === 'hold') {
      const held = deps.heldDocEditsRef.current.get(id) ?? []
      held.push({
        ops: [...ops],
        nextSource,
        checkpoint: docOverride?.checkpoints.at(0),
        lastEditedBy: docOverride?.lastEditedBy ?? YOU,
        updatedAt: docOverride?.updatedAt ?? new Date().toISOString(),
        intentHistory: docOverride?.intentHistory,
      })
      deps.heldDocEditsRef.current.set(id, held)
      deps.setAgentStatus('Rename in progress — holding edits until confirmed…')
      return
    }
    if (api.refuseDocLifecycle(id, 'edit', 'editing this file')) return

    const doc =
      docOverride ?? deps.allDocsRef.current.find((item) => item.id === id)
    const token = (deps.saveTokens.current.get(id) ?? 0) + 1
    deps.saveTokens.current.set(id, token)
    const targetFolderId = doc?.folderId ?? null
    const meta = doc
      ? serializeDocMeta({
          ...doc,
          source: nextSource,
          nodeCount: countMarbleNodes(nextSource),
          byteSize: byteSizeOf(nextSource),
        })
      : undefined
    const checkpoints = doc?.checkpoints
    const intentHistory = doc?.intentHistory
    deps.pendingSaveCountsRef.current.set(
      id,
      (deps.pendingSaveCountsRef.current.get(id) ?? 0) + 1,
    )
    void api
      .enqueueDriveMutation(async () => {
        try {
          const liveDoc = deps.allDocsRef.current.find((item) => item.id === id)
          const confirmedSlug = liveDoc?.slug ?? slug
          const folderPath = folderDiskPath(
            deps.foldersRef.current,
            liveDoc ? (liveDoc.folderId ?? null) : targetFolderId,
          )
          const resolvedMeta = meta
            ? { ...meta, slug: confirmedSlug }
            : undefined
          const body =
            ops.length > 0
              ? {
                  action: 'apply_ops',
                  slug: confirmedSlug,
                  folderPath,
                  source: prior,
                  ops,
                  meta: resolvedMeta,
                  checkpoints,
                  intentHistory,
                }
              : {
                  action: 'save',
                  slug: confirmedSlug,
                  folderPath,
                  source: nextSource,
                  meta: resolvedMeta,
                  checkpoints,
                  intentHistory,
                }
          const response = await fetch('/api/marble', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          if (!response.ok) throw new Error('Marble save failed')
        } finally {
          const nextCount = (deps.pendingSaveCountsRef.current.get(id) ?? 1) - 1
          if (nextCount <= 0) deps.pendingSaveCountsRef.current.delete(id)
          else deps.pendingSaveCountsRef.current.set(id, nextCount)
        }
      })
      .then(() => {
        if (deps.saveTokens.current.get(id) !== token) return
        const settled = api.docWriteSettled(id)
        const displayed = deps.sourceRef.current.get(id)
        const sourcesMatch =
          !isWhiteboardMarbleSource(nextSource) ||
          canMarkPersistedSourceSaved({
            writtenSource: nextSource,
            displayedSource: displayed,
            saveOrLifecyclePending: !settled,
            editorAheadOfDisplayedSource:
              deps.whiteboardUncommittedRef.current.has(id),
          })
        const live = deps.allDocsRef.current.find((item) => item.id === id)
        if (!live) {
          if (!docOverride) return
          api.upsertDoc({
            ...docOverride,
            source: nextSource,
            nodeCount: countMarbleNodes(nextSource),
            byteSize: byteSizeOf(nextSource),
            syncState: settled && sourcesMatch ? 'saved' : 'saving',
          })
          return
        }
        if (settled && sourcesMatch) api.markDocSavedIfSettled(id)
      })
      .catch(() => {
        if (deps.saveTokens.current.get(id) !== token) return
        const live = deps.allDocsRef.current.find((item) => item.id === id)
        if (!live && docOverride) {
          api.upsertDoc({
            ...docOverride,
            source: nextSource,
            nodeCount: countMarbleNodes(nextSource),
            byteSize: byteSizeOf(nextSource),
            syncState: 'retrying',
          })
          return
        }
        api.patchFile(id, (item) => ({ ...item, syncState: 'retrying' }))
      })
  }

  api.rememberProposal = function rememberProposal(
    id: string,
    proposal: MarbleOpProposal,
  ) {
    if (api.refuseDocLifecycle(id, 'meta', 'updating proposals')) return
    const targetDoc = deps.allDocsRef.current.find((doc) => doc.id === id)
    const nextHistory = targetDoc
      ? [
          proposal,
          ...targetDoc.intentHistory.filter((item) => item.id !== proposal.id),
        ].slice(0, 20)
      : [proposal]
    api.patchFile(id, (doc) => ({
      ...doc,
      intentHistory: [
        proposal,
        ...doc.intentHistory.filter((item) => item.id !== proposal.id),
      ].slice(0, 20),
    }))
    if (targetDoc) {
      void api.syncDriveApi(() => {
        const live =
          deps.allDocsRef.current.find((doc) => doc.id === id) ?? targetDoc
        return {
          action: 'update_document_meta',
          slug: live.slug,
          folderPath: folderDiskPath(deps.foldersRef.current, live.folderId),
          intentHistory: nextHistory,
        }
      })
    }
  }

  api.upsertThreadMessage = function upsertThreadMessage(
    docId: string,
    message: AIMessage,
  ) {
    api.updateDocThreads((prev) => {
      const current = prev[docId] ?? []
      const exists = current.some((item) => item.id === message.id)
      const next = exists
        ? current.map((item) => (item.id === message.id ? message : item))
        : [...current, message]
      return { ...prev, [docId]: next }
    })
    api.scheduleDocChatSave(docId)
  }

  api.selectNodeAndOpenAi = function selectNodeAndOpenAi(
    id: string,
    element: SelectedMarbleElement,
  ) {
    deps.setSelection((prev) => ({ ...prev, [id]: [element] }))
    if (!deps.isRouted) {
      deps.setLocalAiSidebarOpen(true)
      return
    }
    if (deps.activeTabRef.current === id) {
      api.updateRouteSearch((prev) => ({
        ...prev,
        node: serializeSelectedNodeIds([element.id]),
        ai: prev.ai ?? 'chat',
      }))
    }
  }
}
