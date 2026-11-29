import type {
  FolderModalState,
  LivePreview,
  NamerState,
  PermanentDeleteTarget,
  Place,
  RichEditorKind,
  SimulatedRole,
  Trail,
  TrashUndoBanner,
} from './types'
import type { RegisteredRouter } from '@tanstack/react-router'
import type {
  ConnectedModelOption,
  ManagedSubscription,
  MarbleIntentRequest,
  RoleAssignments,
  StageNode,
} from '#/components/collaborator'
import type { WorkspaceCommandSourceDeps } from '#/components/command-palette'
import type {
  DriveViewMode,
  MarbleTemplateBlueprint,
  NewAppMode,
  OpenDocumentTab,
  PrimaryNavId,
  SortOption,
} from '#/components/design-system'
import type {
  DocLifecycleAction,
  DocLifecyclePendingSets,
  HeldDocEdit,
} from '#/components/workspace/template-workspace-helpers'
import type {
  AntigravityAuthMethodId,
  AntigravityRuntimeStatus,
} from '#/lib/ai/antigravity-types'
import type {
  DriveChatAction,
  DriveChatMessage,
  DriveChatMode,
  DriveChatModelOption,
  DriveChatThread,
  DriveContextRef,
  ReasoningEffort,
} from '#/lib/ai/drive-chat-types'
import type { GrokBuildRuntimeStatus } from '#/lib/ai/grok-build-types'
import type { OpenCodeGoRuntimeStatus } from '#/lib/ai/opencode-go-types'
import type {
  DocumentVersionDetail,
  DocumentVersionSummary,
  ImportedMarbleDraft,
  LocalDocVersionHistory,
  MarbleActionKind,
} from '#/lib/marble'
import type {
  AiSidebarTab,
  CombinedWorkspaceSearch,
  WorkspaceRouteContextValue,
  WorkspaceRouteMatch,
} from '#/lib/routing'
import type {
  DriveSearchIndex,
  SearchDriveOptions,
  SearchDriveResponse,
  SearchFilterType,
  SearchResultItem,
} from '#/lib/search'
import type {
  AIMessage,
  AIProviderId,
  CanvasInteractionMode,
  DriveFolder,
  DriveFolderColor,
  DriveSettings,
  EvergreenDocRef,
  MarbleAppCategory,
  MarbleDocumentFile,
  MarbleOp,
  MarbleOpProposal,
  SelectedMarbleElement,
  SharePermissionLevel,
  SketchAnnotation,
  SketchStroke,
} from '#/lib/types'
import type { RefObject, SetStateAction } from 'react'

