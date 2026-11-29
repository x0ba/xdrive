import { createBlankDocumentFile } from '#/components/command-palette'
import {
  getDescendantFolderIds,
  getFolderAncestors,
} from '#/components/design-system'
import type { PrimaryNavId } from '#/components/design-system'
import {
  chatEditUndoDecision,
  docLifecycleRefusalMessage,
  mintClientFolderId,
} from '#/components/workspace/template-workspace-helpers'
import { fetchDriveChatThread } from '#/lib/ai/chat-history-client'
import {
  buildDriveSnapshot,
  prepareDriveChatRequest,
  reasoningEffortForModel,
  streamDriveChat,
} from '#/lib/ai/drive-chat-client'
import type {
  DriveChatAction,
  DriveChatMessage,
  DriveContextRef,
} from '#/lib/ai/drive-chat-types'
import {
  applyDocumentContentUpdate,
  applyMarbleOpsClient,
  byteSizeOf,
  countMarbleNodes,
  PREDEFINED_MARBLE_TEMPLATES,
  TEMPLATES_FOLDER_NAME,
} from '#/lib/marble'
import { chatThreadHref, settingsProviderHref } from '#/lib/routing'
import type {
  SearchDriveOptions,
  SearchDriveResponse,
  SearchResultItem,
} from '#/lib/search'
import type {
  AIProviderId,
  DriveFolder,
  MarbleCheckpoint,
  MarbleDocumentFile,
} from '#/lib/types'
import { createBlankChatThread, isMeaningfulChatThread } from './chat-threads'
import { YOU } from './constants'
import type { XDriveWorkspaceContext } from './context'
import { adoptDocument, folderDiskPath, serializeDocMeta } from './documents'
import { messageId, providerFor, shortSha } from './stage'

