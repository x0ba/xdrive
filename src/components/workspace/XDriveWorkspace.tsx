import { useCanGoBack, useRouter } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { connectedModelsFromSubscriptions } from '#/components/collaborator'
import type {
  ManagedSubscription,
  RoleAssignments,
  StageNode,
} from '#/components/collaborator'
import { DEFAULT_ROLE_ASSIGNMENTS } from '#/components/collaborator/SubscriptionModal'
import {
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
  chatThreadHref,
  docCanonicalSlug,
  docHref,
  folderCanonicalSlug,
  folderHref,
  folderIdHref,
  modalToNewAppMode,
  parseSelectedNodeIds,
  useWorkspaceRoute,
} from '#/lib/routing'
import type { AiSidebarTab, CombinedWorkspaceSearch } from '#/lib/routing'
import type { DriveSearchIndex, SearchFilterType } from '#/lib/search'
import type {
  AIMessage,
  AIProviderId,
  CanvasInteractionMode,
  DriveFolder,
  MarbleDocumentFile,
  MarbleOp,
  SelectedMarbleElement,
  SketchAnnotation,
  SketchStroke,
} from '#/lib/types'
import { bindXDriveWorkspaceActions } from './xdrive/bind-actions'
import {
  CHAT_STORAGE_KEY,
  createBlankChatThread,
  isMeaningfulChatThread,
  loadLegacyLocalStorageChatThreads,
} from './xdrive/chat-threads'
import type { XDriveWorkspaceContext } from './xdrive/context'
import {
  assignHostOpHandler,
  assignSelectRefHandler,
} from './xdrive/document-persistence'
import {
  compareDocs,
  effectivePermission,
  isShared,
  matchesQuery,
  normalizeSeedTemplate,
  resolveOpenIds,
  richEditorKind,
  toBlueprint,
  toManaged,
} from './xdrive/documents'
import { createPaletteActions } from './xdrive/drive-chat-actions'
import {
  clip,
  elementsFromSource,
  fallbackNodes,
  isMarbleOp,
  modeFromShortcut,
  seedSelection,
} from './xdrive/stage'
import type {
  FolderModalState,
  LivePreview,
  NamerState,
  PermanentDeleteTarget,
  SimulatedRole,
  Trail,
  TrashUndoBanner,
  XDriveWorkspaceProps,
} from './xdrive/types'
import { renderXDriveWorkspaceView } from './xdrive/workspace-view'

