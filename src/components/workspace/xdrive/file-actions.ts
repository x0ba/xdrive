import { getDescendantFolderIds } from '#/components/design-system'
import {
  applyServerRenameDocumentReply,
  getTemplateFolderIds,
  mintClientFolderId,
  reconcileFolderRename,
  replayHeldDocEdits,
} from '#/components/workspace/template-workspace-helpers'
import {
  applyMarbleOpsClient,
  byteSizeOf,
  countMarbleNodes,
  DOCUMENT_DESIGN_SYSTEM_SLUG,
  DOCUMENT_DONTS_SYSTEM_SLUG,
  TEMPLATES_FOLDER_NAME,
  updateMarbleSourceTitle,
} from '#/lib/marble'
import { folderIdHref } from '#/lib/routing'
import type {
  DriveFolder,
  DriveFolderColor,
  MarbleCheckpoint,
  MarbleDocumentFile,
} from '#/lib/types'
import type { XDriveWorkspaceContext } from './context'
import {
  folderDiskPath,
  serializeDocMeta,
  uniqueSlugForDocs,
} from './documents'
import { shortSha } from './stage'

export function bindFileActions(ctx: XDriveWorkspaceContext) {
  ctx.renameDocument = function renameDocument(
    targetDoc: MarbleDocumentFile,
    input: { title: string; description: string },
  ) {
    const {
      activeTabRef,
      allDocsRef,
      docWriteSettled,
      foldersRef,
      heldDocEditsRef,
      markDocSavedIfSettled,
      patchFile,
      persist,
      refuseDocLifecycle,
      reloadWorkspaceFromServer,
      setAgentStatus,
      setDocRenamePending,
      setRenameDocTarget,
      shownSourceRef,
      sourceRef,
      syncDriveApi,
      syncWithServer,
    } = ctx

    const cleanTitle = input.title.trim()
    if (!cleanTitle) return
    const liveDoc =
      allDocsRef.current.find((doc) => doc.id === targetDoc.id) ?? targetDoc
    if (refuseDocLifecycle(liveDoc.id, 'rename', 'renaming this file')) {
      return
    }
    const nextDescription = input.description.trim()
    const currentSource = sourceRef.current.get(liveDoc.id) ?? liveDoc.source
    const isEvergreen =
      Boolean(liveDoc.isEvergreen) ||
      liveDoc.slug === DOCUMENT_DESIGN_SYSTEM_SLUG ||
      liveDoc.slug === DOCUMENT_DONTS_SYSTEM_SLUG
    const nextSlug = isEvergreen
      ? liveDoc.slug
      : uniqueSlugForDocs(
          cleanTitle,
          allDocsRef.current,
          liveDoc.id,
          liveDoc.slug,
        )

    setRenameDocTarget(null)

    if (!syncWithServer) {
      const nextSource = updateMarbleSourceTitle(currentSource, cleanTitle)
      sourceRef.current.set(liveDoc.id, nextSource)
      patchFile(liveDoc.id, (doc) => ({
        ...doc,
        title: cleanTitle,
        description: nextDescription,
        slug: nextSlug,
        fileName: `${nextSlug}.mrbl`,
        source: nextSource,
        nodeCount: countMarbleNodes(nextSource),
        byteSize: byteSizeOf(nextSource),
        version: doc.version + 1,
        updatedAt: new Date().toISOString(),
      }))
      setAgentStatus(`Renamed to "${cleanTitle}"`)
      return
    }

    const confirmedSnapshot: MarbleDocumentFile = {
      ...liveDoc,
      source: currentSource,
      nodeCount: countMarbleNodes(currentSource),
      byteSize: byteSizeOf(currentSource),
    }
    setDocRenamePending(liveDoc.id, true)
    patchFile(liveDoc.id, (doc) => ({ ...doc, syncState: 'saving' }))
    setAgentStatus(`Renaming "${liveDoc.title}"…`)

    void syncDriveApi(
      () => {
        const current =
          allDocsRef.current.find((doc) => doc.id === liveDoc.id) ?? liveDoc
        return {
          action: 'rename_document',
          slug: current.slug,
          folderPath: folderDiskPath(foldersRef.current, current.folderId),
          title: cleanTitle,
          description: nextDescription,
          nextSlug,
        }
      },
      {
        onError: async (message) => {
          const hadHeld =
            (heldDocEditsRef.current.get(liveDoc.id)?.length ?? 0) > 0
          heldDocEditsRef.current.delete(liveDoc.id)
          const reloaded = await reloadWorkspaceFromServer({
            ignorePendingRenameDocIds: new Set([liveDoc.id]),
          })
          const heldDuringReload =
            (heldDocEditsRef.current.get(liveDoc.id)?.length ?? 0) > 0
          heldDocEditsRef.current.delete(liveDoc.id)
          setDocRenamePending(liveDoc.id, false)
          if (allDocsRef.current.some((doc) => doc.id === liveDoc.id)) {
            if (reloaded) {
              if (activeTabRef.current === liveDoc.id) {
                shownSourceRef.current = null
              }
              markDocSavedIfSettled(liveDoc.id)
            } else {
              const stillWriting = !docWriteSettled(liveDoc.id)
              sourceRef.current.set(liveDoc.id, confirmedSnapshot.source)
              if (activeTabRef.current === liveDoc.id) {
                shownSourceRef.current = null
              }
              patchFile(liveDoc.id, (doc) => ({
                ...doc,
                source: confirmedSnapshot.source,
                nodeCount: confirmedSnapshot.nodeCount,
                byteSize: confirmedSnapshot.byteSize,
                version: confirmedSnapshot.version,
                checkpoints: confirmedSnapshot.checkpoints,
                intentHistory: confirmedSnapshot.intentHistory,
                updatedAt: confirmedSnapshot.updatedAt,
                lastEditedBy: confirmedSnapshot.lastEditedBy,
                syncState: stillWriting ? 'saving' : 'saved',
              }))
            }
          }
          if (hadHeld || heldDuringReload) {
            setAgentStatus(
              `Rename failed (${message}); pending edits were discarded.`,
            )
          }
        },
        onSuccess: (res) => {
          setDocRenamePending(liveDoc.id, false)
          const held = heldDocEditsRef.current.get(liveDoc.id) ?? []
          heldDocEditsRef.current.delete(liveDoc.id)
          if (typeof res.slug !== 'string') return
          const latestDoc = allDocsRef.current.find(
            (doc) => doc.id === liveDoc.id,
          )
          if (!latestDoc) return

          const confirmedDoc = applyServerRenameDocumentReply({
            currentDoc: {
              ...latestDoc,
              source: confirmedSnapshot.source,
              version: confirmedSnapshot.version,
              checkpoints: confirmedSnapshot.checkpoints,
              intentHistory: confirmedSnapshot.intentHistory,
            },
            serverReply: {
              slug: res.slug,
              fileName: res.fileName,
              title: res.title,
              description: res.description,
              source: res.source,
              updatedAt: res.updatedAt,
            },
            fallbackTitle: cleanTitle,
            fallbackDescription: nextDescription,
            folders: foldersRef.current,
            countNodes: countMarbleNodes,
            byteSize: byteSizeOf,
          })

          if (held.length === 0) {
            sourceRef.current.set(liveDoc.id, confirmedDoc.source)
            if (activeTabRef.current === liveDoc.id) {
              shownSourceRef.current = confirmedDoc.source
            }
            patchFile(liveDoc.id, () => confirmedDoc)
            setAgentStatus(`Renamed to "${confirmedDoc.title}"`)
            return
          }

          const replayed = replayHeldDocEdits(
            confirmedDoc.source,
            confirmedDoc.title,
            held,
            applyMarbleOpsClient,
            updateMarbleSourceTitle,
          )
          const heldCheckpoints = held
            .map((edit) => edit.checkpoint)
            .filter((cp): cp is MarbleCheckpoint => Boolean(cp))
            .reverse()
          const lastHeld = held.at(-1)
          const finalDoc: MarbleDocumentFile = {
            ...confirmedDoc,
            source: replayed.source,
            nodeCount: countMarbleNodes(replayed.source),
            byteSize: byteSizeOf(replayed.source),
            version: confirmedDoc.version + held.length,
            syncState: 'saving',
            updatedAt: lastHeld?.updatedAt ?? confirmedDoc.updatedAt,
            lastEditedBy: lastHeld?.lastEditedBy ?? confirmedDoc.lastEditedBy,
            checkpoints: [
              ...heldCheckpoints,
              ...confirmedDoc.checkpoints,
            ].slice(0, 40),
            intentHistory:
              lastHeld?.intentHistory ?? confirmedDoc.intentHistory,
          }
          sourceRef.current.set(liveDoc.id, finalDoc.source)
          if (activeTabRef.current === liveDoc.id) {
            shownSourceRef.current = finalDoc.source
          }
          patchFile(liveDoc.id, () => finalDoc)
          setAgentStatus(`Renamed to "${finalDoc.title}"`)
          persist(
            liveDoc.id,
            confirmedDoc.slug,
            confirmedDoc.source,
            replayed.ops,
            finalDoc.source,
            finalDoc,
          )
        },
      },
    )
  }

  ctx.navigateToFolder = function navigateToFolder(folderId: string | null) {
    const {
      foldersRef,
      isRouted,
      navigateWithGlobalSearch,
      setLocalCurrentFolderId,
      visit,
    } = ctx

    setLocalCurrentFolderId(folderId)
    if (isRouted) {
      navigateWithGlobalSearch(folderIdHref(folderId, foldersRef.current))
      return
    }
    visit('home', 'drive')
  }

  ctx.renameFolderById = function renameFolderById(
    folderId: string,
    name: string,
    color: DriveFolderColor,
    callbacks?: {
      onSuccess?: (result: { resolvedFolderId: string; name: string }) => void
      onError?: (message: string) => void
    },
  ): boolean {
    const {
      allDocsRef,
      currentFolderId,
      foldersRef,
      isRouted,
      navigateWithGlobalSearch,
      pendingFolderIdsRef,
      setAgentStatus,
      setDocs,
      setFolders,
      setFoldersPending,
      setLocalCurrentFolderId,
      syncDriveApi,
      syncWithServer,
    } = ctx

    const target = foldersRef.current.find((f) => f.id === folderId)
    if (!target) {
      callbacks?.onError?.('Folder not found.')
      return false
    }
    if (pendingFolderIdsRef.current.has(folderId)) {
      setAgentStatus('Wait for folder update to finish.')
      return false
    }
    const now = new Date().toISOString()

    if (!syncWithServer) {
      const reconciled = reconcileFolderRename(
        foldersRef.current,
        allDocsRef.current,
        {
          folderId,
          name,
          color,
          updatedAt: now,
        },
      )
      foldersRef.current = reconciled.folders
      setFolders(reconciled.folders)
      allDocsRef.current = reconciled.docs
      setDocs(reconciled.docs)
      setAgentStatus(`Renamed folder to "${name}"`)
      callbacks?.onSuccess?.({
        resolvedFolderId: reconciled.resolvedFolderId,
        name,
      })
      return true
    }

    setFoldersPending([folderId], true)
    setAgentStatus(`Renaming folder "${target.name}"…`)
    void syncDriveApi(
      () => {
        const oldPath = folderDiskPath(foldersRef.current, folderId)
        if (!oldPath) {
          setFoldersPending([folderId], false)
          callbacks?.onError?.('Folder no longer exists.')
          return null
        }
        return {
          action: 'rename_folder',
          oldPath,
          newName: name,
          color,
          updatedAt: now,
        }
      },
      {
        reloadOnError: true,
        onError: (message) => {
          setFoldersPending([folderId], false)
          callbacks?.onError?.(message)
        },
        onSuccess: (res) => {
          setFoldersPending([folderId], false)
          const serverFolder = res.folder as DriveFolder | undefined
          const reconciled = reconcileFolderRename(
            foldersRef.current,
            allDocsRef.current,
            {
              folderId,
              nextFolderId: serverFolder?.id,
              name: serverFolder?.name ?? name,
              color: serverFolder?.color ?? color,
              updatedAt: serverFolder?.updatedAt ?? now,
            },
          )
          foldersRef.current = reconciled.folders
          setFolders(reconciled.folders)
          allDocsRef.current = reconciled.docs
          setDocs(reconciled.docs)
          if (
            reconciled.resolvedFolderId !== folderId &&
            currentFolderId === folderId
          ) {
            setLocalCurrentFolderId(reconciled.resolvedFolderId)
            if (isRouted) {
              navigateWithGlobalSearch(
                folderIdHref(reconciled.resolvedFolderId, reconciled.folders),
                undefined,
                { replace: true },
              )
            }
          }
          const confirmedName = serverFolder?.name ?? name
          setAgentStatus(`Renamed folder to "${confirmedName}"`)
          callbacks?.onSuccess?.({
            resolvedFolderId: reconciled.resolvedFolderId,
            name: confirmedName,
          })
        },
      },
    )
    return true
  }

  ctx.submitFolderModal = function submitFolderModal(
    name: string,
    color: DriveFolderColor,
  ) {
    const {
      folderModal,
      foldersRef,
      renameFolderById,
      setAgentStatus,
      setFolderModal,
      setFolders,
      syncDriveApi,
      syncWithServer,
    } = ctx

    if (!folderModal) return
    const now = new Date().toISOString()
    if (folderModal.mode === 'create') {
      const parentId = folderModal.parentId
      setFolderModal(null)
      if (!syncWithServer) {
        const created: DriveFolder = {
          id: mintClientFolderId(foldersRef.current, undefined, shortSha),
          name,
          parentId,
          color,
          isTemplatesFolder:
            parentId === null && name === TEMPLATES_FOLDER_NAME,
          createdAt: now,
          updatedAt: now,
        }
        foldersRef.current = [...foldersRef.current, created]
        setFolders(foldersRef.current)
        return
      }
      setAgentStatus(`Creating folder "${name}"…`)
      void syncDriveApi(
        () => ({
          action: 'create_folder',
          name,
          parentPath: folderDiskPath(foldersRef.current, parentId),
          color,
          createdAt: now,
          updatedAt: now,
        }),
        {
          reloadOnError: true,
          onSuccess: (res) => {
            const serverFolder = res.folder as DriveFolder | undefined
            if (!serverFolder) return
            const normalized: DriveFolder = {
              ...serverFolder,
              isTemplatesFolder:
                serverFolder.parentId === null &&
                serverFolder.name === TEMPLATES_FOLDER_NAME,
            }
            const nextFolders = foldersRef.current.some(
              (f) => f.id === normalized.id,
            )
              ? foldersRef.current.map((f) =>
                  f.id === normalized.id ? normalized : f,
                )
              : [...foldersRef.current, normalized]
            foldersRef.current = nextFolders
            setFolders(nextFolders)
            setAgentStatus(`Created folder "${normalized.name}"`)
          },
        },
      )
      return
    }
    const targetFolderId = folderModal.folder.id
    setFolderModal(null)
    renameFolderById(targetFolderId, name, color)
  }

  ctx.deleteFolder = function deleteFolder(
    folder: DriveFolder,
    callbacks?: {
      onSuccess?: () => void
      onError?: (message: string) => void
    },
  ): boolean {
    const {
      allDocsRef,
      currentFolderId,
      foldersRef,
      isRouted,
      navigateWithGlobalSearch,
      pendingFolderIdsRef,
      reloadWorkspaceFromServer,
      setAgentStatus,
      setDocs,
      setFolders,
      setFoldersPending,
      setLocalCurrentFolderId,
      syncDriveApi,
      syncWithServer,
    } = ctx

    const removed = getDescendantFolderIds(foldersRef.current, folder.id)
    for (const id of removed) {
      if (pendingFolderIdsRef.current.has(id)) {
        setAgentStatus('Wait for folder update to finish.')
        return false
      }
    }

    const applyLocalDelete = () => {
      const parentName = folder.parentId
        ? (foldersRef.current.find((f) => f.id === folder.parentId)?.name ??
          'My Drive')
        : 'My Drive'
      const nextFolders = foldersRef.current.filter(
        (item) => !removed.has(item.id),
      )
      const nextTemplateIds = getTemplateFolderIds(nextFolders)
      foldersRef.current = nextFolders
      setFolders(nextFolders)
      const nextDocs = allDocsRef.current.map((doc) =>
        doc.folderId && removed.has(doc.folderId)
          ? {
              ...doc,
              folderId: folder.parentId,
              folder: parentName,
              isTemplate: folder.parentId
                ? nextTemplateIds.has(folder.parentId)
                : false,
            }
          : doc,
      )
      allDocsRef.current = nextDocs
      setDocs(nextDocs)
      if (currentFolderId && removed.has(currentFolderId)) {
        setLocalCurrentFolderId(folder.parentId)
        if (isRouted) {
          navigateWithGlobalSearch(
            folderIdHref(folder.parentId, nextFolders),
            undefined,
            { replace: true },
          )
        }
      }
    }

    if (!syncWithServer) {
      applyLocalDelete()
      callbacks?.onSuccess?.()
      return true
    }

    setFoldersPending(removed, true)
    setAgentStatus(`Deleting folder "${folder.name}"…`)
    void syncDriveApi(
      () => {
        const folderPath = folderDiskPath(foldersRef.current, folder.id)
        if (!folderPath) {
          setFoldersPending(removed, false)
          callbacks?.onError?.('Folder no longer exists.')
          return null
        }
        return { action: 'delete_folder', folderPath }
      },
      {
        reloadOnError: true,
        onError: (message) => {
          setFoldersPending(removed, false)
          callbacks?.onError?.(message)
        },
        onSuccess: async (result) => {
          setFoldersPending(removed, false)
          applyLocalDelete()
          const moved = result.movedFiles
          if (
            Array.isArray(moved) &&
            moved.some((item) => {
              const rec = item as { from?: string; to?: string }
              return rec.from?.split('/').pop() !== rec.to?.split('/').pop()
            })
          ) {
            await reloadWorkspaceFromServer()
          }
          setAgentStatus(`Deleted folder "${folder.name}"`)
          callbacks?.onSuccess?.()
        },
      },
    )
    return true
  }

  ctx.moveDocumentToFolder = function moveDocumentToFolder(
    docId: string,
    targetFolderId: string | null,
    callbacks?: {
      onSuccess?: (result: {
        folderId: string | null
        folderName: string
      }) => void
      onError?: (message: string) => void
    },
  ): boolean {
    const {
      allDocsRef,
      docWriteSettled,
      foldersRef,
      isFolderOrAncestorPending,
      markDocSavedIfSettled,
      patchFile,
      refuseDocLifecycle,
      setAgentStatus,
      setDocMovePending,
      setMoveDocId,
      sourceRef,
      syncDriveApi,
      syncWithServer,
    } = ctx

    if (refuseDocLifecycle(docId, 'move', 'moving this file')) {
      setMoveDocId(null)
      return false
    }
    const targetDoc = allDocsRef.current.find((doc) => doc.id === docId)
    if (!targetDoc) {
      setMoveDocId(null)
      callbacks?.onError?.('Document not found.')
      return false
    }
    if (
      isFolderOrAncestorPending(targetDoc.folderId) ||
      isFolderOrAncestorPending(targetFolderId)
    ) {
      setAgentStatus('Wait for folder update to finish.')
      setMoveDocId(null)
      return false
    }
    setMoveDocId(null)

    const applyLocalMove = (
      resolvedToFolderId: string | null,
      updatedAt: string,
    ): { folderId: string | null; folderName: string } => {
      const resolvedFolder = resolvedToFolderId
        ? foldersRef.current.find((f) => f.id === resolvedToFolderId)
        : null
      const resolvedFolderId = resolvedFolder ? resolvedFolder.id : null
      const resolvedFolderName = resolvedFolder
        ? resolvedFolder.name
        : 'My Drive'
      const nextTemplateIds = getTemplateFolderIds(foldersRef.current)
      const nextIsTemplate = resolvedFolderId
        ? nextTemplateIds.has(resolvedFolderId)
        : false
      patchFile(docId, (doc) => ({
        ...doc,
        folderId: resolvedFolderId,
        folder: resolvedFolderName,
        isTemplate: nextIsTemplate,
        updatedAt,
        syncState:
          doc.syncState === 'saving' && docWriteSettled(doc.id)
            ? 'saved'
            : doc.syncState,
      }))
      return { folderId: resolvedFolderId, folderName: resolvedFolderName }
    }

    const now = new Date().toISOString()
    if (!syncWithServer) {
      const applied = applyLocalMove(targetFolderId, now)
      callbacks?.onSuccess?.(applied)
      return true
    }

    const initialTargetFolder = targetFolderId
      ? foldersRef.current.find((f) => f.id === targetFolderId)
      : null
    const initialFolderName = initialTargetFolder
      ? initialTargetFolder.name
      : 'My Drive'
    setDocMovePending(docId, true)
    patchFile(docId, (doc) => ({ ...doc, syncState: 'saving' }))
    setAgentStatus(`Moving "${targetDoc.title}" to ${initialFolderName}…`)

    void syncDriveApi(
      () => {
        const liveDoc = allDocsRef.current.find((d) => d.id === docId)
        if (!liveDoc) {
          setDocMovePending(docId, false)
          callbacks?.onError?.('Document no longer exists.')
          return null
        }
        const liveTargetFolder = targetFolderId
          ? foldersRef.current.find((f) => f.id === targetFolderId)
          : null
        if (targetFolderId !== null && !liveTargetFolder) {
          setDocMovePending(docId, false)
          markDocSavedIfSettled(docId)
          callbacks?.onError?.('Destination folder no longer exists.')
          return null
        }
        const liveToFolderId = liveTargetFolder ? liveTargetFolder.id : null
        const liveToFolderName = liveTargetFolder
          ? liveTargetFolder.name
          : 'My Drive'
        const liveIsTemplate = liveToFolderId
          ? getTemplateFolderIds(foldersRef.current).has(liveToFolderId)
          : false
        const capturedSource =
          sourceRef.current.get(liveDoc.id) ?? liveDoc.source
        const nextDoc: MarbleDocumentFile = {
          ...liveDoc,
          folderId: liveToFolderId,
          folder: liveToFolderName,
          isTemplate: liveIsTemplate,
          updatedAt: now,
        }
        return {
          action: 'move_document',
          slug: liveDoc.slug,
          fromFolderPath: folderDiskPath(
            foldersRef.current,
            liveDoc.folderId ?? null,
          ),
          toFolderPath: folderDiskPath(foldersRef.current, liveToFolderId),
          source: capturedSource,
          meta: serializeDocMeta(nextDoc),
        }
      },
      {
        reloadOnError: true,
        onError: (message) => {
          setDocMovePending(docId, false)
          markDocSavedIfSettled(docId)
          callbacks?.onError?.(message)
        },
        onSuccess: () => {
          setDocMovePending(docId, false)
          const applied = applyLocalMove(targetFolderId, now)
          setAgentStatus(`Moved "${targetDoc.title}" to ${applied.folderName}`)
          callbacks?.onSuccess?.(applied)
        },
      },
    )
    return true
  }

  ctx.toggleFlag = function toggleFlag(id: string, flag: 'starred' | 'pinned') {
    const {
      allDocsRef,
      foldersRef,
      patchFile,
      refuseDocLifecycle,
      syncDriveApi,
    } = ctx

    if (refuseDocLifecycle(id, 'meta', 'modifying this file')) return
    const targetDoc = allDocsRef.current.find((doc) => doc.id === id)
    patchFile(id, (doc) => ({ ...doc, [flag]: !doc[flag] }))
    if (targetDoc) {
      const nextDoc = { ...targetDoc, [flag]: !targetDoc[flag] }
      const capturedMeta = serializeDocMeta(nextDoc)
      void syncDriveApi(() => {
        const live = allDocsRef.current.find((d) => d.id === id) ?? targetDoc
        return {
          action: 'update_document_meta',
          slug: live.slug,
          folderPath: folderDiskPath(foldersRef.current, live.folderId),
          meta: { ...capturedMeta, slug: live.slug },
        }
      })
    }
  }
}
