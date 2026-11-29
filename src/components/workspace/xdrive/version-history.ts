import { canMarkPersistedSourceSaved } from '#/components/apps/whiteboard/save-gate'
import { docEditDisposition } from '#/components/workspace/template-workspace-helpers'
import {
  buildInteractiveMarbleIframeDoc,
  byteSizeOf,
  countMarbleNodes,
  createVersion as createDocumentVersionApi,
  createLocalNamedVersion,
  listVersions as listDocumentVersionsApi,
  restoreVersion as restoreDocumentVersionApi,
  restoreLocalVersion,
} from '#/lib/marble'
import type { DocumentVersionSummary } from '#/lib/marble'
import type { MarbleCheckpoint, MarbleDocumentFile } from '#/lib/types'
import {
  coalesceCheckpoint,
  folderDiskPath,
  richEditorKind,
  shortSha,
  YOU,
} from '../workspace-model'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindVersionHistory(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.handleToggleVersionHistory = function handleToggleVersionHistory(
    doc: MarbleDocumentFile,
  ) {
    if (deps.historyOpenDocId === doc.id) {
      deps.setHistoryOpenDocId(null)
      return
    }
    deps.setHistoryOpenDocId(doc.id)
    if (!deps.syncWithServer) return
    deps.setHistoryLoadingDocId(doc.id)
    void api
      .enqueueDriveMutation(() => listDocumentVersionsApi(doc.id))
      .then((versions) => {
        deps.setVersionsByDocId((prev) => ({ ...prev, [doc.id]: versions }))
      })
      .catch((error) => {
        deps.setAgentStatus(
          error instanceof Error
            ? error.message
            : 'Could not load version history',
        )
      })
      .finally(() => {
        deps.setHistoryLoadingDocId((current) =>
          current === doc.id ? null : current,
        )
      })
  }

  api.applyRestoredDocumentSource = function applyRestoredDocumentSource(
    doc: MarbleDocumentFile,
    restoredSource: string,
    slug: string,
  ) {
    deps.sourceRef.current.set(doc.id, restoredSource)
    deps.whiteboardUncommittedRef.current.delete(doc.id)
    if (deps.livePreview?.docId === doc.id) {
      deps.previewRun.current += 1
      deps.setLivePreview(null)
    }
    if (deps.activeTabRef.current === doc.id) {
      deps.shownSourceRef.current = restoredSource
      if (!richEditorKind(doc)) {
        deps.setFrameDoc(
          buildInteractiveMarbleIframeDoc(restoredSource, {
            appSlug: slug,
            mode: deps.mode,
            permission: deps.permission,
            theme: deps.theme,
            selectedIds: deps.mode === 'source' ? deps.selectedIds : [],
            proposedIds: [],
          }),
        )
      }
    }
    api.patchFile(doc.id, (curr) => ({
      ...curr,
      source: restoredSource,
      nodeCount: countMarbleNodes(restoredSource),
      byteSize: byteSizeOf(restoredSource),
      version: curr.version + 1,
      updatedAt: new Date().toISOString(),
      syncState: 'saved',
      lastEditedBy: YOU,
    }))
  }

  api.handleCreateNamedVersion = async function handleCreateNamedVersion(
    doc: MarbleDocumentFile,
    label: string,
  ): Promise<DocumentVersionSummary[] | void> {
    if (!deps.syncWithServer) {
      const live =
        deps.allDocsRef.current.find((item) => item.id === doc.id) ?? doc
      const currentSource = deps.sourceRef.current.get(live.id) ?? live.source
      const { created, next } = createLocalNamedVersion({
        doc: live,
        source: currentSource,
        label,
        author: YOU.name,
        existing: deps.localHistoryByDocIdRef.current[live.id],
      })
      deps.localHistoryByDocIdRef.current = {
        ...deps.localHistoryByDocIdRef.current,
        [live.id]: next,
      }
      deps.setLocalHistoryByDocId((prev) => ({ ...prev, [live.id]: next }))
      deps.setAgentStatus(`Saved named version "${created.label ?? label}"`)
      return next.versions
    }
    const result = await api.enqueueDriveMutation(async () => {
      const live =
        deps.allDocsRef.current.find((item) => item.id === doc.id) ?? doc
      const folderPath = folderDiskPath(deps.foldersRef.current, live.folderId)
      const currentSource = deps.sourceRef.current.get(live.id) ?? live.source
      return createDocumentVersionApi({
        docId: live.id,
        slug: live.slug,
        folderPath,
        source: currentSource,
        label,
        author: YOU.name,
        title: live.title,
      })
    })
    deps.setVersionsByDocId((prev) => ({ ...prev, [doc.id]: result.versions }))
    deps.setAgentStatus(`Saved named version "${label}"`)
    return result.versions
  }

  api.handleRestoreDocumentVersion =
    async function handleRestoreDocumentVersion(
      doc: MarbleDocumentFile,
      version: DocumentVersionSummary,
    ): Promise<void> {
      if (
        api.refuseDocLifecycle(doc.id, 'edit', 'restoring a previous version')
      ) {
        throw new Error('Wait for the current file action to finish first.')
      }
      if (!deps.syncWithServer) {
        const live =
          deps.allDocsRef.current.find((item) => item.id === doc.id) ?? doc
        const currentSource = deps.sourceRef.current.get(live.id) ?? live.source
        const restored = restoreLocalVersion({
          doc: live,
          currentSource,
          versionId: version.id,
          author: YOU.name,
          existing: deps.localHistoryByDocIdRef.current[live.id],
        })
        deps.localHistoryByDocIdRef.current = {
          ...deps.localHistoryByDocIdRef.current,
          [live.id]: restored.next,
        }
        deps.setLocalHistoryByDocId((prev) => ({
          ...prev,
          [live.id]: restored.next,
        }))
        api.applyRestoredDocumentSource(
          live,
          restored.restoredSource,
          live.slug,
        )
        deps.setHistoryOpenDocId(null)
        deps.setAgentStatus(
          `Restored "${version.label || 'snapshot'}" (previous state saved to Version history)`,
        )
        return
      }
      const result = await api.enqueueDriveMutation(async () => {
        const live =
          deps.allDocsRef.current.find((item) => item.id === doc.id) ?? doc
        const folderPath = folderDiskPath(
          deps.foldersRef.current,
          live.folderId,
        )
        return restoreDocumentVersionApi({
          docId: live.id,
          versionId: version.id,
          slug: live.slug,
          folderPath,
          author: YOU.name,
        })
      })
      api.applyRestoredDocumentSource(doc, result.source, result.slug)
      deps.setVersionsByDocId((prev) => ({
        ...prev,
        [doc.id]: result.versions,
      }))
      deps.setHistoryOpenDocId(null)
      deps.setAgentStatus(
        `Restored "${version.label || 'snapshot'}" (previous state saved to Version history)`,
      )
    }

  api.handleRichAppSourceChange = function handleRichAppSourceChange(
    nextSource: string,
    label: string,
  ) {
    if (!deps.activeDoc) return
    if (api.refuseDocLifecycle(deps.activeDoc.id, 'edit', 'editing this file'))
      return
    const id = deps.activeDoc.id
    const prior = deps.sourceRef.current.get(id) ?? deps.activeDoc.source
    if (prior === nextSource) return
    deps.sourceRef.current.set(id, nextSource)
    deps.shownSourceRef.current = nextSource
    const checkpoint: MarbleCheckpoint = {
      sha: shortSha(),
      label,
      timestamp: Date.now(),
      author: YOU.name,
      opsCount: 1,
      source: nextSource,
    }
    const updatedDoc: MarbleDocumentFile = {
      ...deps.activeDoc,
      source: nextSource,
      nodeCount: countMarbleNodes(nextSource),
      byteSize: byteSizeOf(nextSource),
      version: deps.activeDoc.version + 1,
      updatedAt: new Date().toISOString(),
      syncState: 'saving',
      lastEditedBy: YOU,
      checkpoints: coalesceCheckpoint(deps.activeDoc.checkpoints, checkpoint, {
        type: 'setText',
      }),
    }
    api.patchFile(id, () => updatedDoc)
    api.persist(id, deps.activeDoc.slug, prior, [], nextSource, updatedDoc)
  }

  api.noteWhiteboardDraft = function noteWhiteboardDraft(docId: string) {
    if (docEditDisposition(docId, api.currentLifecyclePending()) === 'block')
      return
    deps.whiteboardUncommittedRef.current.add(docId)
    const doc = deps.allDocsRef.current.find((item) => item.id === docId)
    if (!doc || doc.syncState !== 'saved') return
    api.patchFile(docId, (item) => ({ ...item, syncState: 'saving' }))
  }

  api.clearWhiteboardDraft = function clearWhiteboardDraft(docId: string) {
    deps.whiteboardUncommittedRef.current.delete(docId)
    if (!api.docWriteSettled(docId)) return
    const displayed = deps.sourceRef.current.get(docId)
    const doc = deps.allDocsRef.current.find((item) => item.id === docId)
    if (!doc) return
    if (
      !canMarkPersistedSourceSaved({
        writtenSource: doc.source,
        displayedSource: displayed,
        saveOrLifecyclePending: false,
        editorAheadOfDisplayedSource: false,
      })
    ) {
      return
    }
    api.markDocSavedIfSettled(docId)
  }

  api.commitWhiteboardSource = function commitWhiteboardSource(
    docId: string,
    nextSource: string,
    label: string,
  ): boolean {
    const meta = deps.allDocsRef.current.find((doc) => doc.id === docId)
    if (!meta) {
      deps.whiteboardUncommittedRef.current.delete(docId)
      return false
    }
    if (api.refuseDocLifecycle(docId, 'edit', 'editing this file')) {
      deps.whiteboardUncommittedRef.current.delete(docId)
      return false
    }
    deps.whiteboardUncommittedRef.current.delete(docId)
    const prior = deps.sourceRef.current.get(docId) ?? meta.source
    if (prior === nextSource) {
      if (!deps.syncWithServer && api.docWriteSettled(docId))
        api.markDocSavedIfSettled(docId)
      return true
    }
    deps.sourceRef.current.set(docId, nextSource)
    if (deps.activeTabRef.current === docId)
      deps.shownSourceRef.current = nextSource
    const checkpoint: MarbleCheckpoint = {
      sha: shortSha(),
      label,
      timestamp: Date.now(),
      author: YOU.name,
      opsCount: 1,
      source: nextSource,
    }
    const updatedDoc: MarbleDocumentFile = {
      ...meta,
      source: nextSource,
      nodeCount: countMarbleNodes(nextSource),
      byteSize: byteSizeOf(nextSource),
      version: meta.version + 1,
      updatedAt: new Date().toISOString(),
      syncState: 'saving',
      lastEditedBy: YOU,
      checkpoints: coalesceCheckpoint(meta.checkpoints, checkpoint, {
        type: 'setText',
      }),
    }
    api.patchFile(docId, () => updatedDoc)
    if (!deps.syncWithServer) {
      if (
        canMarkPersistedSourceSaved({
          writtenSource: nextSource,
          displayedSource: deps.sourceRef.current.get(docId),
          saveOrLifecyclePending: !api.docWriteSettled(docId),
          editorAheadOfDisplayedSource:
            deps.whiteboardUncommittedRef.current.has(docId),
        })
      ) {
        api.markDocSavedIfSettled(docId)
      }
      return true
    }
    api.persist(docId, meta.slug, prior, [], nextSource, updatedDoc)
    return true
  }
}
