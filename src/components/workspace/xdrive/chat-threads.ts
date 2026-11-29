import type {
  DriveChatMode,
  DriveChatThread,
  ReasoningEffort,
} from '#/lib/ai/drive-chat-types'
import type { AIMessage, MarbleOpProposal } from '#/lib/types'
import { shortSha } from './stage'

export // Legacy localStorage key read once on first load to migrate existing Drive Chat threads to disk.
const CHAT_STORAGE_KEY = 'xdrive.drive-chat.threads.v1'

export const LEGACY_FAVORITE_MODELS_STORAGE_KEY =
  'xdrive.drive-chat.favorite-models.v1'

export function createBlankChatThread(
  modelId: string,
  reasoningEffort: ReasoningEffort = 'high',
  mode: DriveChatMode = 'review',
): DriveChatThread {
  const now = new Date().toISOString()
  return {
    id: `chat-${shortSha()}`,
    title: 'New chat',
    createdAt: now,
    updatedAt: now,
    modelId,
    reasoningEffort,
    mode,
    messages: [],
  }
}

export function isMeaningfulChatThread(thread: DriveChatThread): boolean {
  return (
    thread.messages.length > 0 ||
    Boolean(thread.pinned) ||
    (thread.title.trim().length > 0 && thread.title.trim() !== 'New chat')
  )
}

export function mergeProposalsWithThread(
  intentHistory: MarbleOpProposal[],
  messages: AIMessage[],
): MarbleOpProposal[] {
  const byId = new Map<string, MarbleOpProposal>()
  for (const proposal of intentHistory) {
    byId.set(proposal.id, proposal)
  }
  for (const msg of messages) {
    if (msg.proposal && !byId.has(msg.proposal.id)) {
      byId.set(msg.proposal.id, msg.proposal)
    }
  }
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
}

export function loadLegacyLocalStorageChatThreads(): {
  hasKey: boolean
  threads: DriveChatThread[]
} {
  if (typeof window === 'undefined') return { hasKey: false, threads: [] }
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY)
    if (raw === null) return { hasKey: false, threads: [] }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return { hasKey: true, threads: [] }
    }
    const threads = (parsed as DriveChatThread[]).map((item) => ({
      ...item,
      messages: (Array.isArray(item.messages) ? item.messages : []).map(
        (msg) => ({
          ...msg,
          isStreaming: false,
          streamingPhase: undefined,
        }),
      ),
    }))
    return { hasKey: true, threads }
  } catch {
    return { hasKey: true, threads: [] }
  }
}
