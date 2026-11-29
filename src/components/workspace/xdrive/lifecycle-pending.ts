import { getFolderAncestors } from '#/components/design-system'
import { docLifecycleRefusalMessage } from '#/components/workspace/template-workspace-helpers'
import type {
  DocLifecycleAction,
  DocLifecyclePendingSets,
} from '#/components/workspace/template-workspace-helpers'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindLifecyclePending(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.setDocRenamePending = function setDocRenamePending(
    docId: string,
    pending: boolean,
  ): void {
    if (pending) deps.pendingRenameDocIdsRef.current.add(docId)
    else deps.pendingRenameDocIdsRef.current.delete(docId)
    deps.setPendingRenameDocIds(new Set(deps.pendingRenameDocIdsRef.current))
  }

  api.setDocMovePending = function setDocMovePending(
    docId: string,
    pending: boolean,
  ): void {
    if (pending) deps.pendingMoveDocIdsRef.current.add(docId)
    else deps.pendingMoveDocIdsRef.current.delete(docId)
    deps.setPendingMoveDocIds(new Set(deps.pendingMoveDocIdsRef.current))
  }

  api.setDocTrashPending = function setDocTrashPending(
    docId: string,
    pending: boolean,
  ): void {
    if (pending) deps.pendingTrashDocIdsRef.current.add(docId)
    else deps.pendingTrashDocIdsRef.current.delete(docId)
    deps.setPendingTrashDocIds(new Set(deps.pendingTrashDocIdsRef.current))
  }

  api.setDocRestorePending = function setDocRestorePending(
    docId: string,
    pending: boolean,
  ): void {
    if (pending) deps.pendingRestoreDocIdsRef.current.add(docId)
    else deps.pendingRestoreDocIdsRef.current.delete(docId)
    deps.setPendingRestoreDocIds(new Set(deps.pendingRestoreDocIdsRef.current))
  }

  api.setDocPermanentDeletePending = function setDocPermanentDeletePending(
    docId: string,
    pending: boolean,
  ): void {
    if (pending) deps.pendingPermanentDeleteDocIdsRef.current.add(docId)
    else deps.pendingPermanentDeleteDocIdsRef.current.delete(docId)
    deps.setPendingPermanentDeleteDocIds(
      new Set(deps.pendingPermanentDeleteDocIdsRef.current),
    )
  }

  api.setDocSaveAsTemplatePending = function setDocSaveAsTemplatePending(
    docId: string,
    pending: boolean,
  ): void {
    if (pending) deps.pendingSaveAsTemplateDocIdsRef.current.add(docId)
    else deps.pendingSaveAsTemplateDocIdsRef.current.delete(docId)
    deps.setPendingSaveAsTemplateDocIds(
      new Set(deps.pendingSaveAsTemplateDocIdsRef.current),
    )
  }

  api.currentLifecyclePending =
    function currentLifecyclePending(): DocLifecyclePendingSets {
      return {
        trash: deps.pendingTrashDocIdsRef.current,
        restore: deps.pendingRestoreDocIdsRef.current,
        delete: deps.pendingPermanentDeleteDocIdsRef.current,
        move: deps.pendingMoveDocIdsRef.current,
        rename: deps.pendingRenameDocIdsRef.current,
        saveAsTemplate: deps.pendingSaveAsTemplateDocIdsRef.current,
      }
    }

  api.refuseDocLifecycle = function refuseDocLifecycle(
    docId: string,
    next: DocLifecycleAction,
    action: string,
  ): boolean {
    const message = docLifecycleRefusalMessage(
      docId,
      next,
      action,
      api.currentLifecyclePending(),
    )
    if (!message) return false
    deps.setAgentStatus(message)
    return true
  }

  api.setFoldersPending = function setFoldersPending(
    ids: Iterable<string>,
    pending: boolean,
  ): void {
    for (const id of ids) {
      if (pending) deps.pendingFolderIdsRef.current.add(id)
      else deps.pendingFolderIdsRef.current.delete(id)
    }
    deps.setPendingFolderIds(new Set(deps.pendingFolderIdsRef.current))
  }

  api.isFolderOrAncestorPending = function isFolderOrAncestorPending(
    folderId: string | null | undefined,
  ): boolean {
    if (!folderId) return false
    return getFolderAncestors(deps.foldersRef.current, folderId).some((f) =>
      deps.pendingFolderIdsRef.current.has(f.id),
    )
  }
}
