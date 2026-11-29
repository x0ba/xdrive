import type { MarbleIntentRequest } from '#/components/collaborator'
import {
  applyServerImportDocumentReply,
  applyServerSaveAsTemplateReply,
  deriveDocIsTemplate,
  ensureClientTemplatesFolder,
  templateSourceErrorSyncState,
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
  TEMPLATES_FOLDER_NAME,
  updateMarbleSourceTitle,
} from '#/lib/marble'
import type { ImportedMarbleDraft, MarbleActionKind } from '#/lib/marble'
import type {
  AIMessage,
  AIProviderId,
  DriveFolder,
  MarbleCheckpoint,
  MarbleDocumentFile,
  MarbleOp,
  MarbleOpProposal,
  SelectedMarbleElement,
  SketchAnnotation,
} from '#/lib/types'
import { YOU } from './constants'
import type { XDriveWorkspaceContext } from './context'
import {
  adoptDocument,
  canCommit,
  folderDiskPath,
  uniqueSlugForDocs,
} from './documents'
import {
  actionForIntent,
  cleanStageNote,
  elementsFromSource,
  measureNodes,
  messageId,
  providerFor,
  shortSha,
} from './stage'

export function bindCollaborationActions(ctx: XDriveWorkspaceContext) {
  ctx.measureFrame = function measureFrame(frame: HTMLIFrameElement) {
    const {
      activeTabRef,
      frameRef,
      libraryRef,
      selection,
      setStageNodes,
      sourceRef,
    } = ctx

    frameRef.current = frame
    const id = activeTabRef.current
    const doc = libraryRef.current.find((item) => item.id === id)
    if (!doc) return
    const ids = (selection[doc.id] ?? []).map((element) => element.id)
    setStageNodes(
      measureNodes(frame, sourceRef.current.get(doc.id) ?? doc.source, ids),
    )
  }

  ctx.playStages = function playStages(
    docId: string,
    assistant: AIMessage,
    fullOps: MarbleOp[],
  ) {
    const {
      previewRun,
      rememberProposal,
      scheduleDocChatSave,
      setLivePreview,
      timers,
      updateDocThreads,
    } = ctx

    const stages = assistant.stages ?? []
    const run = ++previewRun.current
    const total = Math.max(stages.length, 1)
    for (let index = 0; index < total; index += 1) {
      const timer = window.setTimeout(
        () => {
          if (previewRun.current !== run) return
          const done = index === total - 1
          updateDocThreads((prev) => {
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
          setLivePreview({
            docId,
            run,
            ops: done ? fullOps : completedOps,
          })
          if (done) {
            scheduleDocChatSave(docId)
            const proposal = assistant.proposal
            if (proposal) {
              rememberProposal(docId, {
                ...proposal,
                status: 'proposed',
                stage: `Stage ${total} of ${total}`,
              })
            }
          }
        },
        420 * (index + 1),
      )
      timers.current.push(timer)
    }
  }

  ctx.collaborate = async function collaborate(input: {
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
    const {
      allDocsRef,
      chatReasoningEffort,
      currentFolderId,
      driveChatModels,
      folders,
      libraryRef,
      openCodeGoStatus,
      openDocument,
      persist,
      placePendingFirstSave,
      playStages,
      refreshAntigravity,
      refreshGrokBuild,
      refreshOpenCodeGo,
      rememberProposal,
      scheduleDocChatSave,
      setAgentStatus,
      setAiSidebarOpen,
      setDocs,
      setThinkingState,
      updateDocThreads,
      upsertThreadMessage,
    } = ctx

    const instruction = input.instruction.trim()
    if (!instruction) return
    const selectedChatModel =
      driveChatModels.find((item) => item.id === input.model) ??
      driveChatModels.find((item) => item.connected) ??
      driveChatModels.at(0)
    const reasoningEffort = reasoningEffortForModel(
      selectedChatModel,
      input.reasoningEffort ?? chatReasoningEffort,
    )
    setAgentStatus(null)
    setAiSidebarOpen(true)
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
          ? `${openCodeGoStatus?.transport === 'http-fallback' ? 'OpenCode Go' : 'OpenCode ACP'} (${input.model.replace(/^opencode-go\/(?:opencode\/)?/, '')})`
          : `Antigravity ACP (${input.model.replace(/^antigravity\//, '')})`
    const startedAt = Date.now()
    upsertThreadMessage(threadId, user)
    setThinkingState({
      threadId,
      phase: 'thinking',
      label: `Thinking… · ${providerTag}`,
      elapsedMs: 0,
    })
    const elapsedTicker = window.setInterval(() => {
      setThinkingState((current) =>
        current?.threadId === threadId
          ? { ...current, elapsedMs: Date.now() - startedAt }
          : current,
      )
    }, 1000)
    try {
      const liveEvergreen = libraryRef.current.filter(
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
          setThinkingState((current) => {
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
        const adopted = adoptDocument(result.newDocument, allDocsRef.current)
        const resolvedFolderId =
          input.targetFolderId !== undefined
            ? input.targetFolderId
            : currentFolderId
        const targetFolder = resolvedFolderId
          ? folders.find((f) => f.id === resolvedFolderId)
          : null
        const committedProposal: MarbleOpProposal = {
          ...result.proposal,
          status: 'committed',
        }
        const created: MarbleDocumentFile = placePendingFirstSave({
          ...adopted,
          folderId: targetFolder ? targetFolder.id : null,
          folder: targetFolder ? targetFolder.name : 'My Drive',
          intentHistory: [committedProposal],
        })
        allDocsRef.current = [created, ...allDocsRef.current]
        setDocs((prev) => [created, ...prev])
        openDocument(created.id, { doc: created })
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
        updateDocThreads((prev) => ({
          ...prev,
          [created.id]: [user, assistant],
        }))
        scheduleDocChatSave(created.id)
        persist(
          created.id,
          created.slug,
          created.source,
          [],
          created.source,
          created,
        )
        setAgentStatus(`Opened ${created.fileName}`)
        return
      }
      if (!input.doc) {
        setAgentStatus('Name a document, or ask for a new .mrbl app.')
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
      upsertThreadMessage(input.doc.id, assistant)
      rememberProposal(input.doc.id, proposal)
      playStages(input.doc.id, assistant, proposal.ops)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'The collaborator failed'
      if (error instanceof MarbleCollaborationError) {
        if (
          input.providerId === 'grok-build' &&
          (error.code === 'AUTH_REQUIRED' || error.code === 'BINARY_MISSING')
        ) {
          void refreshGrokBuild(true)
        } else if (
          input.providerId === 'opencode-go' &&
          (error.code === 'AUTH_REQUIRED' ||
            error.code === 'BINARY_MISSING' ||
            error.code === 'ENTITLEMENT_REQUIRED' ||
            error.code === 'RATE_LIMITED')
        ) {
          void refreshOpenCodeGo(true)
        } else if (
          error.code === 'AUTH_REQUIRED' ||
          error.code === 'BINARY_MISSING'
        ) {
          void refreshAntigravity()
        }
      }
      setAgentStatus(message)
      upsertThreadMessage(threadId, {
        id: messageId('system'),
        role: 'system',
        content: message,
        timestamp: new Date().toISOString(),
      })
    } finally {
      window.clearInterval(elapsedTicker)
      setThinkingState((current) =>
        current?.threadId === threadId ? null : current,
      )
    }
  }

  ctx.buildApp = function buildApp(
    prompt: string,
    nextModelId: string,
    targetFolderId?: string | null,
    reasoningEffort?: ReasoningEffort,
  ) {
    const { collaborate, connectedModels, setModelId } = ctx

    setModelId(nextModelId)
    void collaborate({
      doc: null,
      instruction: prompt,
      model: nextModelId,
      providerId: providerFor(nextModelId, connectedModels),
      action: 'new_app',
      targetFolderId,
      reasoningEffort,
    })
  }

  ctx.createAppFromTemplate = function createAppFromTemplate(input: {
    template: MarbleDocumentFile
    title: string
    folderId: string | null
  }) {
    const {
      allDocsRef,
      foldersRef,
      openDocument,
      persist,
      placePendingFirstSave,
      setAgentStatus,
      setDocs,
    } = ctx

    const copy = duplicateMarbleTemplate(
      input.template,
      input.title.trim() || input.template.title,
      YOU.name,
    )
    const targetFolder = input.folderId
      ? foldersRef.current.find((f) => f.id === input.folderId)
      : null
    const adopted = adoptDocument(copy, allDocsRef.current)
    const placed = placePendingFirstSave({
      ...adopted,
      folderId: targetFolder ? targetFolder.id : null,
      folder: targetFolder ? targetFolder.name : 'My Drive',
    })
    allDocsRef.current = [placed, ...allDocsRef.current]
    setDocs((prev) => [placed, ...prev])
    openDocument(placed.id, { doc: placed })
    persist(placed.id, placed.slug, placed.source, [], placed.source, placed)
    setAgentStatus(`Created ${placed.fileName} from ${input.template.title}`)
  }

  ctx.handleImportDocument = function handleImportDocument(input: {
    draft: ImportedMarbleDraft
    title: string
    folderId: string | null
  }) {
    const {
      allDocsRef,
      foldersRef,
      isFolderOrAncestorPending,
      openDocument,
      setAgentStatus,
      setDocs,
      setImportBusy,
      setImportSubmitError,
      setLocalImportModalOpen,
      sourceRef,
      syncDriveApi,
      syncWithServer,
      templateFolderIds,
    } = ctx

    if (isFolderOrAncestorPending(input.folderId)) {
      setImportSubmitError(
        'Wait for folder updates to finish before importing here.',
      )
      return
    }

    const retitled = retitleImportedMarbleDraft(input.draft, input.title)
    const targetFolder = input.folderId
      ? (foldersRef.current.find((f) => f.id === input.folderId) ?? null)
      : null

    if (!syncWithServer) {
      const created = createImportedDocumentFile(retitled, {
        folderId: targetFolder ? targetFolder.id : null,
        folderName: targetFolder ? targetFolder.name : 'My Drive',
        authorName: YOU.name,
      })
      const adopted = adoptDocument(created, allDocsRef.current)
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
          foldersRef.current,
          templateFolderIds,
        ),
      }
      sourceRef.current.set(placed.id, placed.source)
      allDocsRef.current = [placed, ...allDocsRef.current]
      setDocs((prev) => [placed, ...prev])
      setLocalImportModalOpen(false)
      setImportSubmitError(null)
      openDocument(placed.id, { doc: placed })
      setAgentStatus(`Imported ${placed.fileName}`)
      return
    }

    const docId = `doc-${shortSha()}`
    const targetFolderPath = folderDiskPath(foldersRef.current, input.folderId)
    const desiredSlug = uniqueSlugForDocs(
      retitled.title,
      allDocsRef.current,
      undefined,
      'imported-document',
    )
    setImportBusy(true)
    setImportSubmitError(null)
    setAgentStatus(`Importing "${retitled.title}"…`)

    void syncDriveApi(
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
            foldersRef.current,
            allDocsRef.current,
            {
              doc: res.doc as MarbleDocumentFile | undefined,
              folderPath:
                typeof res.folderPath === 'string'
                  ? res.folderPath
                  : targetFolderPath,
            },
          )
          if (applied.doc) {
            sourceRef.current.set(applied.doc.id, applied.doc.source)
          }
          allDocsRef.current = applied.docs
          setDocs(applied.docs)
          setImportBusy(false)
          setImportSubmitError(null)
          setLocalImportModalOpen(false)
          if (applied.doc) {
            openDocument(applied.doc.id, { doc: applied.doc })
            setAgentStatus(`Imported ${applied.doc.fileName}`)
          }
        },
        onError: (message) => {
          setImportBusy(false)
          setImportSubmitError(message)
        },
      },
    )
  }

  ctx.onIntent = function onIntent(request: MarbleIntentRequest) {
    const { activeDoc, collaborate, docSketches, selected } = ctx

    if (!activeDoc) return
    const elements = elementsFromSource(activeDoc.source, request.targetIds)
    const fromStage = new Map(selected.map((element) => [element.id, element]))
    const attached = request.targetIds
      .map(
        (id) =>
          fromStage.get(id) ?? elements.find((element) => element.id === id),
      )
      .filter((item): item is SelectedMarbleElement => Boolean(item))
    void collaborate({
      doc: activeDoc,
      instruction: request.instruction,
      model: request.modelId,
      providerId: request.providerId,
      reasoningEffort: request.reasoningEffort,
      action: actionForIntent(request.kind),
      selectedElements: attached.length > 0 ? attached : selected,
      sketchAnnotations: request.sketches ?? docSketches,
    })
  }

  ctx.keepProposal = function keepProposal(proposalId: string) {
    const {
      activeDoc,
      patchFile,
      pendingRenameDocIdsRef,
      persist,
      previewRun,
      refuseDocLifecycle,
      scheduleDocChatSave,
      setAgentStatus,
      setLivePreview,
      simulatedRole,
      sourceRef,
      threads,
      updateDocThreads,
    } = ctx

    if (!activeDoc || !canCommit(simulatedRole)) return
    if (pendingRenameDocIdsRef.current.has(activeDoc.id)) {
      setAgentStatus('Wait for rename to finish before applying proposals.')
      return
    }
    if (refuseDocLifecycle(activeDoc.id, 'edit', 'applying proposals')) return
    const message = (threads[activeDoc.id] ?? []).find(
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
    previewRun.current += 1
    let applied: { source: string; inverseOps: MarbleOp[] }
    try {
      applied = applyMarbleOpsClient(activeDoc.source, proposal.ops)
    } catch (error) {
      setAgentStatus(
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
    sourceRef.current.set(activeDoc.id, applied.source)
    setLivePreview(null)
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
    patchFile(activeDoc.id, () => updatedDoc)
    updateDocThreads((prev) => ({
      ...prev,
      [activeDoc.id]: (prev[activeDoc.id] ?? []).map((item) =>
        item.proposal?.id === committed.id
          ? { ...item, proposal: committed }
          : item,
      ),
    }))
    scheduleDocChatSave(activeDoc.id)
    persist(
      activeDoc.id,
      activeDoc.slug,
      activeDoc.source,
      committed.ops,
      applied.source,
      updatedDoc,
    )
  }

  ctx.discardProposal = function discardProposal(proposalId: string) {
    const {
      activeDoc,
      previewRun,
      refuseDocLifecycle,
      rememberProposal,
      scheduleDocChatSave,
      setLivePreview,
      threads,
      updateDocThreads,
    } = ctx

    if (!activeDoc) return
    if (refuseDocLifecycle(activeDoc.id, 'meta', 'discarding proposals')) {
      return
    }
    previewRun.current += 1
    setLivePreview(null)
    const discardedAt =
      (threads[activeDoc.id] ?? []).find(
        (item) => item.proposal?.id === proposalId,
      )?.proposal ??
      activeDoc.intentHistory.find((item) => item.id === proposalId)
    if (!discardedAt) return
    const discarded: MarbleOpProposal = { ...discardedAt, status: 'discarded' }
    updateDocThreads((prev) => ({
      ...prev,
      [activeDoc.id]: (prev[activeDoc.id] ?? []).map((item) =>
        item.proposal?.id === proposalId
          ? { ...item, proposal: discarded }
          : item,
      ),
    }))
    scheduleDocChatSave(activeDoc.id)
    rememberProposal(activeDoc.id, discarded)
  }

  ctx.commitDuplicate = function commitDuplicate(title: string) {
    const {
      allDocsRef,
      defaultCreateFolderId,
      findDoc,
      foldersRef,
      isDocTemplate,
      namer,
      openDocument,
      persist,
      placePendingFirstSave,
      setDocs,
      setNamer,
      templateFolderIds,
    } = ctx

    if (!namer) return
    const sourceDoc = findDoc(namer.sourceId)
    if (!sourceDoc) {
      setNamer(null)
      return
    }
    const copy = duplicateMarbleTemplate(
      sourceDoc,
      title.trim() || `${sourceDoc.title} copy`,
      YOU.name,
    )
    const targetFolderId =
      namer.mode === 'use-template'
        ? defaultCreateFolderId
        : sourceDoc.folderId !== undefined
          ? sourceDoc.folderId
          : defaultCreateFolderId
    const targetFolder = targetFolderId
      ? foldersRef.current.find((f) => f.id === targetFolderId)
      : null
    const isTemplateCopy =
      namer.mode === 'duplicate' &&
      (isDocTemplate(sourceDoc) ||
        (targetFolder ? templateFolderIds.has(targetFolder.id) : false))
    const adopted = adoptDocument(copy, allDocsRef.current)
    const placed = placePendingFirstSave({
      ...adopted,
      ...(isTemplateCopy ? { id: `tpl-${shortSha()}` } : {}),
      isTemplate: isTemplateCopy,
      folderId: targetFolder ? targetFolder.id : null,
      folder: targetFolder ? targetFolder.name : 'My Drive',
    })
    allDocsRef.current = [placed, ...allDocsRef.current]
    setDocs((prev) => [placed, ...prev])
    setNamer(null)
    openDocument(placed.id, { doc: placed })
    persist(placed.id, placed.slug, placed.source, [], placed.source, placed)
  }

  ctx.saveDocumentAsTemplate = function saveDocumentAsTemplate(
    sourceDoc: MarbleDocumentFile,
    input: { title: string; description: string },
  ) {
    const {
      allDocsRef,
      docWriteSettled,
      foldersRef,
      markDocSavedIfSettled,
      patchFile,
      refuseDocLifecycle,
      setAgentStatus,
      setDocSaveAsTemplatePending,
      setDocs,
      setFolders,
      setSaveTemplateTarget,
      sourceRef,
      syncDriveApi,
      syncWithServer,
    } = ctx

    const cleanTitle = input.title.trim()
    if (!cleanTitle) return
    const liveSourceDoc =
      allDocsRef.current.find((doc) => doc.id === sourceDoc.id) ?? sourceDoc
    if (
      refuseDocLifecycle(
        liveSourceDoc.id,
        'save_as_template',
        'saving as a template',
      )
    ) {
      return
    }
    const cleanDescription = input.description.trim()
    const liveSource =
      sourceRef.current.get(liveSourceDoc.id) ?? liveSourceDoc.source
    const tags =
      liveSourceDoc.tags.length > 0
        ? [...liveSourceDoc.tags]
        : [liveSourceDoc.category]
    setSaveTemplateTarget(null)

    if (!syncWithServer) {
      const now = new Date().toISOString()
      const ensured = ensureClientTemplatesFolder(
        foldersRef.current,
        now,
        shortSha,
      )
      if (ensured.created) {
        foldersRef.current = ensured.folders
        setFolders(ensured.folders)
      }
      const nextSource = updateMarbleSourceTitle(liveSource, cleanTitle)
      const nextSlug = uniqueSlugForDocs(
        cleanTitle,
        allDocsRef.current,
        undefined,
        'template',
      )
      const tplDoc: MarbleDocumentFile = {
        ...liveSourceDoc,
        id: `tpl-${shortSha()}`,
        slug: nextSlug,
        fileName: `${nextSlug}.mrbl`,
        title: cleanTitle,
        description: cleanDescription,
        isTemplate: true,
        isEvergreen: false,
        source: nextSource,
        nodeCount: countMarbleNodes(nextSource),
        byteSize: byteSizeOf(nextSource),
        version: 1,
        syncState: 'saved',
        createdAt: now,
        updatedAt: now,
        createdBy: YOU,
        lastEditedBy: YOU,
        starred: false,
        pinned: false,
        tags,
        folder: ensured.folder.name,
        folderId: ensured.folder.id,
        trashedAt: null,
        share: {
          isPublicLinkEnabled: false,
          publicLinkUrl: `https://xdrive.app/d/${nextSlug}`,
          publicPermission: 'view_only',
          allowDuplication: true,
          sharedAiDailyLimit: 40,
          sharedAiUsedToday: 0,
          collaborators: [],
        },
        checkpoints: [],
        intentHistory: [],
      }
      sourceRef.current.set(tplDoc.id, tplDoc.source)
      allDocsRef.current = [tplDoc, ...allDocsRef.current]
      setDocs((prev) => [tplDoc, ...prev])
      setAgentStatus(`Saved "${tplDoc.title}" to ${TEMPLATES_FOLDER_NAME}`)
      return
    }

    const tplId = `tpl-${shortSha()}`
    const sourceAtTemplateSave = liveSource
    setDocSaveAsTemplatePending(liveSourceDoc.id, true)
    patchFile(liveSourceDoc.id, (doc) => ({ ...doc, syncState: 'saving' }))
    setAgentStatus(`Saving "${cleanTitle}" to ${TEMPLATES_FOLDER_NAME}…`)
    const settleTemplateSourceIfUnchanged = () => {
      setDocSaveAsTemplatePending(liveSourceDoc.id, false)
      const live = allDocsRef.current.find((doc) => doc.id === liveSourceDoc.id)
      const displayed = sourceRef.current.get(liveSourceDoc.id) ?? live?.source
      if (displayed === sourceAtTemplateSave) {
        markDocSavedIfSettled(liveSourceDoc.id)
      }
    }
    const settleTemplateSourceAfterError = (
      recoveredDocs: readonly MarbleDocumentFile[] | null,
    ) => {
      setDocSaveAsTemplatePending(liveSourceDoc.id, false)
      const live = allDocsRef.current.find((doc) => doc.id === liveSourceDoc.id)
      const displayed = sourceRef.current.get(liveSourceDoc.id) ?? live?.source
      const recovered = recoveredDocs?.find(
        (doc) => doc.id === liveSourceDoc.id,
      )?.source
      const next = templateSourceErrorSyncState({
        displayedSource: displayed,
        recoveredSource: recovered,
        writeStillPending: !docWriteSettled(liveSourceDoc.id),
      })
      if (next === 'saving') return
      patchFile(liveSourceDoc.id, (item) =>
        item.syncState === 'saving' ? { ...item, syncState: next } : item,
      )
      setDocs(allDocsRef.current)
    }
    void syncDriveApi(
      () => {
        const currentSourceDoc =
          allDocsRef.current.find((doc) => doc.id === liveSourceDoc.id) ??
          liveSourceDoc
        const desiredSlug = uniqueSlugForDocs(
          cleanTitle,
          allDocsRef.current,
          undefined,
          'template',
        )
        return {
          action: 'save_as_template',
          sourceSlug: currentSourceDoc.slug,
          sourceFolderPath: folderDiskPath(
            foldersRef.current,
            currentSourceDoc.folderId,
          ),
          source: liveSource,
          title: cleanTitle,
          description: cleanDescription,
          category: liveSourceDoc.category,
          tags,
          id: tplId,
          slug: desiredSlug,
          createdBy: YOU,
        }
      },
      {
        reloadOnError: true,
        onSuccess: (res) => {
          settleTemplateSourceIfUnchanged()
          const applied = applyServerSaveAsTemplateReply(
            foldersRef.current,
            allDocsRef.current,
            {
              folder: res.folder as DriveFolder | undefined,
              doc: res.doc as MarbleDocumentFile | undefined,
            },
          )
          foldersRef.current = applied.folders
          setFolders(applied.folders)
          allDocsRef.current = applied.docs
          setDocs(applied.docs)
          if (applied.doc) {
            sourceRef.current.set(applied.doc.id, applied.doc.source)
          }
          setAgentStatus(
            `Saved "${applied.doc?.title ?? cleanTitle}" to ${TEMPLATES_FOLDER_NAME}`,
          )
        },
        onError: (_message, recoveredDocs) => {
          settleTemplateSourceAfterError(recoveredDocs ?? null)
        },
      },
    )
  }
}
