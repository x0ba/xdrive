import { getDescendantFolderIds } from '#/components/design-system'
import {
  applyServerRenameDocumentReply,
  applyServerRestoreDocumentReply,
  applyServerSaveAsTemplateReply,
  applyServerTrashDocumentReply,
  deriveDocIsTemplate,
  emptyTrashDocIds,
  emptyTrashRowsToRemove,
  ensureClientTemplatesFolder,
  getTemplateFolderIds,
  mintClientFolderId,
  reconcileFolderRename,
  replayHeldDocEdits,
  restoreLandedOnDisk,
  templateSourceErrorSyncState,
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
import {
  folderDiskPath,
  serializeDocMeta,
  shortSha,
  uniqueSlugForDocs,
  YOU,
} from '../workspace-model'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindFileOrganization(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.saveDocumentAsTemplate = function saveDocumentAsTemplate(
    sourceDoc: MarbleDocumentFile,
    input: { title: string; description: string },
  ) {
    const cleanTitle = input.title.trim()
    if (!cleanTitle) return
    const liveSourceDoc =
      deps.allDocsRef.current.find((doc) => doc.id === sourceDoc.id) ??
      sourceDoc
    if (
      api.refuseDocLifecycle(
        liveSourceDoc.id,
        'save_as_template',
        'saving as a template',
      )
    ) {
      return
    }
    const cleanDescription = input.description.trim()
    const liveSource =
      deps.sourceRef.current.get(liveSourceDoc.id) ?? liveSourceDoc.source
    const tags =
      liveSourceDoc.tags.length > 0
        ? [...liveSourceDoc.tags]
        : [liveSourceDoc.category]
    deps.setSaveTemplateTarget(null)

    if (!deps.syncWithServer) {
      const now = new Date().toISOString()
      const ensured = ensureClientTemplatesFolder(
        deps.foldersRef.current,
        now,
        shortSha,
      )
      if (ensured.created) {
        deps.foldersRef.current = ensured.folders
        deps.setFolders(ensured.folders)
      }
      const nextSource = updateMarbleSourceTitle(liveSource, cleanTitle)
      const nextSlug = uniqueSlugForDocs(
        cleanTitle,
        deps.allDocsRef.current,
        undefined,
        'template',
      )
      const tplDoc: MarbleDocumentFile = {
        ...liveSourceDoc,
        id: `tpl-${shortSha()}`,
        slug: nextSlug,
        fileName: `${nextSlug}.mrbl`,
        title: cleanTitle,
        description: cleanDescription,
        isTemplate: true,
        isEvergreen: false,
        source: nextSource,
        nodeCount: countMarbleNodes(nextSource),
        byteSize: byteSizeOf(nextSource),
        version: 1,
        syncState: 'saved',
        createdAt: now,
        updatedAt: now,
        createdBy: YOU,
        lastEditedBy: YOU,
        starred: false,
        pinned: false,
        tags,
        folder: ensured.folder.name,
        folderId: ensured.folder.id,
        trashedAt: null,
        share: {
          isPublicLinkEnabled: false,
          publicLinkUrl: `https://xdrive.app/d/${nextSlug}`,
          publicPermission: 'view_only',
          allowDuplication: true,
          sharedAiDailyLimit: 40,
          sharedAiUsedToday: 0,
          collaborators: [],
        },
        checkpoints: [],
        intentHistory: [],
      }
      deps.sourceRef.current.set(tplDoc.id, tplDoc.source)
      deps.allDocsRef.current = [tplDoc, ...deps.allDocsRef.current]
      deps.setDocs((prev) => [tplDoc, ...prev])
      deps.setAgentStatus(`Saved "${tplDoc.title}" to ${TEMPLATES_FOLDER_NAME}`)
      return
    }

    const tplId = `tpl-${shortSha()}`
    const sourceAtTemplateSave = liveSource
    api.setDocSaveAsTemplatePending(liveSourceDoc.id, true)
    api.patchFile(liveSourceDoc.id, (doc) => ({ ...doc, syncState: 'saving' }))
    deps.setAgentStatus(`Saving "${cleanTitle}" to ${TEMPLATES_FOLDER_NAME}…`)
    const settleTemplateSourceIfUnchanged = () => {
      api.setDocSaveAsTemplatePending(liveSourceDoc.id, false)
      const live = deps.allDocsRef.current.find(
        (doc) => doc.id === liveSourceDoc.id,
      )
      const displayed =
        deps.sourceRef.current.get(liveSourceDoc.id) ?? live?.source
      if (displayed === sourceAtTemplateSave) {
        api.markDocSavedIfSettled(liveSourceDoc.id)
      }
    }
    const settleTemplateSourceAfterError = (
      recoveredDocs: readonly MarbleDocumentFile[] | null,
    ) => {
      api.setDocSaveAsTemplatePending(liveSourceDoc.id, false)
      const live = deps.allDocsRef.current.find(
        (doc) => doc.id === liveSourceDoc.id,
      )
      const displayed =
        deps.sourceRef.current.get(liveSourceDoc.id) ?? live?.source
      const recovered = recoveredDocs?.find(
        (doc) => doc.id === liveSourceDoc.id,
      )?.source
      const next = templateSourceErrorSyncState({
        displayedSource: displayed,
        recoveredSource: recovered,
        writeStillPending: !api.docWriteSettled(liveSourceDoc.id),
      })
      if (next === 'saving') return
      api.patchFile(liveSourceDoc.id, (item) =>
        item.syncState === 'saving' ? { ...item, syncState: next } : item,
      )
      deps.setDocs(deps.allDocsRef.current)
    }
    void api.syncDriveApi(
      () => {
        const currentSourceDoc =
          deps.allDocsRef.current.find((doc) => doc.id === liveSourceDoc.id) ??
          liveSourceDoc
        const desiredSlug = uniqueSlugForDocs(
          cleanTitle,
          deps.allDocsRef.current,
          undefined,
          'template',
        )
        return {
          action: 'save_as_template',
          sourceSlug: currentSourceDoc.slug,
          sourceFolderPath: folderDiskPath(
            deps.foldersRef.current,
            currentSourceDoc.folderId,
          ),
          source: liveSource,
          title: cleanTitle,
          description: cleanDescription,
          category: liveSourceDoc.category,
          tags,
          id: tplId,
          slug: desiredSlug,
          createdBy: YOU,
        }
      },
      {
        reloadOnError: true,
        onSuccess: (res) => {
          settleTemplateSourceIfUnchanged()
          const applied = applyServerSaveAsTemplateReply(
            deps.foldersRef.current,
            deps.allDocsRef.current,
            {
              folder: res.folder as DriveFolder | undefined,
              doc: res.doc as MarbleDocumentFile | undefined,
            },
          )
          deps.foldersRef.current = applied.folders
          deps.setFolders(applied.folders)
          deps.allDocsRef.current = applied.docs
          deps.setDocs(applied.docs)
          if (applied.doc) {
            deps.sourceRef.current.set(applied.doc.id, applied.doc.source)
          }
          deps.setAgentStatus(
            `Saved "${applied.doc?.title ?? cleanTitle}" to ${TEMPLATES_FOLDER_NAME}`,
          )
        },
        onError: (_message, recoveredDocs) => {
          settleTemplateSourceAfterError(recoveredDocs ?? null)
        },
      },
    )
  }

  api.renameDocument = function renameDocument(
    targetDoc: MarbleDocumentFile,
    input: { title: string; description: string },
  ) {
    const cleanTitle = input.title.trim()
    if (!cleanTitle) return
    const liveDoc =
      deps.allDocsRef.current.find((doc) => doc.id === targetDoc.id) ??
      targetDoc
    if (api.refuseDocLifecycle(liveDoc.id, 'rename', 'renaming this file')) {
      return
    }
    const nextDescription = input.description.trim()
    const currentSource =
      deps.sourceRef.current.get(liveDoc.id) ?? liveDoc.source
    const isEvergreen =
      Boolean(liveDoc.isEvergreen) ||
      liveDoc.slug === DOCUMENT_DESIGN_SYSTEM_SLUG ||
      liveDoc.slug === DOCUMENT_DONTS_SYSTEM_SLUG
    const nextSlug = isEvergreen
      ? liveDoc.slug
      : uniqueSlugForDocs(
          cleanTitle,
          deps.allDocsRef.current,
          liveDoc.id,
          liveDoc.slug,
        )

    deps.setRenameDocTarget(null)

    if (!deps.syncWithServer) {
      const nextSource = updateMarbleSourceTitle(currentSource, cleanTitle)
      deps.sourceRef.current.set(liveDoc.id, nextSource)
      api.patchFile(liveDoc.id, (doc) => ({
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
      deps.setAgentStatus(`Renamed to "${cleanTitle}"`)
      return
    }

    const confirmedSnapshot: MarbleDocumentFile = {
      ...liveDoc,
      source: currentSource,
      nodeCount: countMarbleNodes(currentSource),
      byteSize: byteSizeOf(currentSource),
    }
    api.setDocRenamePending(liveDoc.id, true)
    api.patchFile(liveDoc.id, (doc) => ({ ...doc, syncState: 'saving' }))
    deps.setAgentStatus(`Renaming "${liveDoc.title}"…`)

    void api.syncDriveApi(
      () => {
        const current =
          deps.allDocsRef.current.find((doc) => doc.id === liveDoc.id) ??
          liveDoc
        return {
          action: 'rename_document',
          slug: current.slug,
          folderPath: folderDiskPath(deps.foldersRef.current, current.folderId),
          title: cleanTitle,
          description: nextDescription,
          nextSlug,
        }
      },
      {
        onError: async (message) => {
          const hadHeld =
            (deps.heldDocEditsRef.current.get(liveDoc.id)?.length ?? 0) > 0
          deps.heldDocEditsRef.current.delete(liveDoc.id)
          const reloaded = await api.reloadWorkspaceFromServer({
            ignorePendingRenameDocIds: new Set([liveDoc.id]),
          })
          const heldDuringReload =
            (deps.heldDocEditsRef.current.get(liveDoc.id)?.length ?? 0) > 0
          deps.heldDocEditsRef.current.delete(liveDoc.id)
          api.setDocRenamePending(liveDoc.id, false)
          if (deps.allDocsRef.current.some((doc) => doc.id === liveDoc.id)) {
            if (reloaded) {
              if (deps.activeTabRef.current === liveDoc.id) {
                deps.shownSourceRef.current = null
              }
              api.markDocSavedIfSettled(liveDoc.id)
            } else {
              const stillWriting = !api.docWriteSettled(liveDoc.id)
              deps.sourceRef.current.set(liveDoc.id, confirmedSnapshot.source)
              if (deps.activeTabRef.current === liveDoc.id) {
                deps.shownSourceRef.current = null
              }
              api.patchFile(liveDoc.id, (doc) => ({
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
            deps.setAgentStatus(
              `Rename failed (${message}); pending edits were discarded.`,
            )
          }
        },
        onSuccess: (res) => {
          api.setDocRenamePending(liveDoc.id, false)
          const held = deps.heldDocEditsRef.current.get(liveDoc.id) ?? []
          deps.heldDocEditsRef.current.delete(liveDoc.id)
          if (typeof res.slug !== 'string') return
          const latestDoc = deps.allDocsRef.current.find(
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
            folders: deps.foldersRef.current,
            countNodes: countMarbleNodes,
            byteSize: byteSizeOf,
          })

          if (held.length === 0) {
            deps.sourceRef.current.set(liveDoc.id, confirmedDoc.source)
            if (deps.activeTabRef.current === liveDoc.id) {
              deps.shownSourceRef.current = confirmedDoc.source
            }
            api.patchFile(liveDoc.id, () => confirmedDoc)
            deps.setAgentStatus(`Renamed to "${confirmedDoc.title}"`)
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
          deps.sourceRef.current.set(liveDoc.id, finalDoc.source)
          if (deps.activeTabRef.current === liveDoc.id) {
            deps.shownSourceRef.current = finalDoc.source
          }
          api.patchFile(liveDoc.id, () => finalDoc)
          deps.setAgentStatus(`Renamed to "${finalDoc.title}"`)
          api.persist(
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

  api.navigateToFolder = function navigateToFolder(folderId: string | null) {
    deps.setLocalCurrentFolderId(folderId)
    if (deps.isRouted) {
      api.navigateWithGlobalSearch(
        folderIdHref(folderId, deps.foldersRef.current),
      )
      return
    }
    api.visit('home', 'drive')
  }

  api.renameFolderById = function renameFolderById(
    folderId: string,
    name: string,
    color: DriveFolderColor,
    callbacks?: {
      onSuccess?: (result: { resolvedFolderId: string; name: string }) => void
      onError?: (message: string) => void
    },
  ): boolean {
    const target = deps.foldersRef.current.find((f) => f.id === folderId)
    if (!target) {
      callbacks?.onError?.('Folder not found.')
      return false
    }
    if (deps.pendingFolderIdsRef.current.has(folderId)) {
      deps.setAgentStatus('Wait for folder update to finish.')
      return false
    }
    const now = new Date().toISOString()

    if (!deps.syncWithServer) {
      const reconciled = reconcileFolderRename(
        deps.foldersRef.current,
        deps.allDocsRef.current,
        {
          folderId,
          name,
          color,
          updatedAt: now,
        },
      )
      deps.foldersRef.current = reconciled.folders
      deps.setFolders(reconciled.folders)
      deps.allDocsRef.current = reconciled.docs
      deps.setDocs(reconciled.docs)
      deps.setAgentStatus(`Renamed folder to "${name}"`)
      callbacks?.onSuccess?.({
        resolvedFolderId: reconciled.resolvedFolderId,
        name,
      })
      return true
    }

    api.setFoldersPending([folderId], true)
    deps.setAgentStatus(`Renaming folder "${target.name}"…`)
    void api.syncDriveApi(
      () => {
        const oldPath = folderDiskPath(deps.foldersRef.current, folderId)
        if (!oldPath) {
          api.setFoldersPending([folderId], false)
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
          api.setFoldersPending([folderId], false)
          callbacks?.onError?.(message)
        },
        onSuccess: (res) => {
          api.setFoldersPending([folderId], false)
          const serverFolder = res.folder as DriveFolder | undefined
          const reconciled = reconcileFolderRename(
            deps.foldersRef.current,
            deps.allDocsRef.current,
            {
              folderId,
              nextFolderId: serverFolder?.id,
              name: serverFolder?.name ?? name,
              color: serverFolder?.color ?? color,
              updatedAt: serverFolder?.updatedAt ?? now,
            },
          )
          deps.foldersRef.current = reconciled.folders
          deps.setFolders(reconciled.folders)
          deps.allDocsRef.current = reconciled.docs
          deps.setDocs(reconciled.docs)
          if (
            reconciled.resolvedFolderId !== folderId &&
            deps.currentFolderId === folderId
          ) {
            deps.setLocalCurrentFolderId(reconciled.resolvedFolderId)
            if (deps.isRouted) {
              api.navigateWithGlobalSearch(
                folderIdHref(reconciled.resolvedFolderId, reconciled.folders),
                undefined,
                { replace: true },
              )
            }
          }
          const confirmedName = serverFolder?.name ?? name
          deps.setAgentStatus(`Renamed folder to "${confirmedName}"`)
          callbacks?.onSuccess?.({
            resolvedFolderId: reconciled.resolvedFolderId,
            name: confirmedName,
          })
        },
      },
    )
    return true
  }

  api.submitFolderModal = function submitFolderModal(
    name: string,
    color: DriveFolderColor,
  ) {
    if (!deps.folderModal) return
    const now = new Date().toISOString()
    if (deps.folderModal.mode === 'create') {
      const parentId = deps.folderModal.parentId
      deps.setFolderModal(null)
      if (!deps.syncWithServer) {
        const created: DriveFolder = {
          id: mintClientFolderId(deps.foldersRef.current, undefined, shortSha),
          name,
          parentId,
          color,
          isTemplatesFolder:
            parentId === null && name === TEMPLATES_FOLDER_NAME,
          createdAt: now,
          updatedAt: now,
        }
        deps.foldersRef.current = [...deps.foldersRef.current, created]
        deps.setFolders(deps.foldersRef.current)
        return
      }
      deps.setAgentStatus(`Creating folder "${name}"…`)
      void api.syncDriveApi(
        () => ({
          action: 'create_folder',
          name,
          parentPath: folderDiskPath(deps.foldersRef.current, parentId),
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
            const nextFolders = deps.foldersRef.current.some(
              (f) => f.id === normalized.id,
            )
              ? deps.foldersRef.current.map((f) =>
                  f.id === normalized.id ? normalized : f,
                )
              : [...deps.foldersRef.current, normalized]
            deps.foldersRef.current = nextFolders
            deps.setFolders(nextFolders)
            deps.setAgentStatus(`Created folder "${normalized.name}"`)
          },
        },
      )
      return
    }
    const targetFolderId = deps.folderModal.folder.id
    deps.setFolderModal(null)
    api.renameFolderById(targetFolderId, name, color)
  }

  api.deleteFolder = function deleteFolder(
    folder: DriveFolder,
    callbacks?: {
      onSuccess?: () => void
      onError?: (message: string) => void
    },
  ): boolean {
    const removed = getDescendantFolderIds(deps.foldersRef.current, folder.id)
    for (const id of removed) {
      if (deps.pendingFolderIdsRef.current.has(id)) {
        deps.setAgentStatus('Wait for folder update to finish.')
        return false
      }
    }

    const applyLocalDelete = () => {
      const parentName = folder.parentId
        ? (deps.foldersRef.current.find((f) => f.id === folder.parentId)
            ?.name ?? 'My Drive')
        : 'My Drive'
      const nextFolders = deps.foldersRef.current.filter(
        (item) => !removed.has(item.id),
      )
      const nextTemplateIds = getTemplateFolderIds(nextFolders)
      deps.foldersRef.current = nextFolders
      deps.setFolders(nextFolders)
      const nextDocs = deps.allDocsRef.current.map((doc) =>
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
      deps.allDocsRef.current = nextDocs
      deps.setDocs(nextDocs)
      if (deps.currentFolderId && removed.has(deps.currentFolderId)) {
        deps.setLocalCurrentFolderId(folder.parentId)
        if (deps.isRouted) {
          api.navigateWithGlobalSearch(
            folderIdHref(folder.parentId, nextFolders),
            undefined,
            { replace: true },
          )
        }
      }
    }

    if (!deps.syncWithServer) {
      applyLocalDelete()
      callbacks?.onSuccess?.()
      return true
    }

    api.setFoldersPending(removed, true)
    deps.setAgentStatus(`Deleting folder "${folder.name}"…`)
    void api.syncDriveApi(
      () => {
        const folderPath = folderDiskPath(deps.foldersRef.current, folder.id)
        if (!folderPath) {
          api.setFoldersPending(removed, false)
          callbacks?.onError?.('Folder no longer exists.')
          return null
        }
        return { action: 'delete_folder', folderPath }
      },
      {
        reloadOnError: true,
        onError: (message) => {
          api.setFoldersPending(removed, false)
          callbacks?.onError?.(message)
        },
        onSuccess: async (result) => {
          api.setFoldersPending(removed, false)
          applyLocalDelete()
          const moved = result.movedFiles
          if (
            Array.isArray(moved) &&
            moved.some((item) => {
              const rec = item as { from?: string; to?: string }
              return rec.from?.split('/').pop() !== rec.to?.split('/').pop()
            })
          ) {
            await api.reloadWorkspaceFromServer()
          }
          deps.setAgentStatus(`Deleted folder "${folder.name}"`)
          callbacks?.onSuccess?.()
        },
      },
    )
    return true
  }

  api.moveDocumentToFolder = function moveDocumentToFolder(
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
    if (api.refuseDocLifecycle(docId, 'move', 'moving this file')) {
      deps.setMoveDocId(null)
      return false
    }
    const targetDoc = deps.allDocsRef.current.find((doc) => doc.id === docId)
    if (!targetDoc) {
      deps.setMoveDocId(null)
      callbacks?.onError?.('Document not found.')
      return false
    }
    if (
      api.isFolderOrAncestorPending(targetDoc.folderId) ||
      api.isFolderOrAncestorPending(targetFolderId)
    ) {
      deps.setAgentStatus('Wait for folder update to finish.')
      deps.setMoveDocId(null)
      return false
    }
    deps.setMoveDocId(null)

    const applyLocalMove = (
      resolvedToFolderId: string | null,
      updatedAt: string,
    ): { folderId: string | null; folderName: string } => {
      const resolvedFolder = resolvedToFolderId
        ? deps.foldersRef.current.find((f) => f.id === resolvedToFolderId)
        : null
      const resolvedFolderId = resolvedFolder ? resolvedFolder.id : null
      const resolvedFolderName = resolvedFolder
        ? resolvedFolder.name
        : 'My Drive'
      const nextTemplateIds = getTemplateFolderIds(deps.foldersRef.current)
      const nextIsTemplate = resolvedFolderId
        ? nextTemplateIds.has(resolvedFolderId)
        : false
      api.patchFile(docId, (doc) => ({
        ...doc,
        folderId: resolvedFolderId,
        folder: resolvedFolderName,
        isTemplate: nextIsTemplate,
        updatedAt,
        syncState:
          doc.syncState === 'saving' && api.docWriteSettled(doc.id)
            ? 'saved'
            : doc.syncState,
      }))
      return { folderId: resolvedFolderId, folderName: resolvedFolderName }
    }

    const now = new Date().toISOString()
    if (!deps.syncWithServer) {
      const applied = applyLocalMove(targetFolderId, now)
      callbacks?.onSuccess?.(applied)
      return true
    }

    const initialTargetFolder = targetFolderId
      ? deps.foldersRef.current.find((f) => f.id === targetFolderId)
      : null
    const initialFolderName = initialTargetFolder
      ? initialTargetFolder.name
      : 'My Drive'
    api.setDocMovePending(docId, true)
    api.patchFile(docId, (doc) => ({ ...doc, syncState: 'saving' }))
    deps.setAgentStatus(`Moving "${targetDoc.title}" to ${initialFolderName}…`)

    void api.syncDriveApi(
      () => {
        const liveDoc = deps.allDocsRef.current.find((d) => d.id === docId)
        if (!liveDoc) {
          api.setDocMovePending(docId, false)
          callbacks?.onError?.('Document no longer exists.')
          return null
        }
        const liveTargetFolder = targetFolderId
          ? deps.foldersRef.current.find((f) => f.id === targetFolderId)
          : null
        if (targetFolderId !== null && !liveTargetFolder) {
          api.setDocMovePending(docId, false)
          api.markDocSavedIfSettled(docId)
          callbacks?.onError?.('Destination folder no longer exists.')
          return null
        }
        const liveToFolderId = liveTargetFolder ? liveTargetFolder.id : null
        const liveToFolderName = liveTargetFolder
          ? liveTargetFolder.name
          : 'My Drive'
        const liveIsTemplate = liveToFolderId
          ? getTemplateFolderIds(deps.foldersRef.current).has(liveToFolderId)
          : false
        const capturedSource =
          deps.sourceRef.current.get(liveDoc.id) ?? liveDoc.source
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
            deps.foldersRef.current,
            liveDoc.folderId ?? null,
          ),
          toFolderPath: folderDiskPath(deps.foldersRef.current, liveToFolderId),
          source: capturedSource,
          meta: serializeDocMeta(nextDoc),
        }
      },
      {
        reloadOnError: true,
        onError: (message) => {
          api.setDocMovePending(docId, false)
          api.markDocSavedIfSettled(docId)
          callbacks?.onError?.(message)
        },
        onSuccess: () => {
          api.setDocMovePending(docId, false)
          const applied = applyLocalMove(targetFolderId, now)
          deps.setAgentStatus(
            `Moved "${targetDoc.title}" to ${applied.folderName}`,
          )
          callbacks?.onSuccess?.(applied)
        },
      },
    )
    return true
  }

  api.toggleFlag = function toggleFlag(id: string, flag: 'starred' | 'pinned') {
    if (api.refuseDocLifecycle(id, 'meta', 'modifying this file')) return
    const targetDoc = deps.allDocsRef.current.find((doc) => doc.id === id)
    api.patchFile(id, (doc) => ({ ...doc, [flag]: !doc[flag] }))
    if (targetDoc) {
      const nextDoc = { ...targetDoc, [flag]: !targetDoc[flag] }
      const capturedMeta = serializeDocMeta(nextDoc)
      void api.syncDriveApi(() => {
        const live =
          deps.allDocsRef.current.find((d) => d.id === id) ?? targetDoc
        return {
          action: 'update_document_meta',
          slug: live.slug,
          folderPath: folderDiskPath(deps.foldersRef.current, live.folderId),
          meta: { ...capturedMeta, slug: live.slug },
        }
      })
    }
  }

  api.syncTrashApi = function syncTrashApi(
    bodyOrFactory:
      Record<string, unknown> | (() => Record<string, unknown> | null),
    options?: {
      onSuccess?: (data: Record<string, unknown>) => void | Promise<void>
      onError?: (message: string) => void | Promise<void>
    },
  ) {
    return api.syncDriveApi(bodyOrFactory, {
      reloadOnError: true,
      onSuccess: options?.onSuccess,
      onError: options?.onError,
    })
  }

  api.dismissTrashChrome = function dismissTrashChrome(docId: string) {
    if (deps.openTabIds.includes(docId)) api.closeTab(docId)
    if (deps.livePreview?.docId === docId) deps.setLivePreview(null)
    if (deps.shareId === docId) api.setShareId(null)
    if (deps.moveDocId === docId) deps.setMoveDocId(null)
  }

  api.confirmedTrashSyncState = function confirmedTrashSyncState(
    docId: string,
  ): MarbleDocumentFile['syncState'] {
    return api.docWriteSettled(docId) ? 'saved' : 'saving'
  }

  api.cleanupRemovedDocIds = function cleanupRemovedDocIds(
    removedIds: Set<string>,
  ) {
    if (removedIds.size === 0) return
    for (const id of removedIds) deps.suppressedLocalDocIdsRef.current.add(id)
    deps.setOpenTabIds((prev) => prev.filter((id) => !removedIds.has(id)))
    if (
      deps.activeTabRef.current !== 'home' &&
      removedIds.has(deps.activeTabRef.current)
    ) {
      const remaining = deps.openTabIds.filter((id) => !removedIds.has(id))
      api.visit(remaining[remaining.length - 1] ?? 'home', deps.nav)
    }
    deps.setSelection((prev) => {
      const next = { ...prev }
      for (const id of removedIds) delete next[id]
      return next
    })
    deps.setSketches((prev) => {
      const next = { ...prev }
      for (const id of removedIds) delete next[id]
      return next
    })
    deps.setStrokes((prev) => {
      const next = { ...prev }
      for (const id of removedIds) delete next[id]
      return next
    })
    deps.setModes((prev) => {
      const next = { ...prev }
      for (const id of removedIds) delete next[id]
      return next
    })
    api.updateDocThreads((prev) => {
      const next = { ...prev }
      for (const id of removedIds) delete next[id]
      return next
    })
    for (const id of removedIds) {
      api.queueDocChatDelete(id)
    }
    for (const id of removedIds) {
      deps.sourceRef.current.delete(id)
      deps.whiteboardUncommittedRef.current.delete(id)
    }
    deps.setLivePreview((prev) =>
      prev && removedIds.has(prev.docId) ? null : prev,
    )
    api.setShareId((prev) => (prev && removedIds.has(prev) ? null : prev))
    deps.setMoveDocId((prev) => (prev && removedIds.has(prev) ? null : prev))
    deps.setTrashUndo((prev) =>
      prev && removedIds.has(prev.docId) ? null : prev,
    )
  }

  api.moveDocumentToTrash = function moveDocumentToTrash(docId: string) {
    if (api.refuseDocLifecycle(docId, 'trash', 'trashing this file')) return
    const target = deps.allDocsRef.current.find((doc) => doc.id === docId)
    if (!target || target.trashedAt) return
    const trashedAt = new Date().toISOString()
    if (!deps.syncWithServer) {
      api.patchFile(docId, (doc) => ({ ...doc, trashedAt }))
      api.dismissTrashChrome(docId)
      deps.setTrashUndo({ docId: target.id, title: target.title })
      void api.syncTrashApi(() => {
        const live =
          deps.allDocsRef.current.find((doc) => doc.id === docId) ?? target
        return {
          action: 'trash',
          slug: live.slug,
          folderPath: folderDiskPath(deps.foldersRef.current, live.folderId),
          trashedAt,
          retentionDays: deps.effectiveTrashRetentionDays,
          meta: serializeDocMeta(live),
          checkpoints: live.checkpoints,
          intentHistory: live.intentHistory,
        }
      })
      return
    }
    api.setDocTrashPending(docId, true)
    api.patchFile(docId, (doc) => ({ ...doc, syncState: 'saving' }))
    deps.setTrashUndo({ docId: target.id, title: target.title, pending: true })
    deps.setAgentStatus(`Moving "${target.title}" to Trash…`)
    void api.syncTrashApi(
      () => {
        const live =
          deps.allDocsRef.current.find((doc) => doc.id === docId) ?? target
        return {
          action: 'trash',
          slug: live.slug,
          folderPath: folderDiskPath(deps.foldersRef.current, live.folderId),
          trashedAt,
          retentionDays: deps.effectiveTrashRetentionDays,
          meta: serializeDocMeta({ ...live, trashedAt }),
          checkpoints: live.checkpoints,
          intentHistory: live.intentHistory,
        }
      },
      {
        onSuccess: (res) => {
          api.setDocTrashPending(docId, false)
          const confirmedAt =
            typeof res.trashedAt === 'string' ? res.trashedAt : trashedAt
          const live =
            deps.allDocsRef.current.find((doc) => doc.id === docId) ?? target
          const confirmed = applyServerTrashDocumentReply({
            doc: live,
            trashedAt: confirmedAt,
            syncState: api.confirmedTrashSyncState(docId),
          })
          api.upsertDoc(confirmed)
          if (deps.pendingRestoreDocIdsRef.current.has(docId)) return
          api.dismissTrashChrome(docId)
          deps.setTrashUndo({ docId: confirmed.id, title: confirmed.title })
          deps.setAgentStatus(`Moved "${confirmed.title}" to Trash`)
        },
        onError: () => {
          api.setDocTrashPending(docId, false)
          const live = deps.allDocsRef.current.find((doc) => doc.id === docId)
          if (
            live?.trashedAt &&
            !deps.pendingRestoreDocIdsRef.current.has(docId)
          ) {
            api.dismissTrashChrome(docId)
            deps.setTrashUndo({ docId: live.id, title: live.title })
            deps.setAgentStatus(`Moved "${live.title}" to Trash`)
          } else if (!deps.pendingRestoreDocIdsRef.current.has(docId)) {
            deps.setTrashUndo((prev) => (prev?.docId === docId ? null : prev))
          }
          api.markDocSavedIfSettled(docId)
        },
      },
    )
  }

  api.restoreDocumentFromTrash = function restoreDocumentFromTrash(
    docId: string,
  ) {
    const target = deps.allDocsRef.current.find((doc) => doc.id === docId)
    if (!target) return
    if (api.refuseDocLifecycle(docId, 'restore', 'restoring this file')) return
    const trashPending = deps.pendingTrashDocIdsRef.current.has(docId)
    if (!target.trashedAt && !trashPending) return
    const parentFolder = target.folderId
      ? deps.foldersRef.current.find((folder) => folder.id === target.folderId)
      : null
    const restoredFolderId = parentFolder ? parentFolder.id : null
    const restoredFolderName = parentFolder ? parentFolder.name : 'My Drive'
    if (!deps.syncWithServer) {
      const nextIsTemplate = deriveDocIsTemplate(
        {
          ...target,
          folderId: restoredFolderId,
          folder: restoredFolderName,
        },
        deps.foldersRef.current,
        getTemplateFolderIds(deps.foldersRef.current),
      )
      api.patchFile(docId, (doc) => ({
        ...doc,
        trashedAt: null,
        folderId: restoredFolderId,
        folder: restoredFolderName,
        isTemplate: nextIsTemplate,
      }))
      deps.setTrashUndo((prev) => (prev?.docId === docId ? null : prev))
      deps.setAgentStatus(`Restored "${target.title}" to ${restoredFolderName}`)
      void api.syncTrashApi({
        action: 'restore',
        slug: target.slug,
        targetFolderPath: folderDiskPath(
          deps.foldersRef.current,
          restoredFolderId,
        ),
      })
      return
    }

    const targetFolderPath = folderDiskPath(
      deps.foldersRef.current,
      restoredFolderId,
    )
    api.setDocRestorePending(docId, true)
    api.patchFile(docId, (doc) => ({ ...doc, syncState: 'saving' }))
    deps.setTrashUndo((prev) => (prev?.docId === docId ? null : prev))
    deps.setAgentStatus(`Restoring "${target.title}"…`)
    void api.syncTrashApi(
      {
        action: 'restore',
        slug: target.slug,
        targetFolderPath,
      },
      {
        onSuccess: (res) => {
          api.setDocRestorePending(docId, false)
          if (!restoreLandedOnDisk(res)) {
            api.markDocSavedIfSettled(docId)
            deps.setAgentStatus(`Could not restore "${target.title}".`)
            return
          }
          const live =
            deps.allDocsRef.current.find((doc) => doc.id === docId) ?? target
          const folderPath =
            typeof res.folderPath === 'string'
              ? res.folderPath
              : targetFolderPath
          const restored = applyServerRestoreDocumentReply({
            doc: live,
            folders: deps.foldersRef.current,
            folderPath,
            syncState: api.confirmedTrashSyncState(docId),
          })
          api.upsertDoc(restored)
          deps.setTrashUndo((prev) => (prev?.docId === docId ? null : prev))
          deps.setAgentStatus(
            `Restored "${restored.title}" to ${restored.folder}`,
          )
        },
        onError: () => {
          api.setDocRestorePending(docId, false)
          api.markDocSavedIfSettled(docId)
        },
      },
    )
  }

  api.permanentlyDeleteDocument = function permanentlyDeleteDocument(
    docId: string,
  ) {
    if (api.refuseDocLifecycle(docId, 'delete', 'deleting this file')) {
      deps.setPermanentDeleteTarget(null)
      return
    }
    const target = deps.allDocsRef.current.find((doc) => doc.id === docId)
    if (!target) {
      deps.setPermanentDeleteTarget(null)
      return
    }
    if (!deps.syncWithServer) {
      deps.allDocsRef.current = deps.allDocsRef.current.filter(
        (doc) => doc.id !== docId,
      )
      deps.setDocs((prev) => prev.filter((doc) => doc.id !== docId))
      api.cleanupRemovedDocIds(new Set([docId]))
      deps.setPermanentDeleteTarget(null)
      deps.setAgentStatus(`Permanently deleted "${target.title}"`)
      void api.syncTrashApi({
        action: 'delete',
        slug: target.slug,
        folderPath: folderDiskPath(deps.foldersRef.current, target.folderId),
      })
      return
    }
    if (deps.pendingPermanentDeleteDocIdsRef.current.has(docId)) {
      deps.setPermanentDeleteTarget(null)
      deps.setAgentStatus('Delete already in progress.')
      return
    }

    api.setDocPermanentDeletePending(docId, true)
    api.patchFile(docId, (doc) => ({ ...doc, syncState: 'saving' }))
    deps.setPermanentDeleteTarget(null)
    deps.setAgentStatus(`Deleting "${target.title}"…`)
    void api.syncTrashApi(
      {
        action: 'delete',
        slug: target.slug,
        folderPath: folderDiskPath(deps.foldersRef.current, target.folderId),
      },
      {
        onSuccess: () => {
          api.setDocPermanentDeletePending(docId, false)
          if (!deps.allDocsRef.current.some((doc) => doc.id === docId)) return
          deps.allDocsRef.current = deps.allDocsRef.current.filter(
            (doc) => doc.id !== docId,
          )
          deps.setDocs((prev) => prev.filter((doc) => doc.id !== docId))
          api.cleanupRemovedDocIds(new Set([docId]))
          deps.setAgentStatus(`Permanently deleted "${target.title}"`)
        },
        onError: () => {
          api.setDocPermanentDeletePending(docId, false)
          api.markDocSavedIfSettled(docId)
        },
      },
    )
  }

  api.emptyTrash = function emptyTrash() {
    const decision = emptyTrashDocIds({
      visibleDocIds: deps.trashedDocs.map((doc) => doc.id),
      pending: api.currentLifecyclePending(),
    })
    deps.setPermanentDeleteTarget(null)
    if (decision.blocked) {
      deps.setAgentStatus(
        'Wait for Trash changes to finish before emptying Trash.',
      )
      return
    }
    if (decision.ids.length === 0) return
    const requestedIds = decision.ids
    const releaseEmptyTrashLock = () => {
      for (const id of requestedIds) {
        api.setDocPermanentDeletePending(id, false)
        api.markDocSavedIfSettled(id)
      }
    }
    const removeEmptiedTrashRows = (ids: readonly string[]) => {
      if (ids.length === 0) {
        deps.setAgentStatus('Nothing in Trash was deleted.')
        return
      }
      const removedIds = new Set(ids)
      deps.allDocsRef.current = deps.allDocsRef.current.filter(
        (doc) => !removedIds.has(doc.id),
      )
      deps.setDocs((prev) => prev.filter((doc) => !removedIds.has(doc.id)))
      api.cleanupRemovedDocIds(removedIds)
      const count = ids.length
      deps.setAgentStatus(
        `Permanently deleted ${count} ${count === 1 ? 'file' : 'files'} from Trash`,
      )
    }
    if (!deps.syncWithServer) {
      removeEmptiedTrashRows(
        emptyTrashRowsToRemove({
          syncWithServer: false,
          requestedIds,
        }),
      )
      return
    }
    for (const id of requestedIds) {
      api.setDocPermanentDeletePending(id, true)
      api.patchFile(id, (doc) => ({ ...doc, syncState: 'saving' }))
    }
    deps.setAgentStatus('Emptying Trash…')
    void api.syncTrashApi(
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
          deps.setAgentStatus('Could not empty Trash.')
        },
      },
    )
  }
}