export interface XDriveWorkspaceContext {
  initialTheme: 'dark' | 'light'
  initialNav:
    | 'drive'
    | 'chat'
    | 'agent-studio'
    | 'search'
    | 'templates'
    | 'shared'
    | 'starred'
    | 'trash'
    | 'subscriptions'
    | 'backup'
  initialActiveTabId: string
  initialDocs: MarbleDocumentFile[]
  initialTemplates: MarbleDocumentFile[] | undefined
  initialOpenDocIds: string[] | undefined
  initialTrashedDocIds: string[] | undefined
  trashRetentionDays: number
  initialMode: 'direct' | 'select' | 'sketch' | 'source'
  initialAiSidebarOpen: boolean
  initialSimulatedRole: SharePermissionLevel | 'owner'
  initialSelectedIds: string[] | undefined
  syncWithServer: boolean
  workspaceRoute: WorkspaceRouteContextValue | null
  router: RegisteredRouter
  routerCanGoBack: boolean
  isRouted: boolean
  routeMatch: WorkspaceRouteMatch | undefined
  routeSearch: CombinedWorkspaceSearch
  routerCanGoForward: boolean
  setRouterCanGoForward: (value: SetStateAction<boolean>) => void
  maxHistoryIndexRef: RefObject<number>
  chatsLoaded: boolean
  setChatsLoaded: (value: SetStateAction<boolean>) => void
  localAiSidebarTab: 'chat' | 'ops' | 'history'
  setLocalAiSidebarTab: (
    value: SetStateAction<'chat' | 'ops' | 'history'>,
  ) => void
  localSettingsProviderId:
    'antigravity' | 'opencode-go' | 'grok-build' | 'xai' | 'claude' | 'openai'
  setLocalSettingsProviderId: (value: SetStateAction<AIProviderId>) => void
  initialTrashedSet: Set<string>
  seededTemplateList: MarbleDocumentFile[]
  initialAvailableDocs: MarbleDocumentFile[]
  theme: 'dark' | 'light'
  setTheme: (value: SetStateAction<'dark' | 'light'>) => void
  localNav:
    | 'drive'
    | 'chat'
    | 'agent-studio'
    | 'search'
    | 'templates'
    | 'shared'
    | 'starred'
    | 'trash'
    | 'subscriptions'
    | 'backup'
  setLocalNav: (value: SetStateAction<PrimaryNavId>) => void
  localActiveTabId: string
  setLocalActiveTabId: (value: SetStateAction<string>) => void
  openTabIds: string[]
  setOpenTabIds: (value: SetStateAction<string[]>) => void
  initialDrive: {
    folders: DriveFolder[]
    docs: MarbleDocumentFile[]
  }
  folders: DriveFolder[]
  setFolders: (value: SetStateAction<DriveFolder[]>) => void
  localCurrentFolderId: string | null
  setLocalCurrentFolderId: (value: SetStateAction<string | null>) => void
  folderModal: FolderModalState | null
  setFolderModal: (value: SetStateAction<FolderModalState | null>) => void
  moveDocId: string | null
  setMoveDocId: (value: SetStateAction<string | null>) => void
  renameDocTarget: MarbleDocumentFile | null
  setRenameDocTarget: (value: SetStateAction<MarbleDocumentFile | null>) => void
  saveTemplateTarget: MarbleDocumentFile | null
  setSaveTemplateTarget: (
    value: SetStateAction<MarbleDocumentFile | null>,
  ) => void
  templateSearchQuery: string
  setTemplateSearchQuery: (value: SetStateAction<string>) => void
  permanentDeleteTarget: PermanentDeleteTarget | null
  setPermanentDeleteTarget: (
    value: SetStateAction<PermanentDeleteTarget | null>,
  ) => void
  trashUndo: TrashUndoBanner | null
  setTrashUndo: (value: SetStateAction<TrashUndoBanner | null>) => void
  localNewAppModalMode: NewAppMode | null
  setLocalNewAppModalMode: (value: SetStateAction<NewAppMode | null>) => void
  localImportModalOpen: boolean
  setLocalImportModalOpen: (value: SetStateAction<boolean>) => void
  importBusy: boolean
  setImportBusy: (value: SetStateAction<boolean>) => void
  importSubmitError: string | null
  setImportSubmitError: (value: SetStateAction<string | null>) => void
  docs: MarbleDocumentFile[]
  setDocs: (value: SetStateAction<MarbleDocumentFile[]>) => void
  trail: {
    cursor: number
    places: Place[]
  }
  setTrail: (value: SetStateAction<Trail>) => void
  localAiSidebarOpen: boolean
  setLocalAiSidebarOpen: (value: SetStateAction<boolean>) => void
  localSimulatedRole: SharePermissionLevel | 'owner'
  setLocalSimulatedRole: (value: SetStateAction<SimulatedRole>) => void
  modes: { [x: string]: CanvasInteractionMode }
  setModes: (
    value: SetStateAction<Record<string, CanvasInteractionMode>>,
  ) => void
  selection: { [x: string]: SelectedMarbleElement[] }
  setSelection: (
    value: SetStateAction<Record<string, SelectedMarbleElement[]>>,
  ) => void
  sketches: { [x: string]: SketchAnnotation[] }
  setSketches: (
    value: SetStateAction<Record<string, SketchAnnotation[]>>,
  ) => void
  strokes: { [x: string]: SketchStroke[] }
  setStrokes: (value: SetStateAction<Record<string, SketchStroke[]>>) => void
  stageNodes: StageNode[]
  setStageNodes: (value: SetStateAction<StageNode[]>) => void
  threads: { [x: string]: AIMessage[] | undefined }
  setThreads: (
    value: SetStateAction<Partial<Record<string, AIMessage[]>>>,
  ) => void
  livePreview: LivePreview | null
  setLivePreview: (value: SetStateAction<LivePreview | null>) => void
  subscriptions: ManagedSubscription[]
  setSubscriptions: (value: SetStateAction<ManagedSubscription[]>) => void
  roles: RoleAssignments
  setRoles: (value: SetStateAction<RoleAssignments>) => void
  modelId: string
  setModelId: (value: SetStateAction<string>) => void
  antigravityStatus: AntigravityRuntimeStatus | null
  setAntigravityStatus: (
    value: SetStateAction<AntigravityRuntimeStatus | null>,
  ) => void
  antigravityBusy: string | null
  setAntigravityBusy: (value: SetStateAction<string | null>) => void
  antigravityError: string | null
  setAntigravityError: (value: SetStateAction<string | null>) => void
  openCodeGoStatus: OpenCodeGoRuntimeStatus | null
  setOpenCodeGoStatus: (
    value: SetStateAction<OpenCodeGoRuntimeStatus | null>,
  ) => void
  openCodeGoBusy: string | null
  setOpenCodeGoBusy: (value: SetStateAction<string | null>) => void
  openCodeGoError: string | null
  setOpenCodeGoError: (value: SetStateAction<string | null>) => void
  grokBuildStatus: GrokBuildRuntimeStatus | null
  setGrokBuildStatus: (
    value: SetStateAction<GrokBuildRuntimeStatus | null>,
  ) => void
  grokBuildBusy: string | null
  setGrokBuildBusy: (value: SetStateAction<string | null>) => void
  grokBuildError: string | null
  setGrokBuildError: (value: SetStateAction<string | null>) => void
  thinkingState: {
    threadId: string
    phase: 'connecting' | 'thinking' | 'generating' | 'parsing'
    label: string
    detail?: string
    elapsedMs: number
  } | null
  setThinkingState: (
    value: SetStateAction<{
      threadId: string
      phase: 'connecting' | 'thinking' | 'generating' | 'parsing'
      label: string
      detail?: string
      elapsedMs: number
    } | null>,
  ) => void
  localSortBy: 'updated' | 'nodes' | 'size' | 'title'
  setLocalSortBy: (value: SetStateAction<SortOption>) => void
  localViewMode: 'list' | 'icon' | 'preview'
  setLocalViewMode: (value: SetStateAction<DriveViewMode>) => void
  effectiveTrashRetentionDays: number
  setEffectiveTrashRetentionDays: (value: SetStateAction<number>) => void
  favoriteModelIds: string[] | undefined
  setFavoriteModelIds: (value: SetStateAction<string[] | undefined>) => void
  localSearchQuery: string
  setLocalSearchQuery: (value: SetStateAction<string>) => void
  localSearchTypeFilter: 'chat' | 'folder' | 'all' | 'document' | 'whiteboard'
  setLocalSearchTypeFilter: (value: SetStateAction<SearchFilterType>) => void
  localSearchIncludeTrash: boolean
  setLocalSearchIncludeTrash: (value: SetStateAction<boolean>) => void
  localShareId: string | null
  setLocalShareId: (value: SetStateAction<string | null>) => void
  historyOpenDocId: string | null
  setHistoryOpenDocId: (value: SetStateAction<string | null>) => void
  versionsByDocId: {
    [x: string]: DocumentVersionSummary[]
  }
  setVersionsByDocId: (
    value: SetStateAction<Record<string, DocumentVersionSummary[]>>,
  ) => void
  localHistoryByDocId: {
    [x: string]: LocalDocVersionHistory | undefined
  }
  setLocalHistoryByDocId: (
    value: SetStateAction<Partial<Record<string, LocalDocVersionHistory>>>,
  ) => void
  localHistoryByDocIdRef: RefObject<
    Partial<Record<string, LocalDocVersionHistory>>
  >
  historyLoadingDocId: string | null
  setHistoryLoadingDocId: (value: SetStateAction<string | null>) => void
  namer: NamerState | null
  setNamer: (value: SetStateAction<NamerState | null>) => void
  paletteOpen: boolean
  setPaletteOpen: (value: SetStateAction<boolean>) => void
  pendingChatDraftNonceRef: RefObject<number>
  pendingChatDraft: { nonce: number; text: string } | null
  setPendingChatDraft: (
    value: SetStateAction<{
      nonce: number
      text: string
    } | null>,
  ) => void
  agentStatus: string | null
  setAgentStatus: (value: SetStateAction<string | null>) => void
  frameDoc: string
  setFrameDoc: (value: SetStateAction<string>) => void
  chatReasoningEffort: 'off' | 'low' | 'medium' | 'high' | 'max'
  setChatReasoningEffort: (value: SetStateAction<ReasoningEffort>) => void
  chatMode: 'ask' | 'review' | 'auto'
  setChatMode: (value: SetStateAction<DriveChatMode>) => void
  chatThreads: DriveChatThread[]
  setChatThreads: (value: SetStateAction<DriveChatThread[]>) => void
  localActiveChatThreadId: string
  setLocalActiveChatThreadId: (value: SetStateAction<string>) => void
  chatStreamingThreadId: string | null
  setChatStreamingThreadId: (value: SetStateAction<string | null>) => void
  driveLoading: boolean
  setDriveLoading: (value: SetStateAction<boolean>) => void
  nav:
    | 'drive'
    | 'chat'
    | 'agent-studio'
    | 'search'
    | 'templates'
    | 'shared'
    | 'starred'
    | 'trash'
    | 'subscriptions'
    | 'backup'
  currentFolderId: string | null
  aiSidebarOpen: boolean
  aiSidebarTab: 'chat' | 'ops' | 'history'
  newAppModalMode: NewAppMode | null
  importModalOpen: boolean
  sortBy: 'updated' | 'nodes' | 'size' | 'title'
  viewMode: 'list' | 'icon' | 'preview'
  searchQuery: string
  searchTypeFilter: 'chat' | 'folder' | 'all' | 'document' | 'whiteboard'
  searchIncludeTrash: boolean
  activeSettingsProviderId:
    'antigravity' | 'opencode-go' | 'grok-build' | 'xai' | 'claude' | 'openai'
  activeTabRef: RefObject<string>
  libraryRef: RefObject<MarbleDocumentFile[]>
  allDocsRef: RefObject<MarbleDocumentFile[]>
  foldersRef: RefObject<DriveFolder[]>
  driveSyncQueueRef: RefObject<Promise<unknown>>
  chatAbortRef: RefObject<AbortController | null>
  chatUndoMapRef: RefObject<Map<string, () => 'async' | boolean | void>>
  pendingChatActionIdsRef: RefObject<Set<string>>
  chatThreadsRef: RefObject<DriveChatThread[]>
  clientSearchIndexRef: RefObject<{
    docs: MarbleDocumentFile[]
    folders: DriveFolder[]
    chatThreads: DriveChatThread[]
    index: DriveSearchIndex
  } | null>
  activeChatThreadIdRef: RefObject<string>
  docThreadsRef: RefObject<Partial<Record<string, AIMessage[]>>>
  chatSyncQueueRef: RefObject<Promise<unknown>>
  pendingChatSaveIdsRef: RefObject<Set<string>>
  persistedChatIdsRef: RefObject<Set<string>>
  docChatSyncQueueRef: RefObject<Promise<unknown>>
  pendingDocChatSaveIdsRef: RefObject<Set<string>>
  sourceRef: RefObject<Map<string, string>>
  previewRun: RefObject<number>
  shownSourceRef: RefObject<string | null>
  shownSigRef: RefObject<string>
  saveTokens: RefObject<Map<string, number>>
  pendingSaveCountsRef: RefObject<Map<string, number>>
  whiteboardUncommittedRef: RefObject<Set<string>>
  suppressedLocalDocIdsRef: RefObject<Set<string>>
  pendingRenameDocIdsRef: RefObject<Set<string>>
  pendingRenameDocIds: Set<string>
  setPendingRenameDocIds: (value: SetStateAction<Set<string>>) => void
  heldDocEditsRef: RefObject<Map<string, HeldDocEdit[]>>
  pendingMoveDocIdsRef: RefObject<Set<string>>
  pendingMoveDocIds: Set<string>
  setPendingMoveDocIds: (value: SetStateAction<Set<string>>) => void
  pendingTrashDocIdsRef: RefObject<Set<string>>
  pendingTrashDocIds: Set<string>
  setPendingTrashDocIds: (value: SetStateAction<Set<string>>) => void
  pendingRestoreDocIdsRef: RefObject<Set<string>>
  pendingRestoreDocIds: Set<string>
  setPendingRestoreDocIds: (value: SetStateAction<Set<string>>) => void
  pendingPermanentDeleteDocIdsRef: RefObject<Set<string>>
  pendingPermanentDeleteDocIds: Set<string>
  setPendingPermanentDeleteDocIds: (value: SetStateAction<Set<string>>) => void
  pendingSaveAsTemplateDocIdsRef: RefObject<Set<string>>
  pendingSaveAsTemplateDocIds: Set<string>
  setPendingSaveAsTemplateDocIds: (value: SetStateAction<Set<string>>) => void
  pendingFolderIdsRef: RefObject<Set<string>>
  pendingFolderIds: Set<string>
  setPendingFolderIds: (value: SetStateAction<Set<string>>) => void
  timers: RefObject<number[]>
  setDocRenamePending: (docId: string, pending: boolean) => void
  setDocMovePending: (docId: string, pending: boolean) => void
  setDocTrashPending: (docId: string, pending: boolean) => void
  setDocRestorePending: (docId: string, pending: boolean) => void
  setDocPermanentDeletePending: (docId: string, pending: boolean) => void
  setDocSaveAsTemplatePending: (docId: string, pending: boolean) => void
  currentLifecyclePending: () => DocLifecyclePendingSets
  refuseDocLifecycle: (
    docId: string,
    next: DocLifecycleAction,
    action: string,
  ) => boolean
  setFoldersPending: (ids: Iterable<string>, pending: boolean) => void
  isFolderOrAncestorPending: (folderId: string | null | undefined) => boolean
  hostOpRef: RefObject<(op: MarbleOp, options?: { look?: boolean }) => void>
  selectRef: RefObject<(element: SelectedMarbleElement) => void>
  frameRef: RefObject<HTMLIFrameElement | null>
  richStageRef: RefObject<HTMLDivElement | null>
  lifecycleLockedDocIds: Set<string>
  trashBinBusy: boolean
  activeDocs: MarbleDocumentFile[]
  trashedDocs: MarbleDocumentFile[]
  filteredTrashedDocs: MarbleDocumentFile[]
  templatesFolder: DriveFolder | null
  templateFolderIds: Set<string>
  templates: MarbleDocumentFile[]
  defaultCreateFolderId: string | null
  library: MarbleDocumentFile[]
  updateChatThreads: (
    updater: (prev: DriveChatThread[]) => DriveChatThread[],
  ) => DriveChatThread[]
  updateDocThreads: (
    updater: (
      prev: Partial<Record<string, AIMessage[]>>,
    ) => Partial<Record<string, AIMessage[]>>,
  ) => Partial<Record<string, AIMessage[]>>
  scheduleChatThreadSave: (threadId: string) => void
  queueChatThreadDelete: (threadId: string) => void
  scheduleDocChatSave: (docId: string) => void
  queueDocChatDelete: (docId: string) => void
  populateFallbackTemplatesIfEmpty: () => void
  reloadWorkspaceFromServer: (options?: {
    ignorePendingRenameDocIds?: ReadonlySet<string>
  }) => Promise<readonly MarbleDocumentFile[] | null>
  handleDriveRestored: () => Promise<void>
  routedDoc: MarbleDocumentFile | null
  trashedRouteDoc: MarbleDocumentFile | null
  missingDocId: string | null
  routedFolder: DriveFolder | null
  missingFolderId: string | null
  activeDoc: MarbleDocumentFile | null
  activeTabId: string
  blankChatThread: DriveChatThread | null
  matchedChatThread: DriveChatThread | null
  missingChatThreadId: string | null | undefined
  activeChatThreadId: string
  shareId: string | null
  simulatedRole: SharePermissionLevel | 'owner'
  mode: 'direct' | 'select' | 'sketch' | 'source'
  urlNodeIds: string[]
  selected: SelectedMarbleElement[]
  selectedIds: string[]
  docSketches: SketchAnnotation[]
  docStrokes: SketchStroke[]
  permission:
    | 'view_only'
    | 'comment_annotate'
    | 'edit_no_ai'
    | 'edit_with_ai_byok'
    | 'edit_with_ai_shared'
  driveThread: AIMessage[] | undefined
  thread: AIMessage[]
  previewOps: MarbleOp[] | null
  latestLocationRef: RefObject<{
    pathname: string
    search: CombinedWorkspaceSearch
  }>
  updateRouteSearch: (
    updater: (prev: CombinedWorkspaceSearch) => CombinedWorkspaceSearch,
    options?: { replace?: boolean },
  ) => void
  buildCurrentHrefWithSearch: (
    patch: Partial<Record<keyof CombinedWorkspaceSearch, string | undefined>>,
  ) => string
  setAiSidebarOpen: (next: boolean | ((prev: boolean) => boolean)) => void
  setAiSidebarTab: (next: AiSidebarTab) => void
  setNewAppModalMode: (next: NewAppMode | null) => void
  setImportModalOpen: (open: boolean) => void
  setShareId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void
  setSimulatedRole: (next: SimulatedRole) => void
  setSearchQuery: (next: string) => void
  setSearchTypeFilter: (next: SearchFilterType) => void
  setSearchIncludeTrash: (next: boolean) => void
  searchClientFallback: (options: SearchDriveOptions) => SearchDriveResponse
  runWorkspaceSearch: (
    options: SearchDriveOptions,
    signal?: AbortSignal,
  ) => Promise<SearchDriveResponse>
  openSearchResult: (item: SearchResultItem) => void
  previewSource: string | null
  connectedModels: ConnectedModelOption[]
  driveChatModels: DriveChatModelOption[]
  folderAncestors: DriveFolder[]
  folderItemCounts: Map<
    string,
    { files: number; subfolders: number; total: number }
  >
  visibleFolders: DriveFolder[]
  filteredDocs: MarbleDocumentFile[]
  starredDocs: MarbleDocumentFile[]
  sharedDocs: MarbleDocumentFile[]
  filteredTemplates: MarbleDocumentFile[]
  filteredBlueprints: MarbleTemplateBlueprint[]
  evergreenDocs: MarbleDocumentFile[]
  evergreenRefs: EvergreenDocRef[]
  recentProposals: {
    proposal: MarbleOpProposal
    doc: MarbleDocumentFile
  }[]
  pendingProposals: number
  openTabs: OpenDocumentTab[]
  pinnedApps: {
    id: string
    slug: string
    title: string
    fileName: string
    category: MarbleAppCategory
    nodeCount: number
    starred: boolean
    isTemplate: boolean
  }[]
  sidebarKey: string
  applyLiveAntigravityStatus: (status: AntigravityRuntimeStatus) => void
  applyLiveOpenCodeGoStatus: (status: OpenCodeGoRuntimeStatus) => void
  applyLiveGrokBuildStatus: (status: GrokBuildRuntimeStatus) => void
  refreshGrokBuild: (forceRefresh?: boolean) => Promise<void>
  refreshOpenCodeGo: (forceRefresh?: boolean) => Promise<void>
  refreshAntigravity: () => Promise<void>
  handleAuthenticateAntigravity: (
    methodId: AntigravityAuthMethodId | string,
    options?: { apiKey?: string },
  ) => Promise<void>
  handleLogoutAntigravity: () => Promise<void>
  handleInstallAntigravityBinary: () => Promise<void>
  patchFile: (
    id: string,
    updater: (doc: MarbleDocumentFile) => MarbleDocumentFile,
  ) => void
  navigateWithGlobalSearch: (
    pathname: string,
    extraSearch?: Record<string, string | undefined>,
    options?: { replace?: boolean },
  ) => void
  visit: (
    tabId: 'home' | string,
    nextNav: PrimaryNavId,
    options?: {
      role?: SharePermissionLevel
      replace?: boolean
    },
  ) => void
  go: (delta: -1 | 1) => void
  openDocument: (
    id: string,
    options?: {
      role?: SharePermissionLevel
      doc?: MarbleDocumentFile
    },
  ) => void
  closeTab: (id: string) => void
  setMode: (id: string, next: CanvasInteractionMode) => void
  setDocSelection: (id: string, elements: SelectedMarbleElement[]) => void
  enqueueDriveMutation: <T>(task: () => Promise<T>) => Promise<T>
  syncDriveApi: (
    bodyOrFactory:
      Record<string, unknown> | (() => Record<string, unknown> | null),
    options?: {
      reloadOnError?: boolean
      onSuccess?: (data: Record<string, unknown>) => void | Promise<void>
      onError?: (
        message: string,
        recoveredDocs?: readonly MarbleDocumentFile[] | null,
      ) => void | Promise<void>
    },
  ) => Promise<{ [key: string]: unknown; ok?: boolean; error?: string } | null>
  persistDriveSettings: (patch: Partial<DriveSettings>) => void
  handleSelectModel: (nextModelId: string) => void
  handleSelectSort: (nextSort: SortOption) => void
  handleChangeViewMode: (nextViewMode: DriveViewMode) => void
  handleFavoriteModelIdsChange: (nextIds: string[]) => void
  docWriteSettled: (id: string) => boolean
  markDocSavedIfSettled: (id: string) => void
  upsertDoc: (doc: MarbleDocumentFile) => void
  placePendingFirstSave: (doc: MarbleDocumentFile) => MarbleDocumentFile
  persist: (
    id: string,
    slug: string,
    prior: string,
    ops: MarbleOp[],
    nextSource: string,
    docOverride?: MarbleDocumentFile,
  ) => void
  rememberProposal: (id: string, proposal: MarbleOpProposal) => void
  upsertThreadMessage: (docId: string, message: AIMessage) => void
  selectNodeAndOpenAi: (id: string, element: SelectedMarbleElement) => void
  setModeRef: RefObject<(id: string, next: CanvasInteractionMode) => void>
  activeDocId: string | null
  proposedKey: string
  frameSelectedKey: string
  measureFrame: (frame: HTMLIFrameElement) => void
  playStages: (docId: string, assistant: AIMessage, fullOps: MarbleOp[]) => void
  collaborate: (input: {
    doc: MarbleDocumentFile | null
    instruction: string
    model: string
    providerId: AIProviderId
    action?: MarbleActionKind
    selectedElements?: SelectedMarbleElement[]
    sketchAnnotations?: SketchAnnotation[]
    targetFolderId?: string | null
    reasoningEffort?: ReasoningEffort
  }) => Promise<void>
  buildApp: (
    prompt: string,
    nextModelId: string,
    targetFolderId?: string | null,
    reasoningEffort?: ReasoningEffort,
  ) => void
  createAppFromTemplate: (input: {
    template: MarbleDocumentFile
    title: string
    folderId: string | null
  }) => void
  handleImportDocument: (input: {
    draft: ImportedMarbleDraft
    title: string
    folderId: string | null
  }) => void
  onIntent: (request: MarbleIntentRequest) => void
  keepProposal: (proposalId: string) => void
  discardProposal: (proposalId: string) => void
  commitDuplicate: (title: string) => void
  saveDocumentAsTemplate: (
    sourceDoc: MarbleDocumentFile,
    input: { title: string; description: string },
  ) => void
  renameDocument: (
    targetDoc: MarbleDocumentFile,
    input: { title: string; description: string },
  ) => void
  navigateToFolder: (folderId: string | null) => void
  renameFolderById: (
    folderId: string,
    name: string,
    color: DriveFolderColor,
    callbacks?: {
      onSuccess?: (result: { resolvedFolderId: string; name: string }) => void
      onError?: (message: string) => void
    },
  ) => boolean
  submitFolderModal: (name: string, color: DriveFolderColor) => void
  deleteFolder: (
    folder: DriveFolder,
    callbacks?: { onSuccess?: () => void; onError?: (message: string) => void },
  ) => boolean
  moveDocumentToFolder: (
    docId: string,
    targetFolderId: string | null,
    callbacks?: {
      onSuccess?: (result: {
        folderId: string | null
        folderName: string
      }) => void
      onError?: (message: string) => void
    },
  ) => boolean
  toggleFlag: (id: string, flag: 'starred' | 'pinned') => void
  syncTrashApi: (
    bodyOrFactory:
      Record<string, unknown> | (() => Record<string, unknown> | null),
    options?: {
      onSuccess?: (data: Record<string, unknown>) => void | Promise<void>
      onError?: (message: string) => void | Promise<void>
    },
  ) => Promise<{ [key: string]: unknown; ok?: boolean; error?: string } | null>
  dismissTrashChrome: (docId: string) => void
  confirmedTrashSyncState: (docId: string) => MarbleDocumentFile['syncState']
  cleanupRemovedDocIds: (removedIds: Set<string>) => void
  moveDocumentToTrash: (docId: string) => void
  restoreDocumentFromTrash: (docId: string) => void
  permanentlyDeleteDocument: (docId: string) => void
  emptyTrash: () => void
  updateChatMessage: (
    threadId: string,
    msgId: string,
    updater: (msg: DriveChatMessage) => DriveChatMessage,
    options?: { persist?: boolean },
  ) => void
  updateChatAction: (
    threadId: string,
    msgId: string,
    actionId: string,
    updater: (action: DriveChatAction) => DriveChatAction,
  ) => void
  executeDriveChatAction: (
    threadId: string,
    msgId: string,
    action: DriveChatAction,
  ) => void
  handleApplyDriveChatAction: (msgId: string, actionId: string) => void
  handleApplyAllDriveChatActions: (msgId: string) => void
  handleDiscardDriveChatAction: (msgId: string, actionId: string) => void
  handleDiscardAllDriveChatActions: (msgId: string) => void
  handleUndoDriveChatAction: (msgId: string, actionId: string) => void
  handleSelectChatThread: (threadId: string) => void
  handleNewChatThread: () => void
  handleStopDriveChat: () => void
  runDriveChatTurn: (params: {
    threadId: string
    historyMessages: Array<{ role: 'user' | 'assistant'; content: string }>
    userPrompt: string
    contextRefs: DriveContextRef[]
    assistantMsgId: string
  }) => Promise<void>
  handleSendDriveChatMessage: (input: {
    text: string
    contextRefs: DriveContextRef[]
  }) => void
  handleRegenerateDriveChatMessage: (assistantId: string) => void
  paletteActions: {
    openDocument: (docId: string) => void
    openFolder: (folderId: string | null) => void
    openChatThread: (threadId: string) => void
    openNav: (nextNav: PrimaryNavId) => void
    openRecent: () => void
    openSettingsProvider: (providerId?: AIProviderId) => void
    createBlankDocument: () => void
    createFromTemplate: (template: MarbleDocumentFile) => void
    openNewTemplateModal: () => void
    openNewAiAgentModal: () => void
    openImportModal: () => void
    createFolder: () => void
    createWhiteboard: () => void
    startAiPrompt: (prompt?: string) => void
    toggleTheme: () => void
    toggleAiSidebar: () => void
    saveCurrentAsTemplate: (doc: MarbleDocumentFile) => void
    isDocTemplate: (doc: MarbleDocumentFile) => boolean
    searchDrive: (
      options: SearchDriveOptions,
      signal?: AbortSignal,
    ) => Promise<SearchDriveResponse>
    openSearchResult: (item: SearchResultItem) => void
    openFullSearch: (query: string) => void
  }
  paletteActionsRef: RefObject<{
    openDocument: (docId: string) => void
    openFolder: (folderId: string | null) => void
    openChatThread: (threadId: string) => void
    openNav: (nextNav: PrimaryNavId) => void
    openRecent: () => void
    openSettingsProvider: (providerId?: AIProviderId) => void
    createBlankDocument: () => void
    createFromTemplate: (template: MarbleDocumentFile) => void
    openNewTemplateModal: () => void
    openNewAiAgentModal: () => void
    openImportModal: () => void
    createFolder: () => void
    createWhiteboard: () => void
    startAiPrompt: (prompt?: string) => void
    toggleTheme: () => void
    toggleAiSidebar: () => void
    saveCurrentAsTemplate: (doc: MarbleDocumentFile) => void
    isDocTemplate: (doc: MarbleDocumentFile) => boolean
    searchDrive: (
      options: SearchDriveOptions,
      signal?: AbortSignal,
    ) => Promise<SearchDriveResponse>
    openSearchResult: (item: SearchResultItem) => void
    openFullSearch: (query: string) => void
  }>
  commandPaletteDeps: WorkspaceCommandSourceDeps
  commandPaletteContext: {
    pathname: string
    activeNav: PrimaryNavId
    currentFolderId: string | null
    activeDoc: MarbleDocumentFile | null
    theme: 'dark' | 'light'
  }
  shareDoc: MarbleDocumentFile | null
  frameTitle: string
  richAppKind: RichEditorKind | null
  historyOpenForActiveDoc: boolean
  appDisplaySource: string
  appReadOnly: boolean
  activeDocEditBlocked: boolean
  richDocReadOnly: boolean
  whiteboardReadOnly: boolean
  handleToggleVersionHistory: (doc: MarbleDocumentFile) => void
  handleLoadLocalDocumentVersion: (
    docId: string,
    versionId: string,
  ) => Promise<DocumentVersionDetail>
  applyRestoredDocumentSource: (
    doc: MarbleDocumentFile,
    restoredSource: string,
    slug: string,
  ) => void
  handleCreateNamedVersion: (
    doc: MarbleDocumentFile,
    label: string,
  ) => Promise<DocumentVersionSummary[] | void>
  handleRestoreDocumentVersion: (
    doc: MarbleDocumentFile,
    version: DocumentVersionSummary,
  ) => Promise<void>
  handleRichAppSourceChange: (nextSource: string, label: string) => void
  noteWhiteboardDraft: (docId: string) => void
  clearWhiteboardDraft: (docId: string) => void
  commitWhiteboardSource: (
    docId: string,
    nextSource: string,
    label: string,
  ) => boolean
  currentDriveHref: string
  currentChatHref: string
  aiToggleHref: string
  newAgentHref: string
  newTemplateHref: string
  importModalHref: string
  evergreenHrefs: { [x: string]: string }
  docModeHrefs:
    | { direct: string; select: string; sketch: string; source: string }
    | undefined
  aiTabHrefs: { chat: string; ops: string; history: string }
  activeDocShareHref: string | undefined
  isDocTemplate: (doc: MarbleDocumentFile) => boolean
  findDoc: (id: string | null | undefined) => MarbleDocumentFile | null
  findDocByIdOrSlug: (
    key: string | null | undefined,
  ) => MarbleDocumentFile | null
  findTrashedDocByIdOrSlug: (
    key: string | null | undefined,
  ) => MarbleDocumentFile | null
  cleanRouteSearch: (raw: Record<string, unknown>) => Record<string, string>
}
