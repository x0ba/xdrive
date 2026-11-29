import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCanGoBack, useRouter } from '@tanstack/react-router'
import { connectedModelsFromSubscriptions } from '#/components/collaborator'
import type {
  ManagedSubscription,
  RoleAssignments,
  StageNode,
} from '#/components/collaborator'
import { DEFAULT_ROLE_ASSIGNMENTS } from '#/components/collaborator/SubscriptionModal'
import {
  createBlankDocumentFile,
  createDriveSearchCommandSource,
  registerCommandSource,
} from '#/components/command-palette'
import type { WorkspaceCommandSourceDeps } from '#/components/command-palette'
import {
  getFolderAncestors,
  getFolderItemCounts,
  purgeExpiredTrashedDocs,
  seedDriveFolders,
  TRASH_RETENTION_DAYS,
} from '#/components/design-system'
import type {
  DriveViewMode,
  NewAppMode,
  OpenDocumentTab,
  PrimaryNavId,
  SortOption,
} from '#/components/design-system'
import {
  deriveDocIsTemplate,
  docEditDisposition,
  getTemplateFolderIds,
} from '#/components/workspace/template-workspace-helpers'
import type { HeldDocEdit } from '#/components/workspace/template-workspace-helpers'
import { fetchAntigravityStatus } from '#/lib/ai/antigravity-client'
import type { AntigravityRuntimeStatus } from '#/lib/ai/antigravity-types'
import {
  fetchDocChatHistories,
  fetchDriveChatThreads,
  importDriveChatThreads,
} from '#/lib/ai/chat-history-client'
import { buildDriveChatModels } from '#/lib/ai/drive-chat-client'
import type {
  DriveChatMode,
  DriveChatThread,
  ReasoningEffort,
} from '#/lib/ai/drive-chat-types'
import { fetchGrokBuildStatus } from '#/lib/ai/grok-build-client'
import type { GrokBuildRuntimeStatus } from '#/lib/ai/grok-build-types'
import { fetchOpenCodeGoStatus } from '#/lib/ai/opencode-go-client'
import type { OpenCodeGoRuntimeStatus } from '#/lib/ai/opencode-go-types'
import {
  applyMarbleOpsClient,
  buildInteractiveMarbleIframeDoc,
  byteSizeOf,
  countMarbleNodes,
  DOCUMENT_DESIGN_SYSTEM_SLUG,
  DOCUMENT_DONTS_SYSTEM_SLUG,
  getLocalVersionDetail,
  INITIAL_AI_SUBSCRIPTIONS,
  isTemplatesRootFolder,
  PREDEFINED_MARBLE_TEMPLATES,
  resolveEvergreenDesignContext,
} from '#/lib/marble'
import type {
  DocumentVersionDetail,
  DocumentVersionSummary,
  LocalDocVersionHistory,
} from '#/lib/marble'
import {
  appendQueryParams,
  docCanonicalSlug,
  docHref,
  folderCanonicalSlug,
  folderHref,
  modalToNewAppMode,
  parseSelectedNodeIds,
  settingsProviderHref,
  useWorkspaceRoute,
} from '#/lib/routing'
import type { AiSidebarTab, CombinedWorkspaceSearch } from '#/lib/routing'
import type { DriveSearchIndex, SearchFilterType } from '#/lib/search'
import type {
  AIMessage,
  AIProviderId,
  CanvasInteractionMode,
  DriveFolder,
  MarbleCheckpoint,
  MarbleDocumentFile,
  MarbleOp,
  SelectedMarbleElement,
  SketchAnnotation,
  SketchStroke,
} from '#/lib/types'
import {
  adoptDocument,
  CHAT_STORAGE_KEY,
  clip,
  coalesceCheckpoint,
  compareDocs,
  createBlankChatThread,
  effectivePermission,
  elementsFromSource,
  fallbackNodes,
  isMarbleOp,
  isMeaningfulChatThread,
  isShared,
  loadLegacyLocalStorageChatThreads,
  matchesQuery,
  modeFromShortcut,
  normalizeSeedTemplate,
  resolveOpenIds,
  richEditorKind,
  seedSelection,
  shortSha,
  toBlueprint,
  toManaged,
  YOU,
} from './workspace-model'
import type {
  FolderModalState,
  LivePreview,
  NamerState,
  PermanentDeleteTarget,
  SimulatedRole,
  Trail,
  TrashUndoBanner,
  XDriveWorkspaceProps,
} from './workspace-model'
import { bindWorkspaceActions } from './xdrive/bind-workspace-actions'
import { WorkspaceScreen } from './xdrive/WorkspaceScreen'
import type { WorkspaceApi, WorkspaceDeps } from './xdrive/workspace-deps'

export type { XDriveWorkspaceProps } from './workspace-model'

