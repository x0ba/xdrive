import { LayoutTemplate, Search, X } from 'lucide-react'
import {
  DocsApp,
  LatexApp,
  NotesApp,
  SlidesApp,
  WhiteboardApp,
} from '#/components/apps'
import { BackupSettingsSection } from '#/components/backup'
import { DriveChatView } from '#/components/chat'
import {
  CursorAISidebar,
  SelectionSketchOverlay,
} from '#/components/collaborator'
import { ShareModal } from '#/components/collaborator/ShareModal'
import { SubscriptionModal } from '#/components/collaborator/SubscriptionModal'
import { WorkspaceCommandPalette } from '#/components/command-palette'
import {
  BrowserTabStrip,
  DocumentBreadcrumbHeader,
  DriveBreadcrumbBar,
  DriveFileIconTile,
  DriveFileListTable,
  DriveFilePreviewCard,
  DriveFolderCard,
  DriveFolderDialog,
  DriveMoveDialog,
  DrivePermanentDeleteDialog,
  DriveRenameDocDialog,
  DriveTrashList,
  FilterPillBar,
  getFolderPathLabel,
  getPermissionMeta,
  NewAppButton,
  NewAppModal,
  SaveAsTemplateDialog,
  SidebarRail,
  TemplateGalleryCard,
} from '#/components/design-system'
import { ImportDocumentDialog } from '#/components/import'
import { WorkspaceLink } from '#/components/routing/WorkspaceLink'
import { DriveSearchView } from '#/components/search'
import { VersionHistoryPanel } from '#/components/version-history'
import { MarbleSourceInspector } from '#/components/workspace/MarbleSourceInspector'
import {
  TrashedDocumentView,
  WorkspaceNotFoundView,
} from '#/components/workspace/WorkspaceRouteFallbacks'
import { isOpenCodeUsable } from '#/lib/ai/opencode-go-client'
import {
  byteSizeOf,
  countMarbleNodes,
  getVersion as getDocumentVersionApi,
  TEMPLATES_FOLDER_NAME,
} from '#/lib/marble'
import {
  buildPublicDocShareUrl,
  chatThreadHref,
  docHref,
  folderHref,
  folderIdHref,
  settingsProviderHref,
} from '#/lib/routing'
import type {
  MarbleCheckpoint,
  MarbleDocumentFile,
  SelectedMarbleElement,
} from '#/lib/types'
import { cn } from '#/lib/utils'
import {
  createBlankChatThread,
  isMeaningfulChatThread,
  mergeProposalsWithThread,
} from './chat-threads'
import { DARK_VARS, LIGHT_VARS, ROLE_LABEL, SIM_ROLES, YOU } from './constants'
import type { XDriveWorkspaceContext } from './context'
import { folderDiskPath, forCard, serializeDocMeta } from './documents'
import { elementsFromSource, relativeTime, shortSha } from './stage'

