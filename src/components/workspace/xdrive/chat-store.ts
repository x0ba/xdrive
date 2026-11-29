import {
  deleteDocChatHistory,
  deleteDriveChatThread,
  saveDocChatHistory,
  saveDriveChatThread,
} from '#/lib/ai/chat-history-client'
import type { DriveChatThread } from '#/lib/ai/drive-chat-types'
import type { AIMessage } from '#/lib/types'
import { isMeaningfulChatThread } from '../workspace-model'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindChatStore(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.updateChatThreads = function updateChatThreads(
    updater: (prev: DriveChatThread[]) => DriveChatThread[],
  ) {
    const next = updater(deps.chatThreadsRef.current)
    deps.chatThreadsRef.current = next
    deps.setChatThreads(next)
    return next
  }

  api.updateDocThreads = function updateDocThreads(
    updater: (
      prev: Partial<Record<string, AIMessage[]>>,
    ) => Partial<Record<string, AIMessage[]>>,
  ) {
    const next = updater(deps.docThreadsRef.current)
    deps.docThreadsRef.current = next
    deps.setThreads(next)
    return next
  }

  api.scheduleChatThreadSave = function scheduleChatThreadSave(
    threadId: string,
  ) {
    if (!deps.syncWithServer || !threadId) return
    if (deps.pendingChatSaveIdsRef.current.has(threadId)) return
    deps.pendingChatSaveIdsRef.current.add(threadId)
    queueMicrotask(() => {
      if (!deps.pendingChatSaveIdsRef.current.delete(threadId)) return
      const latest = deps.chatThreadsRef.current.find((t) => t.id === threadId)
      if (
        !latest ||
        (!isMeaningfulChatThread(latest) &&
          !deps.persistedChatIdsRef.current.has(threadId))
      ) {
        return
      }
      deps.persistedChatIdsRef.current.add(threadId)
      deps.chatSyncQueueRef.current = deps.chatSyncQueueRef.current
        .then(() => saveDriveChatThread(latest))
        .catch(() => null)
    })
  }

  api.queueChatThreadDelete = function queueChatThreadDelete(threadId: string) {
    if (!deps.syncWithServer || !threadId) return
    deps.pendingChatSaveIdsRef.current.delete(threadId)
    deps.persistedChatIdsRef.current.delete(threadId)
    deps.chatSyncQueueRef.current = deps.chatSyncQueueRef.current
      .then(() => deleteDriveChatThread(threadId))
      .catch(() => false)
  }

  api.scheduleDocChatSave = function scheduleDocChatSave(docId: string) {
    if (!deps.syncWithServer || !docId) return
    if (deps.pendingDocChatSaveIdsRef.current.has(docId)) return
    deps.pendingDocChatSaveIdsRef.current.add(docId)
    queueMicrotask(() => {
      if (!deps.pendingDocChatSaveIdsRef.current.delete(docId)) return
      const latest = deps.docThreadsRef.current[docId]
      if (!latest) return
      deps.docChatSyncQueueRef.current = deps.docChatSyncQueueRef.current
        .then(() => saveDocChatHistory(docId, latest))
        .catch(() => false)
    })
  }

  api.queueDocChatDelete = function queueDocChatDelete(docId: string) {
    if (!deps.syncWithServer || !docId) return
    deps.pendingDocChatSaveIdsRef.current.delete(docId)
    deps.docChatSyncQueueRef.current = deps.docChatSyncQueueRef.current
      .then(() => deleteDocChatHistory(docId))
      .catch(() => false)
  }
}
