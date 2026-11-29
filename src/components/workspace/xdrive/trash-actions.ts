import {
  applyServerRestoreDocumentReply,
  applyServerTrashDocumentReply,
  deriveDocIsTemplate,
  emptyTrashDocIds,
  emptyTrashRowsToRemove,
  getTemplateFolderIds,
  restoreLandedOnDisk,
} from '#/components/workspace/template-workspace-helpers'
import type { MarbleDocumentFile } from '#/lib/types'
import type { XDriveWorkspaceContext } from './context'
import { folderDiskPath, serializeDocMeta } from './documents'

export function bindTrashActions(ctx: XDriveWorkspaceContext) {
  ctx.syncTrashApi = function syncTrashApi(
    bodyOrFactory:
      Record<string, unknown> | (() => Record<string, unknown> | null),
    options?: {
      onSuccess?: (data: Record<string, unknown>) => void | Promise<void>
      onError?: (message: string) => void | Promise<void>
    },
  ) {
    const { syncDriveApi } = ctx

    return syncDriveApi(bodyOrFactory, {
      reloadOnError: true,
      onSuccess: options?.onSuccess,
      onError: options?.onError,
    })
  }

  ctx.dismissTrashChrome = function dismissTrashChrome(docId: string) {
    const {
      closeTab,
      livePreview,
      moveDocId,
      openTabIds,
      setLivePreview,
      setMoveDocId,
      setShareId,
      shareId,
    } = ctx

    if (openTabIds.includes(docId)) closeTab(docId)
    if (livePreview?.docId === docId) setLivePreview(null)
    if (shareId === docId) setShareId(null)
    if (moveDocId === docId) setMoveDocId(null)
  }

  ctx.confirmedTrashSyncState = function confirmedTrashSyncState(
    docId: string,
  ): MarbleDocumentFile['syncState'] {
    const { docWriteSettled } = ctx

    return docWriteSettled(docId) ? 'saved' : 'saving'
  }

  ctx.cleanupRemovedDocIds = function cleanupRemovedDocIds(
    removedIds: Set<string>,
  ) {
    const {
      activeTabRef,
      nav,
      openTabIds,
      queueDocChatDelete,
      setLivePreview,
      setModes,
      setMoveDocId,
      setOpenTabIds,
      setSelection,
      setShareId,
      setSketches,
      setStrokes,
      setTrashUndo,
      sourceRef,
      suppressedLocalDocIdsRef,
      updateDocThreads,
      visit,
      whiteboardUncommittedRef,
    } = ctx

    if (removedIds.size === 0) return
    for (const id of removedIds) suppressedLocalDocIdsRef.current.add(id)
    setOpenTabIds((prev) => prev.filter((id) => !removedIds.has(id)))
    if (
      activeTabRef.current !== 'home' &&
      removedIds.has(activeTabRef.current)
    ) {
      const remaining = openTabIds.filter((id) => !removedIds.has(id))
      visit(remaining[remaining.length - 1] ?? 'home', nav)
    }
    setSelection((prev) => {
      const next = { ...prev }
      for (const id of removedIds) delete next[id]
      return next
    })
    setSketches((prev) => {
      const next = { ...prev }
      for (const id of removedIds) delete next[id]
      return next
    })
    setStrokes((prev) => {
      const next = { ...prev }
      for (const id of removedIds) delete next[id]
      return next
    })
    setModes((prev) => {
      const next = { ...prev }
      for (const id of removedIds) delete next[id]
      return next
    })
    updateDocThreads((prev) => {
      const next = { ...prev }
      for (const id of removedIds) delete next[id]
      return next
    })
    for (const id of removedIds) {
      queueDocChatDelete(id)
    }
    for (const id of removedIds) {
      sourceRef.current.delete(id)
      whiteboardUncommittedRef.current.delete(id)
    }
    setLivePreview((prev) => (prev && removedIds.has(prev.docId) ? null : prev))
    setShareId((prev) => (prev && removedIds.has(prev) ? null : prev))
    setMoveDocId((prev) => (prev && removedIds.has(prev) ? null : prev))
    setTrashUndo((prev) => (prev && removedIds.has(prev.docId) ? null : prev))
  }

  ctx.moveDocumentToTrash = function moveDocumentToTrash(docId: string) {
    const {
      allDocsRef,
      confirmedTrashSyncState,
      dismissTrashChrome,
      effectiveTrashRetentionDays,
      foldersRef,
      markDocSavedIfSettled,
      patchFile,
      pendingRestoreDocIdsRef,
      refuseDocLifecycle,
      setAgentStatus,
      setDocTrashPending,
      setTrashUndo,
      syncTrashApi,
      syncWithServer,
      upsertDoc,
    } = ctx

    if (refuseDocLifecycle(docId, 'trash', 'trashing this file')) return
    const target = allDocsRef.current.find((doc) => doc.id === docId)
    if (!target || target.trashedAt) return
    const trashedAt = new Date().toISOString()
    if (!syncWithServer) {
      patchFile(docId, (doc) => ({ ...doc, trashedAt }))
      dismissTrashChrome(docId)
      setTrashUndo({ docId: target.id, title: target.title })
      void syncTrashApi(() => {
        const live =
          allDocsRef.current.find((doc) => doc.id === docId) ?? target
        return {
          action: 'trash',
          slug: live.slug,
          folderPath: folderDiskPath(foldersRef.current, live.folderId),
          trashedAt,
          retentionDays: effectiveTrashRetentionDays,
          meta: serializeDocMeta(live),
          checkpoints: live.checkpoints,
          intentHistory: live.intentHistory,
        }
      })
      return
    }
    setDocTrashPending(docId, true)
    patchFile(docId, (doc) => ({ ...doc, syncState: 'saving' }))
    setTrashUndo({ docId: target.id, title: target.title, pending: true })
    setAgentStatus(`Moving "${target.title}" to Trash…`)
    void syncTrashApi(
      () => {
        const live =
          allDocsRef.current.find((doc) => doc.id === docId) ?? target
        return {
          action: 'trash',
          slug: live.slug,
          folderPath: folderDiskPath(foldersRef.current, live.folderId),
          trashedAt,
          retentionDays: effectiveTrashRetentionDays,
          meta: serializeDocMeta({ ...live, trashedAt }),
          checkpoints: live.checkpoints,
          intentHistory: live.intentHistory,
        }
      },
      {
        onSuccess: (res) => {
          setDocTrashPending(docId, false)
          const confirmedAt =
            typeof res.trashedAt === 'string' ? res.trashedAt : trashedAt
          const live =
            allDocsRef.current.find((doc) => doc.id === docId) ?? target
          const confirmed = applyServerTrashDocumentReply({
            doc: live,
            trashedAt: confirmedAt,
            syncState: confirmedTrashSyncState(docId),
          })
          upsertDoc(confirmed)
          if (pendingRestoreDocIdsRef.current.has(docId)) return
          dismissTrashChrome(docId)
          setTrashUndo({ docId: confirmed.id, title: confirmed.title })
          setAgentStatus(`Moved "${confirmed.title}" to Trash`)
        },
        onError: () => {
          setDocTrashPending(docId, false)
          const live = allDocsRef.current.find((doc) => doc.id === docId)
          if (live?.trashedAt && !pendingRestoreDocIdsRef.current.has(docId)) {
            dismissTrashChrome(docId)
            setTrashUndo({ docId: live.id, title: live.title })
            setAgentStatus(`Moved "${live.title}" to Trash`)
          } else if (!pendingRestoreDocIdsRef.current.has(docId)) {
            setTrashUndo((prev) => (prev?.docId === docId ? null : prev))
          }
          markDocSavedIfSettled(docId)
        },
      },
    )
  }

  ctx.restoreDocumentFromTrash = function restoreDocumentFromTrash(
    docId: string,
  ) {
    const {
      allDocsRef,
      confirmedTrashSyncState,
      foldersRef,
      markDocSavedIfSettled,
      patchFile,
      pendingTrashDocIdsRef,
      refuseDocLifecycle,
      setAgentStatus,
      setDocRestorePending,
      setTrashUndo,
      syncTrashApi,
      syncWithServer,
      upsertDoc,
    } = ctx

    const target = allDocsRef.current.find((doc) => doc.id === docId)
    if (!target) return
    if (refuseDocLifecycle(docId, 'restore', 'restoring this file')) return
    const trashPending = pendingTrashDocIdsRef.current.has(docId)
    if (!target.trashedAt && !trashPending) return
    const parentFolder = target.folderId
      ? foldersRef.current.find((folder) => folder.id === target.folderId)
      : null
    const restoredFolderId = parentFolder ? parentFolder.id : null
    const restoredFolderName = parentFolder ? parentFolder.name : 'My Drive'
    if (!syncWithServer) {
      const nextIsTemplate = deriveDocIsTemplate(
        {
          ...target,
          folderId: restoredFolderId,
          folder: restoredFolderName,
        },
        foldersRef.current,
        getTemplateFolderIds(foldersRef.current),
      )
      patchFile(docId, (doc) => ({
        ...doc,
        trashedAt: null,
        folderId: restoredFolderId,
        folder: restoredFolderName,
        isTemplate: nextIsTemplate,
      }))
      setTrashUndo((prev) => (prev?.docId === docId ? null : prev))
      setAgentStatus(`Restored "${target.title}" to ${restoredFolderName}`)
      void syncTrashApi({
        action: 'restore',
        slug: target.slug,
        targetFolderPath: folderDiskPath(foldersRef.current, restoredFolderId),
      })
      return
    }

    const targetFolderPath = folderDiskPath(
      foldersRef.current,
      restoredFolderId,
    )
    setDocRestorePending(docId, true)
    patchFile(docId, (doc) => ({ ...doc, syncState: 'saving' }))
    setTrashUndo((prev) => (prev?.docId === docId ? null : prev))
    setAgentStatus(`Restoring "${target.title}"…`)
    void syncTrashApi(
      {
        action: 'restore',
        slug: target.slug,
        targetFolderPath,
      },
      {
        onSuccess: (res) => {
          setDocRestorePending(docId, false)
          if (!restoreLandedOnDisk(res)) {
            markDocSavedIfSettled(docId)
            setAgentStatus(`Could not restore "${target.title}".`)
            return
          }
          const live =
            allDocsRef.current.find((doc) => doc.id === docId) ?? target
          const folderPath =
            typeof res.folderPath === 'string'
              ? res.folderPath
              : targetFolderPath
          const restored = applyServerRestoreDocumentReply({
            doc: live,
            folders: foldersRef.current,
            folderPath,
            syncState: confirmedTrashSyncState(docId),
          })
          upsertDoc(restored)
          setTrashUndo((prev) => (prev?.docId === docId ? null : prev))
          setAgentStatus(`Restored "${restored.title}" to ${restored.folder}`)
        },
        onError: () => {
          setDocRestorePending(docId, false)
          markDocSavedIfSettled(docId)
        },
      },
    )
  }

  ctx.permanentlyDeleteDocument = function permanentlyDeleteDocument(
    docId: string,
  ) {
    const {
      allDocsRef,
      cleanupRemovedDocIds,
      foldersRef,
      markDocSavedIfSettled,
      patchFile,
      pendingPermanentDeleteDocIdsRef,
      refuseDocLifecycle,
      setAgentStatus,
      setDocPermanentDeletePending,
      setDocs,
      setPermanentDeleteTarget,
      syncTrashApi,
      syncWithServer,
    } = ctx

    if (refuseDocLifecycle(docId, 'delete', 'deleting this file')) {
      setPermanentDeleteTarget(null)
      return
    }
    const target = allDocsRef.current.find((doc) => doc.id === docId)
    if (!target) {
      setPermanentDeleteTarget(null)
      return
    }
    if (!syncWithServer) {
      allDocsRef.current = allDocsRef.current.filter((doc) => doc.id !== docId)
      setDocs((prev) => prev.filter((doc) => doc.id !== docId))
      cleanupRemovedDocIds(new Set([docId]))
      setPermanentDeleteTarget(null)
      setAgentStatus(`Permanently deleted "${target.title}"`)
      void syncTrashApi({
        action: 'delete',
        slug: target.slug,
        folderPath: folderDiskPath(foldersRef.current, target.folderId),
      })
      return
    }
    if (pendingPermanentDeleteDocIdsRef.current.has(docId)) {
      setPermanentDeleteTarget(null)
      setAgentStatus('Delete already in progress.')
      return
    }

    setDocPermanentDeletePending(docId, true)
    patchFile(docId, (doc) => ({ ...doc, syncState: 'saving' }))
    setPermanentDeleteTarget(null)
    setAgentStatus(`Deleting "${target.title}"…`)
    void syncTrashApi(
      {
        action: 'delete',
        slug: target.slug,
        folderPath: folderDiskPath(foldersRef.current, target.folderId),
      },
      {
        onSuccess: () => {
          setDocPermanentDeletePending(docId, false)
          if (!allDocsRef.current.some((doc) => doc.id === docId)) return
          allDocsRef.current = allDocsRef.current.filter(
            (doc) => doc.id !== docId,
          )
          setDocs((prev) => prev.filter((doc) => doc.id !== docId))
          cleanupRemovedDocIds(new Set([docId]))
          setAgentStatus(`Permanently deleted "${target.title}"`)
        },
        onError: () => {
          setDocPermanentDeletePending(docId, false)
          markDocSavedIfSettled(docId)
        },
      },
    )
  }

  ctx.emptyTrash = function emptyTrash() {
    const {
      allDocsRef,
      cleanupRemovedDocIds,
      currentLifecyclePending,
      markDocSavedIfSettled,
      patchFile,
      setAgentStatus,
      setDocPermanentDeletePending,
      setDocs,
      setPermanentDeleteTarget,
      syncTrashApi,
      syncWithServer,
      trashedDocs,
    } = ctx

    const decision = emptyTrashDocIds({
      visibleDocIds: trashedDocs.map((doc) => doc.id),
      pending: currentLifecyclePending(),
    })
    setPermanentDeleteTarget(null)
    if (decision.blocked) {
      setAgentStatus('Wait for Trash changes to finish before emptying Trash.')
      return
    }
    if (decision.ids.length === 0) return
    const requestedIds = decision.ids
    const releaseEmptyTrashLock = () => {
      for (const id of requestedIds) {
        setDocPermanentDeletePending(id, false)
        markDocSavedIfSettled(id)
      }
    }
    const removeEmptiedTrashRows = (ids: readonly string[]) => {
      if (ids.length === 0) {
        setAgentStatus('Nothing in Trash was deleted.')
        return
      }
      const removedIds = new Set(ids)
      allDocsRef.current = allDocsRef.current.filter(
        (doc) => !removedIds.has(doc.id),
      )
      setDocs((prev) => prev.filter((doc) => !removedIds.has(doc.id)))
      cleanupRemovedDocIds(removedIds)
      const count = ids.length
      setAgentStatus(
        `Permanently deleted ${count} ${count === 1 ? 'file' : 'files'} from Trash`,
      )
    }
    if (!syncWithServer) {
      removeEmptiedTrashRows(
        emptyTrashRowsToRemove({
          syncWithServer: false,
          requestedIds,
        }),
      )
      return
    }
    for (const id of requestedIds) {
      setDocPermanentDeletePending(id, true)
      patchFile(id, (doc) => ({ ...doc, syncState: 'saving' }))
    }
    setAgentStatus('Emptying Trash…')
    void syncTrashApi(
      { action: 'empty_trash', ids: requestedIds },
      {
        onSuccess: (res) => {
          releaseEmptyTrashLock()
          const deletedIds = Array.isArray(res.deletedIds)
            ? res.deletedIds.filter(
                (id): id is string => typeof id === 'string',
              )
            : []
          removeEmptiedTrashRows(
            emptyTrashRowsToRemove({
              syncWithServer: true,
              requestedIds,
              deletedIds,
            }),
          )
        },
        onError: () => {
          releaseEmptyTrashLock()
          setAgentStatus('Could not empty Trash.')
        },
      },
    )
  }
}
