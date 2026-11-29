import {
  deleteDocChatHistory,
  deleteDriveChatThread,
  saveDocChatHistory,
  saveDriveChatThread,
} from '#/lib/ai/chat-history-client'
import type { DriveChatThread } from '#/lib/ai/drive-chat-types'
import type { AIMessage } from '#/lib/types'
import { isMeaningfulChatThread } from './chat-threads'
import type { XDriveWorkspaceContext } from './context'

export function bindChatSync(ctx: XDriveWorkspaceContext) {
  ctx.updateChatThreads = function updateChatThreads(
    updater: (prev: DriveChatThread[]) => DriveChatThread[],
  ) {
    const { chatThreadsRef, setChatThreads } = ctx

    const next = updater(chatThreadsRef.current)
    chatThreadsRef.current = next
    setChatThreads(next)
    return next
  }

  ctx.updateDocThreads = function updateDocThreads(
    updater: (
      prev: Partial<Record<string, AIMessage[]>>,
    ) => Partial<Record<string, AIMessage[]>>,
  ) {
    const { docThreadsRef, setThreads } = ctx

    const next = updater(docThreadsRef.current)
    docThreadsRef.current = next
    setThreads(next)
    return next
  }

  ctx.scheduleChatThreadSave = function scheduleChatThreadSave(
    threadId: string,
  ) {
    const {
      chatSyncQueueRef,
      chatThreadsRef,
      pendingChatSaveIdsRef,
      persistedChatIdsRef,
      syncWithServer,
    } = ctx

    if (!syncWithServer || !threadId) return
    if (pendingChatSaveIdsRef.current.has(threadId)) return
    pendingChatSaveIdsRef.current.add(threadId)
    queueMicrotask(() => {
      if (!pendingChatSaveIdsRef.current.delete(threadId)) return
      const latest = chatThreadsRef.current.find((t) => t.id === threadId)
      if (
        !latest ||
        (!isMeaningfulChatThread(latest) &&
          !persistedChatIdsRef.current.has(threadId))
      ) {
        return
      }
      persistedChatIdsRef.current.add(threadId)
      chatSyncQueueRef.current = chatSyncQueueRef.current
        .then(() => saveDriveChatThread(latest))
        .catch(() => null)
    })
  }

  ctx.queueChatThreadDelete = function queueChatThreadDelete(threadId: string) {
    const {
      chatSyncQueueRef,
      pendingChatSaveIdsRef,
      persistedChatIdsRef,
      syncWithServer,
    } = ctx

    if (!syncWithServer || !threadId) return
    pendingChatSaveIdsRef.current.delete(threadId)
    persistedChatIdsRef.current.delete(threadId)
    chatSyncQueueRef.current = chatSyncQueueRef.current
      .then(() => deleteDriveChatThread(threadId))
      .catch(() => false)
  }

  ctx.scheduleDocChatSave = function scheduleDocChatSave(docId: string) {
    const {
      docChatSyncQueueRef,
      docThreadsRef,
      pendingDocChatSaveIdsRef,
      syncWithServer,
    } = ctx

    if (!syncWithServer || !docId) return
    if (pendingDocChatSaveIdsRef.current.has(docId)) return
    pendingDocChatSaveIdsRef.current.add(docId)
    queueMicrotask(() => {
      if (!pendingDocChatSaveIdsRef.current.delete(docId)) return
      const latest = docThreadsRef.current[docId]
      if (!latest) return
      docChatSyncQueueRef.current = docChatSyncQueueRef.current
        .then(() => saveDocChatHistory(docId, latest))
        .catch(() => false)
    })
  }

  ctx.queueDocChatDelete = function queueDocChatDelete(docId: string) {
    const { docChatSyncQueueRef, pendingDocChatSaveIdsRef, syncWithServer } =
      ctx

    if (!syncWithServer || !docId) return
    pendingDocChatSaveIdsRef.current.delete(docId)
    docChatSyncQueueRef.current = docChatSyncQueueRef.current
      .then(() => deleteDocChatHistory(docId))
      .catch(() => false)
  }
}
