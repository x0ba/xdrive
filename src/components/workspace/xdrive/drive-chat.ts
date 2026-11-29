import {
  getDescendantFolderIds,
  getFolderAncestors,
} from '#/components/design-system'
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
  TEMPLATES_FOLDER_NAME,
} from '#/lib/marble'
import { chatThreadHref } from '#/lib/routing'
import type {
  DriveFolder,
  MarbleCheckpoint,
  MarbleDocumentFile,
} from '#/lib/types'
import {
  adoptDocument,
  createBlankChatThread,
  folderDiskPath,
  isMeaningfulChatThread,
  messageId,
  providerFor,
  serializeDocMeta,
  shortSha,
  YOU,
} from '../workspace-model'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindDriveChat(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.updateChatMessage = function updateChatMessage(
    threadId: string,
    msgId: string,
    updater: (msg: DriveChatMessage) => DriveChatMessage,
    options?: { persist?: boolean },
  ) {
    api.updateChatThreads((prev) =>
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
      api.scheduleChatThreadSave(threadId)
    }
  }

  api.updateChatAction = function updateChatAction(
    threadId: string,
    msgId: string,
    actionId: string,
    updater: (action: DriveChatAction) => DriveChatAction,
  ) {
    api.updateChatMessage(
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

  api.executeDriveChatAction = function executeDriveChatAction(
    threadId: string,
    msgId: string,
    action: DriveChatAction,
  ) {
    const now = new Date().toISOString()
    try {
      if (action.kind === 'edit_document') {
        const target = deps.allDocsRef.current.find(
          (d) => d.id === action.docId,
        )
        if (!target) {
          throw new Error(`Document "${action.docTitle}" was not found.`)
        }
        const editRefusal = docLifecycleRefusalMessage(
          target.id,
          'edit',
          'editing this file',
          api.currentLifecyclePending(),
        )
        if (editRefusal) throw new Error(editRefusal)
        const priorSource =
          deps.sourceRef.current.get(target.id) ?? target.source
        let nextSource = priorSource
        if (action.replacementSource) {
          nextSource = action.replacementSource
        } else if (action.ops.length > 0) {
          nextSource = applyMarbleOpsClient(priorSource, action.ops).source
        }
        deps.sourceRef.current.set(target.id, nextSource)
        if (deps.activeTabRef.current === target.id) {
          deps.shownSourceRef.current = nextSource
        }
        const checkpoint: MarbleCheckpoint = {
          sha: shortSha(),
          label: `Chat · ${action.summary}`,
          timestamp: Date.now(),
          author: 'Drive Chat',
          opsCount: Math.max(action.ops.length, 1),
          source: nextSource,
        }
        api.patchFile(target.id, (doc) =>
          applyDocumentContentUpdate(doc, {
            source: nextSource,
            updatedAt: now,
            lastEditedBy: { name: 'Drive Chat', initials: 'AI', isAi: true },
            checkpoint,
          }),
        )
        const updatedDoc = deps.allDocsRef.current.find(
          (d) => d.id === target.id,
        )
        api.persist(
          target.id,
          updatedDoc?.slug ?? target.slug,
          priorSource,
          action.ops,
          nextSource,
          updatedDoc,
        )
        deps.chatUndoMapRef.current.set(action.id, () => {
          const current = deps.allDocsRef.current.find(
            (d) => d.id === target.id,
          )
          if (!current) return
          const undoDecision = chatEditUndoDecision(
            target.id,
            api.currentLifecyclePending(),
          )
          if (!undoDecision.proceed) {
            deps.setAgentStatus(undoDecision.message)
            return false
          }
          const currentSource =
            deps.sourceRef.current.get(target.id) ?? current.source
          deps.sourceRef.current.set(target.id, priorSource)
          if (deps.activeTabRef.current === target.id) {
            deps.shownSourceRef.current = priorSource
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
          api.patchFile(target.id, (doc) =>
            applyDocumentContentUpdate(doc, {
              source: priorSource,
              updatedAt: revertedAt,
              lastEditedBy: YOU,
              checkpoint: undoCheckpoint,
            }),
          )
          const revertedDoc = deps.allDocsRef.current.find(
            (d) => d.id === target.id,
          )
          if (revertedDoc) {
            api.persist(
              revertedDoc.id,
              revertedDoc.slug,
              currentSource,
              [],
              priorSource,
              revertedDoc,
            )
          }
        })
        api.updateChatAction(threadId, msgId, action.id, (act) => ({
          ...act,
          status: 'applied',
          error: undefined,
        }))
        return
      }

      if (action.kind === 'create_document') {
        const matchedFolder =
          (action.folderId
            ? deps.foldersRef.current.find((f) => f.id === action.folderId)
            : null) ??
          deps.foldersRef.current.find(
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
          syncState: deps.syncWithServer ? 'saving' : 'saved',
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
        const adopted = adoptDocument(draftDoc, deps.allDocsRef.current)
        const created: MarbleDocumentFile = {
          ...adopted,
          isTemplate: matchedFolder
            ? deps.templateFolderIds.has(matchedFolder.id)
            : false,
          folder: matchedFolder ? matchedFolder.name : 'My Drive',
          folderId: matchedFolder ? matchedFolder.id : null,
        }
        deps.allDocsRef.current = [created, ...deps.allDocsRef.current]
        deps.setDocs((prev) => [created, ...prev])
        api.persist(
          created.id,
          created.slug,
          created.source,
          [],
          created.source,
          created,
        )
        deps.chatUndoMapRef.current.set(action.id, () => {
          deps.allDocsRef.current = deps.allDocsRef.current.filter(
            (d) => d.id !== created.id,
          )
          deps.setDocs((prev) => prev.filter((d) => d.id !== created.id))
          api.cleanupRemovedDocIds(new Set([created.id]))
          void api.syncTrashApi({
            action: 'delete',
            slug: created.slug,
            folderPath: folderDiskPath(
              deps.foldersRef.current,
              created.folderId,
            ),
          })
        })
        api.updateChatAction(threadId, msgId, action.id, (act) =>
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
        const target = deps.allDocsRef.current.find(
          (d) => d.id === action.docId,
        )
        if (!target) {
          throw new Error(`Document "${action.docTitle}" was not found.`)
        }
        const renameRefusal = docLifecycleRefusalMessage(
          target.id,
          'meta',
          'renaming this file',
          api.currentLifecyclePending(),
        )
        if (renameRefusal) throw new Error(renameRefusal)
        const prevTitle = target.title
        const prevDescription = target.description
        const prevTags = target.tags
        api.patchFile(target.id, (doc) => ({
          ...doc,
          title: action.nextTitle,
          description: action.nextDescription ?? doc.description,
          tags: action.nextTags ?? doc.tags,
          updatedAt: now,
        }))
        const renamedDoc = deps.allDocsRef.current.find(
          (d) => d.id === target.id,
        )
        if (renamedDoc) {
          const capturedMeta = serializeDocMeta(renamedDoc)
          void api.syncDriveApi(() => {
            const live =
              deps.allDocsRef.current.find((d) => d.id === target.id) ??
              renamedDoc
            return {
              action: 'update_document_meta',
              slug: live.slug,
              folderPath: folderDiskPath(
                deps.foldersRef.current,
                live.folderId,
              ),
              meta: { ...capturedMeta, slug: live.slug },
            }
          })
        }
        deps.chatUndoMapRef.current.set(action.id, () => {
          const revertedAt = new Date().toISOString()
          api.patchFile(target.id, (doc) => ({
            ...doc,
            title: prevTitle,
            description: prevDescription,
            tags: prevTags,
            updatedAt: revertedAt,
          }))
          const revertedDoc = deps.allDocsRef.current.find(
            (d) => d.id === target.id,
          )
          if (revertedDoc) {
            const capturedUndoMeta = serializeDocMeta(revertedDoc)
            void api.syncDriveApi(() => {
              const live =
                deps.allDocsRef.current.find((d) => d.id === target.id) ??
                revertedDoc
              return {
                action: 'update_document_meta',
                slug: live.slug,
                folderPath: folderDiskPath(
                  deps.foldersRef.current,
                  live.folderId,
                ),
                meta: { ...capturedUndoMeta, slug: live.slug },
              }
            })
          }
        })
        api.updateChatAction(threadId, msgId, action.id, (act) => ({
          ...act,
          status: 'applied',
          error: undefined,
        }))
        return
      }

      if (action.kind === 'move_document') {
        const target = deps.allDocsRef.current.find(
          (d) => d.id === action.docId,
        )
        if (!target) {
          throw new Error(`Document "${action.docTitle}" was not found.`)
        }
        const moveRefusal = docLifecycleRefusalMessage(
          target.id,
          'move',
          'moving this file',
          api.currentLifecyclePending(),
        )
        if (moveRefusal) throw new Error(moveRefusal)
        const prevFolderId = target.folderId ?? null
        const resolvedFolder =
          (action.targetFolderId
            ? deps.foldersRef.current.find(
                (f) => f.id === action.targetFolderId,
              )
            : null) ??
          deps.foldersRef.current.find(
            (f) =>
              f.name.toLowerCase() === action.targetFolderName.toLowerCase(),
          ) ??
          null
        const nextFolderId = resolvedFolder ? resolvedFolder.id : null
        if (
          api.isFolderOrAncestorPending(prevFolderId) ||
          api.isFolderOrAncestorPending(nextFolderId)
        ) {
          throw new Error('Wait for folder update to finish.')
        }

        deps.pendingChatActionIdsRef.current.add(action.id)
        const started = api.moveDocumentToFolder(target.id, nextFolderId, {
          onError: (message) => {
            deps.pendingChatActionIdsRef.current.delete(action.id)
            api.updateChatAction(threadId, msgId, action.id, (act) => ({
              ...act,
              status: 'failed',
              error: message,
            }))
          },
          onSuccess: ({
            folderId: confirmedFolderId,
            folderName: confirmedFolderName,
          }) => {
            deps.pendingChatActionIdsRef.current.delete(action.id)
            deps.chatUndoMapRef.current.set(action.id, () => {
              deps.pendingChatActionIdsRef.current.add(action.id)
              const undoStarted = api.moveDocumentToFolder(
                target.id,
                prevFolderId,
                {
                  onError: () => {
                    deps.pendingChatActionIdsRef.current.delete(action.id)
                  },
                  onSuccess: () => {
                    deps.pendingChatActionIdsRef.current.delete(action.id)
                    deps.chatUndoMapRef.current.delete(action.id)
                    api.updateChatAction(threadId, msgId, action.id, (act) => ({
                      ...act,
                      status: 'undone',
                      error: undefined,
                    }))
                  },
                },
              )
              if (!undoStarted) {
                deps.pendingChatActionIdsRef.current.delete(action.id)
                return false
              }
              return 'async'
            })
            api.updateChatAction(threadId, msgId, action.id, (act) =>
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
          deps.pendingChatActionIdsRef.current.delete(action.id)
          throw new Error('Could not start file move.')
        }
        return
      }

      if (action.kind === 'update_document_meta') {
        const target = deps.allDocsRef.current.find(
          (d) => d.id === action.docId,
        )
        if (!target) {
          throw new Error(`Document "${action.docTitle}" was not found.`)
        }
        const metaRefusal = docLifecycleRefusalMessage(
          target.id,
          'meta',
          'modifying metadata',
          api.currentLifecyclePending(),
        )
        if (metaRefusal) throw new Error(metaRefusal)
        const prevStarred = target.starred
        const prevPinned = target.pinned
        const prevTags = target.tags
        const prevDescription = target.description
        api.patchFile(target.id, (doc) => ({
          ...doc,
          starred: action.starred ?? doc.starred,
          pinned: action.pinned ?? doc.pinned,
          tags: action.tags ?? doc.tags,
          description: action.description ?? doc.description,
          updatedAt: now,
        }))
        const updatedMetaDoc = deps.allDocsRef.current.find(
          (d) => d.id === target.id,
        )
        if (updatedMetaDoc) {
          const capturedMeta = serializeDocMeta(updatedMetaDoc)
          void api.syncDriveApi(() => {
            const live =
              deps.allDocsRef.current.find((d) => d.id === target.id) ??
              updatedMetaDoc
            return {
              action: 'update_document_meta',
              slug: live.slug,
              folderPath: folderDiskPath(
                deps.foldersRef.current,
                live.folderId,
              ),
              meta: { ...capturedMeta, slug: live.slug },
            }
          })
        }
        deps.chatUndoMapRef.current.set(action.id, () => {
          const revertedAt = new Date().toISOString()
          api.patchFile(target.id, (doc) => ({
            ...doc,
            starred: prevStarred,
            pinned: prevPinned,
            tags: prevTags,
            description: prevDescription,
            updatedAt: revertedAt,
          }))
          const revertedDoc = deps.allDocsRef.current.find(
            (d) => d.id === target.id,
          )
          if (revertedDoc) {
            const capturedUndoMeta = serializeDocMeta(revertedDoc)
            void api.syncDriveApi(() => {
              const live =
                deps.allDocsRef.current.find((d) => d.id === target.id) ??
                revertedDoc
              return {
                action: 'update_document_meta',
                slug: live.slug,
                folderPath: folderDiskPath(
                  deps.foldersRef.current,
                  live.folderId,
                ),
                meta: { ...capturedUndoMeta, slug: live.slug },
              }
            })
          }
        })
        api.updateChatAction(threadId, msgId, action.id, (act) => ({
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
          api.currentLifecyclePending(),
        )
        if (trashRefusal) throw new Error(trashRefusal)
        api.moveDocumentToTrash(action.docId)
        deps.chatUndoMapRef.current.set(action.id, () => {
          api.restoreDocumentFromTrash(action.docId)
        })
        api.updateChatAction(threadId, msgId, action.id, (act) => ({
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
          api.currentLifecyclePending(),
        )
        if (restoreRefusal) throw new Error(restoreRefusal)
        api.restoreDocumentFromTrash(action.docId)
        deps.chatUndoMapRef.current.set(action.id, () => {
          api.moveDocumentToTrash(action.docId)
        })
        api.updateChatAction(threadId, msgId, action.id, (act) => ({
          ...act,
          status: 'applied',
          error: undefined,
        }))
        return
      }

      if (action.kind === 'create_folder') {
        const parentId = action.parentId
        if (!deps.syncWithServer) {
          const created: DriveFolder = {
            id: mintClientFolderId(
              deps.foldersRef.current,
              undefined,
              shortSha,
            ),
            name: action.name,
            parentId,
            color: action.color,
            isTemplatesFolder:
              parentId === null && action.name === TEMPLATES_FOLDER_NAME,
            createdAt: now,
            updatedAt: now,
          }
          deps.foldersRef.current = [...deps.foldersRef.current, created]
          deps.setFolders(deps.foldersRef.current)
          deps.chatUndoMapRef.current.set(action.id, () => {
            api.deleteFolder(created)
          })
          api.updateChatAction(threadId, msgId, action.id, (act) =>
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

        deps.pendingChatActionIdsRef.current.add(action.id)
        void api.syncDriveApi(
          () => ({
            action: 'create_folder',
            name: action.name,
            parentPath: folderDiskPath(deps.foldersRef.current, parentId),
            color: action.color,
            createdAt: now,
            updatedAt: now,
          }),
          {
            reloadOnError: true,
            onError: (message) => {
              deps.pendingChatActionIdsRef.current.delete(action.id)
              api.updateChatAction(threadId, msgId, action.id, (act) => ({
                ...act,
                status: 'failed',
                error: message,
              }))
            },
            onSuccess: (res) => {
              deps.pendingChatActionIdsRef.current.delete(action.id)
              const serverFolder = res.folder as DriveFolder | undefined
              if (!serverFolder) return
              const created: DriveFolder = {
                ...serverFolder,
                isTemplatesFolder:
                  serverFolder.parentId === null &&
                  serverFolder.name === TEMPLATES_FOLDER_NAME,
              }
              const nextFolders = deps.foldersRef.current.some(
                (f) => f.id === created.id,
              )
                ? deps.foldersRef.current.map((f) =>
                    f.id === created.id ? created : f,
                  )
                : [...deps.foldersRef.current, created]
              deps.foldersRef.current = nextFolders
              deps.setFolders(nextFolders)
              deps.chatUndoMapRef.current.set(action.id, () => {
                deps.pendingChatActionIdsRef.current.add(action.id)
                const undoStarted = api.deleteFolder(created, {
                  onError: () => {
                    deps.pendingChatActionIdsRef.current.delete(action.id)
                  },
                  onSuccess: () => {
                    deps.pendingChatActionIdsRef.current.delete(action.id)
                    deps.chatUndoMapRef.current.delete(action.id)
                    api.updateChatAction(threadId, msgId, action.id, (act) => ({
                      ...act,
                      status: 'undone',
                      error: undefined,
                    }))
                  },
                })
                if (!undoStarted) {
                  deps.pendingChatActionIdsRef.current.delete(action.id)
                  return false
                }
                return 'async'
              })
              api.updateChatAction(threadId, msgId, action.id, (act) =>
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
        const target = deps.foldersRef.current.find(
          (f) => f.id === action.folderId,
        )
        if (!target) {
          throw new Error(`Folder "${action.folderName}" was not found.`)
        }
        if (deps.pendingFolderIdsRef.current.has(target.id)) {
          throw new Error('Wait for folder update to finish.')
        }
        const prevName = target.name
        const prevColor = target.color ?? 'default'
        const nextColor = action.nextColor ?? prevColor
        deps.pendingChatActionIdsRef.current.add(action.id)
        const started = api.renameFolderById(
          target.id,
          action.nextName,
          nextColor,
          {
            onError: (message) => {
              deps.pendingChatActionIdsRef.current.delete(action.id)
              api.updateChatAction(threadId, msgId, action.id, (act) => ({
                ...act,
                status: 'failed',
                error: message,
              }))
            },
            onSuccess: ({ resolvedFolderId }) => {
              deps.pendingChatActionIdsRef.current.delete(action.id)
              deps.chatUndoMapRef.current.set(action.id, () => {
                deps.pendingChatActionIdsRef.current.add(action.id)
                const undoStarted = api.renameFolderById(
                  resolvedFolderId,
                  prevName,
                  prevColor,
                  {
                    onError: () => {
                      deps.pendingChatActionIdsRef.current.delete(action.id)
                    },
                    onSuccess: ({ resolvedFolderId: undoneFolderId }) => {
                      deps.pendingChatActionIdsRef.current.delete(action.id)
                      deps.chatUndoMapRef.current.delete(action.id)
                      api.updateChatAction(threadId, msgId, action.id, (act) =>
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
                  deps.pendingChatActionIdsRef.current.delete(action.id)
                  return false
                }
                return 'async'
              })
              api.updateChatAction(threadId, msgId, action.id, (act) =>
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
          deps.pendingChatActionIdsRef.current.delete(action.id)
          throw new Error('Wait for folder update to finish.')
        }
        return
      }

      {
        const target = deps.foldersRef.current.find(
          (f) => f.id === action.folderId,
        )
        if (!target) {
          throw new Error(`Folder "${action.folderName}" was not found.`)
        }
        const snapshotFolders = [...deps.foldersRef.current]
        const removedIds = getDescendantFolderIds(snapshotFolders, target.id)
        for (const id of removedIds) {
          if (deps.pendingFolderIdsRef.current.has(id)) {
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
        const affectedDocs = deps.allDocsRef.current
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
        deps.pendingChatActionIdsRef.current.add(action.id)
        const started = api.deleteFolder(target, {
          onError: (message) => {
            deps.pendingChatActionIdsRef.current.delete(action.id)
            api.updateChatAction(threadId, msgId, action.id, (act) => ({
              ...act,
              status: 'failed',
              error: message,
            }))
          },
          onSuccess: () => {
            deps.pendingChatActionIdsRef.current.delete(action.id)
            deps.chatUndoMapRef.current.set(action.id, () => {
              deps.foldersRef.current = snapshotFolders
              deps.setFolders(snapshotFolders)
              const nextDocs = deps.allDocsRef.current.map((d) => {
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
              deps.allDocsRef.current = nextDocs
              deps.setDocs(nextDocs)
              for (const folder of deletedFoldersOrdered) {
                void api.syncDriveApi({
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
                void api.syncDriveApi({
                  action: 'move_document',
                  slug: item.slug,
                  fromFolderPath: parentPath,
                  toFolderPath: folderDiskPath(snapshotFolders, item.folderId),
                  meta: serializeDocMeta(item.doc),
                })
              }
            })
            api.updateChatAction(threadId, msgId, action.id, (act) => ({
              ...act,
              status: 'applied',
              error: undefined,
            }))
          },
        })
        if (!started) {
          deps.pendingChatActionIdsRef.current.delete(action.id)
          throw new Error('Wait for folder update to finish.')
        }
      }
    } catch (error) {
      api.updateChatAction(threadId, msgId, action.id, (act) => ({
        ...act,
        status: 'failed',
        error:
          error instanceof Error ? error.message : 'Failed to apply action.',
      }))
    }
  }

  api.handleApplyDriveChatAction = function handleApplyDriveChatAction(
    msgId: string,
    actionId: string,
  ) {
    if (deps.pendingChatActionIdsRef.current.has(actionId)) return
    const chatThread = deps.chatThreads.find(
      (t) => t.id === deps.activeChatThreadId,
    )
    const msg = chatThread?.messages.find((m) => m.id === msgId)
    const action = msg?.actions?.find((a) => a.id === actionId)
    if (!chatThread || !action || action.status !== 'proposed') return
    api.executeDriveChatAction(chatThread.id, msgId, action)
  }

  api.handleApplyAllDriveChatActions = function handleApplyAllDriveChatActions(
    msgId: string,
  ) {
    const chatThread = deps.chatThreads.find(
      (t) => t.id === deps.activeChatThreadId,
    )
    const msg = chatThread?.messages.find((m) => m.id === msgId)
    if (!chatThread || !msg?.actions) return
    for (const action of msg.actions) {
      if (
        action.status === 'proposed' &&
        !deps.pendingChatActionIdsRef.current.has(action.id)
      ) {
        api.executeDriveChatAction(chatThread.id, msgId, action)
      }
    }
  }

  api.handleDiscardDriveChatAction = function handleDiscardDriveChatAction(
    msgId: string,
    actionId: string,
  ) {
    if (deps.pendingChatActionIdsRef.current.has(actionId)) return
    api.updateChatAction(deps.activeChatThreadId, msgId, actionId, (act) =>
      act.status === 'proposed' ? { ...act, status: 'discarded' } : act,
    )
  }

  api.handleDiscardAllDriveChatActions =
    function handleDiscardAllDriveChatActions(msgId: string) {
      api.updateChatMessage(
        deps.activeChatThreadId,
        msgId,
        (msg) => ({
          ...msg,
          actions: (msg.actions ?? []).map((act) =>
            act.status === 'proposed' &&
            !deps.pendingChatActionIdsRef.current.has(act.id)
              ? { ...act, status: 'discarded' }
              : act,
          ),
        }),
        { persist: true },
      )
    }

  api.handleUndoDriveChatAction = function handleUndoDriveChatAction(
    msgId: string,
    actionId: string,
  ) {
    if (deps.pendingChatActionIdsRef.current.has(actionId)) return
    const undo = deps.chatUndoMapRef.current.get(actionId)
    if (!undo) return
    const outcome = undo()
    if (outcome === false || outcome === 'async') return
    deps.chatUndoMapRef.current.delete(actionId)
    api.updateChatAction(deps.activeChatThreadId, msgId, actionId, (act) => ({
      ...act,
      status: 'undone',
    }))
  }

  api.handleSelectChatThread = function handleSelectChatThread(
    threadId: string,
  ) {
    deps.activeChatThreadIdRef.current = threadId
    deps.setLocalActiveChatThreadId(threadId)
    if (deps.isRouted) {
      const target = deps.chatThreadsRef.current.find(
        (item) => item.id === threadId,
      )
      const href =
        target && !isMeaningfulChatThread(target)
          ? '/chat'
          : chatThreadHref(threadId)
      api.navigateWithGlobalSearch(href)
    }
    if (!deps.syncWithServer || deps.chatStreamingThreadId === threadId) return
    void deps.chatSyncQueueRef.current
      .then(() => fetchDriveChatThread(threadId))
      .then((fresh) => {
        if (!fresh || deps.pendingChatSaveIdsRef.current.has(threadId)) return
        api.updateChatThreads((prev) =>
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

  api.handleNewChatThread = function handleNewChatThread() {
    const existingBlank = deps.chatThreadsRef.current.find(
      (item) => !isMeaningfulChatThread(item),
    )
    if (existingBlank) {
      deps.activeChatThreadIdRef.current = existingBlank.id
      deps.setLocalActiveChatThreadId(existingBlank.id)
      if (deps.isRouted) {
        api.navigateWithGlobalSearch('/chat')
      }
      return
    }
    const next = createBlankChatThread(
      deps.modelId,
      deps.chatReasoningEffort,
      deps.chatMode,
    )
    api.updateChatThreads((prev) => [next, ...prev])
    deps.activeChatThreadIdRef.current = next.id
    deps.setLocalActiveChatThreadId(next.id)
    if (deps.isRouted) {
      api.navigateWithGlobalSearch('/chat')
    }
  }

  api.handleStopDriveChat = function handleStopDriveChat() {
    deps.chatAbortRef.current?.abort()
    deps.chatAbortRef.current = null
    if (deps.chatStreamingThreadId) {
      const stoppedThreadId = deps.chatStreamingThreadId
      api.updateChatThreads((prev) =>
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
      api.scheduleChatThreadSave(stoppedThreadId)
    }
    deps.setChatStreamingThreadId(null)
  }

  api.runDriveChatTurn = async function runDriveChatTurn(params: {
    threadId: string
    historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>
    userPrompt: string
    contextRefs: DriveContextRef[]
    assistantMsgId: string
  }) {
    const {
      threadId,
      historyMessages,
      userPrompt,
      contextRefs,
      assistantMsgId,
    } = params

    deps.chatAbortRef.current?.abort()
    const abortController = new AbortController()
    deps.chatAbortRef.current = abortController
    deps.setChatStreamingThreadId(threadId)

    const selectedModel =
      deps.driveChatModels.find((m) => m.id === deps.modelId) ??
      deps.driveChatModels.find((m) => m.connected) ??
      deps.driveChatModels.at(0)
    const resolvedModelId = selectedModel ? selectedModel.id : deps.modelId
    const resolvedProviderId = selectedModel
      ? selectedModel.providerId
      : providerFor(resolvedModelId, deps.connectedModels)
    const startedAt = Date.now()
    let thinkingEndedAt: number | null = null

    const snapshot = buildDriveSnapshot({
      docs: deps.activeDocs,
      trashedDocs: deps.trashedDocs,
      folders: deps.folders,
      focusedRefs: contextRefs,
      query: userPrompt,
    })

    const request = prepareDriveChatRequest(
      {
        threadId,
        modelId: resolvedModelId,
        providerId: resolvedProviderId,
        reasoningEffort: deps.chatReasoningEffort,
        mode: deps.chatMode,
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
            api.updateChatMessage(threadId, assistantMsgId, (msg) => ({
              ...msg,
              streamingPhase: event.phase,
            }))
            return
          }
          if (event.type === 'thought_delta') {
            api.updateChatMessage(threadId, assistantMsgId, (msg) => {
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
            api.updateChatMessage(threadId, assistantMsgId, (msg) => ({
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
              deps.driveChatModels.find((m) => m.id === event.runtime.modelId)
                ?.name ??
              (selectedModel ? selectedModel.name : event.runtime.modelId)
            api.updateChatMessage(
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
            if (deps.chatMode === 'auto' && event.actions.length > 0) {
              for (const action of event.actions) {
                api.executeDriveChatAction(threadId, assistantMsgId, action)
              }
            }
            return
          }
          if (event.providerId === 'grok-build' && event.authRequired) {
            void api.refreshGrokBuild(true)
          } else if (
            event.providerId === 'opencode-go' &&
            (event.authRequired ||
              event.entitlementRequired ||
              event.rateLimited)
          ) {
            void api.refreshOpenCodeGo()
          } else if (event.authRequired) {
            void api.refreshAntigravity()
          }
          api.updateChatMessage(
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
        api.updateChatMessage(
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
      if (deps.chatAbortRef.current === abortController) {
        deps.chatAbortRef.current = null
      }
      deps.setChatStreamingThreadId((current) =>
        current === threadId ? null : current,
      )
      const wasStreaming = Boolean(
        deps.chatThreadsRef.current
          .find((t) => t.id === threadId)
          ?.messages.some((m) => m.id === assistantMsgId && m.isStreaming),
      )
      if (wasStreaming) {
        api.updateChatMessage(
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

  api.handleSendDriveChatMessage = function handleSendDriveChatMessage(input: {
    text: string
    contextRefs: DriveContextRef[]
  }) {
    const text = input.text.trim()
    if (!text) return
    const currentThread =
      deps.chatThreads.find((t) => t.id === deps.activeChatThreadId) ??
      deps.chatThreads.at(0)
    if (!currentThread) return

    const selectedModel =
      deps.driveChatModels.find((m) => m.id === deps.modelId) ??
      deps.driveChatModels.find((m) => m.connected) ??
      deps.driveChatModels.at(0)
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
      modelId: selectedModel ? selectedModel.id : deps.modelId,
      modelName: selectedModel ? selectedModel.name : deps.modelId,
      providerId: selectedModel ? selectedModel.providerId : undefined,
      reasoningEffort: reasoningEffortForModel(
        selectedModel,
        deps.chatReasoningEffort,
      ),
      mode: deps.chatMode,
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

    api.updateChatThreads((prev) =>
      prev.map((item) =>
        item.id !== currentThread.id
          ? item
          : {
              ...item,
              title: nextTitle,
              updatedAt: now,
              modelId: selectedModel ? selectedModel.id : deps.modelId,
              reasoningEffort: reasoningEffortForModel(
                selectedModel,
                deps.chatReasoningEffort,
              ),
              mode: deps.chatMode,
              messages: [...item.messages, userMsg, assistantMsg],
            },
      ),
    )
    api.scheduleChatThreadSave(currentThread.id)
    if (
      deps.isRouted &&
      deps.routeMatch?.kind === 'chat' &&
      deps.routeMatch.threadId !== currentThread.id
    ) {
      api.navigateWithGlobalSearch(
        chatThreadHref(currentThread.id),
        undefined,
        {
          replace: true,
        },
      )
    }

    void api.runDriveChatTurn({
      threadId: currentThread.id,
      historyMessages,
      userPrompt: text,
      contextRefs: input.contextRefs,
      assistantMsgId: assistantMsg.id,
    })
  }

  api.handleRegenerateDriveChatMessage =
    function handleRegenerateDriveChatMessage(assistantId: string) {
      const targetThread = deps.chatThreads.find(
        (t) => t.id === deps.activeChatThreadId,
      )
      if (!targetThread) return
      const idx = targetThread.messages.findIndex((m) => m.id === assistantId)
      if (idx <= 0) return
      const priorMessages = targetThread.messages.slice(0, idx)
      const lastUser = [...priorMessages]
        .reverse()
        .find((m) => m.role === 'user')
      if (!lastUser) return

      const selectedModel =
        deps.driveChatModels.find((m) => m.id === deps.modelId) ??
        deps.driveChatModels.find((m) => m.connected) ??
        deps.driveChatModels.at(0)
      const now = new Date().toISOString()
      const freshAssistant: DriveChatMessage = {
        id: messageId('chat-a'),
        role: 'assistant',
        content: '',
        createdAt: now,
        modelId: selectedModel ? selectedModel.id : deps.modelId,
        modelName: selectedModel ? selectedModel.name : deps.modelId,
        providerId: selectedModel ? selectedModel.providerId : undefined,
        reasoningEffort: reasoningEffortForModel(
          selectedModel,
          deps.chatReasoningEffort,
        ),
        mode: deps.chatMode,
        isStreaming: true,
        streamingPhase: 'thinking',
      }

      api.updateChatThreads((prev) =>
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
      api.scheduleChatThreadSave(targetThread.id)

      const historyMessages = priorMessages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .filter((m) => m.content.trim().length > 0)
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
        }))

      void api.runDriveChatTurn({
        threadId: targetThread.id,
        historyMessages,
        userPrompt: lastUser.content,
        contextRefs: lastUser.contextRefs ?? [],
        assistantMsgId: freshAssistant.id,
      })
    }
}
