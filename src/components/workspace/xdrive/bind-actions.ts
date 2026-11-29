import type { XDriveWorkspaceContext } from './context'
import { bindPendingLifecycle } from './pending-lifecycle'
import { bindChatSync } from './chat-sync'
import { bindWorkspaceLoader } from './workspace-loader'
import { bindDocLookup } from './doc-lookup'
import { bindRoutingActions } from './routing-actions'
import { bindProviderActions } from './provider-actions'
import { bindDocumentPersistence } from './document-persistence'
import { bindCollaborationActions } from './collaboration-actions'
import { bindFileActions } from './file-actions'
import { bindTrashActions } from './trash-actions'
import { bindDriveChatActions } from './drive-chat-actions'
import { bindVersionHistoryActions } from './version-history-actions'

export function bindXDriveWorkspaceActions(ctx: XDriveWorkspaceContext) {
  bindPendingLifecycle(ctx)
  bindChatSync(ctx)
  bindWorkspaceLoader(ctx)
  bindDocLookup(ctx)
  bindRoutingActions(ctx)
  bindProviderActions(ctx)
  bindDocumentPersistence(ctx)
  bindCollaborationActions(ctx)
  bindFileActions(ctx)
  bindTrashActions(ctx)
  bindDriveChatActions(ctx)
  bindVersionHistoryActions(ctx)
}
