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
import { YOU } from './constants'
import type { XDriveWorkspaceContext } from './context'
import { coalesceCheckpoint, folderDiskPath, richEditorKind } from './documents'
import { shortSha } from './stage'

export function bindVersionHistoryActions(ctx: XDriveWorkspaceContext) {
  ctx.handleToggleVersionHistory = function handleToggleVersionHistory(
    doc: MarbleDocumentFile,
  ) {
    const {
      enqueueDriveMutation,
      historyOpenDocId,
      setAgentStatus,
      setHistoryLoadingDocId,
      setHistoryOpenDocId,
      setVersionsByDocId,
      syncWithServer,
    } = ctx

    if (historyOpenDocId === doc.id) {
      setHistoryOpenDocId(null)
      return
    }
    setHistoryOpenDocId(doc.id)
    if (!syncWithServer) return
    setHistoryLoadingDocId(doc.id)
    void enqueueDriveMutation(() => listDocumentVersionsApi(doc.id))
      .then((versions) => {
        setVersionsByDocId((prev) => ({ ...prev, [doc.id]: versions }))
      })
      .catch((error) => {
        setAgentStatus(
          error instanceof Error
            ? error.message
            : 'Could not load version history',
        )
      })
      .finally(() => {
        setHistoryLoadingDocId((current) =>
          current === doc.id ? null : current,
        )
      })
  }

  ctx.applyRestoredDocumentSource = function applyRestoredDocumentSource(
    doc: MarbleDocumentFile,
    restoredSource: string,
    slug: string,
  ) {
    const {
      activeTabRef,
      livePreview,
      mode,
      patchFile,
      permission,
      previewRun,
      selectedIds,
      setFrameDoc,
      setLivePreview,
      shownSourceRef,
      sourceRef,
      theme,
      whiteboardUncommittedRef,
    } = ctx

    sourceRef.current.set(doc.id, restoredSource)
    whiteboardUncommittedRef.current.delete(doc.id)
    if (livePreview?.docId === doc.id) {
      previewRun.current += 1
      setLivePreview(null)
    }
    if (activeTabRef.current === doc.id) {
      shownSourceRef.current = restoredSource
      if (!richEditorKind(doc)) {
        setFrameDoc(
          buildInteractiveMarbleIframeDoc(restoredSource, {
            appSlug: slug,
            mode,
            permission,
            theme,
            selectedIds: mode === 'source' ? selectedIds : [],
            proposedIds: [],
          }),
        )
      }
    }
    patchFile(doc.id, (curr) => ({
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

  ctx.handleCreateNamedVersion = async function handleCreateNamedVersion(
    doc: MarbleDocumentFile,
    label: string,
  ): Promise<DocumentVersionSummary[] | void> {
    const {
      allDocsRef,
      enqueueDriveMutation,
      foldersRef,
      localHistoryByDocIdRef,
      setAgentStatus,
      setLocalHistoryByDocId,
      setVersionsByDocId,
      sourceRef,
      syncWithServer,
    } = ctx

    if (!syncWithServer) {
      const live = allDocsRef.current.find((item) => item.id === doc.id) ?? doc
      const currentSource = sourceRef.current.get(live.id) ?? live.source
      const { created, next } = createLocalNamedVersion({
        doc: live,
        source: currentSource,
        label,
        author: YOU.name,
        existing: localHistoryByDocIdRef.current[live.id],
      })
      localHistoryByDocIdRef.current = {
        ...localHistoryByDocIdRef.current,
        [live.id]: next,
      }
      setLocalHistoryByDocId((prev) => ({ ...prev, [live.id]: next }))
      setAgentStatus(`Saved named version "${created.label ?? label}"`)
      return next.versions
    }
    const result = await enqueueDriveMutation(async () => {
      const live = allDocsRef.current.find((item) => item.id === doc.id) ?? doc
      const folderPath = folderDiskPath(foldersRef.current, live.folderId)
      const currentSource = sourceRef.current.get(live.id) ?? live.source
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
    setVersionsByDocId((prev) => ({ ...prev, [doc.id]: result.versions }))
    setAgentStatus(`Saved named version "${label}"`)
    return result.versions
  }

  ctx.handleRestoreDocumentVersion =
    async function handleRestoreDocumentVersion(
      doc: MarbleDocumentFile,
      version: DocumentVersionSummary,
    ): Promise<void> {
      const {
        allDocsRef,
        applyRestoredDocumentSource,
        enqueueDriveMutation,
        foldersRef,
        localHistoryByDocIdRef,
        refuseDocLifecycle,
        setAgentStatus,
        setHistoryOpenDocId,
        setLocalHistoryByDocId,
        setVersionsByDocId,
        sourceRef,
        syncWithServer,
      } = ctx

      if (refuseDocLifecycle(doc.id, 'edit', 'restoring a previous version')) {
        throw new Error('Wait for the current file action to finish first.')
      }
      if (!syncWithServer) {
        const live =
          allDocsRef.current.find((item) => item.id === doc.id) ?? doc
        const currentSource = sourceRef.current.get(live.id) ?? live.source
        const restored = restoreLocalVersion({
          doc: live,
          currentSource,
          versionId: version.id,
          author: YOU.name,
          existing: localHistoryByDocIdRef.current[live.id],
        })
        localHistoryByDocIdRef.current = {
          ...localHistoryByDocIdRef.current,
          [live.id]: restored.next,
        }
        setLocalHistoryByDocId((prev) => ({
          ...prev,
          [live.id]: restored.next,
        }))
        applyRestoredDocumentSource(live, restored.restoredSource, live.slug)
        setHistoryOpenDocId(null)
        setAgentStatus(
          `Restored "${version.label || 'snapshot'}" (previous state saved to Version history)`,
        )
        return
      }
      const result = await enqueueDriveMutation(async () => {
        const live =
          allDocsRef.current.find((item) => item.id === doc.id) ?? doc
        const folderPath = folderDiskPath(foldersRef.current, live.folderId)
        return restoreDocumentVersionApi({
          docId: live.id,
          versionId: version.id,
          slug: live.slug,
          folderPath,
          author: YOU.name,
        })
      })
      applyRestoredDocumentSource(doc, result.source, result.slug)
      setVersionsByDocId((prev) => ({ ...prev, [doc.id]: result.versions }))
      setHistoryOpenDocId(null)
      setAgentStatus(
        `Restored "${version.label || 'snapshot'}" (previous state saved to Version history)`,
      )
    }

  ctx.handleRichAppSourceChange = function handleRichAppSourceChange(
    nextSource: string,
    label: string,
  ) {
    const {
      activeDoc,
      patchFile,
      persist,
      refuseDocLifecycle,
      shownSourceRef,
      sourceRef,
    } = ctx

    if (!activeDoc) return
    if (refuseDocLifecycle(activeDoc.id, 'edit', 'editing this file')) return
    const id = activeDoc.id
    const prior = sourceRef.current.get(id) ?? activeDoc.source
    if (prior === nextSource) return
    sourceRef.current.set(id, nextSource)
    shownSourceRef.current = nextSource
    const checkpoint: MarbleCheckpoint = {
      sha: shortSha(),
      label,
      timestamp: Date.now(),
      author: YOU.name,
      opsCount: 1,
      source: nextSource,
    }
    const updatedDoc: MarbleDocumentFile = {
      ...activeDoc,
      source: nextSource,
      nodeCount: countMarbleNodes(nextSource),
      byteSize: byteSizeOf(nextSource),
      version: activeDoc.version + 1,
      updatedAt: new Date().toISOString(),
      syncState: 'saving',
      lastEditedBy: YOU,
      checkpoints: coalesceCheckpoint(activeDoc.checkpoints, checkpoint, {
        type: 'setText',
      }),
    }
    patchFile(id, () => updatedDoc)
    persist(id, activeDoc.slug, prior, [], nextSource, updatedDoc)
  }

  ctx.noteWhiteboardDraft = function noteWhiteboardDraft(docId: string) {
    const {
      allDocsRef,
      currentLifecyclePending,
      patchFile,
      whiteboardUncommittedRef,
    } = ctx

    if (docEditDisposition(docId, currentLifecyclePending()) === 'block') return
    whiteboardUncommittedRef.current.add(docId)
    const doc = allDocsRef.current.find((item) => item.id === docId)
    if (!doc || doc.syncState !== 'saved') return
    patchFile(docId, (item) => ({ ...item, syncState: 'saving' }))
  }

  ctx.clearWhiteboardDraft = function clearWhiteboardDraft(docId: string) {
    const {
      allDocsRef,
      docWriteSettled,
      markDocSavedIfSettled,
      sourceRef,
      whiteboardUncommittedRef,
    } = ctx

    whiteboardUncommittedRef.current.delete(docId)
    if (!docWriteSettled(docId)) return
    const displayed = sourceRef.current.get(docId)
    const doc = allDocsRef.current.find((item) => item.id === docId)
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
    markDocSavedIfSettled(docId)
  }

  ctx.commitWhiteboardSource = function commitWhiteboardSource(
    docId: string,
    nextSource: string,
    label: string,
  ): boolean {
    const {
      activeTabRef,
      allDocsRef,
      docWriteSettled,
      markDocSavedIfSettled,
      patchFile,
      persist,
      refuseDocLifecycle,
      shownSourceRef,
      sourceRef,
      syncWithServer,
      whiteboardUncommittedRef,
    } = ctx

    const meta = allDocsRef.current.find((doc) => doc.id === docId)
    if (!meta) {
      whiteboardUncommittedRef.current.delete(docId)
      return false
    }
    if (refuseDocLifecycle(docId, 'edit', 'editing this file')) {
      whiteboardUncommittedRef.current.delete(docId)
      return false
    }
    whiteboardUncommittedRef.current.delete(docId)
    const prior = sourceRef.current.get(docId) ?? meta.source
    if (prior === nextSource) {
      if (!syncWithServer && docWriteSettled(docId))
        markDocSavedIfSettled(docId)
      return true
    }
    sourceRef.current.set(docId, nextSource)
    if (activeTabRef.current === docId) shownSourceRef.current = nextSource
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
    patchFile(docId, () => updatedDoc)
    if (!syncWithServer) {
      if (
        canMarkPersistedSourceSaved({
          writtenSource: nextSource,
          displayedSource: sourceRef.current.get(docId),
          saveOrLifecyclePending: !docWriteSettled(docId),
          editorAheadOfDisplayedSource:
            whiteboardUncommittedRef.current.has(docId),
        })
      ) {
        markDocSavedIfSettled(docId)
      }
      return true
    }
    persist(docId, meta.slug, prior, [], nextSource, updatedDoc)
    return true
  }
}