export type { XDriveWorkspaceProps }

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
  const ctx = {} as XDriveWorkspaceContext
  ctx.initialTheme = initialTheme
  ctx.initialNav = initialNav
  ctx.initialActiveTabId = initialActiveTabId
  ctx.initialDocs = initialDocs
  ctx.initialTemplates = initialTemplates
  ctx.initialOpenDocIds = initialOpenDocIds
  ctx.initialTrashedDocIds = initialTrashedDocIds
  ctx.trashRetentionDays = trashRetentionDays
  ctx.initialMode = initialMode
  ctx.initialAiSidebarOpen = initialAiSidebarOpen
  ctx.initialSimulatedRole = initialSimulatedRole
  ctx.initialSelectedIds = initialSelectedIds
  ctx.syncWithServer = syncWithServer
  bindXDriveWorkspaceActions(ctx)
  const {
    isDocTemplate,
    updateDocThreads,
    reloadWorkspaceFromServer,
    findDocByIdOrSlug,
    findTrashedDocByIdOrSlug,
    findDoc,
    cleanRouteSearch,
    updateChatThreads,
    applyLiveAntigravityStatus,
    applyLiveOpenCodeGoStatus,
    applyLiveGrokBuildStatus,
    setMode,
    syncTrashApi,
    buildCurrentHrefWithSearch,
  } = ctx

  const workspaceRoute = useWorkspaceRoute()
  ctx.workspaceRoute = workspaceRoute
  const router = useRouter()
  ctx.router = router
  const routerCanGoBack = useCanGoBack()
  ctx.routerCanGoBack = routerCanGoBack
  const isRouted = Boolean(workspaceRoute?.routed)
  ctx.isRouted = isRouted
  const routeMatch = workspaceRoute?.match
  ctx.routeMatch = routeMatch
  const routeSearch: CombinedWorkspaceSearch = workspaceRoute?.search ?? {}
  ctx.routeSearch = routeSearch
  const [routerCanGoForward, setRouterCanGoForward] = useState(false)
  ctx.routerCanGoForward = routerCanGoForward
  ctx.setRouterCanGoForward = setRouterCanGoForward
  const maxHistoryIndexRef = useRef<number>(
    router.history.location.state.__TSR_index,
  )
  ctx.maxHistoryIndexRef = maxHistoryIndexRef
  const [chatsLoaded, setChatsLoaded] = useState(!syncWithServer)
  ctx.chatsLoaded = chatsLoaded
  ctx.setChatsLoaded = setChatsLoaded
  const [localAiSidebarTab, setLocalAiSidebarTab] =
    useState<AiSidebarTab>('chat')
  ctx.localAiSidebarTab = localAiSidebarTab
  ctx.setLocalAiSidebarTab = setLocalAiSidebarTab
  const [localSettingsProviderId, setLocalSettingsProviderId] =
    useState<AIProviderId>('antigravity')
  ctx.localSettingsProviderId = localSettingsProviderId
  ctx.setLocalSettingsProviderId = setLocalSettingsProviderId

  const initialTrashedSet = useMemo(
    () => new Set(initialTrashedDocIds ?? []),
    [initialTrashedDocIds],
  )
  ctx.initialTrashedSet = initialTrashedSet
  const seededTemplateList = useMemo(
    () =>
      (initialTemplates ?? PREDEFINED_MARBLE_TEMPLATES).map(
        normalizeSeedTemplate,
      ),
    [initialTemplates],
  )
  ctx.seededTemplateList = seededTemplateList
  const initialAvailableDocs = useMemo(() => {
    const existingIds = new Set(initialDocs.map((doc) => doc.id))
    return [
      ...initialDocs,
      ...seededTemplateList.filter((tpl) => !existingIds.has(tpl.id)),
    ]
  }, [initialDocs, seededTemplateList])
  ctx.initialAvailableDocs = initialAvailableDocs
  const [theme, setTheme] = useState(initialTheme)
  ctx.theme = theme
  ctx.setTheme = setTheme
  const [localNav, setLocalNav] = useState<PrimaryNavId>(initialNav)
  ctx.localNav = localNav
  ctx.setLocalNav = setLocalNav
  const [localActiveTabId, setLocalActiveTabId] = useState<'home' | string>(
    () =>
      initialActiveTabId !== 'home' && initialTrashedSet.has(initialActiveTabId)
        ? 'home'
        : initialActiveTabId,
  )
  ctx.localActiveTabId = localActiveTabId
  ctx.setLocalActiveTabId = setLocalActiveTabId
  const [openTabIds, setOpenTabIds] = useState<string[]>(() =>
    resolveOpenIds(
      initialAvailableDocs,
      initialOpenDocIds,
      initialActiveTabId,
    ).filter((id) => !initialTrashedSet.has(id)),
  )
  ctx.openTabIds = openTabIds
  ctx.setOpenTabIds = setOpenTabIds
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
  ctx.initialDrive = initialDrive
  const [folders, setFolders] = useState<DriveFolder[]>(
    () => initialDrive.folders,
  )
  ctx.folders = folders
  ctx.setFolders = setFolders
  const [localCurrentFolderId, setLocalCurrentFolderId] = useState<
    string | null
  >(null)
  ctx.localCurrentFolderId = localCurrentFolderId
  ctx.setLocalCurrentFolderId = setLocalCurrentFolderId
  const [folderModal, setFolderModal] = useState<FolderModalState | null>(null)
  ctx.folderModal = folderModal
  ctx.setFolderModal = setFolderModal
  const [moveDocId, setMoveDocId] = useState<string | null>(null)
  ctx.moveDocId = moveDocId
  ctx.setMoveDocId = setMoveDocId
  const [renameDocTarget, setRenameDocTarget] =
    useState<MarbleDocumentFile | null>(null)
  ctx.renameDocTarget = renameDocTarget
  ctx.setRenameDocTarget = setRenameDocTarget
  const [saveTemplateTarget, setSaveTemplateTarget] =
    useState<MarbleDocumentFile | null>(null)
  ctx.saveTemplateTarget = saveTemplateTarget
  ctx.setSaveTemplateTarget = setSaveTemplateTarget
  const [templateSearchQuery, setTemplateSearchQuery] = useState('')
  ctx.templateSearchQuery = templateSearchQuery
  ctx.setTemplateSearchQuery = setTemplateSearchQuery
  const [permanentDeleteTarget, setPermanentDeleteTarget] =
    useState<PermanentDeleteTarget | null>(null)
  ctx.permanentDeleteTarget = permanentDeleteTarget
  ctx.setPermanentDeleteTarget = setPermanentDeleteTarget
  const [trashUndo, setTrashUndo] = useState<TrashUndoBanner | null>(null)
  ctx.trashUndo = trashUndo
  ctx.setTrashUndo = setTrashUndo
  const [localNewAppModalMode, setLocalNewAppModalMode] =
    useState<NewAppMode | null>(null)
  ctx.localNewAppModalMode = localNewAppModalMode
  ctx.setLocalNewAppModalMode = setLocalNewAppModalMode
  const [localImportModalOpen, setLocalImportModalOpen] = useState(false)
  ctx.localImportModalOpen = localImportModalOpen
  ctx.setLocalImportModalOpen = setLocalImportModalOpen
  const [importBusy, setImportBusy] = useState(false)
  ctx.importBusy = importBusy
  ctx.setImportBusy = setImportBusy
  const [importSubmitError, setImportSubmitError] = useState<string | null>(
    null,
  )
  ctx.importSubmitError = importSubmitError
  ctx.setImportSubmitError = setImportSubmitError
  const [docs, setDocs] = useState<MarbleDocumentFile[]>(
    () => initialDrive.docs,
  )
  ctx.docs = docs
  ctx.setDocs = setDocs
  const [trail, setTrail] = useState<Trail>({
    cursor: 0,
    places: [{ tabId: initialActiveTabId, nav: initialNav }],
  })
  ctx.trail = trail
  ctx.setTrail = setTrail
  const [localAiSidebarOpen, setLocalAiSidebarOpen] =
    useState(initialAiSidebarOpen)
  ctx.localAiSidebarOpen = localAiSidebarOpen
  ctx.setLocalAiSidebarOpen = setLocalAiSidebarOpen
  const [localSimulatedRole, setLocalSimulatedRole] =
    useState<SimulatedRole>(initialSimulatedRole)
  ctx.localSimulatedRole = localSimulatedRole
  ctx.setLocalSimulatedRole = setLocalSimulatedRole
  const [modes, setModes] = useState<Record<string, CanvasInteractionMode>>(
    () => {
      if (!initialActiveTabId || initialActiveTabId === 'home') return {}
      return { [initialActiveTabId]: initialMode }
    },
  )
  ctx.modes = modes
  ctx.setModes = setModes
  const [selection, setSelection] = useState<
    Record<string, SelectedMarbleElement[]>
  >(() =>
    seedSelection(initialAvailableDocs, initialActiveTabId, initialSelectedIds),
  )
  ctx.selection = selection
  ctx.setSelection = setSelection
  const [sketches, setSketches] = useState<Record<string, SketchAnnotation[]>>(
    {},
  )
  ctx.sketches = sketches
  ctx.setSketches = setSketches
  const [strokes, setStrokes] = useState<Record<string, SketchStroke[]>>({})
  ctx.strokes = strokes
  ctx.setStrokes = setStrokes
  const [stageNodes, setStageNodes] = useState<StageNode[]>([])
  ctx.stageNodes = stageNodes
  ctx.setStageNodes = setStageNodes
  const [threads, setThreads] = useState<Partial<Record<string, AIMessage[]>>>(
    {},
  )
  ctx.threads = threads
  ctx.setThreads = setThreads
  const [livePreview, setLivePreview] = useState<LivePreview | null>(null)
  ctx.livePreview = livePreview
  ctx.setLivePreview = setLivePreview
  const [subscriptions, setSubscriptions] = useState<ManagedSubscription[]>(
    () => INITIAL_AI_SUBSCRIPTIONS.map(toManaged),
  )
  ctx.subscriptions = subscriptions
  ctx.setSubscriptions = setSubscriptions
  const [roles, setRoles] = useState<RoleAssignments>(DEFAULT_ROLE_ASSIGNMENTS)
  ctx.roles = roles
  ctx.setRoles = setRoles
  const [modelId, setModelId] = useState('antigravity/default')
  ctx.modelId = modelId
  ctx.setModelId = setModelId
  const [antigravityStatus, setAntigravityStatus] =
    useState<AntigravityRuntimeStatus | null>(null)
  ctx.antigravityStatus = antigravityStatus
  ctx.setAntigravityStatus = setAntigravityStatus
  const [antigravityBusy, setAntigravityBusy] = useState<string | null>(null)
  ctx.antigravityBusy = antigravityBusy
  ctx.setAntigravityBusy = setAntigravityBusy
  const [antigravityError, setAntigravityError] = useState<string | null>(null)
  ctx.antigravityError = antigravityError
  ctx.setAntigravityError = setAntigravityError
  const [openCodeGoStatus, setOpenCodeGoStatus] =
    useState<OpenCodeGoRuntimeStatus | null>(null)
  ctx.openCodeGoStatus = openCodeGoStatus
  ctx.setOpenCodeGoStatus = setOpenCodeGoStatus
  const [openCodeGoBusy, setOpenCodeGoBusy] = useState<string | null>(null)
  ctx.openCodeGoBusy = openCodeGoBusy
  ctx.setOpenCodeGoBusy = setOpenCodeGoBusy
  const [openCodeGoError, setOpenCodeGoError] = useState<string | null>(null)
  ctx.openCodeGoError = openCodeGoError
  ctx.setOpenCodeGoError = setOpenCodeGoError
  const [grokBuildStatus, setGrokBuildStatus] =
    useState<GrokBuildRuntimeStatus | null>(null)
  ctx.grokBuildStatus = grokBuildStatus
  ctx.setGrokBuildStatus = setGrokBuildStatus
  const [grokBuildBusy, setGrokBuildBusy] = useState<string | null>(null)
  ctx.grokBuildBusy = grokBuildBusy
  ctx.setGrokBuildBusy = setGrokBuildBusy
  const [grokBuildError, setGrokBuildError] = useState<string | null>(null)
  ctx.grokBuildError = grokBuildError
  ctx.setGrokBuildError = setGrokBuildError
  const [thinkingState, setThinkingState] = useState<{
    threadId: string
    phase: 'connecting' | 'thinking' | 'generating' | 'parsing'
    label: string
    detail?: string
    elapsedMs: number
  } | null>(null)
  ctx.thinkingState = thinkingState
  ctx.setThinkingState = setThinkingState
  const [localSortBy, setLocalSortBy] = useState<SortOption>('updated')
  ctx.localSortBy = localSortBy
  ctx.setLocalSortBy = setLocalSortBy
  const [localViewMode, setLocalViewMode] = useState<DriveViewMode>('preview')
  ctx.localViewMode = localViewMode
  ctx.setLocalViewMode = setLocalViewMode
  const [effectiveTrashRetentionDays, setEffectiveTrashRetentionDays] =
    useState(trashRetentionDays)
  ctx.effectiveTrashRetentionDays = effectiveTrashRetentionDays
  ctx.setEffectiveTrashRetentionDays = setEffectiveTrashRetentionDays
  const [favoriteModelIds, setFavoriteModelIds] = useState<
    string[] | undefined
  >(undefined)
  ctx.favoriteModelIds = favoriteModelIds
  ctx.setFavoriteModelIds = setFavoriteModelIds
  const [localSearchQuery, setLocalSearchQuery] = useState('')
  ctx.localSearchQuery = localSearchQuery
  ctx.setLocalSearchQuery = setLocalSearchQuery
  const [localSearchTypeFilter, setLocalSearchTypeFilter] =
    useState<SearchFilterType>('all')
  ctx.localSearchTypeFilter = localSearchTypeFilter
  ctx.setLocalSearchTypeFilter = setLocalSearchTypeFilter
  const [localSearchIncludeTrash, setLocalSearchIncludeTrash] = useState(false)
  ctx.localSearchIncludeTrash = localSearchIncludeTrash
  ctx.setLocalSearchIncludeTrash = setLocalSearchIncludeTrash
  const [localShareId, setLocalShareId] = useState<string | null>(null)
  ctx.localShareId = localShareId
  ctx.setLocalShareId = setLocalShareId
  const [historyOpenDocId, setHistoryOpenDocId] = useState<string | null>(null)
  ctx.historyOpenDocId = historyOpenDocId
  ctx.setHistoryOpenDocId = setHistoryOpenDocId
  const [versionsByDocId, setVersionsByDocId] = useState<
    Record<string, DocumentVersionSummary[]>
  >({})
  ctx.versionsByDocId = versionsByDocId
  ctx.setVersionsByDocId = setVersionsByDocId
  const [localHistoryByDocId, setLocalHistoryByDocId] = useState<
    Partial<Record<string, LocalDocVersionHistory>>
  >({})
  ctx.localHistoryByDocId = localHistoryByDocId
  ctx.setLocalHistoryByDocId = setLocalHistoryByDocId
  const localHistoryByDocIdRef = useRef(localHistoryByDocId)
  ctx.localHistoryByDocIdRef = localHistoryByDocIdRef
  localHistoryByDocIdRef.current = localHistoryByDocId
  const [historyLoadingDocId, setHistoryLoadingDocId] = useState<string | null>(
    null,
  )
  ctx.historyLoadingDocId = historyLoadingDocId
  ctx.setHistoryLoadingDocId = setHistoryLoadingDocId
  const [namer, setNamer] = useState<NamerState | null>(null)
  ctx.namer = namer
  ctx.setNamer = setNamer
  const [paletteOpen, setPaletteOpen] = useState(false)
  ctx.paletteOpen = paletteOpen
  ctx.setPaletteOpen = setPaletteOpen
  const pendingChatDraftNonceRef = useRef(0)
  ctx.pendingChatDraftNonceRef = pendingChatDraftNonceRef
  const [pendingChatDraft, setPendingChatDraft] = useState<{
    nonce: number
    text: string
  } | null>(null)
  ctx.pendingChatDraft = pendingChatDraft
  ctx.setPendingChatDraft = setPendingChatDraft
  const [agentStatus, setAgentStatus] = useState<string | null>(null)
  ctx.agentStatus = agentStatus
  ctx.setAgentStatus = setAgentStatus
  const [frameDoc, setFrameDoc] = useState('')
  ctx.frameDoc = frameDoc
  ctx.setFrameDoc = setFrameDoc
  const [chatReasoningEffort, setChatReasoningEffort] =
    useState<ReasoningEffort>('high')
  ctx.chatReasoningEffort = chatReasoningEffort
  ctx.setChatReasoningEffort = setChatReasoningEffort
  const [chatMode, setChatMode] = useState<DriveChatMode>('review')
  ctx.chatMode = chatMode
  ctx.setChatMode = setChatMode
  const [chatThreads, setChatThreads] = useState<DriveChatThread[]>(() => [
    createBlankChatThread('antigravity/default', 'high', 'review'),
  ])
  ctx.chatThreads = chatThreads
  ctx.setChatThreads = setChatThreads
  const [localActiveChatThreadId, setLocalActiveChatThreadId] =
    useState<string>(() => chatThreads[0]?.id ?? '')
  ctx.localActiveChatThreadId = localActiveChatThreadId
  ctx.setLocalActiveChatThreadId = setLocalActiveChatThreadId
  const [chatStreamingThreadId, setChatStreamingThreadId] = useState<
    string | null
  >(null)
  ctx.chatStreamingThreadId = chatStreamingThreadId
  ctx.setChatStreamingThreadId = setChatStreamingThreadId
  const [driveLoading, setDriveLoading] = useState(syncWithServer)
  ctx.driveLoading = driveLoading
  ctx.setDriveLoading = setDriveLoading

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
  ctx.nav = nav

  const currentFolderId: string | null =
    isRouted && routeMatch
      ? routeMatch.kind === 'folder'
        ? routeMatch.folderId
        : routeMatch.kind === 'drive'
          ? null
          : localCurrentFolderId
      : localCurrentFolderId
  ctx.currentFolderId = currentFolderId

  const aiSidebarOpen = isRouted ? Boolean(routeSearch.ai) : localAiSidebarOpen
  ctx.aiSidebarOpen = aiSidebarOpen
  const aiSidebarTab: AiSidebarTab = isRouted
    ? (routeSearch.ai ?? 'chat')
    : localAiSidebarTab
  ctx.aiSidebarTab = aiSidebarTab
  const newAppModalMode: NewAppMode | null = isRouted
    ? modalToNewAppMode(routeSearch.modal)
    : localNewAppModalMode
  ctx.newAppModalMode = newAppModalMode
  const importModalOpen = isRouted
    ? routeSearch.modal === 'import'
    : localImportModalOpen
  ctx.importModalOpen = importModalOpen
  const sortBy: SortOption = isRouted
    ? (routeSearch.sort ?? localSortBy)
    : localSortBy
  ctx.sortBy = sortBy
  const viewMode: DriveViewMode = isRouted
    ? (routeSearch.view ?? localViewMode)
    : localViewMode
  ctx.viewMode = viewMode
  const searchQuery: string = isRouted
    ? (routeSearch.q ?? '')
    : localSearchQuery
  ctx.searchQuery = searchQuery
  const searchTypeFilter: SearchFilterType = isRouted
    ? (routeSearch.type ?? 'all')
    : localSearchTypeFilter
  ctx.searchTypeFilter = searchTypeFilter
  const searchIncludeTrash: boolean = isRouted
    ? routeSearch.trash === '1'
    : localSearchIncludeTrash
  ctx.searchIncludeTrash = searchIncludeTrash
  const activeSettingsProviderId: AIProviderId =
    isRouted && routeMatch?.kind === 'settings'
      ? routeMatch.providerId
      : localSettingsProviderId
  ctx.activeSettingsProviderId = activeSettingsProviderId

  const activeTabRef = useRef<'home' | string>(localActiveTabId)
  ctx.activeTabRef = activeTabRef
  const libraryRef = useRef<MarbleDocumentFile[]>([])
  ctx.libraryRef = libraryRef
  const allDocsRef = useRef<MarbleDocumentFile[]>([])
  ctx.allDocsRef = allDocsRef
  const foldersRef = useRef<DriveFolder[]>([])
  ctx.foldersRef = foldersRef
  const driveSyncQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  ctx.driveSyncQueueRef = driveSyncQueueRef
  const chatAbortRef = useRef<AbortController | null>(null)
  ctx.chatAbortRef = chatAbortRef
  const chatUndoMapRef = useRef(
    new Map<string, () => 'async' | boolean | void>(),
  )
  ctx.chatUndoMapRef = chatUndoMapRef
  const pendingChatActionIdsRef = useRef(new Set<string>())
  ctx.pendingChatActionIdsRef = pendingChatActionIdsRef
  const chatThreadsRef = useRef<DriveChatThread[]>(chatThreads)
  ctx.chatThreadsRef = chatThreadsRef
  chatThreadsRef.current = chatThreads
  const clientSearchIndexRef = useRef<{
    docs: MarbleDocumentFile[]
    folders: DriveFolder[]
    chatThreads: DriveChatThread[]
    index: DriveSearchIndex
  } | null>(null)
  ctx.clientSearchIndexRef = clientSearchIndexRef
  const activeChatThreadIdRef = useRef<string>(localActiveChatThreadId)
  ctx.activeChatThreadIdRef = activeChatThreadIdRef
  const docThreadsRef = useRef<Partial<Record<string, AIMessage[]>>>(threads)
  ctx.docThreadsRef = docThreadsRef
  docThreadsRef.current = threads
  const chatSyncQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  ctx.chatSyncQueueRef = chatSyncQueueRef
  const pendingChatSaveIdsRef = useRef<Set<string>>(new Set())
  ctx.pendingChatSaveIdsRef = pendingChatSaveIdsRef
  const persistedChatIdsRef = useRef<Set<string>>(new Set())
  ctx.persistedChatIdsRef = persistedChatIdsRef
  const docChatSyncQueueRef = useRef<Promise<unknown>>(Promise.resolve())
  ctx.docChatSyncQueueRef = docChatSyncQueueRef
  const pendingDocChatSaveIdsRef = useRef<Set<string>>(new Set())
  ctx.pendingDocChatSaveIdsRef = pendingDocChatSaveIdsRef
  const sourceRef = useRef(new Map<string, string>())
  ctx.sourceRef = sourceRef
  const previewRun = useRef(0)
  ctx.previewRun = previewRun
  const shownSourceRef = useRef<string | null>(null)
  ctx.shownSourceRef = shownSourceRef
  const shownSigRef = useRef('')
  ctx.shownSigRef = shownSigRef
  const saveTokens = useRef(new Map<string, number>())
  ctx.saveTokens = saveTokens
  const pendingSaveCountsRef = useRef(new Map<string, number>())
  ctx.pendingSaveCountsRef = pendingSaveCountsRef
  const whiteboardUncommittedRef = useRef(new Set<string>())
  ctx.whiteboardUncommittedRef = whiteboardUncommittedRef
  const suppressedLocalDocIdsRef = useRef(new Set<string>())
  ctx.suppressedLocalDocIdsRef = suppressedLocalDocIdsRef
  const pendingRenameDocIdsRef = useRef(new Set<string>())
  ctx.pendingRenameDocIdsRef = pendingRenameDocIdsRef
  const [pendingRenameDocIds, setPendingRenameDocIds] = useState<Set<string>>(
    () => new Set(),
  )
  ctx.pendingRenameDocIds = pendingRenameDocIds
  ctx.setPendingRenameDocIds = setPendingRenameDocIds
  const heldDocEditsRef = useRef(new Map<string, HeldDocEdit[]>())
  ctx.heldDocEditsRef = heldDocEditsRef
  const pendingMoveDocIdsRef = useRef(new Set<string>())
  ctx.pendingMoveDocIdsRef = pendingMoveDocIdsRef
  const [pendingMoveDocIds, setPendingMoveDocIds] = useState<Set<string>>(
    () => new Set(),
  )
  ctx.pendingMoveDocIds = pendingMoveDocIds
  ctx.setPendingMoveDocIds = setPendingMoveDocIds
  const pendingTrashDocIdsRef = useRef(new Set<string>())
  ctx.pendingTrashDocIdsRef = pendingTrashDocIdsRef
  const [pendingTrashDocIds, setPendingTrashDocIds] = useState<Set<string>>(
    () => new Set(),
  )
  ctx.pendingTrashDocIds = pendingTrashDocIds
  ctx.setPendingTrashDocIds = setPendingTrashDocIds
  const pendingRestoreDocIdsRef = useRef(new Set<string>())
  ctx.pendingRestoreDocIdsRef = pendingRestoreDocIdsRef
  const [pendingRestoreDocIds, setPendingRestoreDocIds] = useState<Set<string>>(
    () => new Set(),
  )
  ctx.pendingRestoreDocIds = pendingRestoreDocIds
  ctx.setPendingRestoreDocIds = setPendingRestoreDocIds
  const pendingPermanentDeleteDocIdsRef = useRef(new Set<string>())
  ctx.pendingPermanentDeleteDocIdsRef = pendingPermanentDeleteDocIdsRef
  const [pendingPermanentDeleteDocIds, setPendingPermanentDeleteDocIds] =
    useState<Set<string>>(() => new Set())
  ctx.pendingPermanentDeleteDocIds = pendingPermanentDeleteDocIds
  ctx.setPendingPermanentDeleteDocIds = setPendingPermanentDeleteDocIds
  const pendingSaveAsTemplateDocIdsRef = useRef(new Set<string>())
  ctx.pendingSaveAsTemplateDocIdsRef = pendingSaveAsTemplateDocIdsRef
  const [pendingSaveAsTemplateDocIds, setPendingSaveAsTemplateDocIds] =
    useState<Set<string>>(() => new Set())
  ctx.pendingSaveAsTemplateDocIds = pendingSaveAsTemplateDocIds
  ctx.setPendingSaveAsTemplateDocIds = setPendingSaveAsTemplateDocIds
  const pendingFolderIdsRef = useRef(new Set<string>())
  ctx.pendingFolderIdsRef = pendingFolderIdsRef
  const [pendingFolderIds, setPendingFolderIds] = useState<Set<string>>(
    () => new Set(),
  )
  ctx.pendingFolderIds = pendingFolderIds
  ctx.setPendingFolderIds = setPendingFolderIds
  const timers = useRef<number[]>([])
  ctx.timers = timers
  const hostOpRef = useRef<
    (op: MarbleOp, options?: { look?: boolean }) => void
  >(() => {})
  ctx.hostOpRef = hostOpRef
  const selectRef = useRef<(element: SelectedMarbleElement) => void>(() => {})
  ctx.selectRef = selectRef
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  ctx.frameRef = frameRef
  const richStageRef = useRef<HTMLDivElement | null>(null)
  ctx.richStageRef = richStageRef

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
  ctx.lifecycleLockedDocIds = lifecycleLockedDocIds
  const trashBinBusy =
    pendingTrashDocIds.size > 0 ||
    pendingRestoreDocIds.size > 0 ||
    pendingPermanentDeleteDocIds.size > 0
  ctx.trashBinBusy = trashBinBusy

  const activeDocs = useMemo(() => docs.filter((doc) => !doc.trashedAt), [docs])
  ctx.activeDocs = activeDocs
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
  ctx.trashedDocs = trashedDocs
  const filteredTrashedDocs = useMemo(
    () => trashedDocs.filter((doc) => matchesQuery(doc, searchQuery)),
    [trashedDocs, searchQuery],
  )
  ctx.filteredTrashedDocs = filteredTrashedDocs

  const templatesFolder = useMemo(
    () => folders.find(isTemplatesRootFolder) ?? null,
    [folders],
  )
  ctx.templatesFolder = templatesFolder
  const templateFolderIds = useMemo(
    () => getTemplateFolderIds(folders),
    [folders],
  )
  ctx.templateFolderIds = templateFolderIds

  const templates = useMemo(
    () => activeDocs.filter(isDocTemplate),
    [activeDocs, folders, templateFolderIds],
  )
  ctx.templates = templates
  const defaultCreateFolderId =
    currentFolderId && templateFolderIds.has(currentFolderId)
      ? null
      : currentFolderId
  ctx.defaultCreateFolderId = defaultCreateFolderId

  const library = activeDocs
  ctx.library = library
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
      updateDocThreads((prev) => {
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
    void reloadWorkspaceFromServer()
  }, [syncWithServer])

  const routedDoc =
    isRouted && routeMatch?.kind === 'doc'
      ? findDocByIdOrSlug(routeMatch.docId)
      : null
  ctx.routedDoc = routedDoc
  const trashedRouteDoc =
    isRouted && routeMatch?.kind === 'doc' && !routedDoc
      ? findTrashedDocByIdOrSlug(routeMatch.docId)
      : null
  ctx.trashedRouteDoc = trashedRouteDoc
  const missingDocId =
    isRouted &&
    routeMatch?.kind === 'doc' &&
    !routedDoc &&
    !trashedRouteDoc &&
    !driveLoading
      ? routeMatch.docId
      : null
  ctx.missingDocId = missingDocId

  const routedFolder =
    isRouted && routeMatch?.kind === 'folder'
      ? (folders.find((folder) => folder.id === routeMatch.folderId) ?? null)
      : null
  ctx.routedFolder = routedFolder
  const missingFolderId =
    isRouted && routeMatch?.kind === 'folder' && !routedFolder && !driveLoading
      ? routeMatch.folderId
      : null
  ctx.missingFolderId = missingFolderId

  const activeDoc = isRouted
    ? routedDoc
    : localActiveTabId === 'home'
      ? null
      : findDoc(localActiveTabId)
  ctx.activeDoc = activeDoc
  const activeTabId: 'home' | string = activeDoc ? activeDoc.id : 'home'
  ctx.activeTabId = activeTabId
  activeTabRef.current = activeTabId

  const blankChatThread = useMemo(
    () => chatThreads.find((t) => !isMeaningfulChatThread(t)) ?? null,
    [chatThreads],
  )
  ctx.blankChatThread = blankChatThread
  const matchedChatThread =
    isRouted && routeMatch?.kind === 'chat' && routeMatch.threadId
      ? (chatThreads.find((t) => t.id === routeMatch.threadId) ?? null)
      : null
  ctx.matchedChatThread = matchedChatThread
  const missingChatThreadId =
    isRouted &&
    routeMatch?.kind === 'chat' &&
    Boolean(routeMatch.threadId) &&
    !matchedChatThread &&
    chatsLoaded
      ? routeMatch.threadId
      : null
  ctx.missingChatThreadId = missingChatThreadId
  const activeChatThreadId: string = isRouted
    ? routeMatch?.kind === 'chat'
      ? routeMatch.threadId
        ? (matchedChatThread?.id ?? routeMatch.threadId)
        : (blankChatThread?.id ?? localActiveChatThreadId)
      : localActiveChatThreadId
    : localActiveChatThreadId
  ctx.activeChatThreadId = activeChatThreadId
  activeChatThreadIdRef.current = activeChatThreadId

  const shareId: string | null = isRouted
    ? routeSearch.modal === 'share'
      ? (routeSearch.shareDoc ?? activeDoc?.id ?? null)
      : null
    : localShareId
  ctx.shareId = shareId

  const simulatedRole: SimulatedRole =
    isRouted && routeMatch?.kind === 'doc'
      ? (routeSearch.role ?? 'owner')
      : localSimulatedRole
  ctx.simulatedRole = simulatedRole

  const mode: CanvasInteractionMode = activeDoc
    ? isRouted
      ? (routeSearch.mode ?? 'direct')
      : (modes[activeDoc.id] ?? 'direct')
    : 'direct'
  ctx.mode = mode

  const urlNodeIds = useMemo(
    () => (isRouted ? parseSelectedNodeIds(routeSearch.node) : []),
    [isRouted, routeSearch.node],
  )
  ctx.urlNodeIds = urlNodeIds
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
  ctx.selected = selected
  const selectedIds = selected.map((element) => element.id)
  ctx.selectedIds = selectedIds
  const docSketches = activeDoc ? (sketches[activeDoc.id] ?? []) : []
  ctx.docSketches = docSketches
  const docStrokes = activeDoc ? (strokes[activeDoc.id] ?? []) : []
  ctx.docStrokes = docStrokes
  const permission = effectivePermission(simulatedRole)
  ctx.permission = permission
  const driveThread = threads.drive
  ctx.driveThread = driveThread
  const thread = activeDoc ? (threads[activeDoc.id] ?? []) : (driveThread ?? [])
  ctx.thread = thread
  const previewOps =
    activeDoc && livePreview?.docId === activeDoc.id ? livePreview.ops : null
  ctx.previewOps = previewOps

  const latestLocationRef = useRef<{
    pathname: string
    search: CombinedWorkspaceSearch
  }>({
    pathname: workspaceRoute?.pathname ?? '/drive',
    search: routeSearch,
  })
  ctx.latestLocationRef = latestLocationRef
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
          updateChatThreads((prev) => [blank, ...prev])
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
  ctx.previewSource = previewSource

  const connectedModels = useMemo(() => {
    const live = connectedModelsFromSubscriptions(subscriptions)
    return live.length > 0 ? live : []
  }, [subscriptions])
  ctx.connectedModels = connectedModels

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
  ctx.driveChatModels = driveChatModels

  const folderAncestors = useMemo(
    () => getFolderAncestors(folders, currentFolderId),
    [folders, currentFolderId],
  )
  ctx.folderAncestors = folderAncestors

  const folderItemCounts = useMemo(
    () => getFolderItemCounts(folders, activeDocs),
    [folders, activeDocs],
  )
  ctx.folderItemCounts = folderItemCounts

  const visibleFolders = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase()
    return folders
      .filter((folder) => folder.parentId === currentFolderId)
      .filter((folder) => !needle || folder.name.toLowerCase().includes(needle))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [folders, currentFolderId, searchQuery])
  ctx.visibleFolders = visibleFolders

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
  ctx.filteredDocs = filteredDocs

  const starredDocs = useMemo(() => {
    return activeDocs
      .filter((doc) => doc.starred)
      .filter((doc) => matchesQuery(doc, searchQuery))
      .slice()
      .sort((a, b) => compareDocs(a, b, sortBy))
  }, [activeDocs, searchQuery, sortBy])
  ctx.starredDocs = starredDocs

  const sharedDocs = useMemo(() => activeDocs.filter(isShared), [activeDocs])
  ctx.sharedDocs = sharedDocs
  const filteredTemplates = useMemo(
    () =>
      templates
        .filter((tpl) => matchesQuery(tpl, templateSearchQuery))
        .slice()
        .sort((a, b) => compareDocs(a, b, sortBy)),
    [templates, templateSearchQuery, sortBy],
  )
  ctx.filteredTemplates = filteredTemplates
  const filteredBlueprints = useMemo(
    () => filteredTemplates.map(toBlueprint),
    [filteredTemplates],
  )
  ctx.filteredBlueprints = filteredBlueprints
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
  ctx.evergreenDocs = evergreenDocs
  const evergreenRefs = useMemo(
    () => resolveEvergreenDesignContext(evergreenDocs).refs,
    [evergreenDocs],
  )
  ctx.evergreenRefs = evergreenRefs

  const recentProposals = useMemo(() => {
    return library
      .flatMap((doc) =>
        doc.intentHistory.map((proposal) => ({ proposal, doc })),
      )
      .sort((a, b) => b.proposal.createdAt - a.proposal.createdAt)
      .slice(0, 8)
  }, [library])
  ctx.recentProposals = recentProposals

  const pendingProposals = useMemo(() => {
    return Object.values(threads)
      .flatMap((messages) => messages ?? [])
      .filter(
        (message) =>
          message.proposal?.status === 'proposed' ||
          message.proposal?.status === 'thinking',
      ).length
  }, [threads])
  ctx.pendingProposals = pendingProposals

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
  ctx.openTabs = openTabs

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
  ctx.pinnedApps = pinnedApps

  const sidebarKey = activeDoc?.id ?? 'drive'
  ctx.sidebarKey = sidebarKey

  useEffect(() => {
    let active = true
    void fetchAntigravityStatus()
      .then((status) => {
        if (!active) return
        applyLiveAntigravityStatus(status)
      })
      .catch(() => {
        // Static/Storybook environments do not expose /api/ai.
      })
    void fetchOpenCodeGoStatus()
      .then((status) => {
        if (!active) return
        applyLiveOpenCodeGoStatus(status)
      })
      .catch(() => {
        // Static/Storybook environments do not expose /api/ai.
      })
    void fetchGrokBuildStatus()
      .then((status) => {
        if (!active) return
        applyLiveGrokBuildStatus(status)
      })
      .catch(() => {
        // Static/Storybook environments do not expose /api/ai.
      })
    return () => {
      active = false
    }
  }, [])
  assignHostOpHandler(ctx)

  assignSelectRefHandler(ctx)

  const setModeRef = useRef(setMode)
  ctx.setModeRef = setModeRef
  setModeRef.current = setMode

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
  ctx.activeDocId = activeDocId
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
  ctx.proposedKey = proposedKey
  const frameSelectedKey = (mode === 'source' ? selectedIds : []).join('|')
  ctx.frameSelectedKey = frameSelectedKey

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
        void syncTrashApi({
          action: 'purge_expired',
          retentionDays: effectiveTrashRetentionDays,
        })
      }
    }
    purgeNow()
    const timer = window.setInterval(purgeNow, 60 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [effectiveTrashRetentionDays])
  const paletteActions = createPaletteActions(ctx)
  ctx.paletteActions = paletteActions

  const paletteActionsRef = useRef(paletteActions)
  ctx.paletteActionsRef = paletteActionsRef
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
  ctx.commandPaletteDeps = commandPaletteDeps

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
  ctx.commandPaletteContext = commandPaletteContext

  const shareDoc = findDoc(shareId)
  ctx.shareDoc = shareDoc
  const frameTitle = activeDoc ? `${activeDoc.title} .mrbl app` : 'Marble app'
  ctx.frameTitle = frameTitle
  const richAppKind = activeDoc ? richEditorKind(activeDoc) : null
  ctx.richAppKind = richAppKind

  const historyOpenForActiveDoc = Boolean(
    activeDoc && historyOpenDocId === activeDoc.id,
  )
  ctx.historyOpenForActiveDoc = historyOpenForActiveDoc
  const appDisplaySource = activeDoc ? (previewSource ?? activeDoc.source) : ''
  ctx.appDisplaySource = appDisplaySource
  const appReadOnly =
    permission === 'view_only' || permission === 'comment_annotate'
  ctx.appReadOnly = appReadOnly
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
  ctx.activeDocEditBlocked = activeDocEditBlocked
  const richDocReadOnly =
    appReadOnly || historyOpenForActiveDoc || activeDocEditBlocked
  ctx.richDocReadOnly = richDocReadOnly
  const whiteboardReadOnly =
    appReadOnly ||
    historyOpenForActiveDoc ||
    (activeDoc ? lifecycleLockedDocIds.has(activeDoc.id) : false)
  ctx.whiteboardReadOnly = whiteboardReadOnly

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
  ctx.handleLoadLocalDocumentVersion = handleLoadLocalDocumentVersion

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

  const currentDriveHref = currentFolderId
    ? folderIdHref(currentFolderId, folders)
    : '/drive'
  ctx.currentDriveHref = currentDriveHref
  const currentChatHref =
    activeChatThreadId &&
    chatThreads.some(
      (t) => t.id === activeChatThreadId && isMeaningfulChatThread(t),
    )
      ? chatThreadHref(activeChatThreadId)
      : '/chat'
  ctx.currentChatHref = currentChatHref
  const aiToggleHref = buildCurrentHrefWithSearch({
    ai: aiSidebarOpen ? undefined : aiSidebarTab,
  })
  ctx.aiToggleHref = aiToggleHref
  const newAgentHref = buildCurrentHrefWithSearch({
    modal: 'new-agent',
    shareDoc: undefined,
  })
  ctx.newAgentHref = newAgentHref
  const newTemplateHref = buildCurrentHrefWithSearch({
    modal: 'new-template',
    shareDoc: undefined,
  })
  ctx.newTemplateHref = newTemplateHref
  const importModalHref = buildCurrentHrefWithSearch({
    modal: 'import',
    shareDoc: undefined,
  })
  ctx.importModalHref = importModalHref
  const evergreenHrefs = useMemo(() => {
    const map: Record<string, string> = {}
    for (const ref of evergreenRefs) {
      const target = library.find((item) => item.slug === ref.slug)
      map[ref.slug] = target ? docHref(target) : `/d/${ref.slug}`
    }
    return map
  }, [evergreenRefs, library])
  ctx.evergreenHrefs = evergreenHrefs
  const docModeHrefs = useMemo(() => {
    if (!activeDoc) return undefined
    return {
      direct: buildCurrentHrefWithSearch({ mode: undefined }),
      select: buildCurrentHrefWithSearch({ mode: 'select' }),
      sketch: buildCurrentHrefWithSearch({ mode: 'sketch' }),
      source: buildCurrentHrefWithSearch({ mode: 'source' }),
    }
  }, [activeDoc, workspaceRoute?.pathname, routeSearch])
  ctx.docModeHrefs = docModeHrefs
  const aiTabHrefs = useMemo(
    () => ({
      chat: buildCurrentHrefWithSearch({ ai: 'chat' }),
      ops: buildCurrentHrefWithSearch({ ai: 'ops' }),
      history: buildCurrentHrefWithSearch({ ai: 'history' }),
    }),
    [workspaceRoute?.pathname, routeSearch],
  )
  ctx.aiTabHrefs = aiTabHrefs
  const activeDocShareHref = activeDoc
    ? buildCurrentHrefWithSearch({ modal: 'share', shareDoc: undefined })
    : undefined
  ctx.activeDocShareHref = activeDocShareHref
  return renderXDriveWorkspaceView(ctx)
}
