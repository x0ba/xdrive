import type { RefObject, SetStateAction } from 'react'
import type { useRouter } from '@tanstack/react-router'
import type {
  ConnectedModelOption,
  ManagedSubscription,
  MarbleIntentRequest,
  RoleAssignments,
  StageNode,
} from '#/components/collaborator'
import type {
  DriveViewMode,
  NewAppMode,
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
  DriveChatModelOption,
  DriveChatThread,
  DriveContextRef,
  ReasoningEffort,
} from '#/lib/ai/drive-chat-types'
import type { GrokBuildRuntimeStatus } from '#/lib/ai/grok-build-types'
import type { OpenCodeGoRuntimeStatus } from '#/lib/ai/opencode-go-types'
import type {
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
  MarbleDocumentFile,
  MarbleOp,
  MarbleOpProposal,
  SelectedMarbleElement,
  SharePermissionLevel,
  SketchAnnotation,
  SketchStroke,
} from '#/lib/types'
import type {
  FolderModalState,
  LivePreview,
  NamerState,
  PermanentDeleteTarget,
  Place,
  SimulatedRole,
  Trail,
  TrashUndoBanner,
} from '../workspace-model'

export interface WorkspaceDeps {
  activeChatThreadId: string
  activeChatThreadIdRef: RefObject<string>
  activeDoc: MarbleDocumentFile | null
  activeDocs: MarbleDocumentFile[]
  activeTabRef: RefObject<string>
  aiSidebarOpen: boolean
  allDocsRef: RefObject<MarbleDocumentFile[]>
  chatAbortRef: RefObject<AbortController | null>
  chatMode: 'ask' | 'review' | 'auto'
  chatReasoningEffort: 'off' | 'low' | 'medium' | 'high' | 'max'
  chatStreamingThreadId: string | null
  chatSyncQueueRef: RefObject<Promise<unknown>>
  chatThreads: DriveChatThread[]
  chatThreadsRef: RefObject<DriveChatThread[]>
  chatUndoMapRef: RefObject<Map<string, () => 'async' | boolean | void>>
  cleanRouteSearch: (raw: Record<string, unknown>) => Record<string, string>
  clientSearchIndexRef: RefObject<{
    docs: MarbleDocumentFile[]
    folders: DriveFolder[]
    chatThreads: DriveChatThread[]
    index: DriveSearchIndex
  } | null>
  connectedModels: ConnectedModelOption[]
  currentFolderId: string | null
  defaultCreateFolderId: string | null
  docChatSyncQueueRef: RefObject<Promise<unknown>>
  docSketches: SketchAnnotation[]
  docThreadsRef: RefObject<Partial<Record<string, AIMessage[]>>>
  driveChatModels: DriveChatModelOption[]
  driveSyncQueueRef: RefObject<Promise<unknown>>
  effectiveTrashRetentionDays: number
  findDoc: (id: string | null | undefined) => MarbleDocumentFile | null
  folderModal: FolderModalState | null
  folders: DriveFolder[]
  foldersRef: RefObject<DriveFolder[]>
  frameRef: RefObject<HTMLIFrameElement | null>
  heldDocEditsRef: RefObject<Map<string, HeldDocEdit[]>>
  historyOpenDocId: string | null
  isDocTemplate: (doc: MarbleDocumentFile) => boolean
  isRouted: boolean
  latestLocationRef: RefObject<{
    pathname: string
    search: CombinedWorkspaceSearch
  }>
  libraryRef: RefObject<MarbleDocumentFile[]>
  livePreview: LivePreview | null
  localHistoryByDocIdRef: RefObject<
    Partial<Record<string, LocalDocVersionHistory>>
  >
  mode: 'direct' | 'select' | 'sketch' | 'source'
  modelId: string
  moveDocId: string | null
  namer: NamerState | null
  nav:
    | 'drive'
    | 'starred'
    | 'shared'
    | 'trash'
    | 'templates'
    | 'search'
    | 'chat'
    | 'agent-studio'
    | 'subscriptions'
    | 'backup'
  openCodeGoStatus: OpenCodeGoRuntimeStatus | null
  openTabIds: string[]
  pendingChatActionIdsRef: RefObject<Set<string>>
  pendingChatSaveIdsRef: RefObject<Set<string>>
  pendingDocChatSaveIdsRef: RefObject<Set<string>>
  pendingFolderIdsRef: RefObject<Set<string>>
  pendingMoveDocIdsRef: RefObject<Set<string>>
  pendingPermanentDeleteDocIdsRef: RefObject<Set<string>>
  pendingRenameDocIdsRef: RefObject<Set<string>>
  pendingRestoreDocIdsRef: RefObject<Set<string>>
  pendingSaveAsTemplateDocIdsRef: RefObject<Set<string>>
  pendingSaveCountsRef: RefObject<Map<string, number>>
  pendingTrashDocIdsRef: RefObject<Set<string>>
  permission:
    | 'view_only'
    | 'comment_annotate'
    | 'edit_no_ai'
    | 'edit_with_ai_byok'
    | 'edit_with_ai_shared'
  persistedChatIdsRef: RefObject<Set<string>>
  previewRun: RefObject<number>
  routeMatch: WorkspaceRouteMatch | undefined
  routeSearch: CombinedWorkspaceSearch
  router: ReturnType<typeof useRouter>
  saveTokens: RefObject<Map<string, number>>
  seededTemplateList: MarbleDocumentFile[]
  selected: SelectedMarbleElement[]
  selectedIds: string[]
  selection: { [x: string]: SelectedMarbleElement[] }
  setAgentStatus: (value: SetStateAction<string | null>) => void
  setAntigravityBusy: (value: SetStateAction<string | null>) => void
  setAntigravityError: (value: SetStateAction<string | null>) => void
  setAntigravityStatus: (
    value: SetStateAction<AntigravityRuntimeStatus | null>,
  ) => void
  setChatStreamingThreadId: (value: SetStateAction<string | null>) => void
  setChatThreads: (value: SetStateAction<DriveChatThread[]>) => void
  setDocs: (value: SetStateAction<MarbleDocumentFile[]>) => void
  setDriveLoading: (value: SetStateAction<boolean>) => void
  setEffectiveTrashRetentionDays: (value: SetStateAction<number>) => void
  setFavoriteModelIds: (value: SetStateAction<string[] | undefined>) => void
  setFolderModal: (value: SetStateAction<FolderModalState | null>) => void
  setFolders: (value: SetStateAction<DriveFolder[]>) => void
  setFrameDoc: (value: SetStateAction<string>) => void
  setGrokBuildBusy: (value: SetStateAction<string | null>) => void
  setGrokBuildError: (value: SetStateAction<string | null>) => void
  setGrokBuildStatus: (
    value: SetStateAction<GrokBuildRuntimeStatus | null>,
  ) => void
  setHistoryLoadingDocId: (value: SetStateAction<string | null>) => void
  setHistoryOpenDocId: (value: SetStateAction<string | null>) => void
  setImportBusy: (value: SetStateAction<boolean>) => void
  setImportSubmitError: (value: SetStateAction<string | null>) => void
  setLivePreview: (value: SetStateAction<LivePreview | null>) => void
  setLocalActiveChatThreadId: (value: SetStateAction<string>) => void
  setLocalActiveTabId: (value: SetStateAction<string>) => void
  setLocalAiSidebarOpen: (value: SetStateAction<boolean>) => void
  setLocalAiSidebarTab: (
    value: SetStateAction<'chat' | 'ops' | 'history'>,
  ) => void
  setLocalCurrentFolderId: (value: SetStateAction<string | null>) => void
  setLocalHistoryByDocId: (
    value: SetStateAction<Partial<Record<string, LocalDocVersionHistory>>>,
  ) => void
  setLocalImportModalOpen: (value: SetStateAction<boolean>) => void
  setLocalNav: (value: SetStateAction<PrimaryNavId>) => void
  setLocalNewAppModalMode: (value: SetStateAction<NewAppMode | null>) => void
  setLocalSearchIncludeTrash: (value: SetStateAction<boolean>) => void
  setLocalSearchQuery: (value: SetStateAction<string>) => void
  setLocalSearchTypeFilter: (value: SetStateAction<SearchFilterType>) => void
  setLocalShareId: (value: SetStateAction<string | null>) => void
  setLocalSimulatedRole: (value: SetStateAction<SimulatedRole>) => void
  setLocalSortBy: (value: SetStateAction<SortOption>) => void
  setLocalViewMode: (value: SetStateAction<DriveViewMode>) => void
  setModelId: (value: SetStateAction<string>) => void
  setModes: (
    value: SetStateAction<Record<string, CanvasInteractionMode>>,
  ) => void
  setMoveDocId: (value: SetStateAction<string | null>) => void
  setNamer: (value: SetStateAction<NamerState | null>) => void
  setOpenCodeGoBusy: (value: SetStateAction<string | null>) => void
  setOpenCodeGoError: (value: SetStateAction<string | null>) => void
  setOpenCodeGoStatus: (
    value: SetStateAction<OpenCodeGoRuntimeStatus | null>,
  ) => void
  setOpenTabIds: (value: SetStateAction<string[]>) => void
  setPendingFolderIds: (value: SetStateAction<Set<string>>) => void
  setPendingMoveDocIds: (value: SetStateAction<Set<string>>) => void
  setPendingPermanentDeleteDocIds: (value: SetStateAction<Set<string>>) => void
  setPendingRenameDocIds: (value: SetStateAction<Set<string>>) => void
  setPendingRestoreDocIds: (value: SetStateAction<Set<string>>) => void
  setPendingSaveAsTemplateDocIds: (value: SetStateAction<Set<string>>) => void
  setPendingTrashDocIds: (value: SetStateAction<Set<string>>) => void
  setPermanentDeleteTarget: (
    value: SetStateAction<PermanentDeleteTarget | null>,
  ) => void
  setRenameDocTarget: (value: SetStateAction<MarbleDocumentFile | null>) => void
  setRoles: (value: SetStateAction<RoleAssignments>) => void
  setSaveTemplateTarget: (
    value: SetStateAction<MarbleDocumentFile | null>,
  ) => void
  setSelection: (
    value: SetStateAction<Record<string, SelectedMarbleElement[]>>,
  ) => void
  setSketches: (
    value: SetStateAction<Record<string, SketchAnnotation[]>>,
  ) => void
  setStageNodes: (value: SetStateAction<StageNode[]>) => void
  setStrokes: (value: SetStateAction<Record<string, SketchStroke[]>>) => void
  setSubscriptions: (value: SetStateAction<ManagedSubscription[]>) => void
  setThinkingState: (
    value: SetStateAction<{
      threadId: string
      phase: 'connecting' | 'thinking' | 'generating' | 'parsing'
      label: string
      detail?: string
      elapsedMs: number
    } | null>,
  ) => void
  setThreads: (
    value: SetStateAction<Partial<Record<string, AIMessage[]>>>,
  ) => void
  setTrail: (value: SetStateAction<Trail>) => void
  setTrashUndo: (value: SetStateAction<TrashUndoBanner | null>) => void
  setVersionsByDocId: (
    value: SetStateAction<Record<string, DocumentVersionSummary[]>>,
  ) => void
  shareId: string | null
  shownSourceRef: RefObject<string | null>
  simulatedRole: SharePermissionLevel | 'owner'
  sourceRef: RefObject<Map<string, string>>
  suppressedLocalDocIdsRef: RefObject<Set<string>>
  syncWithServer: boolean
  templateFolderIds: Set<string>
  theme: 'dark' | 'light'
  threads: { [x: string]: AIMessage[] | undefined }
  timers: RefObject<number[]>
  trail: { cursor: number; places: Place[] }
  trashedDocs: MarbleDocumentFile[]
  whiteboardUncommittedRef: RefObject<Set<string>>
  workspaceRoute: WorkspaceRouteContextValue | null
}

export interface WorkspaceApi {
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
    options?: { role?: SharePermissionLevel; replace?: boolean },
  ) => void
  go: (delta: -1 | 1) => void
  openDocument: (
    id: string,
    options?: { role?: SharePermissionLevel; doc?: MarbleDocumentFile },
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
  handleToggleVersionHistory: (doc: MarbleDocumentFile) => void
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
}
