import { getFolderAncestors } from '#/components/design-system'
import { docLifecycleRefusalMessage } from '#/components/workspace/template-workspace-helpers'
import type {
  DocLifecycleAction,
  DocLifecyclePendingSets,
} from '#/components/workspace/template-workspace-helpers'
import type { XDriveWorkspaceContext } from './context'

export function bindPendingLifecycle(ctx: XDriveWorkspaceContext) {
  ctx.setDocRenamePending = function setDocRenamePending(
    docId: string,
    pending: boolean,
  ): void {
    const { pendingRenameDocIdsRef, setPendingRenameDocIds } = ctx

    if (pending) pendingRenameDocIdsRef.current.add(docId)
    else pendingRenameDocIdsRef.current.delete(docId)
    setPendingRenameDocIds(new Set(pendingRenameDocIdsRef.current))
  }

  ctx.setDocMovePending = function setDocMovePending(
    docId: string,
    pending: boolean,
  ): void {
    const { pendingMoveDocIdsRef, setPendingMoveDocIds } = ctx

    if (pending) pendingMoveDocIdsRef.current.add(docId)
    else pendingMoveDocIdsRef.current.delete(docId)
    setPendingMoveDocIds(new Set(pendingMoveDocIdsRef.current))
  }

  ctx.setDocTrashPending = function setDocTrashPending(
    docId: string,
    pending: boolean,
  ): void {
    const { pendingTrashDocIdsRef, setPendingTrashDocIds } = ctx

    if (pending) pendingTrashDocIdsRef.current.add(docId)
    else pendingTrashDocIdsRef.current.delete(docId)
    setPendingTrashDocIds(new Set(pendingTrashDocIdsRef.current))
  }

  ctx.setDocRestorePending = function setDocRestorePending(
    docId: string,
    pending: boolean,
  ): void {
    const { pendingRestoreDocIdsRef, setPendingRestoreDocIds } = ctx

    if (pending) pendingRestoreDocIdsRef.current.add(docId)
    else pendingRestoreDocIdsRef.current.delete(docId)
    setPendingRestoreDocIds(new Set(pendingRestoreDocIdsRef.current))
  }

  ctx.setDocPermanentDeletePending = function setDocPermanentDeletePending(
    docId: string,
    pending: boolean,
  ): void {
    const { pendingPermanentDeleteDocIdsRef, setPendingPermanentDeleteDocIds } =
      ctx

    if (pending) pendingPermanentDeleteDocIdsRef.current.add(docId)
    else pendingPermanentDeleteDocIdsRef.current.delete(docId)
    setPendingPermanentDeleteDocIds(
      new Set(pendingPermanentDeleteDocIdsRef.current),
    )
  }

  ctx.setDocSaveAsTemplatePending = function setDocSaveAsTemplatePending(
    docId: string,
    pending: boolean,
  ): void {
    const { pendingSaveAsTemplateDocIdsRef, setPendingSaveAsTemplateDocIds } =
      ctx

    if (pending) pendingSaveAsTemplateDocIdsRef.current.add(docId)
    else pendingSaveAsTemplateDocIdsRef.current.delete(docId)
    setPendingSaveAsTemplateDocIds(
      new Set(pendingSaveAsTemplateDocIdsRef.current),
    )
  }

  ctx.currentLifecyclePending =
    function currentLifecyclePending(): DocLifecyclePendingSets {
      const {
        pendingMoveDocIdsRef,
        pendingPermanentDeleteDocIdsRef,
        pendingRenameDocIdsRef,
        pendingRestoreDocIdsRef,
        pendingSaveAsTemplateDocIdsRef,
        pendingTrashDocIdsRef,
      } = ctx

      return {
        trash: pendingTrashDocIdsRef.current,
        restore: pendingRestoreDocIdsRef.current,
        delete: pendingPermanentDeleteDocIdsRef.current,
        move: pendingMoveDocIdsRef.current,
        rename: pendingRenameDocIdsRef.current,
        saveAsTemplate: pendingSaveAsTemplateDocIdsRef.current,
      }
    }

  ctx.refuseDocLifecycle = function refuseDocLifecycle(
    docId: string,
    next: DocLifecycleAction,
    action: string,
  ): boolean {
    const { currentLifecyclePending, setAgentStatus } = ctx

    const message = docLifecycleRefusalMessage(
      docId,
      next,
      action,
      currentLifecyclePending(),
    )
    if (!message) return false
    setAgentStatus(message)
    return true
  }

  ctx.setFoldersPending = function setFoldersPending(
    ids: Iterable<string>,
    pending: boolean,
  ): void {
    const { pendingFolderIdsRef, setPendingFolderIds } = ctx

    for (const id of ids) {
      if (pending) pendingFolderIdsRef.current.add(id)
      else pendingFolderIdsRef.current.delete(id)
    }
    setPendingFolderIds(new Set(pendingFolderIdsRef.current))
  }

  ctx.isFolderOrAncestorPending = function isFolderOrAncestorPending(
    folderId: string | null | undefined,
  ): boolean {
    const { foldersRef, pendingFolderIdsRef } = ctx

    if (!folderId) return false
    return getFolderAncestors(foldersRef.current, folderId).some((f) =>
      pendingFolderIdsRef.current.has(f.id),
    )
  }
}