export function bindDriveChatActions(ctx: XDriveWorkspaceContext) {
  ctx.updateChatMessage = function updateChatMessage(
    threadId: string,
    msgId: string,
    updater: (msg: DriveChatMessage) => DriveChatMessage,
    options?: { persist?: boolean },
  ) {
    const { scheduleChatThreadSave, updateChatThreads } = ctx

    updateChatThreads((prev) =>
      prev.map((item) =>
        item.id !== threadId
          ? item
          : {
              ...item,
              updatedAt: new Date().toISOString(),
              messages: item.messages.map((msg) =>
                msg.id === msgId ? updater(msg) : msg,
              ),
            },
      ),
    )
    if (options?.persist) {
      scheduleChatThreadSave(threadId)
    }
  }

  ctx.updateChatAction = function updateChatAction(
    threadId: string,
    msgId: string,
    actionId: string,
    updater: (action: DriveChatAction) => DriveChatAction,
  ) {
    const { updateChatMessage } = ctx

    updateChatMessage(
      threadId,
      msgId,
      (msg) => ({
        ...msg,
        actions: (msg.actions ?? []).map((act) =>
          act.id === actionId ? updater(act) : act,
        ),
      }),
      { persist: true },
    )
  }

  ctx.executeDriveChatAction = function executeDriveChatAction(
    threadId: string,
    msgId: string,
    action: DriveChatAction,
  ) {
    const {
      activeTabRef,
      allDocsRef,
      chatUndoMapRef,
      cleanupRemovedDocIds,
      currentLifecyclePending,
      deleteFolder,
      foldersRef,
      isFolderOrAncestorPending,
      moveDocumentToFolder,
      moveDocumentToTrash,
      patchFile,
      pendingChatActionIdsRef,
      pendingFolderIdsRef,
      persist,
      renameFolderById,
      restoreDocumentFromTrash,
      setAgentStatus,
      setDocs,
      setFolders,
      shownSourceRef,
      sourceRef,
      syncDriveApi,
      syncTrashApi,
      syncWithServer,
      templateFolderIds,
      updateChatAction,
    } = ctx

    const now = new Date().toISOString()
    try {
      if (action.kind === 'edit_document') {
        const target = allDocsRef.current.find((d) => d.id === action.docId)
        if (!target) {
          throw new Error(`Document "${action.docTitle}" was not found.`)
        }
        const editRefusal = docLifecycleRefusalMessage(
          target.id,
          'edit',
          'editing this file',
          currentLifecyclePending(),
        )
        if (editRefusal) throw new Error(editRefusal)
        const priorSource = sourceRef.current.get(target.id) ?? target.source
        let nextSource = priorSource
        if (action.replacementSource) {
          nextSource = action.replacementSource
        } else if (action.ops.length > 0) {
          nextSource = applyMarbleOpsClient(priorSource, action.ops).source
        }
        sourceRef.current.set(target.id, nextSource)
        if (activeTabRef.current === target.id) {
          shownSourceRef.current = nextSource
        }
        const checkpoint: MarbleCheckpoint = {
          sha: shortSha(),
          label: `Chat · ${action.summary}`,
          timestamp: Date.now(),
          author: 'Drive Chat',
          opsCount: Math.max(action.ops.length, 1),
          source: nextSource,
        }
        patchFile(target.id, (doc) =>
          applyDocumentContentUpdate(doc, {
            source: nextSource,
            updatedAt: now,
            lastEditedBy: { name: 'Drive Chat', initials: 'AI', isAi: true },
            checkpoint,
          }),
        )
        const updatedDoc = allDocsRef.current.find((d) => d.id === target.id)
        persist(
          target.id,
          updatedDoc?.slug ?? target.slug,
          priorSource,
          action.ops,
          nextSource,
          updatedDoc,
        )
        chatUndoMapRef.current.set(action.id, () => {
          const current = allDocsRef.current.find((d) => d.id === target.id)
          if (!current) return
          const undoDecision = chatEditUndoDecision(
            target.id,
            currentLifecyclePending(),
          )
          if (!undoDecision.proceed) {
            setAgentStatus(undoDecision.message)
            return false
          }
          const currentSource =
            sourceRef.current.get(target.id) ?? current.source
          sourceRef.current.set(target.id, priorSource)
          if (activeTabRef.current === target.id) {
            shownSourceRef.current = priorSource
          }
          const undoCheckpoint: MarbleCheckpoint = {
            sha: shortSha(),
            label: `Undo · ${action.summary}`,
            timestamp: Date.now(),
            author: YOU.name,
            opsCount: 1,
            source: priorSource,
          }
          const revertedAt = new Date().toISOString()
          patchFile(target.id, (doc) =>
            applyDocumentContentUpdate(doc, {
              source: priorSource,
              updatedAt: revertedAt,
              lastEditedBy: YOU,
              checkpoint: undoCheckpoint,
            }),
          )
          const revertedDoc = allDocsRef.current.find((d) => d.id === target.id)
          if (revertedDoc) {
            persist(
              revertedDoc.id,
              revertedDoc.slug,
              currentSource,
              [],
              priorSource,
              revertedDoc,
            )
          }
        })
        updateChatAction(threadId, msgId, action.id, (act) => ({
          ...act,
          status: 'applied',
          error: undefined,
        }))
        return
      }

      if (action.kind === 'create_document') {
        const matchedFolder =
          (action.folderId
            ? foldersRef.current.find((f) => f.id === action.folderId)
            : null) ??
          foldersRef.current.find(
            (f) => f.name.toLowerCase() === action.folderName.toLowerCase(),
          ) ??
          null
        const nodeCount = countMarbleNodes(action.source)
        const byteSize = byteSizeOf(action.source)
        const draftDoc: MarbleDocumentFile = {
          id: `doc-${shortSha()}`,
          slug: action.slug,
          fileName: `${action.slug}.mrbl`,
          title: action.title,
          description: action.description,
          category: action.category,
          isTemplate: false,
          source: action.source,
          nodeCount,
          byteSize,
          version: 1,
          syncState: syncWithServer ? 'saving' : 'saved',
          createdAt: now,
          updatedAt: now,
          createdBy: { name: 'Drive Chat', initials: 'AI', isAi: true },
          lastEditedBy: { name: 'Drive Chat', initials: 'AI', isAi: true },
          starred: false,
          pinned: false,
          tags: action.tags,
          folder: matchedFolder ? matchedFolder.name : 'My Drive',
          folderId: matchedFolder ? matchedFolder.id : null,
          share: {
            isPublicLinkEnabled: false,
            publicLinkUrl: `https://xdrive.app/d/${action.slug}`,
            publicPermission: 'view_only',
            allowDuplication: true,
            sharedAiDailyLimit: 40,
            sharedAiUsedToday: 0,
            collaborators: [],
          },
          checkpoints: [
            {
              sha: shortSha(),
              label: 'Created via Drive Chat',
              timestamp: Date.now(),
              author: 'Drive Chat',
              opsCount: nodeCount,
              source: action.source,
            },
          ],
          intentHistory: [],
        }
        const adopted = adoptDocument(draftDoc, allDocsRef.current)
        const created: MarbleDocumentFile = {
          ...adopted,
          isTemplate: matchedFolder
            ? templateFolderIds.has(matchedFolder.id)
            : false,
          folder: matchedFolder ? matchedFolder.name : 'My Drive',
          folderId: matchedFolder ? matchedFolder.id : null,
        }
        allDocsRef.current = [created, ...allDocsRef.current]
        setDocs((prev) => [created, ...prev])
        persist(
          created.id,
          created.slug,
          created.source,
          [],
          created.source,
          created,
        )
        chatUndoMapRef.current.set(action.id, () => {
          allDocsRef.current = allDocsRef.current.filter(
            (d) => d.id !== created.id,
          )
          setDocs((prev) => prev.filter((d) => d.id !== created.id))
          cleanupRemovedDocIds(new Set([created.id]))
          void syncTrashApi({
            action: 'delete',
            slug: created.slug,
            folderPath: folderDiskPath(foldersRef.current, created.folderId),
          })
        })
        updateChatAction(threadId, msgId, action.id, (act) =>
          act.kind === 'create_document'
            ? {
                ...act,
                status: 'applied',
                createdDocId: created.id,
                error: undefined,
              }
            : act,
        )
        return
      }

      if (action.kind === 'rename_document') {
        const target = allDocsRef.current.find((d) => d.id === action.docId)
        if (!target) {
          throw new Error(`Document "${action.docTitle}" was not found.`)
        }
        const renameRefusal = docLifecycleRefusalMessage(
          target.id,
          'meta',
          'renaming this file',
          currentLifecyclePending(),
        )
        if (renameRefusal) throw new Error(renameRefusal)
        const prevTitle = target.title
        const prevDescription = target.description
        const prevTags = target.tags
        patchFile(target.id, (doc) => ({
          ...doc,
          title: action.nextTitle,
          description: action.nextDescription ?? doc.description,
          tags: action.nextTags ?? doc.tags,
          updatedAt: now,
        }))
        const renamedDoc = allDocsRef.current.find((d) => d.id === target.id)
        if (renamedDoc) {
          const capturedMeta = serializeDocMeta(renamedDoc)
          void syncDriveApi(() => {
            const live =
              allDocsRef.current.find((d) => d.id === target.id) ?? renamedDoc
            return {
              action: 'update_document_meta',
              slug: live.slug,
              folderPath: folderDiskPath(foldersRef.current, live.folderId),
              meta: { ...capturedMeta, slug: live.slug },
            }
          })
        }
        chatUndoMapRef.current.set(action.id, () => {
          const revertedAt = new Date().toISOString()
          patchFile(target.id, (doc) => ({
            ...doc,
            title: prevTitle,
            description: prevDescription,
            tags: prevTags,
            updatedAt: revertedAt,
          }))
          const revertedDoc = allDocsRef.current.find((d) => d.id === target.id)
          if (revertedDoc) {
            const capturedUndoMeta = serializeDocMeta(revertedDoc)
            void syncDriveApi(() => {
              const live =
                allDocsRef.current.find((d) => d.id === target.id) ??
                revertedDoc
              return {
                action: 'update_document_meta',
                slug: live.slug,
                folderPath: folderDiskPath(foldersRef.current, live.folderId),
                meta: { ...capturedUndoMeta, slug: live.slug },
              }
            })
          }
        })
        updateChatAction(threadId, msgId, action.id, (act) => ({
          ...act,
          status: 'applied',
          error: undefined,
        }))
        return
      }

      if (action.kind === 'move_document') {
        const target = allDocsRef.current.find((d) => d.id === action.docId)
        if (!target) {
          throw new Error(`Document "${action.docTitle}" was not found.`)
        }
        const moveRefusal = docLifecycleRefusalMessage(
          target.id,
          'move',
          'moving this file',
          currentLifecyclePending(),
        )
        if (moveRefusal) throw new Error(moveRefusal)
        const prevFolderId = target.folderId ?? null
        const resolvedFolder =
          (action.targetFolderId
            ? foldersRef.current.find((f) => f.id === action.targetFolderId)
            : null) ??
          foldersRef.current.find(
            (f) =>
              f.name.toLowerCase() === action.targetFolderName.toLowerCase(),
          ) ??
          null
        const nextFolderId = resolvedFolder ? resolvedFolder.id : null
        if (
          isFolderOrAncestorPending(prevFolderId) ||
          isFolderOrAncestorPending(nextFolderId)
        ) {
          throw new Error('Wait for folder update to finish.')
        }

        pendingChatActionIdsRef.current.add(action.id)
        const started = moveDocumentToFolder(target.id, nextFolderId, {
          onError: (message) => {
            pendingChatActionIdsRef.current.delete(action.id)
            updateChatAction(threadId, msgId, action.id, (act) => ({
              ...act,
              status: 'failed',
              error: message,
            }))
          },
          onSuccess: ({
            folderId: confirmedFolderId,
            folderName: confirmedFolderName,
          }) => {
            pendingChatActionIdsRef.current.delete(action.id)
            chatUndoMapRef.current.set(action.id, () => {
              pendingChatActionIdsRef.current.add(action.id)
              const undoStarted = moveDocumentToFolder(
                target.id,
                prevFolderId,
                {
                  onError: () => {
                    pendingChatActionIdsRef.current.delete(action.id)
                  },
                  onSuccess: () => {
                    pendingChatActionIdsRef.current.delete(action.id)
                    chatUndoMapRef.current.delete(action.id)
                    updateChatAction(threadId, msgId, action.id, (act) => ({
                      ...act,
                      status: 'undone',
                      error: undefined,
                    }))
                  },
                },
              )
              if (!undoStarted) {
                pendingChatActionIdsRef.current.delete(action.id)
                return false
              }
              return 'async'
            })
            updateChatAction(threadId, msgId, action.id, (act) =>
              act.kind === 'move_document'
                ? {
                    ...act,
                    targetFolderId: confirmedFolderId,
                    targetFolderName: confirmedFolderName,
                    status: 'applied',
                    error: undefined,
                  }
                : act,
            )
          },
        })
        if (!started) {
          pendingChatActionIdsRef.current.delete(action.id)
          throw new Error('Could not start file move.')
        }
        return
      }

      if (action.kind === 'update_document_meta') {
        const target = allDocsRef.current.find((d) => d.id === action.docId)
        if (!target) {
          throw new Error(`Document "${action.docTitle}" was not found.`)
        }
        const metaRefusal = docLifecycleRefusalMessage(
          target.id,
          'meta',
          'modifying metadata',
          currentLifecyclePending(),
        )
        if (metaRefusal) throw new Error(metaRefusal)
        const prevStarred = target.starred
        const prevPinned = target.pinned
        const prevTags = target.tags
        const prevDescription = target.description
        patchFile(target.id, (doc) => ({
          ...doc,
          starred: action.starred ?? doc.starred,
          pinned: action.pinned ?? doc.pinned,
          tags: action.tags ?? doc.tags,
          description: action.description ?? doc.description,
          updatedAt: now,
        }))
        const updatedMetaDoc = allDocsRef.current.find(
          (d) => d.id === target.id,
        )
        if (updatedMetaDoc) {
          const capturedMeta = serializeDocMeta(updatedMetaDoc)
          void syncDriveApi(() => {
            const live =
              allDocsRef.current.find((d) => d.id === target.id) ??
              updatedMetaDoc
            return {
              action: 'update_document_meta',
              slug: live.slug,
              folderPath: folderDiskPath(foldersRef.current, live.folderId),
              meta: { ...capturedMeta, slug: live.slug },
            }
          })
        }
        chatUndoMapRef.current.set(action.id, () => {
          const revertedAt = new Date().toISOString()
          patchFile(target.id, (doc) => ({
            ...doc,
            starred: prevStarred,
            pinned: prevPinned,
            tags: prevTags,
            description: prevDescription,
            updatedAt: revertedAt,
          }))
          const revertedDoc = allDocsRef.current.find((d) => d.id === target.id)
          if (revertedDoc) {
            const capturedUndoMeta = serializeDocMeta(revertedDoc)
            void syncDriveApi(() => {
              const live =
                allDocsRef.current.find((d) => d.id === target.id) ??
                revertedDoc
              return {
                action: 'update_document_meta',
                slug: live.slug,
                folderPath: folderDiskPath(foldersRef.current, live.folderId),
                meta: { ...capturedUndoMeta, slug: live.slug },
              }
            })
          }
        })
        updateChatAction(threadId, msgId, action.id, (act) => ({
          ...act,
          status: 'applied',
          error: undefined,
        }))
        return
      }

      if (action.kind === 'trash_document') {
        const trashRefusal = docLifecycleRefusalMessage(
          action.docId,
          'trash',
          'trashing this file',
          currentLifecyclePending(),
        )
        if (trashRefusal) throw new Error(trashRefusal)
        moveDocumentToTrash(action.docId)
        chatUndoMapRef.current.set(action.id, () => {
          restoreDocumentFromTrash(action.docId)
        })
        updateChatAction(threadId, msgId, action.id, (act) => ({
          ...act,
          status: 'applied',
          error: undefined,
        }))
        return
      }

      if (action.kind === 'restore_document') {
        const restoreRefusal = docLifecycleRefusalMessage(
          action.docId,
          'restore',
          'restoring this file',
          currentLifecyclePending(),
        )
        if (restoreRefusal) throw new Error(restoreRefusal)
        restoreDocumentFromTrash(action.docId)
        chatUndoMapRef.current.set(action.id, () => {
          moveDocumentToTrash(action.docId)
        })
        updateChatAction(threadId, msgId, action.id, (act) => ({
          ...act,
          status: 'applied',
          error: undefined,
        }))
        return
      }

      if (action.kind === 'create_folder') {
        const parentId = action.parentId
        if (!syncWithServer) {
          const created: DriveFolder = {
            id: mintClientFolderId(foldersRef.current, undefined, shortSha),
            name: action.name,
            parentId,
            color: action.color,
            isTemplatesFolder:
              parentId === null && action.name === TEMPLATES_FOLDER_NAME,
            createdAt: now,
            updatedAt: now,
          }
          foldersRef.current = [...foldersRef.current, created]
          setFolders(foldersRef.current)
          chatUndoMapRef.current.set(action.id, () => {
            deleteFolder(created)
          })
          updateChatAction(threadId, msgId, action.id, (act) =>
            act.kind === 'create_folder'
              ? {
                  ...act,
                  status: 'applied',
                  createdFolderId: created.id,
                  error: undefined,
                }
              : act,
          )
          return
        }

        pendingChatActionIdsRef.current.add(action.id)
        void syncDriveApi(
          () => ({
            action: 'create_folder',
            name: action.name,
            parentPath: folderDiskPath(foldersRef.current, parentId),
            color: action.color,
            createdAt: now,
            updatedAt: now,
          }),
          {
            reloadOnError: true,
            onError: (message) => {
              pendingChatActionIdsRef.current.delete(action.id)
              updateChatAction(threadId, msgId, action.id, (act) => ({
                ...act,
                status: 'failed',
                error: message,
              }))
            },
            onSuccess: (res) => {
              pendingChatActionIdsRef.current.delete(action.id)
              const serverFolder = res.folder as DriveFolder | undefined
              if (!serverFolder) return
              const created: DriveFolder = {
                ...serverFolder,
                isTemplatesFolder:
                  serverFolder.parentId === null &&
                  serverFolder.name === TEMPLATES_FOLDER_NAME,
              }
              const nextFolders = foldersRef.current.some(
                (f) => f.id === created.id,
              )
                ? foldersRef.current.map((f) =>
                    f.id === created.id ? created : f,
                  )
                : [...foldersRef.current, created]
              foldersRef.current = nextFolders
              setFolders(nextFolders)
              chatUndoMapRef.current.set(action.id, () => {
                pendingChatActionIdsRef.current.add(action.id)
                const undoStarted = deleteFolder(created, {
                  onError: () => {
                    pendingChatActionIdsRef.current.delete(action.id)
                  },
                  onSuccess: () => {
                    pendingChatActionIdsRef.current.delete(action.id)
                    chatUndoMapRef.current.delete(action.id)
                    updateChatAction(threadId, msgId, action.id, (act) => ({
                      ...act,
                      status: 'undone',
                      error: undefined,
                    }))
                  },
                })
                if (!undoStarted) {
                  pendingChatActionIdsRef.current.delete(action.id)
                  return false
                }
                return 'async'
              })
              updateChatAction(threadId, msgId, action.id, (act) =>
                act.kind === 'create_folder'
                  ? {
                      ...act,
                      status: 'applied',
                      createdFolderId: created.id,
                      error: undefined,
                    }
                  : act,
              )
            },
          },
        )
        return
      }

      if (action.kind === 'rename_folder') {
        const target = foldersRef.current.find((f) => f.id === action.folderId)
        if (!target) {
          throw new Error(`Folder "${action.folderName}" was not found.`)
        }
        if (pendingFolderIdsRef.current.has(target.id)) {
          throw new Error('Wait for folder update to finish.')
        }
        const prevName = target.name
        const prevColor = target.color ?? 'default'
        const nextColor = action.nextColor ?? prevColor
        pendingChatActionIdsRef.current.add(action.id)
        const started = renameFolderById(
          target.id,
          action.nextName,
          nextColor,
          {
            onError: (message) => {
              pendingChatActionIdsRef.current.delete(action.id)
              updateChatAction(threadId, msgId, action.id, (act) => ({
                ...act,
                status: 'failed',
                error: message,
              }))
            },
            onSuccess: ({ resolvedFolderId }) => {
              pendingChatActionIdsRef.current.delete(action.id)
              chatUndoMapRef.current.set(action.id, () => {
                pendingChatActionIdsRef.current.add(action.id)
                const undoStarted = renameFolderById(
                  resolvedFolderId,
                  prevName,
                  prevColor,
                  {
                    onError: () => {
                      pendingChatActionIdsRef.current.delete(action.id)
                    },
                    onSuccess: ({ resolvedFolderId: undoneFolderId }) => {
                      pendingChatActionIdsRef.current.delete(action.id)
                      chatUndoMapRef.current.delete(action.id)
                      updateChatAction(threadId, msgId, action.id, (act) =>
                        act.kind === 'rename_folder'
                          ? {
                              ...act,
                              folderId: undoneFolderId,
                              status: 'undone',
                              error: undefined,
                            }
                          : act,
                      )
                    },
                  },
                )
                if (!undoStarted) {
                  pendingChatActionIdsRef.current.delete(action.id)
                  return false
                }
                return 'async'
              })
              updateChatAction(threadId, msgId, action.id, (act) =>
                act.kind === 'rename_folder'
                  ? {
                      ...act,
                      folderId: resolvedFolderId,
                      status: 'applied',
                      error: undefined,
                    }
                  : act,
              )
            },
          },
        )
        if (!started) {
          pendingChatActionIdsRef.current.delete(action.id)
          throw new Error('Wait for folder update to finish.')
        }
        return
      }

      {
        const target = foldersRef.current.find((f) => f.id === action.folderId)
        if (!target) {
          throw new Error(`Folder "${action.folderName}" was not found.`)
        }
        const snapshotFolders = [...foldersRef.current]
        const removedIds = getDescendantFolderIds(snapshotFolders, target.id)
        for (const id of removedIds) {
          if (pendingFolderIdsRef.current.has(id)) {
            throw new Error('Wait for folder update to finish.')
          }
        }
        const deletedFoldersOrdered = snapshotFolders
          .filter((f) => removedIds.has(f.id))
          .sort(
            (a, b) =>
              getFolderAncestors(snapshotFolders, a.id).length -
              getFolderAncestors(snapshotFolders, b.id).length,
          )
        const affectedDocs = allDocsRef.current
          .filter((d) => d.folderId && removedIds.has(d.folderId))
          .map((d) => ({
            id: d.id,
            slug: d.slug,
            folderId: d.folderId ?? null,
            folder: d.folder,
            isTemplate: d.isTemplate,
            doc: d,
          }))
        const parentPath = folderDiskPath(snapshotFolders, target.parentId)
        pendingChatActionIdsRef.current.add(action.id)
        const started = deleteFolder(target, {
          onError: (message) => {
            pendingChatActionIdsRef.current.delete(action.id)
            updateChatAction(threadId, msgId, action.id, (act) => ({
              ...act,
              status: 'failed',
              error: message,
            }))
          },
          onSuccess: () => {
            pendingChatActionIdsRef.current.delete(action.id)
            chatUndoMapRef.current.set(action.id, () => {
              foldersRef.current = snapshotFolders
              setFolders(snapshotFolders)
              const nextDocs = allDocsRef.current.map((d) => {
                const restored = affectedDocs.find((item) => item.id === d.id)
                return restored
                  ? {
                      ...d,
                      folderId: restored.folderId,
                      folder: restored.folder,
                      isTemplate: restored.isTemplate,
                    }
                  : d
              })
              allDocsRef.current = nextDocs
              setDocs(nextDocs)
              for (const folder of deletedFoldersOrdered) {
                void syncDriveApi({
                  action: 'create_folder',
                  id: folder.id,
                  name: folder.name,
                  parentPath: folderDiskPath(snapshotFolders, folder.parentId),
                  color: folder.color,
                  createdAt: folder.createdAt,
                  updatedAt: folder.updatedAt,
                })
              }
              for (const item of affectedDocs) {
                void syncDriveApi({
                  action: 'move_document',
                  slug: item.slug,
                  fromFolderPath: parentPath,
                  toFolderPath: folderDiskPath(snapshotFolders, item.folderId),
                  meta: serializeDocMeta(item.doc),
                })
              }
            })
            updateChatAction(threadId, msgId, action.id, (act) => ({
              ...act,
              status: 'applied',
              error: undefined,
            }))
          },
        })
        if (!started) {
          pendingChatActionIdsRef.current.delete(action.id)
          throw new Error('Wait for folder update to finish.')
        }
      }
    } catch (error) {
      updateChatAction(threadId, msgId, action.id, (act) => ({
        ...act,
        status: 'failed',
        error:
          error instanceof Error ? error.message : 'Failed to apply action.',
      }))
    }
  }

  ctx.handleApplyDriveChatAction = function handleApplyDriveChatAction(
    msgId: string,
    actionId: string,
  ) {
    const {
      activeChatThreadId,
      chatThreads,
      executeDriveChatAction,
      pendingChatActionIdsRef,
    } = ctx

    if (pendingChatActionIdsRef.current.has(actionId)) return
    const chatThread = chatThreads.find((t) => t.id === activeChatThreadId)
    const msg = chatThread?.messages.find((m) => m.id === msgId)
    const action = msg?.actions?.find((a) => a.id === actionId)
    if (!chatThread || !action || action.status !== 'proposed') return
    executeDriveChatAction(chatThread.id, msgId, action)
  }

  ctx.handleApplyAllDriveChatActions = function handleApplyAllDriveChatActions(
    msgId: string,
  ) {
    const {
      activeChatThreadId,
      chatThreads,
      executeDriveChatAction,
      pendingChatActionIdsRef,
    } = ctx

    const chatThread = chatThreads.find((t) => t.id === activeChatThreadId)
    const msg = chatThread?.messages.find((m) => m.id === msgId)
    if (!chatThread || !msg?.actions) return
    for (const action of msg.actions) {
      if (
        action.status === 'proposed' &&
        !pendingChatActionIdsRef.current.has(action.id)
      ) {
        executeDriveChatAction(chatThread.id, msgId, action)
      }
    }
  }

  ctx.handleDiscardDriveChatAction = function handleDiscardDriveChatAction(
    msgId: string,
    actionId: string,
  ) {
    const { activeChatThreadId, pendingChatActionIdsRef, updateChatAction } =
      ctx

    if (pendingChatActionIdsRef.current.has(actionId)) return
    updateChatAction(activeChatThreadId, msgId, actionId, (act) =>
      act.status === 'proposed' ? { ...act, status: 'discarded' } : act,
    )
  }

  ctx.handleDiscardAllDriveChatActions =
    function handleDiscardAllDriveChatActions(msgId: string) {
      const { activeChatThreadId, pendingChatActionIdsRef, updateChatMessage } =
        ctx

      updateChatMessage(
        activeChatThreadId,
        msgId,
        (msg) => ({
          ...msg,
          actions: (msg.actions ?? []).map((act) =>
            act.status === 'proposed' &&
            !pendingChatActionIdsRef.current.has(act.id)
              ? { ...act, status: 'discarded' }
              : act,
          ),
        }),
        { persist: true },
      )
    }

  ctx.handleUndoDriveChatAction = function handleUndoDriveChatAction(
    msgId: string,
    actionId: string,
  ) {
    const {
      activeChatThreadId,
      chatUndoMapRef,
      pendingChatActionIdsRef,
      updateChatAction,
    } = ctx

    if (pendingChatActionIdsRef.current.has(actionId)) return
    const undo = chatUndoMapRef.current.get(actionId)
    if (!undo) return
    const outcome = undo()
    if (outcome === false || outcome === 'async') return
    chatUndoMapRef.current.delete(actionId)
    updateChatAction(activeChatThreadId, msgId, actionId, (act) => ({
      ...act,
      status: 'undone',
    }))
  }

  ctx.handleSelectChatThread = function handleSelectChatThread(
    threadId: string,
  ) {
    const {
      activeChatThreadIdRef,
      chatStreamingThreadId,
      chatSyncQueueRef,
      chatThreadsRef,
      isRouted,
      navigateWithGlobalSearch,
      pendingChatSaveIdsRef,
      setLocalActiveChatThreadId,
      syncWithServer,
      updateChatThreads,
    } = ctx

    activeChatThreadIdRef.current = threadId
    setLocalActiveChatThreadId(threadId)
    if (isRouted) {
      const target = chatThreadsRef.current.find((item) => item.id === threadId)
      const href =
        target && !isMeaningfulChatThread(target)
          ? '/chat'
          : chatThreadHref(threadId)
      navigateWithGlobalSearch(href)
    }
    if (!syncWithServer || chatStreamingThreadId === threadId) return
    void chatSyncQueueRef.current
      .then(() => fetchDriveChatThread(threadId))
      .then((fresh) => {
        if (!fresh || pendingChatSaveIdsRef.current.has(threadId)) return
        updateChatThreads((prev) =>
          prev.map((item) => {
            if (item.id !== fresh.id) return item
            if (item.messages.some((m) => m.isStreaming)) return item
            return Date.parse(fresh.updatedAt) >= Date.parse(item.updatedAt)
              ? fresh
              : item
          }),
        )
      })
  }

  ctx.handleNewChatThread = function handleNewChatThread() {
    const {
      activeChatThreadIdRef,
      chatMode,
      chatReasoningEffort,
      chatThreadsRef,
      isRouted,
      modelId,
      navigateWithGlobalSearch,
      setLocalActiveChatThreadId,
      updateChatThreads,
    } = ctx

    const existingBlank = chatThreadsRef.current.find(
      (item) => !isMeaningfulChatThread(item),
    )
    if (existingBlank) {
      activeChatThreadIdRef.current = existingBlank.id
      setLocalActiveChatThreadId(existingBlank.id)
      if (isRouted) {
        navigateWithGlobalSearch('/chat')
      }
      return
    }
    const next = createBlankChatThread(modelId, chatReasoningEffort, chatMode)
    updateChatThreads((prev) => [next, ...prev])
    activeChatThreadIdRef.current = next.id
    setLocalActiveChatThreadId(next.id)
    if (isRouted) {
      navigateWithGlobalSearch('/chat')
    }
  }

  ctx.handleStopDriveChat = function handleStopDriveChat() {
    const {
      chatAbortRef,
      chatStreamingThreadId,
      scheduleChatThreadSave,
      setChatStreamingThreadId,
      updateChatThreads,
    } = ctx

    chatAbortRef.current?.abort()
    chatAbortRef.current = null
    if (chatStreamingThreadId) {
      const stoppedThreadId = chatStreamingThreadId
      updateChatThreads((prev) =>
        prev.map((item) =>
          item.id !== stoppedThreadId
            ? item
            : {
                ...item,
                messages: item.messages.map((msg) =>
                  msg.isStreaming
                    ? { ...msg, isStreaming: false, streamingPhase: undefined }
                    : msg,
                ),
              },
        ),
      )
      scheduleChatThreadSave(stoppedThreadId)
    }
    setChatStreamingThreadId(null)
  }

  ctx.runDriveChatTurn = async function runDriveChatTurn(params: {
    threadId: string
    historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>
    userPrompt: string
    contextRefs: DriveContextRef[]
    assistantMsgId: string
  }) {
    const {
      activeDocs,
      chatAbortRef,
      chatMode,
      chatReasoningEffort,
      chatThreadsRef,
      connectedModels,
      driveChatModels,
      executeDriveChatAction,
      folders,
      modelId,
      refreshAntigravity,
      refreshGrokBuild,
      refreshOpenCodeGo,
      setChatStreamingThreadId,
      trashedDocs,
      updateChatMessage,
    } = ctx

    const {
      threadId,
      historyMessages,
      userPrompt,
      contextRefs,
      assistantMsgId,
    } = params

    chatAbortRef.current?.abort()
    const abortController = new AbortController()
    chatAbortRef.current = abortController
    setChatStreamingThreadId(threadId)

    const selectedModel =
      driveChatModels.find((m) => m.id === modelId) ??
      driveChatModels.find((m) => m.connected) ??
      driveChatModels.at(0)
    const resolvedModelId = selectedModel ? selectedModel.id : modelId
    const resolvedProviderId = selectedModel
      ? selectedModel.providerId
      : providerFor(resolvedModelId, connectedModels)
    const startedAt = Date.now()
    let thinkingEndedAt: number | null = null

    const snapshot = buildDriveSnapshot({
      docs: activeDocs,
      trashedDocs,
      folders,
      focusedRefs: contextRefs,
      query: userPrompt,
    })

    const request = prepareDriveChatRequest(
      {
        threadId,
        modelId: resolvedModelId,
        providerId: resolvedProviderId,
        reasoningEffort: chatReasoningEffort,
        mode: chatMode,
        messages: historyMessages,
        drive: snapshot,
      },
      selectedModel,
    )

    try {
      await streamDriveChat(
        request,
        (event) => {
          if (event.type === 'status') {
            updateChatMessage(threadId, assistantMsgId, (msg) => ({
              ...msg,
              streamingPhase: event.phase,
            }))
            return
          }
          if (event.type === 'thought_delta') {
            updateChatMessage(threadId, assistantMsgId, (msg) => {
              const prevThoughts = msg.thoughts ?? []
              const merged =
                prevThoughts.length > 0
                  ? [
                      ...prevThoughts.slice(0, -1),
                      `${prevThoughts[prevThoughts.length - 1]}${event.delta}`,
                    ]
                  : [event.delta]
              return {
                ...msg,
                streamingPhase: 'thinking',
                thoughts: merged,
              }
            })
            return
          }
          if (event.type === 'text_delta') {
            if (thinkingEndedAt === null) thinkingEndedAt = Date.now()
            updateChatMessage(threadId, assistantMsgId, (msg) => ({
              ...msg,
              streamingPhase: 'answering',
              thinkingDurationMs:
                msg.thinkingDurationMs ?? thinkingEndedAt! - startedAt,
              content: `${msg.content}${event.delta}`,
            }))
            return
          }
          if (event.type === 'done') {
            const durationMs =
              thinkingEndedAt !== null
                ? thinkingEndedAt - startedAt
                : Date.now() - startedAt
            const resolvedName =
              driveChatModels.find((m) => m.id === event.runtime.modelId)
                ?.name ??
              (selectedModel ? selectedModel.name : event.runtime.modelId)
            updateChatMessage(
              threadId,
              assistantMsgId,
              (msg) => ({
                ...msg,
                content: event.answer,
                modelId: event.runtime.modelId,
                modelName: resolvedName,
                providerId: event.runtime.providerId,
                thoughts:
                  event.thoughts.length > 0 ? event.thoughts : msg.thoughts,
                thinkingDurationMs: durationMs,
                referencedDocIds: event.referencedDocIds,
                actions: event.actions,
                isStreaming: false,
                streamingPhase: undefined,
              }),
              { persist: true },
            )
            if (chatMode === 'auto' && event.actions.length > 0) {
              for (const action of event.actions) {
                executeDriveChatAction(threadId, assistantMsgId, action)
              }
            }
            return
          }
          if (event.providerId === 'grok-build' && event.authRequired) {
            void refreshGrokBuild(true)
          } else if (
            event.providerId === 'opencode-go' &&
            (event.authRequired ||
              event.entitlementRequired ||
              event.rateLimited)
          ) {
            void refreshOpenCodeGo()
          } else if (event.authRequired) {
            void refreshAntigravity()
          }
          updateChatMessage(
            threadId,
            assistantMsgId,
            (msg) => ({
              ...msg,
              isStreaming: false,
              streamingPhase: undefined,
              error: event.error,
            }),
            { persist: true },
          )
        },
        abortController.signal,
      )
    } catch (error) {
      if (!abortController.signal.aborted) {
        updateChatMessage(
          threadId,
          assistantMsgId,
          (msg) => ({
            ...msg,
            isStreaming: false,
            streamingPhase: undefined,
            error:
              error instanceof Error
                ? error.message
                : 'Drive Chat request failed.',
          }),
          { persist: true },
        )
      }
    } finally {
      if (chatAbortRef.current === abortController) {
        chatAbortRef.current = null
      }
      setChatStreamingThreadId((current) =>
        current === threadId ? null : current,
      )
      const wasStreaming = Boolean(
        chatThreadsRef.current
          .find((t) => t.id === threadId)
          ?.messages.some((m) => m.id === assistantMsgId && m.isStreaming),
      )
      if (wasStreaming) {
        updateChatMessage(
          threadId,
          assistantMsgId,
          (msg) =>
            msg.isStreaming
              ? { ...msg, isStreaming: false, streamingPhase: undefined }
              : msg,
          { persist: true },
        )
      }
    }
  }

  ctx.handleSendDriveChatMessage = function handleSendDriveChatMessage(input: {
    text: string
    contextRefs: DriveContextRef[]
  }) {
    const {
      activeChatThreadId,
      chatMode,
      chatReasoningEffort,
      chatThreads,
      driveChatModels,
      isRouted,
      modelId,
      navigateWithGlobalSearch,
      routeMatch,
      runDriveChatTurn,
      scheduleChatThreadSave,
      updateChatThreads,
    } = ctx

    const text = input.text.trim()
    if (!text) return
    const currentThread =
      chatThreads.find((t) => t.id === activeChatThreadId) ?? chatThreads.at(0)
    if (!currentThread) return

    const selectedModel =
      driveChatModels.find((m) => m.id === modelId) ??
      driveChatModels.find((m) => m.connected) ??
      driveChatModels.at(0)
    const now = new Date().toISOString()

    const userMsg: DriveChatMessage = {
      id: messageId('chat-u'),
      role: 'user',
      content: text,
      createdAt: now,
      contextRefs: input.contextRefs.length > 0 ? input.contextRefs : undefined,
    }
    const assistantMsg: DriveChatMessage = {
      id: messageId('chat-a'),
      role: 'assistant',
      content: '',
      createdAt: now,
      modelId: selectedModel ? selectedModel.id : modelId,
      modelName: selectedModel ? selectedModel.name : modelId,
      providerId: selectedModel ? selectedModel.providerId : undefined,
      reasoningEffort: reasoningEffortForModel(
        selectedModel,
        chatReasoningEffort,
      ),
      mode: chatMode,
      isStreaming: true,
      streamingPhase: 'thinking',
    }

    const nextTitle =
      currentThread.messages.length === 0
        ? text.replace(/\s+/g, ' ').slice(0, 52)
        : currentThread.title

    const historyMessages = [
      ...currentThread.messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .filter((m) => m.content.trim().length > 0)
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
        })),
      { role: 'user' as const, content: text },
    ]

    updateChatThreads((prev) =>
      prev.map((item) =>
        item.id !== currentThread.id
          ? item
          : {
              ...item,
              title: nextTitle,
              updatedAt: now,
              modelId: selectedModel ? selectedModel.id : modelId,
              reasoningEffort: reasoningEffortForModel(
                selectedModel,
                chatReasoningEffort,
              ),
              mode: chatMode,
              messages: [...item.messages, userMsg, assistantMsg],
            },
      ),
    )
    scheduleChatThreadSave(currentThread.id)
    if (
      isRouted &&
      routeMatch?.kind === 'chat' &&
      routeMatch.threadId !== currentThread.id
    ) {
      navigateWithGlobalSearch(chatThreadHref(currentThread.id), undefined, {
        replace: true,
      })
    }

    void runDriveChatTurn({
      threadId: currentThread.id,
      historyMessages,
      userPrompt: text,
      contextRefs: input.contextRefs,
      assistantMsgId: assistantMsg.id,
    })
  }

  ctx.handleRegenerateDriveChatMessage =
    function handleRegenerateDriveChatMessage(assistantId: string) {
      const {
        activeChatThreadId,
        chatMode,
        chatReasoningEffort,
        chatThreads,
        driveChatModels,
        modelId,
        runDriveChatTurn,
        scheduleChatThreadSave,
        updateChatThreads,
      } = ctx

      const targetThread = chatThreads.find((t) => t.id === activeChatThreadId)
      if (!targetThread) return
      const idx = targetThread.messages.findIndex((m) => m.id === assistantId)
      if (idx <= 0) return
      const priorMessages = targetThread.messages.slice(0, idx)
      const lastUser = [...priorMessages]
        .reverse()
        .find((m) => m.role === 'user')
      if (!lastUser) return

      const selectedModel =
        driveChatModels.find((m) => m.id === modelId) ??
        driveChatModels.find((m) => m.connected) ??
        driveChatModels.at(0)
      const now = new Date().toISOString()
      const freshAssistant: DriveChatMessage = {
        id: messageId('chat-a'),
        role: 'assistant',
        content: '',
        createdAt: now,
        modelId: selectedModel ? selectedModel.id : modelId,
        modelName: selectedModel ? selectedModel.name : modelId,
        providerId: selectedModel ? selectedModel.providerId : undefined,
        reasoningEffort: reasoningEffortForModel(
          selectedModel,
          chatReasoningEffort,
        ),
        mode: chatMode,
        isStreaming: true,
        streamingPhase: 'thinking',
      }

      updateChatThreads((prev) =>
        prev.map((item) =>
          item.id !== targetThread.id
            ? item
            : {
                ...item,
                updatedAt: now,
                messages: [...priorMessages, freshAssistant],
              },
        ),
      )
      scheduleChatThreadSave(targetThread.id)

      const historyMessages = priorMessages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .filter((m) => m.content.trim().length > 0)
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
        }))

      void runDriveChatTurn({
        threadId: targetThread.id,
        historyMessages,
        userPrompt: lastUser.content,
        contextRefs: lastUser.contextRefs ?? [],
        assistantMsgId: freshAssistant.id,
      })
    }
}