export function XDriveWorkspace({
  initialTheme = 'dark',
  initialNav = 'drive',
  initialActiveTabId = 'home',
  initialDocs = [],
  initialTemplates,
  initialOpenDocIds,
  initialTrashedDocIds,
  trashRetentionDays = TRASH_RETENTION_DAYS,
  initialMode = 'direct',
  initialAiSidebarOpen = false,
  initialSimulatedRole = 'owner',
  initialSelectedIds,
  syncWithServer = false,
}: XDriveWorkspaceProps) {
  const workspaceDeps = {} as WorkspaceDeps
  const workspaceApi = {} as WorkspaceApi
  bindWorkspaceActions(workspaceDeps, workspaceApi)
  workspaceDeps.syncWithServer = syncWithServer

  const workspaceRoute = useWorkspaceRoute()
  workspaceDeps.workspaceRoute = workspaceRoute
  const router = useRouter()
  workspaceDeps.router = router
  const routerCanGoBack = useCanGoBack()
  const isRouted = Boolean(workspaceRoute?.routed)
  workspaceDeps.isRouted = isRouted
  const routeMatch = workspaceRoute?.match
  workspaceDeps.routeMatch = routeMatch
  const routeSearch: CombinedWorkspaceSearch = workspaceRoute?.search ?? {}
  workspaceDeps.routeSearch = routeSearch
  const [routerCanGoForward, setRouterCanGoForward] = useState(false)
  const maxHistoryIndexRef = useRef<number>(
    router.history.location.state.__TSR_index,
  )
  const [chatsLoaded, setChatsLoaded] = useState(!syncWithServer)
  const [localAiSidebarTab, setLocalAiSidebarTab] =
    useState<AiSidebarTab>('chat')
  workspaceDeps.setLocalAiSidebarTab = setLocalAiSidebarTab
  const [localSettingsProviderId, setLocalSettingsProviderId] =
    useState<AIProviderId>('antigravity')

  const initialTrashedSet = useMemo(
    () => new Set(initialTrashedDocIds ?? []),
    [initialTrashedDocIds],
  )
  const seededTemplateList = useMemo(
    () =>
      (initialTemplates ?? PREDEFINED_MARBLE_TEMPLATES).map(
        normalizeSeedTemplate,
      ),
    [initialTemplates],
  )
  workspaceDeps.seededTemplateList = seededTemplateList
  const initialAvailableDocs = useMemo(() => {
    const existingIds = new Set(initialDocs.map((doc) => doc.id))
    return [
      ...initialDocs,
      ...seededTemplateList.filter((tpl) => !existingIds.has(tpl.id)),
    ]
  }, [initialDocs, seededTemplateList])
  const [theme, setTheme] = useState(initialTheme)
  workspaceDeps.theme = theme
  const [localNav, setLocalNav] = useState<PrimaryNavId>(initialNav)
  workspaceDeps.setLocalNav = setLocalNav
  const [localActiveTabId, setLocalActiveTabId] = useState<'home' | string>(
    () =>
      initialActiveTabId !== 'home' && initialTrashedSet.has(initialActiveTabId)
        ? 'home'
        : initialActiveTabId,
  )
  workspaceDeps.setLocalActiveTabId = setLocalActiveTabId
  const [openTabIds, setOpenTabIds] = useState<string[]>(() =>
    resolveOpenIds(
      initialAvailableDocs,
      initialOpenDocIds,
      initialActiveTabId,
    ).filter((id) => !initialTrashedSet.has(id)),
  )
  workspaceDeps.openTabIds = openTabIds
  workspaceDeps.setOpenTabIds = setOpenTabIds
  const initialDrive = useMemo(() => {
    if (syncWithServer) {
      return { folders: [] as DriveFolder[], docs: [] as MarbleDocumentFile[] }
    }
    const nowMs = Date.now()
    const seeded = seedDriveFolders(
      initialAvailableDocs.map((doc) => {
        if (!initialTrashedSet.has(doc.id)) return { ...doc }
        const index = (initialTrashedDocIds ?? []).indexOf(doc.id)
        const daysAgo = index <= 0 ? 2 : Math.min(26, 2 + index * 9)
        return {
          ...doc,
          trashedAt: new Date(
            nowMs - daysAgo * 24 * 60 * 60 * 1000,
          ).toISOString(),
        }
      }),
    )
    const { docs: prunedDocs } = purgeExpiredTrashedDocs(
      seeded.docs,
      nowMs,
      trashRetentionDays,
    )
    return { folders: seeded.folders, docs: prunedDocs }
  }, [
    syncWithServer,
    initialAvailableDocs,
    initialTrashedDocIds,
    initialTrashedSet,
    trashRetentionDays,
  ])
  const [folders, setFolders] = useState<DriveFolder[]>(
    () => initialDrive.folders,
  )
  workspaceDeps.folders = folders
  workspaceDeps.setFolders = setFolders
  const [localCurrentFolderId, setLocalCurrentFolderId] = useState<
    string | null
  >(null)
  workspaceDeps.setLocalCurrentFolderId = setLocalCurrentFolderId
  const [folderModal, setFolderModal] = useState<FolderModalState | null>(null)
  workspaceDeps.folderModal = folderModal
  workspaceDeps.setFolderModal = setFolderModal
  const [moveDocId, setMoveDocId] = useState<string | null>(null)
  workspaceDeps.moveDocId = moveDocId
  workspaceDeps.setMoveDocId = setMoveDocId
  const [renameDocTarget, setRenameDocTarget] =
    useState<MarbleDocumentFile | null>(null)
  workspaceDeps.setRenameDocTarget = setRenameDocTarget
  const [saveTemplateTarget, setSaveTemplateTarget] =
    useState<MarbleDocumentFile | null>(null)
  workspaceDeps.setSaveTemplateTarget = setSaveTemplateTarget
  const [templateSearchQuery, setTemplateSearchQuery] = useState('')
  const [permanentDeleteTarget, setPermanentDeleteTarget] =
    useState<PermanentDeleteTarget | null>(null)
  workspaceDeps.setPermanentDeleteTarget = setPermanentDeleteTarget
  const [trashUndo, setTrashUndo] = useState<TrashUndoBanner | null>(null)
  workspaceDeps.setTrashUndo = setTrashUndo
  const [localNewAppModalMode, setLocalNewAppModalMode] =
    useState<NewAppMode | null>(null)
  workspaceDeps.setLocalNewAppModalMode = setLocalNewAppModalMode
  const [localImportModalOpen, setLocalImportModalOpen] = useState(false)
  workspaceDeps.setLocalImportModalOpen = setLocalImportModalOpen
  const [importBusy, setImportBusy] = useState(false)
  workspaceDeps.setImportBusy = setImportBusy
  const [importSubmitError, setImportSubmitError] = useState<string | null>(
    null,
  )
  workspaceDeps.setImportSubmitError = setImportSubmitError
  const [docs, setDocs] = useState<MarbleDocumentFile[]>(
    () => initialDrive.docs,
  )
  workspaceDeps.setDocs = setDocs
  const [trail, setTrail] = useState<Trail>({
    cursor: 0,
    places: [{ tabId: initialActiveTabId, nav: initialNav }],
  })
  workspaceDeps.trail = trail
  workspaceDeps.setTrail = setTrail
  const [localAiSidebarOpen, setLocalAiSidebarOpen] =
    useState(initialAiSidebarOpen)
  workspaceDeps.setLocalAiSidebarOpen = setLocalAiSidebarOpen
  const [localSimulatedRole, setLocalSimulatedRole] =
    useState<SimulatedRole>(initialSimulatedRole)
  workspaceDeps.setLocalSimulatedRole = setLocalSimulatedRole
  const [modes, setModes] = useState<Record<string, CanvasInteractionMode>>(
    () => {
      if (!initialActiveTabId || initialActiveTabId === 'home') return {}
      return { [initialActiveTabId]: initialMode }
    },
  )
  workspaceDeps.setModes = setModes
  const [selection, setSelection] = useState<
    Record<string, SelectedMarbleElement[]>
  >(() =>
    seedSelection(initialAvailableDocs, initialActiveTabId, initialSelectedIds),
  )
  workspaceDeps.selection = selection
  workspaceDeps.setSelection = setSelection
  const [sketches, setSketches] = useState<Record<string, SketchAnnotation[]>>(
    {},
  )
  workspaceDeps.setSketches = setSketches
  const [strokes, setStrokes] = useState<Record<string, SketchStroke[]>>({})
  workspaceDeps.setStrokes = setStrokes
  const [stageNodes, setStageNodes] = useState<StageNode[]>([])
  workspaceDeps.setStageNodes = setStageNodes
  const [threads, setThreads] = useState<Partial<Record<string, AIMessage[]>>>(
    {},
  )
  workspaceDeps.threads = threads
  workspaceDeps.setThreads = setThreads
  const [livePreview, setLivePreview] = useState<LivePreview | null>(null)
  workspaceDeps.livePreview = livePreview
  workspaceDeps.setLivePreview = setLivePreview
  const [subscriptions, setSubscriptions] = useState<ManagedSubscription[]>(
    () => INITIAL_AI_SUBSCRIPTIONS.map(toManaged),
  )
  workspaceDeps.setSubscriptions = setSubscriptions
  const [roles, setRoles] = useState<RoleAssignments>(DEFAULT_ROLE_ASSIGNMENTS)
  workspaceDeps.setRoles = setRoles
  const [modelId, setModelId] = useState('antigravity/default')
  workspaceDeps.modelId = modelId
  workspaceDeps.setModelId = setModelId
  const [antigravityStatus, setAntigravityStatus] =
    useState<AntigravityRuntimeStatus | null>(null)
  workspaceDeps.setAntigravityStatus = setAntigravityStatus
  const [antigravityBusy, setAntigravityBusy] = useState<string | null>(null)
  workspaceDeps.setAntigravityBusy = setAntigravityBusy
  const [antigravityError, setAntigravityError] = useState<string | null>(null)
  workspaceDeps.setAntigravityError = setAntigravityError
  const [openCodeGoStatus, setOpenCodeGoStatus] =
    useState<OpenCodeGoRuntimeStatus | null>(null)
  workspaceDeps.openCodeGoStatus = openCodeGoStatus
  workspaceDeps.setOpenCodeGoStatus = setOpenCodeGoStatus
  const [openCodeGoBusy, setOpenCodeGoBusy] = useState<string | null>(null)
  workspaceDeps.setOpenCodeGoBusy = setOpenCodeGoBusy
  const [openCodeGoError, setOpenCodeGoError] = useState<string | null>(null)
  workspaceDeps.setOpenCodeGoError = setOpenCodeGoError
  const [grokBuildStatus, setGrokBuildStatus] =
    useState<GrokBuildRuntimeStatus | null>(null)
  workspaceDeps.setGrokBuildStatus = setGrokBuildStatus
  const [grokBuildBusy, setGrokBuildBusy] = useState<string | null>(null)
  workspaceDeps.setGrokBuildBusy = setGrokBuildBusy
  const [grokBuildError, setGrokBuildError] = useState<string | null>(null)
  workspaceDeps.setGrokBuildError = setGrokBuildError
  const [thinkingState, setThinkingState] = useState<{
    threadId: string
    phase: 'connecting' | 'thinking' | 'generating' | 'parsing'
    label: string
    detail?: string
    elapsedMs: number
  } | null>(null)
  workspaceDeps.setThinkingState = setThinkingState
  const [localSortBy, setLocalSortBy] = useState<SortOption>('updated')
  workspaceDeps.setLocalSortBy = setLocalSortBy
  const [localViewMode, setLocalViewMode] = useState<DriveViewMode>('preview')
  workspaceDeps.setLocalViewMode = setLocalViewMode
  const [effectiveTrashRetentionDays, setEffectiveTrashRetentionDays] =
    useState(trashRetentionDays)
  workspaceDeps.effectiveTrashRetentionDays = effectiveTrashRetentionDays
  workspaceDeps.setEffectiveTrashRetentionDays = setEffectiveTrashRetentionDays
  const [favoriteModelIds, setFavoriteModelIds] = useState<
    string[] | undefined
  >(undefined)
  workspaceDeps.setFavoriteModelIds = setFavoriteModelIds
  const [localSearchQuery, setLocalSearchQuery] = useState('')
  workspaceDeps.setLocalSearchQuery = setLocalSearchQuery
  const [localSearchTypeFilter, setLocalSearchTypeFilter] =
    useState<SearchFilterType>('all')
  workspaceDeps.setLocalSearchTypeFilter = setLocalSearchTypeFilter
  const [localSearchIncludeTrash, setLocalSearchIncludeTrash] = useState(false)
  workspaceDeps.setLocalSearchIncludeTrash = setLocalSearchIncludeTrash
  const [localShareId, setLocalShareId] = useState<string | null>(null)
  workspaceDeps.setLocalShareId = setLocalShareId
  const [historyOpenDocId, setHistoryOpenDocId] = useState<string | null>(null)
  workspaceDeps.historyOpenDocId = historyOpenDocId
  workspaceDeps.setHistoryOpenDocId = setHistoryOpenDocId
  const [versionsByDocId, setVersionsByDocId] = useState<
    Record<string, DocumentVersionSummary[]>
  >({})
  workspaceDeps.setVersionsByDocId = setVersionsByDocId
  const [localHistoryByDocId, setLocalHistoryByDocId] = useState<
    Partial<Record<string, LocalDocVersionHistory>>
  >({})
  workspaceDeps.setLocalHistoryByDocId = setLocalHistoryByDocId
  const localHistoryByDocIdRef = useRef(localHistoryByDocId)
  workspaceDeps.localHistoryByDocIdRef = localHistoryByDocIdRef
  localHistoryByDocIdRef.current = localHistoryByDocId
  const [historyLoadingDocId, setHistoryLoadingDocId] = useState<string | null>(
    null,
  )
  workspaceDeps.setHistoryLoadingDocId = setHistoryLoadingDocId
  const [namer, setNamer] = useState<NamerState | null>(null)
  workspaceDeps.namer = namer
  workspaceDeps.setNamer = setNamer
  const [paletteOpen, setPaletteOpen] = useState(false)
  const pendingChatDraftNonceRef = useRef(0)
  const [pendingChatDraft, setPendingChatDraft] = useState<{
    nonce: number
    text: string
  } | null>(null)
  const [agentStatus, setAgentStatus] = useState<string | null>(null)
  workspaceDeps.setAgentStatus = setAgentStatus
  const [frameDoc, setFrameDoc] = useState('')
  workspaceDeps.setFrameDoc = setFrameDoc
  const [chatReasoningEffort, setChatReasoningEffort] =
    useState<ReasoningEffort>('high')
  workspaceDeps.chatReasoningEffort = chatReasoningEffort
  const [chatMode, setChatMode] = useState<DriveChatMode>('review')
  workspaceDeps.chatMode = chatMode
  const [chatThreads, setChatThreads] = useState<DriveChatThread[]>(() => [
    createBlankChatThread('antigravity/default', 'high', 'review'),
  ])
  workspaceDeps.chatThreads = chatThreads
  workspaceDeps.setChatThreads = setChatThreads
  const [localActiveChatThreadId, setLocalActiveChatThreadId] =
    useState<string>(() => chatThreads[0]?.id ?? '')
  workspaceDeps.setLocalActiveChatThreadId = setLocalActiveChatThreadId
  const [chatStreamingThreadId, setChatStreamingThreadId] = useState<
    string | null
  >(null)
  workspaceDeps.chatStreamingThreadId = chatStreamingThreadId
  workspaceDeps.setChatStreamingThreadId = setChatStreamingThreadId
  const [driveLoading, setDriveLoading] = useState(syncWithServer)
  workspaceDeps.setDriveLoading = setDriveLoading

  const nav: PrimaryNavId = useMemo(() => {
    if (!isRouted || !routeMatch) return localNav
    switch (routeMatch.kind) {
      case 'drive':
      case 'folder':
        return 'drive'
      case 'starred':
        return 'starred'
      case 'shared':
        return 'shared'
      case 'trash':
        return 'trash'
      case 'templates':
        return 'templates'
      case 'search':
        return 'search'
      case 'chat':
        return 'chat'
      case 'settings':
        return 'subscriptions'
      case 'settings-backup':
        return 'backup'
      case 'doc':
      case 'not-found':
        return localNav
    }
  }, [isRouted, routeMatch, localNav])
  workspaceDeps.nav = nav

  const currentFolderId: string | null =
    isRouted && routeMatch
      ? routeMatch.kind === 'folder'
        ? routeMatch.folderId
        : routeMatch.kind === 'drive'
          ? null
          : localCurrentFolderId
      : localCurrentFolderId
  workspaceDeps.currentFolderId = currentFolderId

  const aiSidebarOpen = isRouted ? Boolean(routeSearch.ai) : localAiSidebarOpen
  workspaceDeps.aiSidebarOpen = aiSidebarOpen
  const aiSidebarTab: AiSidebarTab = isRouted
    ? (routeSearch.ai ?? 'chat')
    : localAiSidebarTab
  const newAppModalMode: NewAppMode | null = isRouted
    ? modalToNewAppMode(routeSearch.modal)
    : localNewAppModalMode
  const importModalOpen = isRouted
    ? routeSearch.modal === 'import'
    : localImportModalOpen
  const sortBy: SortOption = isRouted
    ? (routeSearch.sort ?? localSortBy)
    : localSortBy
  const viewMode: DriveViewMode = isRouted
    ? (routeSearch.view ?? localViewMode)
    : localViewMode
  const searchQuery: string = isRouted
    ? (routeSearch.q ?? '')
    : localSearchQuery
  const searchTypeFilter: SearchFilterType = isRouted
    ? (routeSearch.type ?? 'all')
    : localSearchTypeFilter
  const searchIncludeTrash: boolean = isRouted
    ? routeSearch.trash === '1'
    : localSearchIncludeTrash
  const activeSettingsProviderId: AIProviderId =
    isRouted && routeMatch?.kind === 'settings'
      ? routeMatch.providerId
      : localSettingsProviderId

  const activeTabRef = useRef<'home' | string>(localActiveTabId)
  workspaceDeps.activeTabRef = activeTabRef
  const libraryRef = useRef<MarbleDocumentFile[]>([])
  workspaceDeps.libraryRef = libraryRef
  const allDocsRef = useRef<MarbleDocumentFile[]>([])
  workspaceDeps.allDocsRef = allDocsRef
  const foldersRef = useRef<DriveFolder[]>([])
  workspaceDeps.foldersRef = foldersRef
  const driveSyncQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  workspaceDeps.driveSyncQueueRef = driveSyncQueueRef
  const chatAbortRef = useRef<AbortController | null>(null)
  workspaceDeps.chatAbortRef = chatAbortRef
  const chatUndoMapRef = useRef(
    new Map<string, () => 'async' | boolean | void>(),
  )
  workspaceDeps.chatUndoMapRef = chatUndoMapRef
  const pendingChatActionIdsRef = useRef(new Set<string>())
  workspaceDeps.pendingChatActionIdsRef = pendingChatActionIdsRef
  const chatThreadsRef = useRef<DriveChatThread[]>(chatThreads)
  workspaceDeps.chatThreadsRef = chatThreadsRef
  chatThreadsRef.current = chatThreads
  const clientSearchIndexRef = useRef<{
    docs: MarbleDocumentFile[]
    folders: DriveFolder[]
    chatThreads: DriveChatThread[]
    index: DriveSearchIndex
  } | null>(null)
  workspaceDeps.clientSearchIndexRef = clientSearchIndexRef
  const activeChatThreadIdRef = useRef<string>(localActiveChatThreadId)
  workspaceDeps.activeChatThreadIdRef = activeChatThreadIdRef
  const docThreadsRef = useRef<Partial<Record<string, AIMessage[]>>>(threads)
  workspaceDeps.docThreadsRef = docThreadsRef
  docThreadsRef.current = threads
  const chatSyncQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  workspaceDeps.chatSyncQueueRef = chatSyncQueueRef
  const pendingChatSaveIdsRef = useRef<Set<string>>(new Set())
  workspaceDeps.pendingChatSaveIdsRef = pendingChatSaveIdsRef
  const persistedChatIdsRef = useRef<Set<string>>(new Set())
  workspaceDeps.persistedChatIdsRef = persistedChatIdsRef
  const docChatSyncQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  workspaceDeps.docChatSyncQueueRef = docChatSyncQueueRef
  const pendingDocChatSaveIdsRef = useRef<Set<string>>(new Set())
  workspaceDeps.pendingDocChatSaveIdsRef = pendingDocChatSaveIdsRef
  const sourceRef = useRef(new Map<string, string>())
  workspaceDeps.sourceRef = sourceRef
  const previewRun = useRef(0)
  workspaceDeps.previewRun = previewRun
  const shownSourceRef = useRef<string | null>(null)
  workspaceDeps.shownSourceRef = shownSourceRef
  const shownSigRef = useRef('')
  const saveTokens = useRef(new Map<string, number>())
  workspaceDeps.saveTokens = saveTokens
  const pendingSaveCountsRef = useRef(new Map<string, number>())
  workspaceDeps.pendingSaveCountsRef = pendingSaveCountsRef
  const whiteboardUncommittedRef = useRef(new Set<string>())
  workspaceDeps.whiteboardUncommittedRef = whiteboardUncommittedRef
  const suppressedLocalDocIdsRef = useRef(new Set<string>())
  workspaceDeps.suppressedLocalDocIdsRef = suppressedLocalDocIdsRef
  const pendingRenameDocIdsRef = useRef(new Set<string>())
  workspaceDeps.pendingRenameDocIdsRef = pendingRenameDocIdsRef
  const [pendingRenameDocIds, setPendingRenameDocIds] = useState<Set<string>>(
    () => new Set(),
  )
  workspaceDeps.setPendingRenameDocIds = setPendingRenameDocIds
  const heldDocEditsRef = useRef(new Map<string, HeldDocEdit[]>())
  workspaceDeps.heldDocEditsRef = heldDocEditsRef
  const pendingMoveDocIdsRef = useRef(new Set<string>())
  workspaceDeps.pendingMoveDocIdsRef = pendingMoveDocIdsRef
  const [pendingMoveDocIds, setPendingMoveDocIds] = useState<Set<string>>(
    () => new Set(),
  )
  workspaceDeps.setPendingMoveDocIds = setPendingMoveDocIds
  const pendingTrashDocIdsRef = useRef(new Set<string>())
  workspaceDeps.pendingTrashDocIdsRef = pendingTrashDocIdsRef
  const [pendingTrashDocIds, setPendingTrashDocIds] = useState<Set<string>>(
    () => new Set(),
  )
  workspaceDeps.setPendingTrashDocIds = setPendingTrashDocIds
  const pendingRestoreDocIdsRef = useRef(new Set<string>())
  workspaceDeps.pendingRestoreDocIdsRef = pendingRestoreDocIdsRef
  const [pendingRestoreDocIds, setPendingRestoreDocIds] = useState<Set<string>>(
    () => new Set(),
  )
  workspaceDeps.setPendingRestoreDocIds = setPendingRestoreDocIds
  const pendingPermanentDeleteDocIdsRef = useRef(new Set<string>())
  workspaceDeps.pendingPermanentDeleteDocIdsRef =
    pendingPermanentDeleteDocIdsRef
  const [pendingPermanentDeleteDocIds, setPendingPermanentDeleteDocIds] =
    useState<Set<string>>(() => new Set())
  workspaceDeps.setPendingPermanentDeleteDocIds =
    setPendingPermanentDeleteDocIds
  const pendingSaveAsTemplateDocIdsRef = useRef(new Set<string>())
  workspaceDeps.pendingSaveAsTemplateDocIdsRef = pendingSaveAsTemplateDocIdsRef
  const [pendingSaveAsTemplateDocIds, setPendingSaveAsTemplateDocIds] =
    useState<Set<string>>(() => new Set())
  workspaceDeps.setPendingSaveAsTemplateDocIds = setPendingSaveAsTemplateDocIds
  const pendingFolderIdsRef = useRef(new Set<string>())
  workspaceDeps.pendingFolderIdsRef = pendingFolderIdsRef
  const [pendingFolderIds, setPendingFolderIds] = useState<Set<string>>(
    () => new Set(),
  )
  workspaceDeps.setPendingFolderIds = setPendingFolderIds
  const timers = useRef<number[]>([])
  workspaceDeps.timers = timers

  const hostOpRef = useRef<
    (op: MarbleOp, options?: { look?: boolean }) => void
  >(() => {})
  const selectRef = useRef<(element: SelectedMarbleElement) => void>(() => {})
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  workspaceDeps.frameRef = frameRef
  const richStageRef = useRef<HTMLDivElement | null>(null)

  const lifecycleLockedDocIds = useMemo(() => {
    const ids = new Set<string>()
    for (const id of pendingTrashDocIds) ids.add(id)
    for (const id of pendingRestoreDocIds) ids.add(id)
    for (const id of pendingPermanentDeleteDocIds) ids.add(id)
    for (const id of pendingMoveDocIds) ids.add(id)
    for (const id of pendingRenameDocIds) ids.add(id)
    for (const id of pendingSaveAsTemplateDocIds) ids.add(id)
    return ids
  }, [
    pendingTrashDocIds,
    pendingRestoreDocIds,
    pendingPermanentDeleteDocIds,
    pendingMoveDocIds,
    pendingRenameDocIds,
    pendingSaveAsTemplateDocIds,
  ])
  const trashBinBusy =
    pendingTrashDocIds.size > 0 ||
    pendingRestoreDocIds.size > 0 ||
    pendingPermanentDeleteDocIds.size > 0

  const activeDocs = useMemo(() => docs.filter((doc) => !doc.trashedAt), [docs])
  workspaceDeps.activeDocs = activeDocs
  const trashedDocs = useMemo(
    () =>
      docs
        .filter((doc) => Boolean(doc.trashedAt))
        .slice()
        .sort(
          (a, b) =>
            Date.parse(b.trashedAt ?? b.updatedAt) -
            Date.parse(a.trashedAt ?? a.updatedAt),
        ),
    [docs],
  )
  workspaceDeps.trashedDocs = trashedDocs
  const filteredTrashedDocs = useMemo(
    () => trashedDocs.filter((doc) => matchesQuery(doc, searchQuery)),
    [trashedDocs, searchQuery],
  )

  const templatesFolder = useMemo(
    () => folders.find(isTemplatesRootFolder) ?? null,
    [folders],
  )
  const templateFolderIds = useMemo(
    () => getTemplateFolderIds(folders),
    [folders],
  )
  workspaceDeps.templateFolderIds = templateFolderIds

  const isDocTemplate = (doc: MarbleDocumentFile): boolean =>
    deriveDocIsTemplate(doc, folders, templateFolderIds)
  workspaceDeps.isDocTemplate = isDocTemplate

  const templates = useMemo(
    () => activeDocs.filter(isDocTemplate),
    [activeDocs, folders, templateFolderIds],
  )
  const defaultCreateFolderId =
    currentFolderId && templateFolderIds.has(currentFolderId)
      ? null
      : currentFolderId
  workspaceDeps.defaultCreateFolderId = defaultCreateFolderId

  const library = activeDocs
  libraryRef.current = library
  allDocsRef.current = docs
  foldersRef.current = folders
  for (const doc of library) sourceRef.current.set(doc.id, doc.source)

  useEffect(() => {
    if (!syncWithServer) return
    let cancelled = false

    async function hydrateChatsFromServer() {
      const legacy = loadLegacyLocalStorageChatThreads()
      const meaningfulLegacy = legacy.threads.filter(isMeaningfulChatThread)
      let serverThreads: DriveChatThread[] | null = null

      if (meaningfulLegacy.length > 0) {
        const imported = await importDriveChatThreads(meaningfulLegacy)
        if (imported) {
          serverThreads = imported.threads
          try {
            window.localStorage.removeItem(CHAT_STORAGE_KEY)
          } catch {
            // ignore storage errors
          }
        }
      } else {
        serverThreads = await fetchDriveChatThreads()
        if (serverThreads !== null && legacy.hasKey) {
          try {
            window.localStorage.removeItem(CHAT_STORAGE_KEY)
          } catch {
            // ignore storage errors
          }
        }
      }

      if (cancelled) return
      if (!serverThreads) {
        setChatsLoaded(true)
        return
      }

      if (serverThreads.length > 0) {
        for (const item of serverThreads) {
          persistedChatIdsRef.current.add(item.id)
        }
        const current = chatThreadsRef.current
        const serverIds = new Set(serverThreads.map((item) => item.id))
        const unsyncedLocal = current.filter(
          (item) => !serverIds.has(item.id) && isMeaningfulChatThread(item),
        )
        const blankLocal = current.filter(
          (item) => !serverIds.has(item.id) && !isMeaningfulChatThread(item),
        )
        const merged = [
          ...(blankLocal.length > 0 ? [blankLocal[0]] : []),
          ...unsyncedLocal,
          ...serverThreads,
        ]
        chatThreadsRef.current = merged
        setChatThreads(merged)

        const currentActive = current.find(
          (item) => item.id === activeChatThreadIdRef.current,
        )
        if (!currentActive || !isMeaningfulChatThread(currentActive)) {
          const fallbackId = serverThreads[0]?.id ?? merged[0].id
          activeChatThreadIdRef.current = fallbackId
          setLocalActiveChatThreadId(fallbackId)
        }
      }
      setChatsLoaded(true)
    }

    async function hydrateDocChatsFromServer() {
      const serverDocThreads = await fetchDocChatHistories()
      if (cancelled || !serverDocThreads) return
      workspaceApi.updateDocThreads((prev) => {
        const merged: Partial<Record<string, AIMessage[]>> = {
          ...serverDocThreads,
        }
        for (const [docId, messages] of Object.entries(prev)) {
          if (messages && messages.length > 0) {
            merged[docId] = messages
          }
        }
        return merged
      })
    }

    void hydrateChatsFromServer()
    void hydrateDocChatsFromServer()

    return () => {
      cancelled = true
    }
  }, [syncWithServer])

  useEffect(() => {
    return () => {
      chatAbortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (!syncWithServer) return
    void workspaceApi.reloadWorkspaceFromServer()
  }, [syncWithServer])

  const findDoc = (id: string | null | undefined) =>
    library.find((doc) => doc.id === id) ?? null
  workspaceDeps.findDoc = findDoc
  const findDocByIdOrSlug = (key: string | null | undefined) => {
    if (!key) return null
    return (
      library.find((doc) => doc.id === key) ??
      library.find((doc) => doc.slug === key) ??
      null
    )
  }
  const findTrashedDocByIdOrSlug = (key: string | null | undefined) => {
    if (!key) return null
    return (
      trashedDocs.find((doc) => doc.id === key) ??
      trashedDocs.find((doc) => doc.slug === key) ??
      null
    )
  }

  const routedDoc =
    isRouted && routeMatch?.kind === 'doc'
      ? findDocByIdOrSlug(routeMatch.docId)
      : null
  const trashedRouteDoc =
    isRouted && routeMatch?.kind === 'doc' && !routedDoc
      ? findTrashedDocByIdOrSlug(routeMatch.docId)
      : null
  const missingDocId =
    isRouted &&
    routeMatch?.kind === 'doc' &&
    !routedDoc &&
    !trashedRouteDoc &&
    !driveLoading
      ? routeMatch.docId
      : null

  const routedFolder =
    isRouted && routeMatch?.kind === 'folder'
      ? (folders.find((folder) => folder.id === routeMatch.folderId) ?? null)
      : null
  const missingFolderId =
    isRouted && routeMatch?.kind === 'folder' && !routedFolder && !driveLoading
      ? routeMatch.folderId
      : null

  const activeDoc = isRouted
    ? routedDoc
    : localActiveTabId === 'home'
      ? null
      : findDoc(localActiveTabId)
  workspaceDeps.activeDoc = activeDoc
  const activeTabId: 'home' | string = activeDoc ? activeDoc.id : 'home'
  activeTabRef.current = activeTabId

  const blankChatThread = useMemo(
    () => chatThreads.find((t) => !isMeaningfulChatThread(t)) ?? null,
    [chatThreads],
  )
  const matchedChatThread =
    isRouted && routeMatch?.kind === 'chat' && routeMatch.threadId
      ? (chatThreads.find((t) => t.id === routeMatch.threadId) ?? null)
      : null
  const missingChatThreadId =
    isRouted &&
    routeMatch?.kind === 'chat' &&
    Boolean(routeMatch.threadId) &&
    !matchedChatThread &&
    chatsLoaded
      ? routeMatch.threadId
      : null
  const activeChatThreadId: string = isRouted
    ? routeMatch?.kind === 'chat'
      ? routeMatch.threadId
        ? (matchedChatThread?.id ?? routeMatch.threadId)
        : (blankChatThread?.id ?? localActiveChatThreadId)
      : localActiveChatThreadId
    : localActiveChatThreadId
  workspaceDeps.activeChatThreadId = activeChatThreadId
  activeChatThreadIdRef.current = activeChatThreadId

  const shareId: string | null = isRouted
    ? routeSearch.modal === 'share'
      ? (routeSearch.shareDoc ?? activeDoc?.id ?? null)
      : null
    : localShareId
  workspaceDeps.shareId = shareId

  const simulatedRole: SimulatedRole =
    isRouted && routeMatch?.kind === 'doc'
      ? (routeSearch.role ?? 'owner')
      : localSimulatedRole
  workspaceDeps.simulatedRole = simulatedRole

  const mode: CanvasInteractionMode = activeDoc
    ? isRouted
      ? (routeSearch.mode ?? 'direct')
      : (modes[activeDoc.id] ?? 'direct')
    : 'direct'
  workspaceDeps.mode = mode

  const urlNodeIds = useMemo(
    () => (isRouted ? parseSelectedNodeIds(routeSearch.node) : []),
    [isRouted, routeSearch.node],
  )
  const selected = useMemo(() => {
    if (!activeDoc) return []
    const localSelected = selection[activeDoc.id] ?? []
    if (!isRouted) return localSelected
    if (urlNodeIds.length === 0) return []
    const localIds = localSelected.map((el) => el.id)
    if (
      localIds.length === urlNodeIds.length &&
      localIds.every((id, idx) => id === urlNodeIds[idx])
    ) {
      return localSelected
    }
    return elementsFromSource(activeDoc.source, urlNodeIds)
  }, [activeDoc, selection, isRouted, urlNodeIds])
  workspaceDeps.selected = selected
  const selectedIds = selected.map((element) => element.id)
  workspaceDeps.selectedIds = selectedIds
  const docSketches = activeDoc ? (sketches[activeDoc.id] ?? []) : []
  workspaceDeps.docSketches = docSketches
  const docStrokes = activeDoc ? (strokes[activeDoc.id] ?? []) : []
  const permission = effectivePermission(simulatedRole)
  workspaceDeps.permission = permission
  const driveThread = threads.drive
  const thread = activeDoc ? (threads[activeDoc.id] ?? []) : (driveThread ?? [])
  const previewOps =
    activeDoc && livePreview?.docId === activeDoc.id ? livePreview.ops : null

  const cleanRouteSearch = (
    raw: Record<string, unknown>,
  ): Record<string, string> => {
    const cleaned: Record<string, string> = {}
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === 'string' && value.trim().length > 0) {
        cleaned[key] = value
      }
    }
    return cleaned
  }
  workspaceDeps.cleanRouteSearch = cleanRouteSearch

  const latestLocationRef = useRef<{
    pathname: string
    search: CombinedWorkspaceSearch
  }>({
    pathname: workspaceRoute?.pathname ?? '/drive',
    search: routeSearch,
  })
  workspaceDeps.latestLocationRef = latestLocationRef
  latestLocationRef.current = {
    pathname: workspaceRoute?.pathname ?? '/drive',
    search: routeSearch,
  }

  useEffect(() => {
    if (!isRouted) return
    const initialIndex = router.history.location.state.__TSR_index
    if (initialIndex > maxHistoryIndexRef.current) {
      maxHistoryIndexRef.current = initialIndex
    }
    setRouterCanGoForward(maxHistoryIndexRef.current > initialIndex)

    return router.history.subscribe(({ location, action }) => {
      const idx = location.state.__TSR_index
      if (action.type === 'PUSH') {
        maxHistoryIndexRef.current = idx
      } else if (idx > maxHistoryIndexRef.current) {
        maxHistoryIndexRef.current = idx
      }
      setRouterCanGoForward(maxHistoryIndexRef.current > idx)
    })
  }, [isRouted, router])

  // Canonicalize folder & document slugs, track open tabs, and keep document.title fresh
  useEffect(() => {
    if (!isRouted || !routeMatch) return
    if (routeMatch.kind === 'folder' && routedFolder) {
      setLocalCurrentFolderId(routedFolder.id)
      const canonical = folderCanonicalSlug(routedFolder)
      if (routeMatch.slug !== canonical) {
        void router.navigate({
          href: appendQueryParams(
            folderHref(routedFolder),
            cleanRouteSearch(routeSearch as Record<string, unknown>),
          ),
          replace: true,
        })
      }
      if (typeof document !== 'undefined') {
        document.title = `${routedFolder.name} · My Drive · xDrive`
      }
      return
    }
    if (routeMatch.kind === 'drive') {
      setLocalCurrentFolderId(null)
      if (typeof document !== 'undefined') {
        document.title = 'My Drive · xDrive'
      }
      return
    }
    if (routeMatch.kind === 'doc' && routedDoc) {
      setOpenTabIds((prev) =>
        prev.includes(routedDoc.id) ? prev : [...prev, routedDoc.id],
      )
      const canonical = docCanonicalSlug(routedDoc)
      if (routeMatch.docId !== routedDoc.id || routeMatch.slug !== canonical) {
        void router.navigate({
          href: appendQueryParams(
            docHref(routedDoc),
            cleanRouteSearch(routeSearch as Record<string, unknown>),
          ),
          replace: true,
        })
      }
      if (typeof document !== 'undefined') {
        document.title = `${routedDoc.title} · xDrive`
      }
      return
    }
    if (routeMatch.kind === 'chat') {
      if (routeMatch.threadId) {
        setLocalActiveChatThreadId(routeMatch.threadId)
        if (matchedChatThread && typeof document !== 'undefined') {
          document.title = `${matchedChatThread.title} · Drive Chat · xDrive`
        }
      } else {
        // Ensure a blank draft thread exists for `/chat`
        if (!blankChatThread) {
          const blank = createBlankChatThread(
            modelId,
            chatReasoningEffort,
            chatMode,
          )
          workspaceApi.updateChatThreads((prev) => [blank, ...prev])
          setLocalActiveChatThreadId(blank.id)
        } else {
          setLocalActiveChatThreadId(blankChatThread.id)
        }
        if (typeof document !== 'undefined') {
          document.title = 'Drive Chat · xDrive'
        }
      }
      return
    }
    if (routeMatch.kind === 'settings-backup') {
      if (typeof document !== 'undefined') {
        document.title = 'Backup · Settings · xDrive'
      }
      return
    }
    if (routeMatch.kind === 'search') {
      if (typeof document !== 'undefined') {
        document.title = routeSearch.q
          ? `${routeSearch.q} · Search · xDrive`
          : 'Search · xDrive'
      }
    }
  }, [
    isRouted,
    routeMatch,
    routedFolder,
    routedDoc,
    matchedChatThread,
    blankChatThread,
    router,
    routeSearch,
    modelId,
    chatReasoningEffort,
    chatMode,
  ])

  const previewSource = useMemo(() => {
    if (!activeDoc || !previewOps?.length) return null
    try {
      return applyMarbleOpsClient(activeDoc.source, previewOps).source
    } catch {
      return null
    }
  }, [activeDoc, previewOps])

  const connectedModels = useMemo(() => {
    const live = connectedModelsFromSubscriptions(subscriptions)
    return live.length > 0 ? live : []
  }, [subscriptions])
  workspaceDeps.connectedModels = connectedModels

  const driveChatModels = useMemo(
    () =>
      buildDriveChatModels({
        subscriptions,
        antigravityStatus,
        openCodeGoStatus,
        grokBuildStatus,
      }),
    [subscriptions, antigravityStatus, openCodeGoStatus, grokBuildStatus],
  )
  workspaceDeps.driveChatModels = driveChatModels

  const folderAncestors = useMemo(
    () => getFolderAncestors(folders, currentFolderId),
    [folders, currentFolderId],
  )

  const folderItemCounts = useMemo(
    () => getFolderItemCounts(folders, activeDocs),
    [folders, activeDocs],
  )

  const visibleFolders = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase()
    return folders
      .filter((folder) => folder.parentId === currentFolderId)
      .filter((folder) => !needle || folder.name.toLowerCase().includes(needle))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [folders, currentFolderId, searchQuery])

  const filteredDocs = useMemo(() => {
    const scoped =
      currentFolderId === null
        ? activeDocs.filter((doc) => !isDocTemplate(doc))
        : activeDocs.filter((doc) => doc.folderId === currentFolderId)
    return scoped
      .filter((doc) => matchesQuery(doc, searchQuery))
      .slice()
      .sort((a, b) => compareDocs(a, b, sortBy))
  }, [
    activeDocs,
    currentFolderId,
    folders,
    searchQuery,
    sortBy,
    templateFolderIds,
  ])

  const starredDocs = useMemo(() => {
    return activeDocs
      .filter((doc) => doc.starred)
      .filter((doc) => matchesQuery(doc, searchQuery))
      .slice()
      .sort((a, b) => compareDocs(a, b, sortBy))
  }, [activeDocs, searchQuery, sortBy])

  const sharedDocs = useMemo(() => activeDocs.filter(isShared), [activeDocs])
  const filteredTemplates = useMemo(
    () =>
      templates
        .filter((tpl) => matchesQuery(tpl, templateSearchQuery))
        .slice()
        .sort((a, b) => compareDocs(a, b, sortBy)),
    [templates, templateSearchQuery, sortBy],
  )
  const filteredBlueprints = useMemo(
    () => filteredTemplates.map(toBlueprint),
    [filteredTemplates],
  )
  const evergreenDocs = useMemo(
    () =>
      activeDocs.filter(
        (doc) =>
          doc.isEvergreen ||
          doc.slug === DOCUMENT_DESIGN_SYSTEM_SLUG ||
          doc.slug === DOCUMENT_DONTS_SYSTEM_SLUG,
      ),
    [activeDocs],
  )
  const evergreenRefs = useMemo(
    () => resolveEvergreenDesignContext(evergreenDocs).refs,
    [evergreenDocs],
  )

  const recentProposals = useMemo(() => {
    return library
      .flatMap((doc) =>
        doc.intentHistory.map((proposal) => ({ proposal, doc })),
      )
      .sort((a, b) => b.proposal.createdAt - a.proposal.createdAt)
      .slice(0, 8)
  }, [library])

  const pendingProposals = useMemo(() => {
    return Object.values(threads)
      .flatMap((messages) => messages ?? [])
      .filter(
        (message) =>
          message.proposal?.status === 'proposed' ||
          message.proposal?.status === 'thinking',
      ).length
  }, [threads])

  const openTabs: OpenDocumentTab[] = openTabIds
    .map((id) => findDoc(id))
    .filter((doc): doc is MarbleDocumentFile => Boolean(doc))
    .map((doc) => ({
      id: doc.id,
      slug: doc.slug,
      title: doc.title,
      fileName: doc.fileName,
      category: doc.category,
      nodeCount: doc.nodeCount,
      syncState: doc.syncState,
    }))

  const pinnedApps = activeDocs
    .filter((doc) => doc.pinned)
    .map((doc) => ({
      id: doc.id,
      slug: doc.slug,
      title: doc.title,
      fileName: doc.fileName,
      category: doc.category,
      nodeCount: doc.nodeCount,
      starred: doc.starred,
      isTemplate: isDocTemplate(doc),
    }))

  const sidebarKey = activeDoc?.id ?? 'drive'

  useEffect(() => {
    let active = true
    void fetchAntigravityStatus()
      .then((status) => {
        if (!active) return
        workspaceApi.applyLiveAntigravityStatus(status)
      })
      .catch(() => {
        // Static/Storybook environments do not expose /api/ai.
      })
    void fetchOpenCodeGoStatus()
      .then((status) => {
        if (!active) return
        workspaceApi.applyLiveOpenCodeGoStatus(status)
      })
      .catch(() => {
        // Static/Storybook environments do not expose /api/ai.
      })
    void fetchGrokBuildStatus()
      .then((status) => {
        if (!active) return
        workspaceApi.applyLiveGrokBuildStatus(status)
      })
      .catch(() => {
        // Static/Storybook environments do not expose /api/ai.
      })
    return () => {
      active = false
    }
  }, [])

  hostOpRef.current = (op, options) => {
    const id = activeTabRef.current
    if (!id || id === 'home' || !isMarbleOp(op)) return
    if (workspaceApi.refuseDocLifecycle(id, 'edit', 'editing this file')) return
    const prior = sourceRef.current.get(id)
    const meta = libraryRef.current.find((doc) => doc.id === id)
    if (!prior || !meta) return
    let applied: { source: string }
    try {
      applied = applyMarbleOpsClient(prior, [op])
    } catch {
      workspaceApi.patchFile(id, (doc) => ({ ...doc, syncState: 'retrying' }))
      return
    }
    sourceRef.current.set(id, applied.source)
    if (livePreview?.docId === id) {
      previewRun.current += 1
      setLivePreview(null)
    } else {
      shownSourceRef.current = applied.source
    }
    const label = `${options?.look ? 'Look · ' : ''}${op.type}${op.id ? ` #${op.id}` : ''}`
    const checkpoint: MarbleCheckpoint = {
      sha: shortSha(),
      label,
      timestamp: Date.now(),
      author: YOU.name,
      opsCount: 1,
      source: applied.source,
      note: options?.look ? 'Look gesture persisted with the file.' : undefined,
    }
    const nextDoc: MarbleDocumentFile = {
      ...meta,
      source: applied.source,
      nodeCount: countMarbleNodes(applied.source),
      byteSize: byteSizeOf(applied.source),
      version: meta.version + 1,
      updatedAt: new Date().toISOString(),
      syncState: 'saving',
      lastEditedBy: YOU,
      checkpoints: coalesceCheckpoint(meta.checkpoints, checkpoint, op),
    }
    workspaceApi.patchFile(id, () => nextDoc)
    workspaceApi.persist(id, meta.slug, prior, [op], applied.source, nextDoc)
  }

  selectRef.current = (element) => {
    const id = activeTabRef.current
    if (!id || id === 'home') return
    workspaceApi.selectNodeAndOpenAi(id, element)
  }

  const setModeRef = useRef(workspaceApi.setMode)
  setModeRef.current = workspaceApi.setMode

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const data = event.data
      if (!data || typeof data !== 'object') return
      const type = (data as { type?: unknown }).type
      if (type === 'marble:op' && isMarbleOp((data as { op?: unknown }).op)) {
        const options = (data as { options?: { look?: boolean } }).options
        hostOpRef.current((data as { op: MarbleOp }).op, options)
      }
      if (type === 'marble:select-node') {
        const element = (data as { element?: SelectedMarbleElement }).element
        if (element?.id) selectRef.current(element)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target
      const typing =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return
      const id = activeTabRef.current
      if (!id || id === 'home') return
      const modeKey = modeFromShortcut(event.key)
      if (!modeKey) return
      event.preventDefault()
      setModeRef.current(id, modeKey)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    return () => {
      for (const timer of timers.current) window.clearTimeout(timer)
    }
  }, [])

  const activeDocId = activeDoc?.id ?? null
  useEffect(() => {
    setHistoryOpenDocId((current) =>
      current && current === activeDocId ? current : null,
    )
  }, [activeDocId])
  useEffect(() => {
    if (!activeDocId) return
    const doc = libraryRef.current.find((item) => item.id === activeDocId)
    if (!doc) return
    setStageNodes(fallbackNodes(doc.source))
  }, [activeDocId])

  const proposedKey =
    previewOps?.map((op) => `${op.type}:${op.id ?? ''}`).join(',') ?? ''
  const frameSelectedKey = (mode === 'source' ? selectedIds : []).join('|')

  useEffect(() => {
    if (!activeDocId) return
    const doc = libraryRef.current.find((item) => item.id === activeDocId)
    if (!doc) return
    const display = previewSource ?? sourceRef.current.get(doc.id) ?? doc.source
    const sig = `${doc.id}|${mode}|${permission}|${theme}|${frameSelectedKey}|${proposedKey}`
    if (shownSourceRef.current === display && shownSigRef.current === sig)
      return
    shownSourceRef.current = display
    shownSigRef.current = sig
    const frameSelected = frameSelectedKey ? frameSelectedKey.split('|') : []
    setFrameDoc(
      buildInteractiveMarbleIframeDoc(display, {
        appSlug: doc.slug,
        mode,
        permission,
        theme,
        selectedIds: frameSelected,
        proposedIds: previewOps
          ? frameSelected.concat(
              previewOps
                .map((op) => op.id)
                .filter((id): id is string => Boolean(id)),
            )
          : [],
      }),
    )
  }, [
    activeDocId,
    previewSource,
    mode,
    permission,
    theme,
    frameSelectedKey,
    proposedKey,
    previewOps,
  ])

  useEffect(() => {
    const purgeNow = () => {
      let purgedDocs: MarbleDocumentFile[] = []
      setDocs((prev) => {
        const result = purgeExpiredTrashedDocs(
          prev,
          Date.now(),
          effectiveTrashRetentionDays,
        )
        if (result.purged.length === 0) return prev
        purgedDocs = result.purged
        return result.docs
      })
      if (purgedDocs.length > 0) {
        void workspaceApi.syncTrashApi({
          action: 'purge_expired',
          retentionDays: effectiveTrashRetentionDays,
        })
      }
    }
    purgeNow()
    const timer = window.setInterval(purgeNow, 60 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [effectiveTrashRetentionDays])

  const paletteActions = {
    openDocument: (docId: string) => workspaceApi.openDocument(docId),
    openFolder: (folderId: string | null) =>
      workspaceApi.navigateToFolder(folderId),
    openChatThread: (threadId: string) => {
      workspaceApi.handleSelectChatThread(threadId)
      if (!isRouted) workspaceApi.visit('home', 'chat')
    },
    openNav: (nextNav: PrimaryNavId) => workspaceApi.visit('home', nextNav),
    openRecent: () => {
      setLocalCurrentFolderId(null)
      setLocalSortBy('updated')
      workspaceApi.persistDriveSettings({ sortBy: 'updated' })
      if (isRouted) {
        workspaceApi.navigateWithGlobalSearch('/drive', { sort: 'updated' })
      } else {
        workspaceApi.visit('home', 'drive')
      }
    },
    openSettingsProvider: (providerId?: AIProviderId) => {
      if (providerId) {
        setLocalSettingsProviderId(providerId)
      }
      if (isRouted) {
        workspaceApi.navigateWithGlobalSearch(settingsProviderHref(providerId))
      } else {
        workspaceApi.visit('home', 'subscriptions')
      }
    },
    createBlankDocument: () => {
      const targetFolder = defaultCreateFolderId
        ? foldersRef.current.find((item) => item.id === defaultCreateFolderId)
        : null
      const blank = createBlankDocumentFile({
        title: 'Untitled document',
        folderId: targetFolder ? targetFolder.id : null,
        folderName: targetFolder ? targetFolder.name : 'My Drive',
        authorName: YOU.name,
      })
      const adopted = adoptDocument(blank, allDocsRef.current)
      const placed = workspaceApi.placePendingFirstSave({
        ...adopted,
        folderId: targetFolder ? targetFolder.id : null,
        folder: targetFolder ? targetFolder.name : 'My Drive',
      })
      allDocsRef.current = [placed, ...allDocsRef.current]
      setDocs((prev) => [placed, ...prev])
      workspaceApi.openDocument(placed.id, { doc: placed })
      workspaceApi.persist(
        placed.id,
        placed.slug,
        placed.source,
        [],
        placed.source,
        placed,
      )
      setAgentStatus(`Created ${placed.fileName}`)
    },
    createFromTemplate: (template: MarbleDocumentFile) => {
      workspaceApi.createAppFromTemplate({
        template,
        title: template.title,
        folderId: defaultCreateFolderId,
      })
    },
    openNewTemplateModal: () => workspaceApi.setNewAppModalMode('templates'),
    openNewAiAgentModal: () => workspaceApi.setNewAppModalMode('agent'),
    openImportModal: () => workspaceApi.setImportModalOpen(true),
    createFolder: () =>
      setFolderModal({ mode: 'create', parentId: currentFolderId }),
    createWhiteboard: () => {
      const wbTemplate =
        templates.find((item) => item.category === 'whiteboard') ??
        PREDEFINED_MARBLE_TEMPLATES.find(
          (item) => item.category === 'whiteboard',
        )
      if (!wbTemplate) return
      workspaceApi.createAppFromTemplate({
        template: wbTemplate,
        title: 'Untitled whiteboard',
        folderId: defaultCreateFolderId,
      })
    },
    startAiPrompt: (prompt?: string) => {
      workspaceApi.handleNewChatThread()
      if (!isRouted) workspaceApi.visit('home', 'chat')
      pendingChatDraftNonceRef.current += 1
      setPendingChatDraft({
        nonce: pendingChatDraftNonceRef.current,
        text: (prompt ?? '').trim(),
      })
    },
    toggleTheme: () =>
      setTheme((current) => (current === 'dark' ? 'light' : 'dark')),
    toggleAiSidebar: () => workspaceApi.setAiSidebarOpen((open) => !open),
    saveCurrentAsTemplate: (doc: MarbleDocumentFile) =>
      setSaveTemplateTarget(doc),
    isDocTemplate,
    searchDrive: workspaceApi.runWorkspaceSearch,
    openSearchResult: workspaceApi.openSearchResult,
    openFullSearch: (query: string) => {
      const trimmed = query.trim()
      setLocalSearchQuery(trimmed)
      setLocalSearchTypeFilter('all')
      setLocalSearchIncludeTrash(false)
      if (isRouted) {
        workspaceApi.navigateWithGlobalSearch('/search', {
          q: trimmed || undefined,
        })
      } else {
        workspaceApi.visit('home', 'search')
      }
    },
  }
  const paletteActionsRef = useRef(paletteActions)
  paletteActionsRef.current = paletteActions

  useEffect(() => {
    const source = createDriveSearchCommandSource({
      searchFn: (options, signal) =>
        paletteActionsRef.current.searchDrive(options, signal),
      onOpenResult: (item) => paletteActionsRef.current.openSearchResult(item),
      onOpenFullSearch: (query) =>
        paletteActionsRef.current.openFullSearch(query),
    })
    return registerCommandSource(source)
  }, [])

  const commandPaletteDeps = useMemo<WorkspaceCommandSourceDeps>(
    () => ({
      docs: library,
      trashedDocs,
      folders,
      templates,
      chatThreads,
      subscriptions,
      trashRetentionDays: effectiveTrashRetentionDays,
      theme,
      activeDoc: activeDoc ?? null,
      isDocTemplate: (doc) => paletteActionsRef.current.isDocTemplate(doc),
      aiSidebarOpen,
      onOpenDocument: (docId) => paletteActionsRef.current.openDocument(docId),
      onOpenFolder: (folderId) =>
        paletteActionsRef.current.openFolder(folderId),
      onOpenChatThread: (threadId) =>
        paletteActionsRef.current.openChatThread(threadId),
      onOpenNav: (nextNav) => paletteActionsRef.current.openNav(nextNav),
      onOpenRecent: () => paletteActionsRef.current.openRecent(),
      onOpenSettingsProvider: (providerId) =>
        paletteActionsRef.current.openSettingsProvider(providerId),
      onCreateBlankDocument: () =>
        paletteActionsRef.current.createBlankDocument(),
      onCreateFromTemplate: (tpl) =>
        paletteActionsRef.current.createFromTemplate(tpl),
      onOpenNewTemplateModal: () =>
        paletteActionsRef.current.openNewTemplateModal(),
      onOpenNewAiAgentModal: () =>
        paletteActionsRef.current.openNewAiAgentModal(),
      onOpenImportModal: () => paletteActionsRef.current.openImportModal(),
      onCreateFolder: () => paletteActionsRef.current.createFolder(),
      onCreateWhiteboard: () => paletteActionsRef.current.createWhiteboard(),
      onStartAiPrompt: (prompt) =>
        paletteActionsRef.current.startAiPrompt(prompt),
      onToggleTheme: () => paletteActionsRef.current.toggleTheme(),
      onToggleAiSidebar: () => paletteActionsRef.current.toggleAiSidebar(),
      onSaveCurrentAsTemplate: (doc) =>
        paletteActionsRef.current.saveCurrentAsTemplate(doc),
    }),
    [
      library,
      trashedDocs,
      folders,
      templates,
      chatThreads,
      subscriptions,
      effectiveTrashRetentionDays,
      theme,
      activeDoc,
      aiSidebarOpen,
    ],
  )

  const commandPaletteContext = useMemo(
    () => ({
      pathname: workspaceRoute?.pathname ?? '/drive',
      activeNav: nav,
      currentFolderId,
      activeDoc: activeDoc ?? null,
      theme,
    }),
    [workspaceRoute?.pathname, nav, currentFolderId, activeDoc, theme],
  )

  const shareDoc = findDoc(shareId)
  const frameTitle = activeDoc ? `${activeDoc.title} .mrbl app` : 'Marble app'
  const richAppKind = activeDoc ? richEditorKind(activeDoc) : null

  const historyOpenForActiveDoc = Boolean(
    activeDoc && historyOpenDocId === activeDoc.id,
  )
  const appDisplaySource = activeDoc ? (previewSource ?? activeDoc.source) : ''
  const appReadOnly =
    permission === 'view_only' || permission === 'comment_annotate'
  const activeDocEditBlocked = activeDoc
    ? docEditDisposition(activeDoc.id, {
        trash: pendingTrashDocIds,
        restore: pendingRestoreDocIds,
        delete: pendingPermanentDeleteDocIds,
        move: pendingMoveDocIds,
        rename: pendingRenameDocIds,
        saveAsTemplate: pendingSaveAsTemplateDocIds,
      }) === 'block'
    : false
  const richDocReadOnly =
    appReadOnly || historyOpenForActiveDoc || activeDocEditBlocked
  const whiteboardReadOnly =
    appReadOnly ||
    historyOpenForActiveDoc ||
    (activeDoc ? lifecycleLockedDocIds.has(activeDoc.id) : false)

  const handleLoadLocalDocumentVersion = useCallback(
    async (
      docId: string,
      versionId: string,
    ): Promise<DocumentVersionDetail> => {
      const detail = getLocalVersionDetail(
        localHistoryByDocIdRef.current[docId],
        versionId,
      )
      if (!detail) {
        throw new Error('Version snapshot is not available in local history.')
      }
      return detail
    },
    [],
  )

  useEffect(() => {
    if (!richAppKind || !activeDoc) return
    const hostEl = richStageRef.current
    if (!hostEl) return
    const host = hostEl.getBoundingClientRect()
    if (host.width < 20 || host.height < 20) return
    const els = Array.from(hostEl.querySelectorAll('[data-marble-id]'))
    const measured: StageNode[] = []
    for (const el of els) {
      const id = el.getAttribute('data-marble-id')
      if (!id) continue
      const rect = el.getBoundingClientRect()
      if (rect.width < 8 || rect.height < 8) continue
      const box = {
        left: ((rect.left - host.left) / host.width) * 100,
        top: ((rect.top - host.top) / host.height) * 100,
        width: (rect.width / host.width) * 100,
        height: (rect.height / host.height) * 100,
      }
      if (box.top > 100 || box.left > 100 || box.top + box.height < 0) continue
      measured.push({
        id,
        tagName: el.tagName.toLowerCase(),
        textPreview: clip(el.textContent || '', 80),
        sourceSlice: `<${el.tagName.toLowerCase()} data-marble-id="${id}">`,
        affordances: ['editable'],
        rect: box,
      })
    }
    if (measured.length > 0) setStageNodes(measured.slice(0, 24))
  }, [richAppKind, activeDoc, mode])
  return (
    <WorkspaceScreen
      api={workspaceApi}
      richAppKind={richAppKind}
      activeDoc={activeDoc}
      richStageRef={richStageRef}
      appDisplaySource={appDisplaySource}
      appReadOnly={appReadOnly}
      richDocReadOnly={richDocReadOnly}
      whiteboardReadOnly={whiteboardReadOnly}
      frameTitle={frameTitle}
      frameDoc={frameDoc}
      currentFolderId={currentFolderId}
      folders={folders}
      activeChatThreadId={activeChatThreadId}
      chatThreads={chatThreads}
      aiSidebarOpen={aiSidebarOpen}
      aiSidebarTab={aiSidebarTab}
      evergreenRefs={evergreenRefs}
      library={library}
      workspaceRoute={workspaceRoute}
      routeSearch={routeSearch}
      theme={theme}
      openTabs={openTabs}
      nav={nav}
      isRouted={isRouted}
      routerCanGoBack={routerCanGoBack}
      trail={trail}
      routerCanGoForward={routerCanGoForward}
      simulatedRole={simulatedRole}
      setTheme={setTheme}
      pendingProposals={pendingProposals}
      setPaletteOpen={setPaletteOpen}
      templates={templates}
      defaultCreateFolderId={defaultCreateFolderId}
      setFolderModal={setFolderModal}
      trashedDocs={trashedDocs}
      pinnedApps={pinnedApps}
      findDoc={findDoc}
      setRenameDocTarget={setRenameDocTarget}
      setSaveTemplateTarget={setSaveTemplateTarget}
      setMoveDocId={setMoveDocId}
      setNamer={setNamer}
      routeMatch={routeMatch}
      trashedRouteDoc={trashedRouteDoc}
      effectiveTrashRetentionDays={effectiveTrashRetentionDays}
      missingDocId={missingDocId}
      missingFolderId={missingFolderId}
      missingChatThreadId={missingChatThreadId}
      isDocTemplate={isDocTemplate}
      mode={mode}
      historyOpenForActiveDoc={historyOpenForActiveDoc}
      agentStatus={agentStatus}
      pendingRenameDocIds={pendingRenameDocIds}
      pendingMoveDocIds={pendingMoveDocIds}
      setAgentStatus={setAgentStatus}
      selectedIds={selectedIds}
      sourceRef={sourceRef}
      stageNodes={stageNodes}
      permission={permission}
      driveChatModels={driveChatModels}
      modelId={modelId}
      chatReasoningEffort={chatReasoningEffort}
      setChatReasoningEffort={setChatReasoningEffort}
      favoriteModelIds={favoriteModelIds}
      syncWithServer={syncWithServer}
      docSketches={docSketches}
      setSketches={setSketches}
      setStrokes={setStrokes}
      versionsByDocId={versionsByDocId}
      localHistoryByDocId={localHistoryByDocId}
      historyLoadingDocId={historyLoadingDocId}
      handleLoadLocalDocumentVersion={handleLoadLocalDocumentVersion}
      setVersionsByDocId={setVersionsByDocId}
      setHistoryOpenDocId={setHistoryOpenDocId}
      chatMode={chatMode}
      activeChatThreadIdRef={activeChatThreadIdRef}
      setLocalActiveChatThreadId={setLocalActiveChatThreadId}
      activeDocs={activeDocs}
      setChatMode={setChatMode}
      chatStreamingThreadId={chatStreamingThreadId}
      pendingChatDraft={pendingChatDraft}
      setPendingChatDraft={setPendingChatDraft}
      folderAncestors={folderAncestors}
      visibleFolders={visibleFolders}
      filteredDocs={filteredDocs}
      pendingFolderIds={pendingFolderIds}
      sortBy={sortBy}
      viewMode={viewMode}
      searchQuery={searchQuery}
      driveLoading={driveLoading}
      folderItemCounts={folderItemCounts}
      starredDocs={starredDocs}
      searchTypeFilter={searchTypeFilter}
      searchIncludeTrash={searchIncludeTrash}
      docs={docs}
      filteredTrashedDocs={filteredTrashedDocs}
      pendingPermanentDeleteDocIds={pendingPermanentDeleteDocIds}
      lifecycleLockedDocIds={lifecycleLockedDocIds}
      trashBinBusy={trashBinBusy}
      setPermanentDeleteTarget={setPermanentDeleteTarget}
      templateSearchQuery={templateSearchQuery}
      setTemplateSearchQuery={setTemplateSearchQuery}
      templatesFolder={templatesFolder}
      filteredBlueprints={filteredBlueprints}
      sharedDocs={sharedDocs}
      activeSettingsProviderId={activeSettingsProviderId}
      setLocalSettingsProviderId={setLocalSettingsProviderId}
      subscriptions={subscriptions}
      roles={roles}
      setSubscriptions={setSubscriptions}
      setRoles={setRoles}
      antigravityStatus={antigravityStatus}
      antigravityBusy={antigravityBusy}
      antigravityError={antigravityError}
      openCodeGoStatus={openCodeGoStatus}
      openCodeGoBusy={openCodeGoBusy}
      openCodeGoError={openCodeGoError}
      grokBuildStatus={grokBuildStatus}
      grokBuildBusy={grokBuildBusy}
      grokBuildError={grokBuildError}
      sidebarKey={sidebarKey}
      thread={thread}
      recentProposals={recentProposals}
      selected={selected}
      docStrokes={docStrokes}
      libraryRef={libraryRef}
      thinkingState={thinkingState}
      newAppModalMode={newAppModalMode}
      importModalOpen={importModalOpen}
      importBusy={importBusy}
      importSubmitError={importSubmitError}
      folderModal={folderModal}
      moveDocId={moveDocId}
      permanentDeleteTarget={permanentDeleteTarget}
      trashUndo={trashUndo}
      setTrashUndo={setTrashUndo}
      shareDoc={shareDoc}
      allDocsRef={allDocsRef}
      foldersRef={foldersRef}
      namer={namer}
      saveTemplateTarget={saveTemplateTarget}
      renameDocTarget={renameDocTarget}
      paletteOpen={paletteOpen}
      commandPaletteContext={commandPaletteContext}
      commandPaletteDeps={commandPaletteDeps}
    />
  )
}
