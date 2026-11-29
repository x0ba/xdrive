import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'
import { bindLifecyclePending } from './lifecycle-pending'
import { bindChatStore } from './chat-store'
import { bindServerSync } from './server-sync'
import { bindRouteState } from './route-state'
import { bindProviderStatus } from './provider-status'
import { bindNavigation } from './navigation'
import { bindDriveSync } from './drive-sync'
import { bindCollaboration } from './collaboration'
import { bindFileOrganization } from './file-organization'
import { bindDriveChat } from './drive-chat'
import { bindVersionHistory } from './version-history'

export function bindWorkspaceActions(deps: WorkspaceDeps, api: WorkspaceApi) {
  bindLifecyclePending(deps, api)
  bindChatStore(deps, api)
  bindServerSync(deps, api)
  bindRouteState(deps, api)
  bindProviderStatus(deps, api)
  bindNavigation(deps, api)
  bindDriveSync(deps, api)
  bindCollaboration(deps, api)
  bindFileOrganization(deps, api)
  bindDriveChat(deps, api)
  bindVersionHistory(deps, api)
}
