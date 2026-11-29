import type { MarbleIntentRequest } from '#/components/collaborator'
import {
  applyServerImportDocumentReply,
  deriveDocIsTemplate,
} from '#/components/workspace/template-workspace-helpers'
import { reasoningEffortForModel } from '#/lib/ai/drive-chat-client'
import type { ReasoningEffort } from '#/lib/ai/drive-chat-types'
import {
  applyMarbleOpsClient,
  byteSizeOf,
  countMarbleNodes,
  createImportedDocumentFile,
  DOCUMENT_DESIGN_SYSTEM_SLUG,
  DOCUMENT_DONTS_SYSTEM_SLUG,
  duplicateMarbleTemplate,
  generateMarbleCollaboration,
  MarbleCollaborationError,
  retitleImportedMarbleDraft,
} from '#/lib/marble'
import type { ImportedMarbleDraft, MarbleActionKind } from '#/lib/marble'
import type {
  AIMessage,
  AIProviderId,
  MarbleCheckpoint,
  MarbleDocumentFile,
  MarbleOp,
  MarbleOpProposal,
  SelectedMarbleElement,
  SketchAnnotation,
} from '#/lib/types'
import {
  actionForIntent,
  adoptDocument,
  canCommit,
  cleanStageNote,
  elementsFromSource,
  folderDiskPath,
  measureNodes,
  messageId,
  providerFor,
  shortSha,
  uniqueSlugForDocs,
  YOU,
} from '../workspace-model'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindCollaboration(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.measureFrame = function measureFrame(frame: HTMLIFrameElement) {
    deps.frameRef.current = frame
    const id = deps.activeTabRef.current
    const doc = deps.libraryRef.current.find((item) => item.id === id)
    if (!doc) return
    const ids = (deps.selection[doc.id] ?? []).map((element) => element.id)
    deps.setStageNodes(
      measureNodes(
        frame,
        deps.sourceRef.current.get(doc.id) ?? doc.source,
        ids,
      ),
    )
  }

  api.playStages = function playStages(
    docId: string,
    assistant: AIMessage,
    fullOps: MarbleOp[],
  ) {
    const stages = assistant.stages ?? []
    const run = ++deps.previewRun.current
    const total = Math.max(stages.length, 1)
    for (let index = 0; index < total; index += 1) {
      const timer = window.setTimeout(
        () => {
          if (deps.previewRun.current !== run) return
          const done = index === total - 1
          api.updateDocThreads((prev) => {
            const current = prev[docId] ?? []
            return {
              ...prev,
              [docId]: current.map((message) => {
                if (
                  message.id !== assistant.id ||
                  !message.proposal ||
                  !message.stages
                ) {
                  return message
                }
                if (
                  message.proposal.status === 'committed' ||
                  message.proposal.status === 'discarded'
                ) {
                  return message
                }
                const nextStages = message.stages.map((stage, stageIndex) =>
                  stageIndex <= index ? { ...stage, completed: true } : stage,
                )
                const currentStage = nextStages.at(index)
                const note = currentStage
                  ? `Stage ${index + 1} of ${total}: ${currentStage.note}`
                  : message.proposal.note
                const proposal: MarbleOpProposal = {
                  ...message.proposal,
                  status: done ? 'proposed' : 'thinking',
                  stage: `Stage ${index + 1} of ${total}`,
                  note,
                }
                return { ...message, stages: nextStages, proposal }
              }),
            }
          })
          const completedOps = stages
            .slice(0, index + 1)
            .flatMap((stage) => stage.ops)
          deps.setLivePreview({
            docId,
            run,
            ops: done ? fullOps : completedOps,
          })
          if (done) {
            api.scheduleDocChatSave(docId)
            const proposal = assistant.proposal
            if (proposal) {
              api.rememberProposal(docId, {
                ...proposal,
                status: 'proposed',
                stage: `Stage ${total} of ${total}`,
              })
            }
          }
        },
        420 * (index + 1),
      )
      deps.timers.current.push(timer)
    }
  }

  api.collaborate = async function collaborate(input: {
    doc: MarbleDocumentFile | null
    instruction: string
    model: string
    providerId: AIProviderId
    action?: MarbleActionKind
    selectedElements?: SelectedMarbleElement[]
    sketchAnnotations?: SketchAnnotation[]
    targetFolderId?: string | null
    reasoningEffort?: ReasoningEffort
  }) {
    const instruction = input.instruction.trim()
    if (!instruction) return
    const selectedChatModel =
      deps.driveChatModels.find((item) => item.id === input.model) ??
      deps.driveChatModels.find((item) => item.connected) ??
      deps.driveChatModels.at(0)
    const reasoningEffort = reasoningEffortForModel(
      selectedChatModel,
      input.reasoningEffort ?? deps.chatReasoningEffort,
    )
    deps.setAgentStatus(null)
    api.setAiSidebarOpen(true)
    const user: AIMessage = {
      id: messageId('user'),
      role: 'user',
      content: instruction,
      timestamp: new Date().toISOString(),
      modelId: input.model,
      providerId: input.providerId,
      attachedElements: input.selectedElements,
      attachedSketches: input.sketchAnnotations,
    }
    const threadId = input.doc?.id ?? 'drive'
    const providerTag =
      input.providerId === 'grok-build'
        ? `Grok Build ACP (${input.model.replace(/^grok-build\//, '')})`
        : input.providerId === 'opencode-go'
          ? `${deps.openCodeGoStatus?.transport === 'http-fallback' ? 'OpenCode Go' : 'OpenCode ACP'} (${input.model.replace(/^opencode-go\/(?:opencode\/)?/, '')})`
          : `Antigravity ACP (${input.model.replace(/^antigravity\//, '')})`
    const startedAt = Date.now()
    api.upsertThreadMessage(threadId, user)
    deps.setThinkingState({
      threadId,
      phase: 'thinking',
      label: `Thinking… · ${providerTag}`,
      elapsedMs: 0,
    })
    const elapsedTicker = window.setInterval(() => {
      deps.setThinkingState((current) =>
        current?.threadId === threadId
          ? { ...current, elapsedMs: Date.now() - startedAt }
          : current,
      )
    }, 1000)
    try {
      const liveEvergreen = deps.libraryRef.current.filter(
        (item) =>
          item.isEvergreen ||
          item.slug === DOCUMENT_DESIGN_SYSTEM_SLUG ||
          item.slug === DOCUMENT_DONTS_SYSTEM_SLUG,
      )
      const result = await generateMarbleCollaboration({
        source: input.doc?.source ?? '',
        instruction,
        modelId: input.model,
        providerId: input.providerId,
        reasoningEffort,
        sessionId: input.doc?.slug ?? threadId,
        action: input.action,
        selectedElements: input.selectedElements,
        sketchAnnotations: input.sketchAnnotations,
        evergreenDocs: liveEvergreen,
        onProgress: (progress) => {
          deps.setThinkingState((current) => {
            if (current && current.threadId !== threadId) return current
            return {
              threadId,
              phase: progress.phase,
              label: `${progress.label} · ${providerTag}`,
              detail: progress.thoughtSnippet ?? current?.detail,
              elapsedMs: progress.elapsedMs ?? Date.now() - startedAt,
            }
          })
        },
      })
      if (result.newDocument) {
        const adopted = adoptDocument(
          result.newDocument,
          deps.allDocsRef.current,
        )
        const resolvedFolderId =
          input.targetFolderId !== undefined
            ? input.targetFolderId
            : deps.currentFolderId
        const targetFolder = resolvedFolderId
          ? deps.folders.find((f) => f.id === resolvedFolderId)
          : null
        const committedProposal: MarbleOpProposal = {
          ...result.proposal,
          status: 'committed',
        }
        const created: MarbleDocumentFile = api.placePendingFirstSave({
          ...adopted,
          folderId: targetFolder ? targetFolder.id : null,
          folder: targetFolder ? targetFolder.name : 'My Drive',
          intentHistory: [committedProposal],
        })
        deps.allDocsRef.current = [created, ...deps.allDocsRef.current]
        deps.setDocs((prev) => [created, ...prev])
        api.openDocument(created.id, { doc: created })
        const assistant: AIMessage = {
          id: messageId('assistant'),
          role: 'assistant',
          content: result.proposal.note,
          timestamp: new Date().toISOString(),
          modelId: result.runtime?.modelId ?? input.model,
          providerId: input.providerId,
          runtimeSource: result.source,
          thoughts: result.thoughts,
          proposal: committedProposal,
          stages: result.stages.map((stage) => ({ ...stage, completed: true })),
        }
        api.updateDocThreads((prev) => ({
          ...prev,
          [created.id]: [user, assistant],
        }))
        api.scheduleDocChatSave(created.id)
        api.persist(
          created.id,
          created.slug,
          created.source,
          [],
          created.source,
          created,
        )
        deps.setAgentStatus(`Opened ${created.fileName}`)
        return
      }
      if (!input.doc) {
        deps.setAgentStatus('Name a document, or ask for a new .mrbl app.')
        return
      }
      const stages = (
        result.stages.length > 0
          ? result.stages
          : [
              {
                stageNumber: 1,
                totalStages: 1,
                note: result.proposal.note,
                ops: result.proposal.ops,
                completed: false,
              },
            ]
      ).map((stage, index, all) => ({
        ...stage,
        stageNumber: index + 1,
        totalStages: all.length,
        note: cleanStageNote(stage.note),
        completed: false,
      }))
      let inverse = result.proposal.inverseOps
      if (
        (!inverse || inverse.length === 0) &&
        result.proposal.ops.length > 0
      ) {
        try {
          inverse = applyMarbleOpsClient(
            input.doc.source,
            result.proposal.ops,
          ).inverseOps
        } catch {
          inverse = result.proposal.inverseOps
        }
      }
      const proposal: MarbleOpProposal = {
        ...result.proposal,
        inverseOps: inverse,
        status: 'thinking',
        stage: `Stage 1 of ${stages.length}`,
        note: `Stage 1 of ${stages.length}: ${stages[0]?.note ?? result.proposal.note}`,
      }
      const assistant: AIMessage = {
        id: messageId('assistant'),
        role: 'assistant',
        content: result.proposal.note,
        timestamp: new Date().toISOString(),
        modelId: result.runtime?.modelId ?? input.model,
        providerId: input.providerId,
        runtimeSource: result.source,
        thoughts: result.thoughts,
        stages,
        proposal,
      }
      api.upsertThreadMessage(input.doc.id, assistant)
      api.rememberProposal(input.doc.id, proposal)
      api.playStages(input.doc.id, assistant, proposal.ops)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'The collaborator failed'
      if (error instanceof MarbleCollaborationError) {
        if (
          input.providerId === 'grok-build' &&
          (error.code === 'AUTH_REQUIRED' || error.code === 'BINARY_MISSING')
        ) {
          void api.refreshGrokBuild(true)
        } else if (
          input.providerId === 'opencode-go' &&
          (error.code === 'AUTH_REQUIRED' ||
            error.code === 'BINARY_MISSING' ||
            error.code === 'ENTITLEMENT_REQUIRED' ||
            error.code === 'RATE_LIMITED')
        ) {
          void api.refreshOpenCodeGo(true)
        } else if (
          error.code === 'AUTH_REQUIRED' ||
          error.code === 'BINARY_MISSING'
        ) {
          void api.refreshAntigravity()
        }
      }
      deps.setAgentStatus(message)
      api.upsertThreadMessage(threadId, {
        id: messageId('system'),
        role: 'system',
        content: message,
        timestamp: new Date().toISOString(),
      })
    } finally {
      window.clearInterval(elapsedTicker)
      deps.setThinkingState((current) =>
        current?.threadId === threadId ? null : current,
      )
    }
  }

  api.buildApp = function buildApp(
    prompt: string,
    nextModelId: string,
    targetFolderId?: string | null,
    reasoningEffort?: ReasoningEffort,
  ) {
    deps.setModelId(nextModelId)
    void api.collaborate({
      doc: null,
      instruction: prompt,
      model: nextModelId,
      providerId: providerFor(nextModelId, deps.connectedModels),
      action: 'new_app',
      targetFolderId,
      reasoningEffort,
    })
  }

  api.createAppFromTemplate = function createAppFromTemplate(input: {
    template: MarbleDocumentFile
    title: string
    folderId: string | null
  }) {
    const copy = duplicateMarbleTemplate(
      input.template,
      input.title.trim() || input.template.title,
      YOU.name,
    )
    const targetFolder = input.folderId
      ? deps.foldersRef.current.find((f) => f.id === input.folderId)
      : null
    const adopted = adoptDocument(copy, deps.allDocsRef.current)
    const placed = api.placePendingFirstSave({
      ...adopted,
      folderId: targetFolder ? targetFolder.id : null,
      folder: targetFolder ? targetFolder.name : 'My Drive',
    })
    deps.allDocsRef.current = [placed, ...deps.allDocsRef.current]
    deps.setDocs((prev) => [placed, ...prev])
    api.openDocument(placed.id, { doc: placed })
    api.persist(
      placed.id,
      placed.slug,
      placed.source,
      [],
      placed.source,
      placed,
    )
    deps.setAgentStatus(
      `Created ${placed.fileName} from ${input.template.title}`,
    )
  }

  api.handleImportDocument = function handleImportDocument(input: {
    draft: ImportedMarbleDraft
    title: string
    folderId: string | null
  }) {
    if (api.isFolderOrAncestorPending(input.folderId)) {
      deps.setImportSubmitError(
        'Wait for folder updates to finish before importing here.',
      )
      return
    }

    const retitled = retitleImportedMarbleDraft(input.draft, input.title)
    const targetFolder = input.folderId
      ? (deps.foldersRef.current.find((f) => f.id === input.folderId) ?? null)
      : null

    if (!deps.syncWithServer) {
      const created = createImportedDocumentFile(retitled, {
        folderId: targetFolder ? targetFolder.id : null,
        folderName: targetFolder ? targetFolder.name : 'My Drive',
        authorName: YOU.name,
      })
      const adopted = adoptDocument(created, deps.allDocsRef.current)
      const folderId = targetFolder ? targetFolder.id : null
      const folderName = targetFolder ? targetFolder.name : 'My Drive'
      const placedBase: MarbleDocumentFile = {
        ...adopted,
        folderId,
        folder: folderName,
        syncState: 'saved',
      }
      const placed: MarbleDocumentFile = {
        ...placedBase,
        isTemplate: deriveDocIsTemplate(
          placedBase,
          deps.foldersRef.current,
          deps.templateFolderIds,
        ),
      }
      deps.sourceRef.current.set(placed.id, placed.source)
      deps.allDocsRef.current = [placed, ...deps.allDocsRef.current]
      deps.setDocs((prev) => [placed, ...prev])
      deps.setLocalImportModalOpen(false)
      deps.setImportSubmitError(null)
      api.openDocument(placed.id, { doc: placed })
      deps.setAgentStatus(`Imported ${placed.fileName}`)
      return
    }

    const docId = `doc-${shortSha()}`
    const targetFolderPath = folderDiskPath(
      deps.foldersRef.current,
      input.folderId,
    )
    const desiredSlug = uniqueSlugForDocs(
      retitled.title,
      deps.allDocsRef.current,
      undefined,
      'imported-document',
    )
    deps.setImportBusy(true)
    deps.setImportSubmitError(null)
    deps.setAgentStatus(`Importing "${retitled.title}"…`)

    void api.syncDriveApi(
      () => ({
        action: 'import_document',
        id: docId,
        title: retitled.title,
        description: retitled.description,
        source: retitled.source,
        folderPath: targetFolderPath,
        category: 'document',
        tags: retitled.tags,
        slug: desiredSlug,
        createdBy: YOU,
      }),
      {
        reloadOnError: true,
        onSuccess: (res) => {
          const applied = applyServerImportDocumentReply(
            deps.foldersRef.current,
            deps.allDocsRef.current,
            {
              doc: res.doc as MarbleDocumentFile | undefined,
              folderPath:
                typeof res.folderPath === 'string'
                  ? res.folderPath
                  : targetFolderPath,
            },
          )
          if (applied.doc) {
            deps.sourceRef.current.set(applied.doc.id, applied.doc.source)
          }
          deps.allDocsRef.current = applied.docs
          deps.setDocs(applied.docs)
          deps.setImportBusy(false)
          deps.setImportSubmitError(null)
          deps.setLocalImportModalOpen(false)
          if (applied.doc) {
            api.openDocument(applied.doc.id, { doc: applied.doc })
            deps.setAgentStatus(`Imported ${applied.doc.fileName}`)
          }
        },
        onError: (message) => {
          deps.setImportBusy(false)
          deps.setImportSubmitError(message)
        },
      },
    )
  }

  api.onIntent = function onIntent(request: MarbleIntentRequest) {
    if (!deps.activeDoc) return
    const elements = elementsFromSource(
      deps.activeDoc.source,
      request.targetIds,
    )
    const fromStage = new Map(
      deps.selected.map((element) => [element.id, element]),
    )
    const attached = request.targetIds
      .map(
        (id) =>
          fromStage.get(id) ?? elements.find((element) => element.id === id),
      )
      .filter((item): item is SelectedMarbleElement => Boolean(item))
    void api.collaborate({
      doc: deps.activeDoc,
      instruction: request.instruction,
      model: request.modelId,
      providerId: request.providerId,
      reasoningEffort: request.reasoningEffort,
      action: actionForIntent(request.kind),
      selectedElements: attached.length > 0 ? attached : deps.selected,
      sketchAnnotations: request.sketches ?? deps.docSketches,
    })
  }

  api.keepProposal = function keepProposal(proposalId: string) {
    const activeDoc = deps.activeDoc
    if (!activeDoc || !canCommit(deps.simulatedRole)) return
    if (deps.pendingRenameDocIdsRef.current.has(activeDoc.id)) {
      deps.setAgentStatus(
        'Wait for rename to finish before applying proposals.',
      )
      return
    }
    if (api.refuseDocLifecycle(activeDoc.id, 'edit', 'applying proposals'))
      return
    const message = (deps.threads[activeDoc.id] ?? []).find(
      (item) => item.proposal?.id === proposalId,
    )
    const proposal =
      message?.proposal ??
      activeDoc.intentHistory.find((item) => item.id === proposalId)
    if (
      !proposal ||
      proposal.status === 'committed' ||
      proposal.status === 'discarded'
    ) {
      return
    }
    deps.previewRun.current += 1
    let applied: { source: string; inverseOps: MarbleOp[] }
    try {
      applied = applyMarbleOpsClient(activeDoc.source, proposal.ops)
    } catch (error) {
      deps.setAgentStatus(
        error instanceof Error ? error.message : 'Could not apply ops',
      )
      return
    }
    const committed: MarbleOpProposal = {
      ...proposal,
      status: 'committed',
      inverseOps: proposal.inverseOps ?? applied.inverseOps,
    }
    const checkpoint: MarbleCheckpoint = {
      sha: shortSha(),
      label: committed.note,
      timestamp: Date.now(),
      author: YOU.name,
      opsCount: committed.ops.length,
      source: applied.source,
      note: committed.instruction,
    }
    deps.sourceRef.current.set(activeDoc.id, applied.source)
    deps.setLivePreview(null)
    const nextIntentHistory = activeDoc.intentHistory.some(
      (item) => item.id === committed.id,
    )
      ? activeDoc.intentHistory.map((item) =>
          item.id === committed.id ? committed : item,
        )
      : [committed, ...activeDoc.intentHistory].slice(0, 20)
    const updatedDoc: MarbleDocumentFile = {
      ...activeDoc,
      source: applied.source,
      nodeCount: countMarbleNodes(applied.source),
      byteSize: byteSizeOf(applied.source),
      version: activeDoc.version + 1,
      updatedAt: new Date().toISOString(),
      syncState: 'saving',
      lastEditedBy: {
        name: committed.modelId,
        initials: 'AI',
        isAi: true,
        modelBadge: committed.modelId,
      },
      checkpoints: [checkpoint, ...activeDoc.checkpoints].slice(0, 40),
      intentHistory: nextIntentHistory,
    }
    api.patchFile(activeDoc.id, () => updatedDoc)
    api.updateDocThreads((prev) => ({
      ...prev,
      [activeDoc.id]: (prev[activeDoc.id] ?? []).map((item) =>
        item.proposal?.id === committed.id
          ? { ...item, proposal: committed }
          : item,
      ),
    }))
    api.scheduleDocChatSave(activeDoc.id)
    api.persist(
      activeDoc.id,
      activeDoc.slug,
      activeDoc.source,
      committed.ops,
      applied.source,
      updatedDoc,
    )
  }

  api.discardProposal = function discardProposal(proposalId: string) {
    const activeDoc = deps.activeDoc
    if (!activeDoc) return
    if (api.refuseDocLifecycle(activeDoc.id, 'meta', 'discarding proposals')) {
      return
    }
    deps.previewRun.current += 1
    deps.setLivePreview(null)
    const discardedAt =
      (deps.threads[activeDoc.id] ?? []).find(
        (item) => item.proposal?.id === proposalId,
      )?.proposal ??
      activeDoc.intentHistory.find((item) => item.id === proposalId)
    if (!discardedAt) return
    const discarded: MarbleOpProposal = { ...discardedAt, status: 'discarded' }
    api.updateDocThreads((prev) => ({
      ...prev,
      [activeDoc.id]: (prev[activeDoc.id] ?? []).map((item) =>
        item.proposal?.id === proposalId
          ? { ...item, proposal: discarded }
          : item,
      ),
    }))
    api.scheduleDocChatSave(activeDoc.id)
    api.rememberProposal(activeDoc.id, discarded)
  }

  api.commitDuplicate = function commitDuplicate(title: string) {
    if (!deps.namer) return
    const sourceDoc = deps.findDoc(deps.namer.sourceId)
    if (!sourceDoc) {
      deps.setNamer(null)
      return
    }
    const copy = duplicateMarbleTemplate(
      sourceDoc,
      title.trim() || `${sourceDoc.title} copy`,
      YOU.name,
    )
    const targetFolderId =
      deps.namer.mode === 'use-template'
        ? deps.defaultCreateFolderId
        : sourceDoc.folderId !== undefined
          ? sourceDoc.folderId
          : deps.defaultCreateFolderId
    const targetFolder = targetFolderId
      ? deps.foldersRef.current.find((f) => f.id === targetFolderId)
      : null
    const isTemplateCopy =
      deps.namer.mode === 'duplicate' &&
      (deps.isDocTemplate(sourceDoc) ||
        (targetFolder ? deps.templateFolderIds.has(targetFolder.id) : false))
    const adopted = adoptDocument(copy, deps.allDocsRef.current)
    const placed = api.placePendingFirstSave({
      ...adopted,
      ...(isTemplateCopy ? { id: `tpl-${shortSha()}` } : {}),
      isTemplate: isTemplateCopy,
      folderId: targetFolder ? targetFolder.id : null,
      folder: targetFolder ? targetFolder.name : 'My Drive',
    })
    deps.allDocsRef.current = [placed, ...deps.allDocsRef.current]
    deps.setDocs((prev) => [placed, ...prev])
    deps.setNamer(null)
    api.openDocument(placed.id, { doc: placed })
    api.persist(
      placed.id,
      placed.slug,
      placed.source,
      [],
      placed.source,
      placed,
    )
  }
}