export function renderXDriveWorkspaceView(ctx: XDriveWorkspaceContext) {
  const {
    activeDocShareHref,
    aiTabHrefs,
    aiToggleHref,
    currentChatHref,
    currentDriveHref,
    docModeHrefs,
    evergreenHrefs,
    importModalHref,
    newAgentHref,
    newTemplateHref,
    activeChatThreadId,
    activeChatThreadIdRef,
    activeDoc,
    activeDocs,
    activeSettingsProviderId,
    agentStatus,
    aiSidebarOpen,
    aiSidebarTab,
    allDocsRef,
    antigravityBusy,
    antigravityError,
    antigravityStatus,
    appDisplaySource,
    appReadOnly,
    buildApp,
    buildCurrentHrefWithSearch,
    chatMode,
    chatReasoningEffort,
    chatStreamingThreadId,
    chatThreads,
    clearWhiteboardDraft,
    closeTab,
    collaborate,
    commandPaletteContext,
    commandPaletteDeps,
    commitDuplicate,
    commitWhiteboardSource,
    createAppFromTemplate,
    currentFolderId,
    defaultCreateFolderId,
    deleteFolder,
    discardProposal,
    docSketches,
    docStrokes,
    docs,
    driveChatModels,
    driveLoading,
    effectiveTrashRetentionDays,
    emptyTrash,
    evergreenRefs,
    favoriteModelIds,
    filteredBlueprints,
    filteredDocs,
    filteredTrashedDocs,
    findDoc,
    folderAncestors,
    folderItemCounts,
    folderModal,
    folders,
    foldersRef,
    frameDoc,
    frameTitle,
    go,
    grokBuildBusy,
    grokBuildError,
    grokBuildStatus,
    handleApplyAllDriveChatActions,
    handleApplyDriveChatAction,
    handleAuthenticateAntigravity,
    handleChangeViewMode,
    handleCreateNamedVersion,
    handleDiscardAllDriveChatActions,
    handleDiscardDriveChatAction,
    handleDriveRestored,
    handleFavoriteModelIdsChange,
    handleImportDocument,
    handleInstallAntigravityBinary,
    handleLoadLocalDocumentVersion,
    handleLogoutAntigravity,
    handleNewChatThread,
    handleRegenerateDriveChatMessage,
    handleRestoreDocumentVersion,
    handleRichAppSourceChange,
    handleSelectChatThread,
    handleSelectModel,
    handleSelectSort,
    handleSendDriveChatMessage,
    handleStopDriveChat,
    handleToggleVersionHistory,
    handleUndoDriveChatAction,
    historyLoadingDocId,
    historyOpenForActiveDoc,
    importBusy,
    importModalOpen,
    importSubmitError,
    isDocTemplate,
    isRouted,
    keepProposal,
    libraryRef,
    lifecycleLockedDocIds,
    localHistoryByDocId,
    measureFrame,
    missingChatThreadId,
    missingDocId,
    missingFolderId,
    mode,
    modelId,
    moveDocId,
    moveDocumentToFolder,
    moveDocumentToTrash,
    namer,
    nav,
    navigateToFolder,
    navigateWithGlobalSearch,
    newAppModalMode,
    noteWhiteboardDraft,
    onIntent,
    openCodeGoBusy,
    openCodeGoError,
    openCodeGoStatus,
    openDocument,
    openSearchResult,
    openTabs,
    paletteOpen,
    patchFile,
    pendingChatDraft,
    pendingFolderIds,
    pendingMoveDocIds,
    pendingPermanentDeleteDocIds,
    pendingProposals,
    pendingRenameDocIds,
    permanentDeleteTarget,
    permanentlyDeleteDocument,
    permission,
    persist,
    persistDriveSettings,
    pinnedApps,
    queueChatThreadDelete,
    recentProposals,
    refreshAntigravity,
    refreshGrokBuild,
    refreshOpenCodeGo,
    refuseDocLifecycle,
    renameDocTarget,
    renameDocument,
    restoreDocumentFromTrash,
    richAppKind,
    richDocReadOnly,
    richStageRef,
    roles,
    routeMatch,
    routeSearch,
    routerCanGoBack,
    routerCanGoForward,
    runWorkspaceSearch,
    saveDocumentAsTemplate,
    saveTemplateTarget,
    scheduleChatThreadSave,
    searchIncludeTrash,
    searchQuery,
    searchTypeFilter,
    selectNodeAndOpenAi,
    selected,
    selectedIds,
    setAgentStatus,
    setAiSidebarOpen,
    setAiSidebarTab,
    setChatMode,
    setChatReasoningEffort,
    setDocSelection,
    setFolderModal,
    setHistoryOpenDocId,
    setImportModalOpen,
    setLocalActiveChatThreadId,
    setLocalSettingsProviderId,
    setMode,
    setMoveDocId,
    setNamer,
    setNewAppModalMode,
    setPaletteOpen,
    setPendingChatDraft,
    setPermanentDeleteTarget,
    setRenameDocTarget,
    setRoles,
    setSaveTemplateTarget,
    setSearchIncludeTrash,
    setSearchQuery,
    setSearchTypeFilter,
    setShareId,
    setSimulatedRole,
    setSketches,
    setStrokes,
    setSubscriptions,
    setTemplateSearchQuery,
    setTheme,
    setTrashUndo,
    setVersionsByDocId,
    shareDoc,
    sharedDocs,
    sidebarKey,
    simulatedRole,
    sortBy,
    sourceRef,
    stageNodes,
    starredDocs,
    submitFolderModal,
    subscriptions,
    syncDriveApi,
    syncWithServer,
    templateSearchQuery,
    templates,
    templatesFolder,
    theme,
    thinkingState,
    thread,
    toggleFlag,
    trail,
    trashBinBusy,
    trashUndo,
    trashedDocs,
    trashedRouteDoc,
    updateChatThreads,
    updateRouteSearch,
    versionsByDocId,
    viewMode,
    visibleFolders,
    visit,
    whiteboardReadOnly,
  } = ctx
  const frame =
    richAppKind === 'notes' && activeDoc ? (
      <div ref={richStageRef} className="h-full w-full min-h-0">
        <NotesApp
          key={activeDoc.id}
          marbleSource={appDisplaySource}
          onMarbleSourceChange={handleRichAppSourceChange}
          readOnly={appReadOnly}
        />
      </div>
    ) : richAppKind === 'docs' && activeDoc ? (
      <div ref={richStageRef} className="h-full w-full min-h-0">
        <DocsApp
          key={activeDoc.id}
          marbleSource={appDisplaySource}
          onMarbleSourceChange={handleRichAppSourceChange}
          readOnly={richDocReadOnly}
        />
      </div>
    ) : richAppKind === 'slides' && activeDoc ? (
      <div ref={richStageRef} className="h-full w-full min-h-0">
        <SlidesApp
          key={activeDoc.id}
          marbleSource={appDisplaySource}
          onMarbleSourceChange={handleRichAppSourceChange}
          readOnly={appReadOnly}
        />
      </div>
    ) : richAppKind === 'latex' && activeDoc ? (
      <div ref={richStageRef} className="h-full w-full min-h-0">
        <LatexApp
          key={activeDoc.id}
          marbleSource={appDisplaySource}
          onMarbleSourceChange={handleRichAppSourceChange}
          readOnly={appReadOnly}
        />
      </div>
    ) : richAppKind === 'whiteboard' && activeDoc ? (
      <div ref={richStageRef} className="h-full w-full min-h-0">
        <WhiteboardApp
          key={activeDoc.id}
          marbleSource={appDisplaySource}
          onDraft={() => noteWhiteboardDraft(activeDoc.id)}
          onDraftClear={() => clearWhiteboardDraft(activeDoc.id)}
          onMarbleSourceChange={(nextSource, label) =>
            commitWhiteboardSource(activeDoc.id, nextSource, label)
          }
          readOnly={whiteboardReadOnly}
        />
      </div>
    ) : (
      <iframe
        title={frameTitle}
        srcDoc={frameDoc}
        onLoad={(event) => measureFrame(event.currentTarget)}
        className="block h-full w-full border-0 bg-[var(--xd-canvas)]"
      />
    )
  return (
    <div
      data-component="xdrive-workspace"
      className={cn(
        'flex h-screen min-h-0 w-full flex-col overflow-hidden bg-[var(--xd-canvas)] text-[var(--xd-ink)]',
        theme === 'dark' && 'dark',
      )}
      style={theme === 'dark' ? DARK_VARS : LIGHT_VARS}
    >
      <BrowserTabStrip
        openTabs={openTabs}
        activeTabId={activeDoc ? activeDoc.id : 'home'}
        activeNav={nav}
        driveHref={currentDriveHref}
        chatHref={currentChatHref}
        newTabHref="/drive"
        aiToggleHref={aiToggleHref}
        onSelectTab={(tabId) => visit(tabId, tabId === 'home' ? 'drive' : nav)}
        onSelectChat={() => visit('home', 'chat')}
        onCloseTab={closeTab}
        onNewTab={() => navigateToFolder(null)}
        canGoBack={isRouted ? routerCanGoBack : trail.cursor > 0}
        canGoForward={
          isRouted ? routerCanGoForward : trail.cursor < trail.places.length - 1
        }
        onBack={() => go(-1)}
        onForward={() => go(1)}
        simulatedRole={simulatedRole}
        onClearRoleSimulation={() => setSimulatedRole('owner')}
        theme={theme}
        onToggleTheme={() =>
          setTheme((current) => (current === 'dark' ? 'light' : 'dark'))
        }
        aiSidebarOpen={aiSidebarOpen}
        onToggleAiSidebar={() => setAiSidebarOpen((open) => !open)}
        pendingProposalsCount={pendingProposals}
        onOpenCommandPalette={() => setPaletteOpen(true)}
      />
      <div className="flex min-h-0 flex-1">
        <SidebarRail
          activeNav={nav}
          chatHref={currentChatHref}
          onSelectNav={(next) => visit('home', next)}
          onOpenCommandPalette={() => setPaletteOpen(true)}
          topAction={
            <NewAppButton
              templates={templates}
              aiAgentHref={newAgentHref}
              templatesHref={newTemplateHref}
              importHref={importModalHref}
              onOpenAIAgent={() => setNewAppModalMode('agent')}
              onOpenTemplates={() => setNewAppModalMode('templates')}
              onOpenImport={() => setImportModalOpen(true)}
              onQuickCreateTemplate={(tpl) =>
                createAppFromTemplate({
                  template: tpl,
                  title: tpl.title,
                  folderId: defaultCreateFolderId,
                })
              }
              onCreateFolder={() =>
                setFolderModal({ mode: 'create', parentId: currentFolderId })
              }
            />
          }
          folders={folders}
          activeFolderId={currentFolderId}
          onSelectFolder={(folderId) => navigateToFolder(folderId)}
          onCreateFolder={(parentId) =>
            setFolderModal({ mode: 'create', parentId })
          }
          onRenameFolder={(folder) =>
            setFolderModal({ mode: 'rename', folder })
          }
          onDeleteFolder={deleteFolder}
          onDropDocOnFolder={moveDocumentToFolder}
          trashCount={trashedDocs.length}
          onDropDocOnTrash={moveDocumentToTrash}
          pinnedApps={pinnedApps}
          activeAppId={activeDoc?.id}
          onSelectApp={openDocument}
          onRenameApp={(appId) => {
            const doc = findDoc(appId)
            if (doc) setRenameDocTarget(doc)
          }}
          onSaveAsTemplateApp={(appId) => {
            const doc = findDoc(appId)
            if (doc) setSaveTemplateTarget(doc)
          }}
          onMoveApp={(appId) => setMoveDocId(appId)}
          onDuplicateApp={(appId) => {
            const doc = findDoc(appId)
            if (doc) {
              setNamer({
                sourceId: doc.id,
                title: `${doc.title} copy`,
                mode: 'duplicate',
              })
            }
          }}
          onShareApp={(appId) => setShareId(appId)}
          onToggleStarApp={(appId) => toggleFlag(appId, 'starred')}
          onUnpinApp={(appId) => toggleFlag(appId, 'pinned')}
          onDeleteApp={(appId) => moveDocumentToTrash(appId)}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {isRouted && routeMatch?.kind === 'not-found' ? (
            <WorkspaceNotFoundView
              kind={routeMatch.section === 'settings' ? 'settings' : 'route'}
              targetId={routeMatch.path}
              onGoDrive={() => navigateToFolder(null)}
              onGoSettings={() => visit('home', 'subscriptions')}
            />
          ) : trashedRouteDoc ? (
            <TrashedDocumentView
              doc={trashedRouteDoc}
              folderLabel={getFolderPathLabel(
                folders,
                trashedRouteDoc.folderId,
                trashedRouteDoc.folder,
              )}
              retentionDays={effectiveTrashRetentionDays}
              onRestoreAndOpen={() => {
                restoreDocumentFromTrash(trashedRouteDoc.id)
                openDocument(trashedRouteDoc.id, {
                  doc: { ...trashedRouteDoc, trashedAt: null },
                })
              }}
              onGoTrash={() => visit('home', 'trash')}
              onGoDrive={() => navigateToFolder(null)}
            />
          ) : missingDocId ? (
            <WorkspaceNotFoundView
              kind="doc"
              targetId={missingDocId}
              onGoDrive={() => navigateToFolder(null)}
              onGoTrash={() => visit('home', 'trash')}
            />
          ) : missingFolderId ? (
            <WorkspaceNotFoundView
              kind="folder"
              targetId={missingFolderId}
              onGoDrive={() => navigateToFolder(null)}
            />
          ) : missingChatThreadId ? (
            <WorkspaceNotFoundView
              kind="chat"
              targetId={missingChatThreadId}
              onGoDrive={() => navigateToFolder(null)}
              onGoChat={handleNewChatThread}
            />
          ) : isRouted && routeMatch?.kind === 'doc' && !activeDoc ? (
            <div className="flex flex-1 items-center justify-center p-6 text-[13px] text-[var(--xd-ink-muted)]">
              Loading document…
            </div>
          ) : activeDoc ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <DocumentBreadcrumbHeader
                folder={getFolderPathLabel(
                  folders,
                  activeDoc.folderId,
                  activeDoc.folder,
                )}
                folderHref={folderIdHref(activeDoc.folderId ?? null, folders)}
                onClickFolder={() =>
                  navigateToFolder(activeDoc.folderId ?? null)
                }
                category={activeDoc.category}
                fileName={activeDoc.fileName}
                isTemplate={isDocTemplate(activeDoc)}
                syncState={activeDoc.syncState}
                interactionMode={mode}
                modeHrefs={docModeHrefs}
                onChangeInteractionMode={(next) => setMode(activeDoc.id, next)}
                onSaveAsTemplate={
                  !isDocTemplate(activeDoc)
                    ? () => setSaveTemplateTarget(activeDoc)
                    : undefined
                }
                onUseTemplate={
                  isDocTemplate(activeDoc)
                    ? () =>
                        setNamer({
                          sourceId: activeDoc.id,
                          title: `${activeDoc.title} copy`,
                          mode: 'use-template',
                        })
                    : undefined
                }
                onDuplicate={() =>
                  setNamer({
                    sourceId: activeDoc.id,
                    title: `${activeDoc.title} copy`,
                    mode: 'duplicate',
                  })
                }
                shareHref={activeDocShareHref}
                onOpenShare={() => setShareId(activeDoc.id)}
                historyOpen={historyOpenForActiveDoc}
                onOpenHistory={() => handleToggleVersionHistory(activeDoc)}
                onMoveToTrash={() => moveDocumentToTrash(activeDoc.id)}
                sharePermission={
                  simulatedRole === 'owner'
                    ? activeDoc.share.publicPermission
                    : simulatedRole
                }
                isPublicLinkEnabled={activeDoc.share.isPublicLinkEnabled}
              />
              {(agentStatus ||
                pendingRenameDocIds.has(activeDoc.id) ||
                pendingMoveDocIds.has(activeDoc.id)) && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center justify-between border-b border-[var(--xd-border)] bg-[var(--xd-rail)] px-3 py-1.5 text-[12px] text-[var(--xd-ink-secondary)]"
                >
                  <span>
                    {agentStatus ??
                      (pendingRenameDocIds.has(activeDoc.id)
                        ? 'Rename in progress — holding edits until confirmed…'
                        : 'Moving file…')}
                  </span>
                  {agentStatus &&
                    !pendingRenameDocIds.has(activeDoc.id) &&
                    !pendingMoveDocIds.has(activeDoc.id) && (
                      <button
                        type="button"
                        onClick={() => setAgentStatus(null)}
                        aria-label="Dismiss status"
                        className="text-[var(--xd-ink-muted)] hover:text-[var(--xd-ink)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                </div>
              )}
              <div className="relative min-h-0 flex-1">
                {mode === 'source' ? (
                  <div className="flex h-full min-h-0">
                    <div className="min-w-0 flex-1">{frame}</div>
                    <MarbleSourceInspector
                      fileName={activeDoc.fileName}
                      source={activeDoc.source}
                      selectedId={selectedIds[0] ?? null}
                      onSelectNode={(element) => {
                        selectNodeAndOpenAi(activeDoc.id, element)
                      }}
                      onApplySource={(nextSource, ops) => {
                        if (
                          refuseDocLifecycle(
                            activeDoc.id,
                            'edit',
                            'editing this file',
                          )
                        ) {
                          return
                        }
                        const prior = activeDoc.source
                        sourceRef.current.set(activeDoc.id, nextSource)
                        const checkpoint: MarbleCheckpoint = {
                          sha: shortSha(),
                          label: 'Source diff',
                          timestamp: Date.now(),
                          author: YOU.name,
                          opsCount: ops.length,
                          source: nextSource,
                          note: 'Applied from the source inspector.',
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
                          checkpoints: [
                            checkpoint,
                            ...activeDoc.checkpoints,
                          ].slice(0, 40),
                        }
                        patchFile(activeDoc.id, () => updatedDoc)
                        persist(
                          activeDoc.id,
                          activeDoc.slug,
                          prior,
                          ops,
                          nextSource,
                          updatedDoc,
                        )
                      }}
                    />
                  </div>
                ) : (
                  <SelectionSketchOverlay
                    mode={mode}
                    nodes={stageNodes}
                    permission={permission}
                    models={driveChatModels}
                    modelId={modelId}
                    onModelChange={handleSelectModel}
                    reasoningEffort={chatReasoningEffort}
                    onSelectReasoningEffort={setChatReasoningEffort}
                    favoriteModelIds={favoriteModelIds}
                    onFavoriteModelIdsChange={
                      syncWithServer ? handleFavoriteModelIdsChange : undefined
                    }
                    onOpenProviders={() => visit('home', 'subscriptions')}
                    selectedIds={selectedIds}
                    onSelectedIdsChange={(ids) => {
                      const fromStage = new Map(
                        stageNodes.map((node) => [
                          node.id,
                          {
                            id: node.id,
                            tagName: node.tagName,
                            textPreview: node.textPreview,
                            sourceSlice: node.sourceSlice,
                            affordances: node.affordances,
                            rect: node.rect,
                          } satisfies SelectedMarbleElement,
                        ]),
                      )
                      const resolved = ids.map(
                        (id) =>
                          fromStage.get(id) ??
                          elementsFromSource(activeDoc.source, [id])[0],
                      )
                      setDocSelection(
                        activeDoc.id,
                        resolved.filter((item): item is SelectedMarbleElement =>
                          Boolean(item),
                        ),
                      )
                    }}
                    sketches={docSketches}
                    onSketchesChange={(nextSketches, nextStrokes) => {
                      setSketches((prev) => ({
                        ...prev,
                        [activeDoc.id]: nextSketches,
                      }))
                      setStrokes((prev) => ({
                        ...prev,
                        [activeDoc.id]: nextStrokes,
                      }))
                    }}
                    onIntent={onIntent}
                    fileName={activeDoc.fileName}
                    className="h-full min-h-0"
                  >
                    {frame}
                  </SelectionSketchOverlay>
                )}
                {historyOpenForActiveDoc && (
                  <div className="absolute inset-0 z-30 flex min-h-0 flex-col bg-[var(--xd-canvas)]">
                    <VersionHistoryPanel
                      key={activeDoc.id}
                      docId={activeDoc.id}
                      fileName={activeDoc.fileName}
                      title={activeDoc.title}
                      currentSource={activeDoc.source}
                      readOnly={appReadOnly}
                      versions={
                        syncWithServer
                          ? (versionsByDocId[activeDoc.id] ?? [])
                          : (localHistoryByDocId[activeDoc.id]?.versions ?? [])
                      }
                      initialLoadedVersions={
                        syncWithServer
                          ? undefined
                          : localHistoryByDocId[activeDoc.id]?.detailsById
                      }
                      loadingList={
                        syncWithServer && historyLoadingDocId === activeDoc.id
                      }
                      onLoadVersion={
                        syncWithServer
                          ? getDocumentVersionApi
                          : handleLoadLocalDocumentVersion
                      }
                      onCreateNamedVersion={(label) =>
                        handleCreateNamedVersion(activeDoc, label)
                      }
                      onRestoreVersion={(version) =>
                        handleRestoreDocumentVersion(activeDoc, version)
                      }
                      onVersionsChange={
                        syncWithServer
                          ? (nextVersions) =>
                              setVersionsByDocId((prev) => ({
                                ...prev,
                                [activeDoc.id]: nextVersions,
                              }))
                          : undefined
                      }
                      onClose={() => setHistoryOpenDocId(null)}
                    />
                  </div>
                )}
              </div>
            </div>
          ) : nav === 'chat' ? (
            <div className="min-h-0 flex-1 overflow-hidden">
              <DriveChatView
                threads={chatThreads}
                activeThreadId={activeChatThreadId}
                onSelectThread={handleSelectChatThread}
                onNewThread={handleNewChatThread}
                onDeleteThread={(threadId) => {
                  const next = updateChatThreads((prev) => {
                    const filtered = prev.filter((t) => t.id !== threadId)
                    if (filtered.length === 0) {
                      const blank = createBlankChatThread(
                        modelId,
                        chatReasoningEffort,
                        chatMode,
                      )
                      return [blank]
                    }
                    return filtered
                  })
                  if (activeChatThreadIdRef.current === threadId) {
                    activeChatThreadIdRef.current = next[0].id
                    setLocalActiveChatThreadId(next[0].id)
                    if (isRouted) {
                      const nextHref = isMeaningfulChatThread(next[0])
                        ? chatThreadHref(next[0].id)
                        : '/chat'
                      navigateWithGlobalSearch(nextHref, undefined, {
                        replace: true,
                      })
                    }
                  }
                  queueChatThreadDelete(threadId)
                }}
                onTogglePinThread={(threadId) => {
                  updateChatThreads((prev) =>
                    prev.map((t) =>
                      t.id === threadId
                        ? {
                            ...t,
                            pinned: !t.pinned,
                            updatedAt: new Date().toISOString(),
                          }
                        : t,
                    ),
                  )
                  scheduleChatThreadSave(threadId)
                }}
                onRenameThread={(threadId, title) => {
                  updateChatThreads((prev) =>
                    prev.map((t) =>
                      t.id === threadId
                        ? {
                            ...t,
                            title,
                            updatedAt: new Date().toISOString(),
                          }
                        : t,
                    ),
                  )
                  scheduleChatThreadSave(threadId)
                }}
                docs={activeDocs}
                trashedDocs={trashedDocs}
                folders={folders}
                models={driveChatModels}
                selectedModelId={modelId}
                onSelectModel={handleSelectModel}
                favoriteModelIds={favoriteModelIds}
                onFavoriteModelIdsChange={
                  syncWithServer ? handleFavoriteModelIdsChange : undefined
                }
                reasoningEffort={chatReasoningEffort}
                onSelectReasoningEffort={setChatReasoningEffort}
                mode={chatMode}
                onSelectMode={setChatMode}
                isStreaming={chatStreamingThreadId === activeChatThreadId}
                onSendMessage={handleSendDriveChatMessage}
                onStopStreaming={handleStopDriveChat}
                onRegenerate={handleRegenerateDriveChatMessage}
                onApplyAction={handleApplyDriveChatAction}
                onApplyAllActions={handleApplyAllDriveChatActions}
                onDiscardAction={handleDiscardDriveChatAction}
                onDiscardAllActions={handleDiscardAllDriveChatActions}
                onUndoAction={handleUndoDriveChatAction}
                onOpenDocument={openDocument}
                onOpenFolder={(folderId) => navigateToFolder(folderId)}
                onOpenProviders={() => visit('home', 'subscriptions')}
                historyOpen={isRouted ? routeSearch.history !== '0' : undefined}
                onHistoryOpenChange={
                  isRouted
                    ? (open) =>
                        updateRouteSearch(
                          (prev) => ({
                            ...prev,
                            history: open ? undefined : '0',
                          }),
                          { replace: true },
                        )
                    : undefined
                }
                threadSearch={isRouted ? (routeSearch.q ?? '') : undefined}
                onThreadSearchChange={
                  isRouted
                    ? (q) =>
                        updateRouteSearch(
                          (prev) => ({
                            ...prev,
                            q: q.trim() ? q : undefined,
                          }),
                          { replace: true },
                        )
                    : undefined
                }
                initialScopeFolderId={
                  isRouted ? (routeSearch.scope ?? null) : undefined
                }
                onScopeFolderChange={
                  isRouted
                    ? (folderId) =>
                        updateRouteSearch(
                          (prev) => ({
                            ...prev,
                            scope: folderId ?? undefined,
                          }),
                          { replace: true },
                        )
                    : undefined
                }
                prefillDraft={pendingChatDraft}
                onConsumePrefillDraft={(nonce) =>
                  setPendingChatDraft((current) =>
                    current?.nonce === nonce ? null : current,
                  )
                }
              />
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {(nav === 'drive' || nav === 'agent-studio') && (
                <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-6 py-6">
                  <DriveBreadcrumbBar
                    ancestors={folderAncestors}
                    folderCount={visibleFolders.length}
                    itemCount={filteredDocs.length}
                    importHref={importModalHref}
                    onNavigateFolder={navigateToFolder}
                    onImportFile={() => setImportModalOpen(true)}
                    onCreateFolder={() =>
                      setFolderModal({
                        mode: 'create',
                        parentId: currentFolderId,
                      })
                    }
                    onDropDocOnFolder={moveDocumentToFolder}
                  />

                  {(agentStatus ||
                    pendingFolderIds.size > 0 ||
                    pendingMoveDocIds.size > 0) && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-center justify-between rounded-md border border-[var(--xd-border)] bg-[var(--xd-rail)] px-3 py-2 text-[12px] text-[var(--xd-ink-secondary)]"
                    >
                      <span>
                        {agentStatus ??
                          (pendingFolderIds.size > 0
                            ? 'Updating folder…'
                            : 'Moving file…')}
                      </span>
                      {agentStatus &&
                        pendingFolderIds.size === 0 &&
                        pendingMoveDocIds.size === 0 && (
                          <button
                            type="button"
                            onClick={() => setAgentStatus(null)}
                            aria-label="Dismiss status"
                            className="text-[var(--xd-ink-muted)] hover:text-[var(--xd-ink)]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                    </div>
                  )}

                  <FilterPillBar
                    sortBy={sortBy}
                    onSelectSort={handleSelectSort}
                    viewMode={viewMode}
                    onChangeViewMode={handleChangeViewMode}
                    searchQuery={searchQuery}
                    onChangeSearchQuery={setSearchQuery}
                  />

                  {driveLoading &&
                  visibleFolders.length === 0 &&
                  filteredDocs.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--xd-border-strong)] px-6 py-16 text-center">
                      <p className="text-[13px] text-[var(--xd-ink-muted)]">
                        Loading Drive…
                      </p>
                    </div>
                  ) : visibleFolders.length === 0 &&
                    filteredDocs.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--xd-border-strong)] px-6 py-16 text-center">
                      {searchQuery.trim() ? (
                        <>
                          <p className="text-[13px] font-medium text-[var(--xd-ink)]">
                            No matching files or folders
                          </p>
                          <p className="mt-1 text-[12px] text-[var(--xd-ink-muted)]">
                            Try a different search query or clear the filter.
                          </p>
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            className="mt-3.5 rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-3 py-1.5 text-[12px] font-medium text-[var(--xd-ink)] hover:bg-[var(--xd-surface-hover)]"
                          >
                            Clear search
                          </button>
                        </>
                      ) : (
                        <>
                          <p className="text-[13.5px] font-medium text-[var(--xd-ink)]">
                            {currentFolderId
                              ? 'This folder is empty'
                              : 'Your Drive is empty'}
                          </p>
                          <p className="mt-1 max-w-sm text-[12px] text-[var(--xd-ink-muted)]">
                            {currentFolderId
                              ? 'Create a new file, add a subfolder, or drag files here from My Drive.'
                              : 'Create a file with AI, start from a template, or organize with a folder.'}
                          </p>
                          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                            <WorkspaceLink
                              href={newAgentHref}
                              onNavigate={() => setNewAppModalMode('agent')}
                              className="rounded bg-[var(--xd-accent)] px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[var(--xd-accent-hover)]"
                            >
                              New with AI
                            </WorkspaceLink>
                            <WorkspaceLink
                              href={newTemplateHref}
                              onNavigate={() => setNewAppModalMode('templates')}
                              className="rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-3 py-1.5 text-[12px] font-medium text-[var(--xd-ink)] transition-colors hover:bg-[var(--xd-surface-hover)]"
                            >
                              From template
                            </WorkspaceLink>
                            <WorkspaceLink
                              href={importModalHref}
                              onNavigate={() => setImportModalOpen(true)}
                              className="rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-3 py-1.5 text-[12px] font-medium text-[var(--xd-ink)] transition-colors hover:bg-[var(--xd-surface-hover)]"
                            >
                              Import PDF / MD
                            </WorkspaceLink>
                            <button
                              type="button"
                              onClick={() =>
                                setFolderModal({
                                  mode: 'create',
                                  parentId: currentFolderId,
                                })
                              }
                              className="rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-3 py-1.5 text-[12px] font-medium text-[var(--xd-ink)] transition-colors hover:bg-[var(--xd-surface-hover)]"
                            >
                              {currentFolderId ? 'New subfolder' : 'New folder'}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ) : viewMode === 'list' ? (
                    <DriveFileListTable
                      folders={visibleFolders}
                      folderCounts={folderItemCounts}
                      docs={filteredDocs.map((doc) => ({
                        ...forCard(doc),
                        isTemplate: isDocTemplate(doc),
                      }))}
                      resolveFolderLabel={(doc) =>
                        getFolderPathLabel(folders, doc.folderId, doc.folder)
                      }
                      onOpenFolder={(folder) => navigateToFolder(folder.id)}
                      onCreateSubfolder={(folder) =>
                        setFolderModal({ mode: 'create', parentId: folder.id })
                      }
                      onRenameFolder={(folder) =>
                        setFolderModal({ mode: 'rename', folder })
                      }
                      onDeleteFolder={deleteFolder}
                      onDropDocOnFolder={moveDocumentToFolder}
                      onOpenDoc={(doc) => openDocument(doc.id)}
                      onRenameDoc={(doc) => {
                        const live = findDoc(doc.id)
                        if (live) setRenameDocTarget(live)
                      }}
                      onSaveAsTemplateDoc={(doc) => {
                        const live = findDoc(doc.id)
                        if (live) setSaveTemplateTarget(live)
                      }}
                      onMoveDoc={(doc) => setMoveDocId(doc.id)}
                      onDuplicateDoc={(doc) =>
                        setNamer({
                          sourceId: doc.id,
                          title: `${doc.title} copy`,
                          mode: 'duplicate',
                        })
                      }
                      onShareDoc={(doc) => setShareId(doc.id)}
                      onToggleStar={(doc) => toggleFlag(doc.id, 'starred')}
                      onTogglePin={(doc) => toggleFlag(doc.id, 'pinned')}
                      onDeleteDoc={(doc) => moveDocumentToTrash(doc.id)}
                    />
                  ) : (
                    <div className="space-y-6">
                      {visibleFolders.length > 0 && (
                        <section className="space-y-2.5">
                          <h2 className="text-[12px] font-medium text-[var(--xd-ink-secondary)]">
                            Folders
                          </h2>
                          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
                            {visibleFolders.map((folder) => (
                              <DriveFolderCard
                                key={folder.id}
                                folder={folder}
                                itemCount={
                                  folderItemCounts.get(folder.id)?.total ?? 0
                                }
                                onOpen={(target) => navigateToFolder(target.id)}
                                onCreateSubfolder={(target) =>
                                  setFolderModal({
                                    mode: 'create',
                                    parentId: target.id,
                                  })
                                }
                                onRename={(target) =>
                                  setFolderModal({
                                    mode: 'rename',
                                    folder: target,
                                  })
                                }
                                onDelete={deleteFolder}
                                onDropDoc={moveDocumentToFolder}
                              />
                            ))}
                          </div>
                        </section>
                      )}

                      {filteredDocs.length > 0 && (
                        <section className="space-y-2.5">
                          <h2 className="text-[12px] font-medium text-[var(--xd-ink-secondary)]">
                            Files
                          </h2>
                          {viewMode === 'preview' ? (
                            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                              {filteredDocs.map((doc) => (
                                <DriveFilePreviewCard
                                  key={doc.id}
                                  doc={{
                                    ...forCard(doc),
                                    isTemplate: isDocTemplate(doc),
                                  }}
                                  folderLabel={getFolderPathLabel(
                                    folders,
                                    doc.folderId,
                                    doc.folder,
                                  )}
                                  onOpen={() => openDocument(doc.id)}
                                  onRename={() => setRenameDocTarget(doc)}
                                  onSaveAsTemplate={() =>
                                    setSaveTemplateTarget(doc)
                                  }
                                  onMove={() => setMoveDocId(doc.id)}
                                  onDuplicate={() =>
                                    setNamer({
                                      sourceId: doc.id,
                                      title: `${doc.title} copy`,
                                      mode: 'duplicate',
                                    })
                                  }
                                  onShare={() => setShareId(doc.id)}
                                  onToggleStar={() =>
                                    toggleFlag(doc.id, 'starred')
                                  }
                                  onTogglePin={() =>
                                    toggleFlag(doc.id, 'pinned')
                                  }
                                  onDelete={() => moveDocumentToTrash(doc.id)}
                                />
                              ))}
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                              {filteredDocs.map((doc) => (
                                <DriveFileIconTile
                                  key={doc.id}
                                  doc={{
                                    ...forCard(doc),
                                    isTemplate: isDocTemplate(doc),
                                  }}
                                  onOpen={() => openDocument(doc.id)}
                                  onRename={() => setRenameDocTarget(doc)}
                                  onSaveAsTemplate={() =>
                                    setSaveTemplateTarget(doc)
                                  }
                                  onMove={() => setMoveDocId(doc.id)}
                                  onDuplicate={() =>
                                    setNamer({
                                      sourceId: doc.id,
                                      title: `${doc.title} copy`,
                                      mode: 'duplicate',
                                    })
                                  }
                                  onShare={() => setShareId(doc.id)}
                                  onToggleStar={() =>
                                    toggleFlag(doc.id, 'starred')
                                  }
                                  onTogglePin={() =>
                                    toggleFlag(doc.id, 'pinned')
                                  }
                                  onDelete={() => moveDocumentToTrash(doc.id)}
                                />
                              ))}
                            </div>
                          )}
                        </section>
                      )}
                    </div>
                  )}
                </div>
              )}

              {nav === 'starred' && (
                <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-6 py-6">
                  <div className="flex items-center justify-between">
                    <h1 className="text-[16px] font-semibold tracking-tight">
                      Starred
                    </h1>
                    <span className="xd-tabular text-[12px] text-[var(--xd-ink-muted)]">
                      {starredDocs.length}{' '}
                      {starredDocs.length === 1 ? 'file' : 'files'}
                    </span>
                  </div>

                  <FilterPillBar
                    sortBy={sortBy}
                    onSelectSort={handleSelectSort}
                    viewMode={viewMode}
                    onChangeViewMode={handleChangeViewMode}
                    searchQuery={searchQuery}
                    onChangeSearchQuery={setSearchQuery}
                  />

                  {starredDocs.length === 0 ? (
                    <p className="py-12 text-center text-[13px] text-[var(--xd-ink-muted)]">
                      Star files in My Drive to keep them here.
                    </p>
                  ) : viewMode === 'list' ? (
                    <DriveFileListTable
                      folders={[]}
                      docs={starredDocs.map((doc) => ({
                        ...forCard(doc),
                        isTemplate: isDocTemplate(doc),
                      }))}
                      resolveFolderLabel={(doc) =>
                        getFolderPathLabel(folders, doc.folderId, doc.folder)
                      }
                      onOpenDoc={(doc) => openDocument(doc.id)}
                      onRenameDoc={(doc) => {
                        const live = findDoc(doc.id)
                        if (live) setRenameDocTarget(live)
                      }}
                      onSaveAsTemplateDoc={(doc) => {
                        const live = findDoc(doc.id)
                        if (live) setSaveTemplateTarget(live)
                      }}
                      onMoveDoc={(doc) => setMoveDocId(doc.id)}
                      onDuplicateDoc={(doc) =>
                        setNamer({
                          sourceId: doc.id,
                          title: `${doc.title} copy`,
                          mode: 'duplicate',
                        })
                      }
                      onShareDoc={(doc) => setShareId(doc.id)}
                      onToggleStar={(doc) => toggleFlag(doc.id, 'starred')}
                      onTogglePin={(doc) => toggleFlag(doc.id, 'pinned')}
                      onDeleteDoc={(doc) => moveDocumentToTrash(doc.id)}
                    />
                  ) : viewMode === 'icon' ? (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                      {starredDocs.map((doc) => (
                        <DriveFileIconTile
                          key={doc.id}
                          doc={{
                            ...forCard(doc),
                            isTemplate: isDocTemplate(doc),
                          }}
                          onOpen={() => openDocument(doc.id)}
                          onRename={() => setRenameDocTarget(doc)}
                          onSaveAsTemplate={() => setSaveTemplateTarget(doc)}
                          onMove={() => setMoveDocId(doc.id)}
                          onDuplicate={() =>
                            setNamer({
                              sourceId: doc.id,
                              title: `${doc.title} copy`,
                              mode: 'duplicate',
                            })
                          }
                          onShare={() => setShareId(doc.id)}
                          onToggleStar={() => toggleFlag(doc.id, 'starred')}
                          onTogglePin={() => toggleFlag(doc.id, 'pinned')}
                          onDelete={() => moveDocumentToTrash(doc.id)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                      {starredDocs.map((doc) => (
                        <DriveFilePreviewCard
                          key={doc.id}
                          doc={{
                            ...forCard(doc),
                            isTemplate: isDocTemplate(doc),
                          }}
                          folderLabel={getFolderPathLabel(
                            folders,
                            doc.folderId,
                            doc.folder,
                          )}
                          onOpen={() => openDocument(doc.id)}
                          onRename={() => setRenameDocTarget(doc)}
                          onSaveAsTemplate={() => setSaveTemplateTarget(doc)}
                          onMove={() => setMoveDocId(doc.id)}
                          onDuplicate={() =>
                            setNamer({
                              sourceId: doc.id,
                              title: `${doc.title} copy`,
                              mode: 'duplicate',
                            })
                          }
                          onShare={() => setShareId(doc.id)}
                          onToggleStar={() => toggleFlag(doc.id, 'starred')}
                          onTogglePin={() => toggleFlag(doc.id, 'pinned')}
                          onDelete={() => moveDocumentToTrash(doc.id)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {nav === 'search' && (
                <DriveSearchView
                  query={searchQuery}
                  typeFilter={searchTypeFilter}
                  includeTrash={searchIncludeTrash}
                  onQueryChange={setSearchQuery}
                  onTypeFilterChange={setSearchTypeFilter}
                  onIncludeTrashChange={setSearchIncludeTrash}
                  searchFn={runWorkspaceSearch}
                  initialIndexedCount={docs.length + folders.length}
                  onOpenResult={openSearchResult}
                />
              )}

              {nav === 'trash' && (
                <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-6 py-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <h1 className="text-[16px] font-semibold tracking-tight">
                        Trash
                      </h1>
                      <span className="xd-tabular text-[12px] text-[var(--xd-ink-muted)]">
                        {trashedDocs.length}{' '}
                        {trashedDocs.length === 1 ? 'file' : 'files'}
                      </span>
                    </div>

                    {trashedDocs.length > 0 && (
                      <div className="relative w-full max-w-xs">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--xd-ink-muted)]" />
                        <input
                          type="search"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search in Trash…"
                          aria-label="Search in Trash"
                          className="h-7 w-full rounded border border-[var(--xd-border)] bg-[var(--xd-rail)] pl-8 pr-2.5 text-[12px] text-[var(--xd-ink)] placeholder:text-[var(--xd-ink-muted)] focus:border-[var(--xd-accent)] focus:outline-none"
                        />
                      </div>
                    )}
                  </div>

                  {(agentStatus ||
                    pendingFolderIds.size > 0 ||
                    pendingMoveDocIds.size > 0) && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-center justify-between rounded-md border border-[var(--xd-border)] bg-[var(--xd-rail)] px-3 py-2 text-[12px] text-[var(--xd-ink-secondary)]"
                    >
                      <span>
                        {agentStatus ??
                          (pendingFolderIds.size > 0
                            ? 'Updating folder…'
                            : 'Moving file…')}
                      </span>
                      {agentStatus &&
                        pendingFolderIds.size === 0 &&
                        pendingMoveDocIds.size === 0 && (
                          <button
                            type="button"
                            onClick={() => setAgentStatus(null)}
                            aria-label="Dismiss status"
                            className="text-[var(--xd-ink-muted)] hover:text-[var(--xd-ink)]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                    </div>
                  )}

                  <DriveTrashList
                    docs={filteredTrashedDocs}
                    totalCount={trashedDocs.length}
                    retentionDays={effectiveTrashRetentionDays}
                    resolveFolderLabel={(doc) =>
                      getFolderPathLabel(folders, doc.folderId, doc.folder)
                    }
                    formatTrashedAt={relativeTime}
                    onRestoreDoc={(doc) => restoreDocumentFromTrash(doc.id)}
                    restoreBlockedDocIds={pendingPermanentDeleteDocIds}
                    deleteForeverBlockedDocIds={lifecycleLockedDocIds}
                    emptyTrashBlocked={trashBinBusy}
                    onDeleteForeverDoc={(doc) => {
                      if (
                        refuseDocLifecycle(
                          doc.id,
                          'delete',
                          'deleting this file',
                        )
                      ) {
                        return
                      }
                      setPermanentDeleteTarget({ mode: 'single', doc })
                    }}
                    onEmptyTrash={() => {
                      if (trashBinBusy) {
                        setAgentStatus(
                          'Wait for Trash changes to finish before emptying Trash.',
                        )
                        return
                      }
                      setPermanentDeleteTarget({ mode: 'empty' })
                    }}
                  />
                </div>
              )}

              {nav === 'templates' && (
                <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-6 py-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <h1 className="text-[16px] font-semibold tracking-tight">
                        Templates
                      </h1>
                      <span className="xd-tabular text-[12px] text-[var(--xd-ink-muted)]">
                        {templates.length}{' '}
                        {templates.length === 1 ? 'template' : 'templates'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="relative flex items-center">
                        <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--xd-ink-muted)]" />
                        <input
                          type="search"
                          value={templateSearchQuery}
                          onChange={(e) =>
                            setTemplateSearchQuery(e.target.value)
                          }
                          placeholder="Filter templates..."
                          aria-label="Filter templates"
                          className="h-7 w-48 rounded border border-[var(--xd-border)] bg-[var(--xd-rail)] pl-8 pr-2.5 text-[12px] text-[var(--xd-ink)] placeholder:text-[var(--xd-ink-muted)] focus:border-[var(--xd-accent)] focus:outline-none"
                        />
                      </div>

                      {templatesFolder && (
                        <WorkspaceLink
                          href={folderHref(templatesFolder)}
                          onNavigate={() =>
                            navigateToFolder(templatesFolder.id)
                          }
                          className="inline-flex h-7 items-center gap-1.5 rounded border border-[var(--xd-border)] bg-[var(--xd-canvas)] px-2.5 text-[12px] font-medium text-[var(--xd-ink-secondary)] transition-colors hover:bg-[var(--xd-surface-hover)] hover:text-[var(--xd-ink)]"
                        >
                          <LayoutTemplate className="h-3.5 w-3.5 text-[var(--xd-accent)]" />
                          <span>Open folder</span>
                        </WorkspaceLink>
                      )}
                    </div>
                  </div>

                  {(agentStatus ||
                    pendingFolderIds.size > 0 ||
                    pendingMoveDocIds.size > 0) && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-center justify-between rounded-md border border-[var(--xd-border)] bg-[var(--xd-rail)] px-3 py-2 text-[12px] text-[var(--xd-ink-secondary)]"
                    >
                      <span>
                        {agentStatus ??
                          (pendingFolderIds.size > 0
                            ? 'Updating folder…'
                            : 'Moving file…')}
                      </span>
                      {agentStatus &&
                        pendingFolderIds.size === 0 &&
                        pendingMoveDocIds.size === 0 && (
                          <button
                            type="button"
                            onClick={() => setAgentStatus(null)}
                            aria-label="Dismiss status"
                            className="text-[var(--xd-ink-muted)] hover:text-[var(--xd-ink)]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                    </div>
                  )}

                  {templates.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--xd-border-strong)] px-6 py-14 text-center">
                      <p className="text-[13.5px] font-medium text-[var(--xd-ink)]">
                        No templates yet
                      </p>
                      <p className="mt-1 max-w-sm text-[12px] text-[var(--xd-ink-muted)]">
                        Templates are stored in your {TEMPLATES_FOLDER_NAME}{' '}
                        folder. Open any file’s menu and choose “Save as
                        template” to add one.
                      </p>
                      <button
                        type="button"
                        onClick={() => navigateToFolder(null)}
                        className="mt-4 rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-3 py-1.5 text-[12px] font-medium text-[var(--xd-ink)] transition-colors hover:bg-[var(--xd-surface-hover)]"
                      >
                        Go to My Drive
                      </button>
                    </div>
                  ) : filteredBlueprints.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--xd-border-strong)] px-6 py-12 text-center">
                      <p className="text-[13px] font-medium text-[var(--xd-ink)]">
                        No templates match this filter
                      </p>
                      <button
                        type="button"
                        onClick={() => setTemplateSearchQuery('')}
                        className="mt-3 rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-3 py-1.5 text-[12px] font-medium text-[var(--xd-ink)] hover:bg-[var(--xd-surface-hover)]"
                      >
                        Clear search
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {filteredBlueprints.map((template) => (
                        <TemplateGalleryCard
                          key={template.id}
                          template={template}
                          onEditTemplate={() => openDocument(template.id)}
                          onDuplicateTemplate={() =>
                            setNamer({
                              sourceId: template.id,
                              title: `${template.title} copy`,
                              mode: 'use-template',
                            })
                          }
                          onRenameTemplate={() => {
                            const doc = findDoc(template.id)
                            if (doc) setRenameDocTarget(doc)
                          }}
                          onDuplicateAsTemplate={() =>
                            setNamer({
                              sourceId: template.id,
                              title: `${template.title} copy`,
                              mode: 'duplicate',
                            })
                          }
                          onDeleteTemplate={() =>
                            moveDocumentToTrash(template.id)
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {nav === 'shared' && (
                <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-6 py-6">
                  <h1 className="text-[16px] font-semibold tracking-tight">
                    Shared
                  </h1>
                  {sharedDocs.length === 0 ? (
                    <p className="py-12 text-center text-[13px] text-[var(--xd-ink-muted)]">
                      No shared files.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--xd-border)] rounded-md border border-[var(--xd-border)]">
                      {sharedDocs.map((doc) => (
                        <li
                          key={doc.id}
                          className="flex flex-wrap items-center justify-between gap-3 bg-[var(--xd-canvas)] px-4 py-3"
                        >
                          <div className="min-w-0">
                            <WorkspaceLink
                              href={docHref(doc)}
                              onNavigate={() => openDocument(doc.id)}
                              className="block truncate text-left text-[13.5px] font-medium hover:text-[var(--xd-accent)]"
                            >
                              {doc.title}
                            </WorkspaceLink>
                            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--xd-ink-muted)]">
                              <span className="xd-mono">{doc.fileName}</span>
                              <span>·</span>
                              <span>
                                {
                                  getPermissionMeta(doc.share.publicPermission)
                                    .shortLabel
                                }
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1">
                            {SIM_ROLES.map((role) => (
                              <WorkspaceLink
                                key={role}
                                href={docHref(doc, {
                                  role: role === 'owner' ? undefined : role,
                                })}
                                onNavigate={() => {
                                  if (role !== 'owner') {
                                    openDocument(doc.id, { role })
                                  } else {
                                    openDocument(doc.id)
                                  }
                                }}
                                className="rounded border border-[var(--xd-border)] px-2 py-0.5 text-[11px] text-[var(--xd-ink-secondary)] hover:text-[var(--xd-ink)]"
                              >
                                {ROLE_LABEL[role]}
                              </WorkspaceLink>
                            ))}
                            <WorkspaceLink
                              href={buildCurrentHrefWithSearch({
                                modal: 'share',
                                shareDoc: doc.id,
                              })}
                              onNavigate={() => setShareId(doc.id)}
                              className="ml-1 rounded border border-[var(--xd-border)] bg-[var(--xd-elevated)] px-2.5 py-0.5 text-[11.5px] font-medium"
                            >
                              Share
                            </WorkspaceLink>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {nav === 'subscriptions' && (
                <div className="mx-auto w-full max-w-4xl px-6 py-6">
                  <SubscriptionModal
                    variant="page"
                    activeProviderId={activeSettingsProviderId}
                    onSelectProvider={(providerId) => {
                      setLocalSettingsProviderId(providerId)
                      if (isRouted) {
                        navigateWithGlobalSearch(
                          settingsProviderHref(providerId),
                        )
                      }
                    }}
                    subscriptions={subscriptions}
                    roleAssignments={roles}
                    favoriteModelIds={favoriteModelIds}
                    onFavoriteModelIdsChange={
                      syncWithServer ? handleFavoriteModelIdsChange : undefined
                    }
                    onChange={(nextSubscriptions, nextRoles) => {
                      setSubscriptions(nextSubscriptions)
                      setRoles(nextRoles)
                      persistDriveSettings({ roleAssignments: nextRoles })
                    }}
                    antigravityStatus={antigravityStatus}
                    antigravityBusy={antigravityBusy}
                    antigravityError={antigravityError}
                    onRefreshAntigravity={() => void refreshAntigravity()}
                    onAuthenticateAntigravity={(methodId, options) =>
                      void handleAuthenticateAntigravity(methodId, options)
                    }
                    onLogoutAntigravity={() => void handleLogoutAntigravity()}
                    onInstallAntigravityBinary={() =>
                      void handleInstallAntigravityBinary()
                    }
                    openCodeGoStatus={openCodeGoStatus}
                    openCodeGoBusy={openCodeGoBusy}
                    openCodeGoError={openCodeGoError}
                    onRefreshOpenCodeGo={() => void refreshOpenCodeGo(true)}
                    grokBuildStatus={grokBuildStatus}
                    grokBuildBusy={grokBuildBusy}
                    grokBuildError={grokBuildError}
                    onRefreshGrokBuild={() => void refreshGrokBuild(true)}
                  />
                </div>
              )}

              {nav === 'backup' && (
                <div className="mx-auto w-full max-w-4xl px-6 py-6">
                  <BackupSettingsSection
                    syncWithServer={syncWithServer}
                    onDriveRestored={handleDriveRestored}
                  />
                </div>
              )}
            </div>
          )}
        </div>
        {aiSidebarOpen && (
          <CursorAISidebar
            key={sidebarKey}
            fileName={activeDoc?.fileName ?? 'xdrive.mrbl'}
            activeTab={aiSidebarTab}
            onTabChange={setAiSidebarTab}
            tabHrefs={aiTabHrefs}
            evergreenHrefs={evergreenHrefs}
            messages={thread}
            checkpoints={activeDoc?.checkpoints ?? []}
            proposals={
              activeDoc
                ? mergeProposalsWithThread(activeDoc.intentHistory, thread)
                : recentProposals.map((item) => item.proposal)
            }
            selectedElements={selected}
            sketches={docSketches}
            strokes={docStrokes}
            models={driveChatModels}
            modelId={modelId}
            onModelChange={handleSelectModel}
            reasoningEffort={chatReasoningEffort}
            onSelectReasoningEffort={setChatReasoningEffort}
            favoriteModelIds={favoriteModelIds}
            onFavoriteModelIdsChange={
              syncWithServer ? handleFavoriteModelIdsChange : undefined
            }
            permission={permission}
            evergreenRefs={evergreenRefs}
            onOpenEvergreenDoc={(slug) => {
              const target = libraryRef.current.find(
                (item) => item.slug === slug,
              )
              if (target) openDocument(target.id)
            }}
            onRemoveElement={(id) => {
              if (!activeDoc) return
              setDocSelection(
                activeDoc.id,
                selected.filter((element) => element.id !== id),
              )
            }}
            onRemoveSketch={(id) => {
              if (!activeDoc) return
              setSketches((prev) => ({
                ...prev,
                [activeDoc.id]: (prev[activeDoc.id] ?? []).filter(
                  (sketch) => sketch.id !== id,
                ),
              }))
            }}
            onSend={(text, context) => {
              const chosenModel = context.modelId
              const chosenProvider = context.providerId
              if (!activeDoc) {
                buildApp(text, chosenModel, undefined, context.reasoningEffort)
                return
              }
              void collaborate({
                doc: activeDoc,
                instruction: text,
                model: chosenModel,
                providerId: chosenProvider,
                reasoningEffort: context.reasoningEffort,
                selectedElements: selected,
                sketchAnnotations: docSketches,
              })
            }}
            onKeep={keepProposal}
            onDiscard={discardProposal}
            onOpenProviders={() => visit('home', 'subscriptions')}
            isThinking={thinkingState?.threadId === (activeDoc?.id ?? 'drive')}
            thinkingPhase={
              thinkingState?.threadId === (activeDoc?.id ?? 'drive')
                ? thinkingState.phase
                : undefined
            }
            thinkingLabel={
              thinkingState?.threadId === (activeDoc?.id ?? 'drive')
                ? thinkingState.label
                : undefined
            }
            thinkingDetail={
              thinkingState?.threadId === (activeDoc?.id ?? 'drive')
                ? thinkingState.detail
                : undefined
            }
            thinkingElapsedMs={
              thinkingState?.threadId === (activeDoc?.id ?? 'drive')
                ? thinkingState.elapsedMs
                : undefined
            }
            antigravityConnected={
              antigravityStatus ? antigravityStatus.authenticated : undefined
            }
            hasConnectedProvider={
              antigravityStatus || openCodeGoStatus || grokBuildStatus
                ? Boolean(
                    antigravityStatus?.authenticated ||
                    (openCodeGoStatus && isOpenCodeUsable(openCodeGoStatus)) ||
                    grokBuildStatus?.authenticated,
                  )
                : undefined
            }
          />
        )}
      </div>
      <NewAppModal
        open={newAppModalMode !== null}
        initialMode={newAppModalMode ?? 'agent'}
        onModeChange={(nextMode) => setNewAppModalMode(nextMode)}
        modeHrefs={{ agent: newAgentHref, templates: newTemplateHref }}
        templates={templates}
        folders={folders}
        initialFolderId={defaultCreateFolderId}
        models={driveChatModels}
        selectedModelId={modelId}
        onSelectModel={handleSelectModel}
        reasoningEffort={chatReasoningEffort}
        onSelectReasoningEffort={setChatReasoningEffort}
        favoriteModelIds={favoriteModelIds}
        onFavoriteModelIdsChange={
          syncWithServer ? handleFavoriteModelIdsChange : undefined
        }
        onOpenProviders={() => visit('home', 'subscriptions')}
        onClose={() => setNewAppModalMode(null)}
        onBuildWithAgent={({
          prompt,
          modelId: chosenModel,
          folderId,
          reasoningEffort,
        }) => buildApp(prompt, chosenModel, folderId, reasoningEffort)}
        onCreateFromTemplate={createAppFromTemplate}
        onPreviewTemplate={(tpl) => openDocument(tpl.id)}
      />
      <ImportDocumentDialog
        open={importModalOpen}
        folders={folders}
        initialFolderId={defaultCreateFolderId}
        busy={importBusy}
        submitError={importSubmitError}
        onClose={() => {
          if (!importBusy) setImportModalOpen(false)
        }}
        onImport={handleImportDocument}
      />
      <DriveFolderDialog
        open={folderModal !== null}
        mode={folderModal?.mode ?? 'create'}
        initialName={
          folderModal?.mode === 'rename' ? folderModal.folder.name : ''
        }
        initialColor={
          folderModal?.mode === 'rename'
            ? (folderModal.folder.color ?? 'default')
            : 'default'
        }
        parentPathLabel={
          folderModal?.mode === 'create'
            ? getFolderPathLabel(folders, folderModal.parentId)
            : 'My Drive'
        }
        onClose={() => setFolderModal(null)}
        onSubmit={submitFolderModal}
      />
      {moveDocId && (
        <DriveMoveDialog
          open
          fileName={findDoc(moveDocId)?.fileName ?? ''}
          currentFolderId={findDoc(moveDocId)?.folderId ?? null}
          folders={folders}
          onClose={() => setMoveDocId(null)}
          onMove={(targetFolderId) =>
            moveDocumentToFolder(moveDocId, targetFolderId)
          }
        />
      )}
      <DrivePermanentDeleteDialog
        open={permanentDeleteTarget !== null}
        mode={permanentDeleteTarget?.mode ?? 'single'}
        fileName={
          permanentDeleteTarget?.mode === 'single'
            ? permanentDeleteTarget.doc.title
            : undefined
        }
        itemCount={trashedDocs.length}
        onClose={() => setPermanentDeleteTarget(null)}
        onConfirm={() => {
          if (!permanentDeleteTarget) return
          if (permanentDeleteTarget.mode === 'empty') {
            emptyTrash()
          } else {
            permanentlyDeleteDocument(permanentDeleteTarget.doc.id)
          }
        }}
      />
      {trashUndo && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-[var(--xd-border-strong)] bg-[var(--xd-elevated)] px-3.5 py-2 text-[12px] text-[var(--xd-ink)] shadow-xl"
        >
          <span className="max-w-[260px] truncate">
            {trashUndo.pending ? 'Moving' : 'Moved'}{' '}
            <strong className="font-medium">{trashUndo.title}</strong>{' '}
            {trashUndo.pending ? 'to Trash…' : 'to Trash'}
          </span>
          <button
            type="button"
            onClick={() => restoreDocumentFromTrash(trashUndo.docId)}
            className="font-medium text-[var(--xd-accent)] transition-colors hover:underline"
          >
            Undo
          </button>
          <WorkspaceLink
            href="/trash"
            onNavigate={() => {
              setTrashUndo(null)
              visit('home', 'trash')
            }}
            className="text-[var(--xd-ink-secondary)] transition-colors hover:text-[var(--xd-ink)]"
          >
            View trash
          </WorkspaceLink>
          <button
            type="button"
            onClick={() => setTrashUndo(null)}
            aria-label="Dismiss notification"
            className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--xd-ink-muted)] hover:bg-[var(--xd-surface-hover)] hover:text-[var(--xd-ink)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {shareDoc && (
        <ShareModal
          open
          onOpenChange={(open) => {
            if (!open) setShareId(null)
          }}
          fileName={shareDoc.fileName}
          title={shareDoc.title}
          config={{
            ...shareDoc.share,
            publicLinkUrl: buildPublicDocShareUrl(shareDoc),
          }}
          simulatedPermission={
            simulatedRole === 'owner' ? undefined : simulatedRole
          }
          onConfigChange={(config) => {
            if (
              refuseDocLifecycle(shareDoc.id, 'meta', 'updating share settings')
            ) {
              return
            }
            patchFile(shareDoc.id, (doc) => ({ ...doc, share: config }))
            void syncDriveApi(() => {
              const live =
                allDocsRef.current.find((d) => d.id === shareDoc.id) ?? shareDoc
              return {
                action: 'update_document_meta',
                slug: live.slug,
                folderPath: folderDiskPath(foldersRef.current, live.folderId),
                meta: serializeDocMeta({ ...live, share: config }),
              }
            })
          }}
          onSimulatePermission={(level) => {
            setSimulatedRole(level)
            openDocument(shareDoc.id, { role: level })
          }}
        />
      )}
      {namer && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-[18vh]">
          <form
            role="dialog"
            aria-label="Name the duplicated .mrbl app"
            className="w-full max-w-sm rounded-lg border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] p-4 shadow-xl"
            onSubmit={(event) => {
              event.preventDefault()
              commitDuplicate(namer.title)
            }}
          >
            <h2 className="text-[13.5px] font-semibold">
              {namer.mode === 'use-template'
                ? 'New from template'
                : 'Duplicate file'}
            </h2>
            <input
              autoFocus
              aria-label="App name"
              value={namer.title}
              onChange={(event) =>
                setNamer({ ...namer, title: event.target.value })
              }
              className="mt-2.5 h-8 w-full rounded border border-[var(--xd-border)] bg-[var(--xd-rail)] px-2.5 text-[12.5px] outline-none focus-visible:border-[var(--xd-accent)]"
            />
            <div className="mt-3 flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setNamer(null)}
                className="rounded border border-[var(--xd-border)] px-2.5 py-1 text-[12px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded bg-[var(--xd-accent)] px-2.5 py-1 text-[12px] text-white"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}
      {saveTemplateTarget && (
        <SaveAsTemplateDialog
          open
          sourceTitle={saveTemplateTarget.title}
          initialDescription={saveTemplateTarget.description}
          onClose={() => setSaveTemplateTarget(null)}
          onSubmit={(input) =>
            saveDocumentAsTemplate(saveTemplateTarget, input)
          }
        />
      )}
      {renameDocTarget && (
        <DriveRenameDocDialog
          open
          isTemplate={isDocTemplate(renameDocTarget)}
          initialTitle={renameDocTarget.title}
          initialDescription={renameDocTarget.description}
          onClose={() => setRenameDocTarget(null)}
          onSubmit={(input) => renameDocument(renameDocTarget, input)}
        />
      )}
      <WorkspaceCommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        context={commandPaletteContext}
        deps={commandPaletteDeps}
      />
    </div>
  )
}
