import { canMarkPersistedSourceSaved } from '#/components/apps/whiteboard/save-gate'
import type { DriveViewMode, SortOption } from '#/components/design-system'
import { docEditDisposition } from '#/components/workspace/template-workspace-helpers'
import {
  applyMarbleOpsClient,
  byteSizeOf,
  countMarbleNodes,
} from '#/lib/marble'
import { isWhiteboardMarbleSource } from '#/lib/marble/whiteboard-document'
import { serializeSelectedNodeIds } from '#/lib/routing'
import type {
  AIMessage,
  DriveSettings,
  MarbleCheckpoint,
  MarbleDocumentFile,
  MarbleOp,
  MarbleOpProposal,
  SelectedMarbleElement,
} from '#/lib/types'
import { YOU } from './constants'
import type { XDriveWorkspaceContext } from './context'
import {
  coalesceCheckpoint,
  folderDiskPath,
  serializeDocMeta,
} from './documents'
import { isMarbleOp, shortSha } from './stage'

export function bindDocumentPersistence(ctx: XDriveWorkspaceContext) {
  ctx.patchFile = function patchFile(
    id: string,
    updater: (doc: MarbleDocumentFile) => MarbleDocumentFile,
  ) {
    const { allDocsRef, setDocs } = ctx

    allDocsRef.current = allDocsRef.current.map((doc) =>
      doc.id === id ? updater(doc) : doc,
    )
    setDocs((prev) =>
      prev.some((doc) => doc.id === id)
        ? prev.map((doc) => (doc.id === id ? updater(doc) : doc))
        : prev,
    )
  }

  ctx.enqueueDriveMutation = function enqueueDriveMutation<T>(
    task: () => Promise<T>,
  ): Promise<T> {
    const { driveSyncQueueRef } = ctx

    const next = driveSyncQueueRef.current.then(task, task)
    driveSyncQueueRef.current = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  ctx.syncDriveApi = function syncDriveApi(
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
    const {
      enqueueDriveMutation,
      reloadWorkspaceFromServer,
      setAgentStatus,
      syncWithServer,
    } = ctx

    return enqueueDriveMutation(async () => {
      const reportError = async (message: string) => {
        let recoveredDocs: readonly MarbleDocumentFile[] | null = null
        if (syncWithServer && options?.reloadOnError) {
          recoveredDocs = await reloadWorkspaceFromServer()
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
          if (syncWithServer) {
            setAgentStatus(message)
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
        if (syncWithServer) {
          setAgentStatus(message)
        }
        await reportError(message)
        return null
      }
    })
  }

  ctx.persistDriveSettings = function persistDriveSettings(
    patch: Partial<DriveSettings>,
  ) {
    const { syncDriveApi, syncWithServer } = ctx

    if (!syncWithServer) return
    void syncDriveApi({
      action: 'update_settings',
      settings: patch,
    })
  }

  ctx.handleSelectModel = function handleSelectModel(nextModelId: string) {
    const { persistDriveSettings, setModelId } = ctx

    setModelId(nextModelId)
    persistDriveSettings({ defaultModelId: nextModelId })
  }

  ctx.handleSelectSort = function handleSelectSort(nextSort: SortOption) {
    const {
      isRouted,
      persistDriveSettings,
      setLocalSortBy,
      updateRouteSearch,
    } = ctx

    setLocalSortBy(nextSort)
    persistDriveSettings({ sortBy: nextSort })
    if (isRouted) {
      updateRouteSearch(
        (prev) => ({
          ...prev,
          sort: nextSort,
        }),
        { replace: true },
      )
    }
  }

  ctx.handleChangeViewMode = function handleChangeViewMode(
    nextViewMode: DriveViewMode,
  ) {
    const {
      isRouted,
      persistDriveSettings,
      setLocalViewMode,
      updateRouteSearch,
    } = ctx

    setLocalViewMode(nextViewMode)
    persistDriveSettings({ viewMode: nextViewMode })
    if (isRouted) {
      updateRouteSearch(
        (prev) => ({
          ...prev,
          view: nextViewMode,
        }),
        { replace: true },
      )
    }
  }

  ctx.handleFavoriteModelIdsChange = function handleFavoriteModelIdsChange(
    nextIds: string[],
  ) {
    const { persistDriveSettings, setFavoriteModelIds } = ctx

    setFavoriteModelIds(nextIds)
    persistDriveSettings({ favoriteModelIds: nextIds })
  }

  ctx.docWriteSettled = function docWriteSettled(id: string): boolean {
    const {
      heldDocEditsRef,
      pendingMoveDocIdsRef,
      pendingPermanentDeleteDocIdsRef,
      pendingRenameDocIdsRef,
      pendingRestoreDocIdsRef,
      pendingSaveAsTemplateDocIdsRef,
      pendingSaveCountsRef,
      pendingTrashDocIdsRef,
      whiteboardUncommittedRef,
    } = ctx

    return (
      !pendingRenameDocIdsRef.current.has(id) &&
      !pendingMoveDocIdsRef.current.has(id) &&
      !pendingTrashDocIdsRef.current.has(id) &&
      !pendingRestoreDocIdsRef.current.has(id) &&
      !pendingPermanentDeleteDocIdsRef.current.has(id) &&
      !pendingSaveAsTemplateDocIdsRef.current.has(id) &&
      (pendingSaveCountsRef.current.get(id) ?? 0) === 0 &&
      (heldDocEditsRef.current.get(id)?.length ?? 0) === 0 &&
      !whiteboardUncommittedRef.current.has(id)
    )
  }

  ctx.markDocSavedIfSettled = function markDocSavedIfSettled(id: string) {
    const { docWriteSettled, patchFile } = ctx

    if (!docWriteSettled(id)) return
    patchFile(id, (item) =>
      item.syncState === 'saving' ? { ...item, syncState: 'saved' } : item,
    )
  }

  ctx.upsertDoc = function upsertDoc(doc: MarbleDocumentFile) {
    const { allDocsRef, setDocs, sourceRef, suppressedLocalDocIdsRef } = ctx

    if (suppressedLocalDocIdsRef.current.has(doc.id)) return
    sourceRef.current.set(doc.id, doc.source)
    allDocsRef.current = allDocsRef.current.some((item) => item.id === doc.id)
      ? allDocsRef.current.map((item) => (item.id === doc.id ? doc : item))
      : [doc, ...allDocsRef.current]
    setDocs((prev) =>
      prev.some((item) => item.id === doc.id)
        ? prev.map((item) => (item.id === doc.id ? doc : item))
        : [doc, ...prev],
    )
  }

  ctx.placePendingFirstSave = function placePendingFirstSave(
    doc: MarbleDocumentFile,
  ): MarbleDocumentFile {
    const { syncWithServer } = ctx

    if (!syncWithServer || doc.syncState === 'saving') return doc
    return { ...doc, syncState: 'saving' }
  }

  ctx.persist = function persist(
    id: string,
    slug: string,
    prior: string,
    ops: MarbleOp[],
    nextSource: string,
    docOverride?: MarbleDocumentFile,
  ) {
    const {
      allDocsRef,
      currentLifecyclePending,
      docWriteSettled,
      enqueueDriveMutation,
      foldersRef,
      heldDocEditsRef,
      markDocSavedIfSettled,
      patchFile,
      pendingSaveCountsRef,
      refuseDocLifecycle,
      saveTokens,
      setAgentStatus,
      sourceRef,
      upsertDoc,
      whiteboardUncommittedRef,
    } = ctx

    if (docEditDisposition(id, currentLifecyclePending()) === 'hold') {
      const held = heldDocEditsRef.current.get(id) ?? []
      held.push({
        ops: [...ops],
        nextSource,
        checkpoint: docOverride?.checkpoints.at(0),
        lastEditedBy: docOverride?.lastEditedBy ?? YOU,
        updatedAt: docOverride?.updatedAt ?? new Date().toISOString(),
        intentHistory: docOverride?.intentHistory,
      })
      heldDocEditsRef.current.set(id, held)
      setAgentStatus('Rename in progress — holding edits until confirmed…')
      return
    }
    if (refuseDocLifecycle(id, 'edit', 'editing this file')) return

    const doc = docOverride ?? allDocsRef.current.find((item) => item.id === id)
    const token = (saveTokens.current.get(id) ?? 0) + 1
    saveTokens.current.set(id, token)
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
    pendingSaveCountsRef.current.set(
      id,
      (pendingSaveCountsRef.current.get(id) ?? 0) + 1,
    )
    void enqueueDriveMutation(async () => {
      try {
        const liveDoc = allDocsRef.current.find((item) => item.id === id)
        const confirmedSlug = liveDoc?.slug ?? slug
        const folderPath = folderDiskPath(
          foldersRef.current,
          liveDoc ? (liveDoc.folderId ?? null) : targetFolderId,
        )
        const resolvedMeta = meta ? { ...meta, slug: confirmedSlug } : undefined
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
        const nextCount = (pendingSaveCountsRef.current.get(id) ?? 1) - 1
        if (nextCount <= 0) pendingSaveCountsRef.current.delete(id)
        else pendingSaveCountsRef.current.set(id, nextCount)
      }
    })
      .then(() => {
        if (saveTokens.current.get(id) !== token) return
        const settled = docWriteSettled(id)
        const displayed = sourceRef.current.get(id)
        const sourcesMatch =
          !isWhiteboardMarbleSource(nextSource) ||
          canMarkPersistedSourceSaved({
            writtenSource: nextSource,
            displayedSource: displayed,
            saveOrLifecyclePending: !settled,
            editorAheadOfDisplayedSource:
              whiteboardUncommittedRef.current.has(id),
          })
        const live = allDocsRef.current.find((item) => item.id === id)
        if (!live) {
          if (!docOverride) return
          upsertDoc({
            ...docOverride,
            source: nextSource,
            nodeCount: countMarbleNodes(nextSource),
            byteSize: byteSizeOf(nextSource),
            syncState: settled && sourcesMatch ? 'saved' : 'saving',
          })
          return
        }
        if (settled && sourcesMatch) markDocSavedIfSettled(id)
      })
      .catch(() => {
        if (saveTokens.current.get(id) !== token) return
        const live = allDocsRef.current.find((item) => item.id === id)
        if (!live && docOverride) {
          upsertDoc({
            ...docOverride,
            source: nextSource,
            nodeCount: countMarbleNodes(nextSource),
            byteSize: byteSizeOf(nextSource),
            syncState: 'retrying',
          })
          return
        }
        patchFile(id, (item) => ({ ...item, syncState: 'retrying' }))
      })
  }

  ctx.rememberProposal = function rememberProposal(
    id: string,
    proposal: MarbleOpProposal,
  ) {
    const {
      allDocsRef,
      foldersRef,
      patchFile,
      refuseDocLifecycle,
      syncDriveApi,
    } = ctx

    if (refuseDocLifecycle(id, 'meta', 'updating proposals')) return
    const targetDoc = allDocsRef.current.find((doc) => doc.id === id)
    const nextHistory = targetDoc
      ? [
          proposal,
          ...targetDoc.intentHistory.filter((item) => item.id !== proposal.id),
        ].slice(0, 20)
      : [proposal]
    patchFile(id, (doc) => ({
      ...doc,
      intentHistory: [
        proposal,
        ...doc.intentHistory.filter((item) => item.id !== proposal.id),
      ].slice(0, 20),
    }))
    if (targetDoc) {
      void syncDriveApi(() => {
        const live =
          allDocsRef.current.find((doc) => doc.id === id) ?? targetDoc
        return {
          action: 'update_document_meta',
          slug: live.slug,
          folderPath: folderDiskPath(foldersRef.current, live.folderId),
          intentHistory: nextHistory,
        }
      })
    }
  }

  ctx.upsertThreadMessage = function upsertThreadMessage(
    docId: string,
    message: AIMessage,
  ) {
    const { scheduleDocChatSave, updateDocThreads } = ctx

    updateDocThreads((prev) => {
      const current = prev[docId] ?? []
      const exists = current.some((item) => item.id === message.id)
      const next = exists
        ? current.map((item) => (item.id === message.id ? message : item))
        : [...current, message]
      return { ...prev, [docId]: next }
    })
    scheduleDocChatSave(docId)
  }

  ctx.selectNodeAndOpenAi = function selectNodeAndOpenAi(
    id: string,
    element: SelectedMarbleElement,
  ) {
    const {
      activeTabRef,
      isRouted,
      setLocalAiSidebarOpen,
      setSelection,
      updateRouteSearch,
    } = ctx

    setSelection((prev) => ({ ...prev, [id]: [element] }))
    if (!isRouted) {
      setLocalAiSidebarOpen(true)
      return
    }
    if (activeTabRef.current === id) {
      updateRouteSearch((prev) => ({
        ...prev,
        node: serializeSelectedNodeIds([element.id]),
        ai: prev.ai ?? 'chat',
      }))
    }
  }
}

export function assignHostOpHandler(ctx: XDriveWorkspaceContext) {
  ctx.hostOpRef.current = (
    op: MarbleOp,
    options: { look?: boolean } | undefined,
  ) => {
    const {
      activeTabRef,
      libraryRef,
      livePreview,
      patchFile,
      persist,
      previewRun,
      refuseDocLifecycle,
      setLivePreview,
      shownSourceRef,
      sourceRef,
    } = ctx

    const id = activeTabRef.current
    if (!id || id === 'home' || !isMarbleOp(op)) return
    if (refuseDocLifecycle(id, 'edit', 'editing this file')) return
    const prior = sourceRef.current.get(id)
    const meta = libraryRef.current.find((doc) => doc.id === id)
    if (!prior || !meta) return
    let applied: { source: string }
    try {
      applied = applyMarbleOpsClient(prior, [op])
    } catch {
      patchFile(id, (doc) => ({ ...doc, syncState: 'retrying' }))
      return
    }
    sourceRef.current.set(id, applied.source)
    if (livePreview?.docId === id) {
      previewRun.current += 1
      setLivePreview(null)
    } else {
      shownSourceRef.current = applied.source
    }
    const label = `${options?.look ? 'Look · ' : ''}${op.type}${op.id ? ` #${op.id}` : ''}`
    const checkpoint: MarbleCheckpoint = {
      sha: shortSha(),
      label,
      timestamp: Date.now(),
      author: YOU.name,
      opsCount: 1,
      source: applied.source,
      note: options?.look ? 'Look gesture persisted with the file.' : undefined,
    }
    const nextDoc: MarbleDocumentFile = {
      ...meta,
      source: applied.source,
      nodeCount: countMarbleNodes(applied.source),
      byteSize: byteSizeOf(applied.source),
      version: meta.version + 1,
      updatedAt: new Date().toISOString(),
      syncState: 'saving',
      lastEditedBy: YOU,
      checkpoints: coalesceCheckpoint(meta.checkpoints, checkpoint, op),
    }
    patchFile(id, () => nextDoc)
    persist(id, meta.slug, prior, [op], applied.source, nextDoc)
  }
}

export function assignSelectRefHandler(ctx: XDriveWorkspaceContext) {
  ctx.selectRef.current = (element: SelectedMarbleElement) => {
    const { activeTabRef, selectNodeAndOpenAi } = ctx

    const id = activeTabRef.current
    if (!id || id === 'home') return
    selectNodeAndOpenAi(id, element)
  }
}