export function createPaletteActions(ctx: XDriveWorkspaceContext): {
  openDocument: (docId: string) => void
  openFolder: (folderId: string | null) => void
  openChatThread: (threadId: string) => void
  openNav: (nextNav: PrimaryNavId) => void
  openRecent: () => void
  openSettingsProvider: (providerId?: AIProviderId) => void
  createBlankDocument: () => void
  createFromTemplate: (template: MarbleDocumentFile) => void
  openNewTemplateModal: () => void
  openNewAiAgentModal: () => void
  openImportModal: () => void
  createFolder: () => void
  createWhiteboard: () => void
  startAiPrompt: (prompt?: string) => void
  toggleTheme: () => void
  toggleAiSidebar: () => void
  saveCurrentAsTemplate: (doc: MarbleDocumentFile) => void
  isDocTemplate: (doc: MarbleDocumentFile) => boolean
  searchDrive: (
    options: SearchDriveOptions,
    signal?: AbortSignal,
  ) => Promise<SearchDriveResponse>
  openSearchResult: (item: SearchResultItem) => void
  openFullSearch: (query: string) => void
} {
  const {
    allDocsRef,
    createAppFromTemplate,
    currentFolderId,
    defaultCreateFolderId,
    foldersRef,
    handleNewChatThread,
    handleSelectChatThread,
    isRouted,
    navigateToFolder,
    navigateWithGlobalSearch,
    openDocument,
    pendingChatDraftNonceRef,
    persist,
    persistDriveSettings,
    placePendingFirstSave,
    runWorkspaceSearch,
    setAgentStatus,
    setAiSidebarOpen,
    setDocs,
    setFolderModal,
    setImportModalOpen,
    setLocalCurrentFolderId,
    setLocalSearchIncludeTrash,
    setLocalSearchQuery,
    setLocalSearchTypeFilter,
    setLocalSettingsProviderId,
    setLocalSortBy,
    setNewAppModalMode,
    setPendingChatDraft,
    isDocTemplate,
    openSearchResult,
    setSaveTemplateTarget,
    setTheme,
    templates,
    visit,
  } = ctx
  const paletteActions = {
    openDocument: (docId: string) => openDocument(docId),
    openFolder: (folderId: string | null) => navigateToFolder(folderId),
    openChatThread: (threadId: string) => {
      handleSelectChatThread(threadId)
      if (!isRouted) visit('home', 'chat')
    },
    openNav: (nextNav: PrimaryNavId) => visit('home', nextNav),
    openRecent: () => {
      setLocalCurrentFolderId(null)
      setLocalSortBy('updated')
      persistDriveSettings({ sortBy: 'updated' })
      if (isRouted) {
        navigateWithGlobalSearch('/drive', { sort: 'updated' })
      } else {
        visit('home', 'drive')
      }
    },
    openSettingsProvider: (providerId?: AIProviderId) => {
      if (providerId) {
        setLocalSettingsProviderId(providerId)
      }
      if (isRouted) {
        navigateWithGlobalSearch(settingsProviderHref(providerId))
      } else {
        visit('home', 'subscriptions')
      }
    },
    createBlankDocument: () => {
      const targetFolder = defaultCreateFolderId
        ? foldersRef.current.find((item) => item.id === defaultCreateFolderId)
        : null
      const blank = createBlankDocumentFile({
        title: 'Untitled document',
        folderId: targetFolder ? targetFolder.id : null,
        folderName: targetFolder ? targetFolder.name : 'My Drive',
        authorName: YOU.name,
      })
      const adopted = adoptDocument(blank, allDocsRef.current)
      const placed = placePendingFirstSave({
        ...adopted,
        folderId: targetFolder ? targetFolder.id : null,
        folder: targetFolder ? targetFolder.name : 'My Drive',
      })
      allDocsRef.current = [placed, ...allDocsRef.current]
      setDocs((prev) => [placed, ...prev])
      openDocument(placed.id, { doc: placed })
      persist(placed.id, placed.slug, placed.source, [], placed.source, placed)
      setAgentStatus(`Created ${placed.fileName}`)
    },
    createFromTemplate: (template: MarbleDocumentFile) => {
      createAppFromTemplate({
        template,
        title: template.title,
        folderId: defaultCreateFolderId,
      })
    },
    openNewTemplateModal: () => setNewAppModalMode('templates'),
    openNewAiAgentModal: () => setNewAppModalMode('agent'),
    openImportModal: () => setImportModalOpen(true),
    createFolder: () =>
      setFolderModal({ mode: 'create', parentId: currentFolderId }),
    createWhiteboard: () => {
      const wbTemplate =
        templates.find((item) => item.category === 'whiteboard') ??
        PREDEFINED_MARBLE_TEMPLATES.find(
          (item) => item.category === 'whiteboard',
        )
      if (!wbTemplate) return
      createAppFromTemplate({
        template: wbTemplate,
        title: 'Untitled whiteboard',
        folderId: defaultCreateFolderId,
      })
    },
    startAiPrompt: (prompt?: string) => {
      handleNewChatThread()
      if (!isRouted) visit('home', 'chat')
      pendingChatDraftNonceRef.current += 1
      setPendingChatDraft({
        nonce: pendingChatDraftNonceRef.current,
        text: (prompt ?? '').trim(),
      })
    },
    toggleTheme: () =>
      setTheme((current) => (current === 'dark' ? 'light' : 'dark')),
    toggleAiSidebar: () => setAiSidebarOpen((open) => !open),
    saveCurrentAsTemplate: (doc: MarbleDocumentFile) =>
      setSaveTemplateTarget(doc),
    isDocTemplate,
    searchDrive: runWorkspaceSearch,
    openSearchResult,
    openFullSearch: (query: string) => {
      const trimmed = query.trim()
      setLocalSearchQuery(trimmed)
      setLocalSearchTypeFilter('all')
      setLocalSearchIncludeTrash(false)
      if (isRouted) {
        navigateWithGlobalSearch('/search', { q: trimmed || undefined })
      } else {
        visit('home', 'search')
      }
    },
  }
  return paletteActions
}
