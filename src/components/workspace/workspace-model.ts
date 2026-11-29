import type { CSSProperties } from 'react'
import type {
  ConnectedModelOption,
  ManagedSubscription,
  MarbleIntentKind,
  StageNode,
} from '#/components/collaborator'
import { getFolderAncestors } from '#/components/design-system'
import type {
  MarbleTemplateBlueprint,
  PrimaryNavId,
  SortOption,
} from '#/components/design-system'
import { nodeToElement } from '#/components/workspace/MarbleSourceInspector'
import type {
  DriveChatMode,
  DriveChatThread,
  ReasoningEffort,
} from '#/lib/ai/drive-chat-types'
import { isGrokBuildModelId } from '#/lib/ai/grok-build-types'
import { isOpenCodeModelId } from '#/lib/ai/opencode-go-types'
import { inspectMarbleNodes, TEMPLATES_FOLDER_NAME } from '#/lib/marble'
import type { MarbleActionKind } from '#/lib/marble'
import type {
  AIMessage,
  AIProviderId,
  AISubscription,
  CanvasInteractionMode,
  DriveFolder,
  MarbleAppCategory,
  MarbleCheckpoint,
  MarbleDocumentFile,
  MarbleOp,
  MarbleOpProposal,
  SelectedMarbleElement,
  SharePermissionLevel,
} from '#/lib/types'
// Legacy localStorage key read once on first load to migrate existing Drive Chat threads to disk.
export const CHAT_STORAGE_KEY = 'xdrive.drive-chat.threads.v1'
export const LEGACY_FAVORITE_MODELS_STORAGE_KEY =
  'xdrive.drive-chat.favorite-models.v1'

export function createBlankChatThread(
  modelId: string,
  reasoningEffort: ReasoningEffort = 'high',
  mode: DriveChatMode = 'review',
): DriveChatThread {
  const now = new Date().toISOString()
  return {
    id: `chat-${shortSha()}`,
    title: 'New chat',
    createdAt: now,
    updatedAt: now,
    modelId,
    reasoningEffort,
    mode,
    messages: [],
  }
}

export function isMeaningfulChatThread(thread: DriveChatThread): boolean {
  return (
    thread.messages.length > 0 ||
    Boolean(thread.pinned) ||
    (thread.title.trim().length > 0 && thread.title.trim() !== 'New chat')
  )
}

export function mergeProposalsWithThread(
  intentHistory: MarbleOpProposal[],
  messages: AIMessage[],
): MarbleOpProposal[] {
  const byId = new Map<string, MarbleOpProposal>()
  for (const proposal of intentHistory) {
    byId.set(proposal.id, proposal)
  }
  for (const msg of messages) {
    if (msg.proposal && !byId.has(msg.proposal.id)) {
      byId.set(msg.proposal.id, msg.proposal)
    }
  }
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
}

export function loadLegacyLocalStorageChatThreads(): {
  hasKey: boolean
  threads: DriveChatThread[]
} {
  if (typeof window === 'undefined') return { hasKey: false, threads: [] }
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY)
    if (raw === null) return { hasKey: false, threads: [] }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return { hasKey: true, threads: [] }
    }
    const threads = (parsed as DriveChatThread[]).map((item) => ({
      ...item,
      messages: (Array.isArray(item.messages) ? item.messages : []).map(
        (msg) => ({
          ...msg,
          isStreaming: false,
          streamingPhase: undefined,
        }),
      ),
    }))
    return { hasKey: true, threads }
  } catch {
    return { hasKey: true, threads: [] }
  }
}

export interface XDriveWorkspaceProps {
  initialTheme?: 'dark' | 'light'
  initialNav?: PrimaryNavId
  initialActiveTabId?: 'home' | string
  initialDocs?: MarbleDocumentFile[]
  initialTemplates?: MarbleDocumentFile[]
  initialOpenDocIds?: string[]
  initialTrashedDocIds?: string[]
  trashRetentionDays?: number
  initialMode?: CanvasInteractionMode
  initialAiSidebarOpen?: boolean
  initialSimulatedRole?: SharePermissionLevel | 'owner'
  initialSelectedIds?: string[]
  syncWithServer?: boolean
}

export type SimulatedRole = SharePermissionLevel | 'owner'
export type Place = { tabId: 'home' | string; nav: PrimaryNavId }
export type Trail = { cursor: number; places: Place[] }
export type LivePreview = { docId: string; ops: MarbleOp[]; run: number }
export type NamerState = {
  sourceId: string
  title: string
  mode: 'duplicate' | 'use-template'
}
export type FolderModalState =
  | { mode: 'create'; parentId: string | null }
  | { mode: 'rename'; folder: DriveFolder }
export type PermanentDeleteTarget =
  { mode: 'single'; doc: MarbleDocumentFile } | { mode: 'empty' }
export type TrashUndoBanner = {
  docId: string
  title: string
  pending?: boolean
}

export const YOU = { name: 'You', initials: 'YO' }

export const ROLE_LABEL: Record<SimulatedRole, string> = {
  owner: 'Owner',
  view_only: 'View only',
  comment_annotate: 'Propose',
  edit_no_ai: 'Edit only',
  edit_with_ai_byok: 'BYOK AI',
  edit_with_ai_shared: 'Shared AI',
}

export const SIM_ROLES: SimulatedRole[] = [
  'view_only',
  'comment_annotate',
  'edit_no_ai',
  'edit_with_ai_byok',
  'edit_with_ai_shared',
]

export const MODEL_FOR: Record<MarbleAppCategory, string> = {
  latex: 'Grok 4.7',
  notebook: 'Claude Sonnet',
  document: 'Gemini 4 Argon',
  slides: 'Grok 4.7',
  matrix: 'DeepSeek Flash',
  sandbox: 'Grok 4.7 Build Fast',
  whiteboard: 'Grok 4.7',
  custom: 'Grok 4.7',
}

export type RichEditorKind =
  'notes' | 'docs' | 'slides' | 'latex' | 'whiteboard'

export function richEditorKind(doc: MarbleDocumentFile): RichEditorKind | null {
  switch (doc.category) {
    case 'notebook':
      return 'notes'
    case 'slides':
      return 'slides'
    case 'latex':
      return 'latex'
    case 'document':
      return doc.isEvergreen ? null : 'docs'
    case 'whiteboard':
      return 'whiteboard'
    case 'matrix':
    case 'sandbox':
    case 'custom':
      return null
    default: {
      const exhaustive: never = doc.category
      return exhaustive
    }
  }
}

export const LIGHT_VARS: CSSProperties = {
  colorScheme: 'light',
  ['--xd-canvas' as string]: '#ffffff',
  ['--xd-rail' as string]: '#f7f8fa',
  ['--xd-elevated' as string]: '#f1f3f7',
  ['--xd-surface-hover' as string]: '#eaeef4',
  ['--xd-surface-active' as string]: '#e2e7f0',
  ['--xd-glass' as string]: 'rgba(255, 255, 255, 0.86)',
  ['--xd-ink' as string]: '#0f131a',
  ['--xd-ink-secondary' as string]: '#4a5568',
  ['--xd-ink-muted' as string]: '#718096',
  ['--xd-ink-subtle' as string]: '#94a3b8',
  ['--xd-border' as string]: '#e3e8ee',
  ['--xd-border-strong' as string]: '#cbd5e1',
  ['--xd-border-subtle' as string]: '#eef1f6',
  ['--xd-accent' as string]: '#5e6ad2',
  ['--xd-accent-hover' as string]: '#4e5ac0',
  ['--xd-accent-soft' as string]: 'rgba(94, 106, 210, 0.12)',
  ['--xd-accent-border' as string]: 'rgba(94, 106, 210, 0.35)',
  ['--xd-commit' as string]: '#1f9d6b',
  ['--xd-commit-soft' as string]: 'rgba(31, 157, 107, 0.12)',
  ['--xd-sketch' as string]: '#d9822b',
  ['--xd-sketch-soft' as string]: 'rgba(217, 130, 43, 0.14)',
  ['--xd-danger' as string]: '#e5484d',
  ['--xd-danger-soft' as string]: 'rgba(229, 72, 77, 0.12)',
  ['--background' as string]: '#ffffff',
  ['--foreground' as string]: '#0f131a',
  ['--border' as string]: '#e3e8ee',
  ['--input' as string]: '#e3e8ee',
  ['--ring' as string]: '#5e6ad2',
}

export const DARK_VARS: CSSProperties = {
  colorScheme: 'dark',
  ['--xd-canvas' as string]: '#0b0c0e',
  ['--xd-rail' as string]: '#101216',
  ['--xd-elevated' as string]: '#161920',
  ['--xd-surface-hover' as string]: '#1c2029',
  ['--xd-surface-active' as string]: '#232834',
  ['--xd-glass' as string]: 'rgba(16, 18, 22, 0.88)',
  ['--xd-ink' as string]: '#f3f5f8',
  ['--xd-ink-secondary' as string]: '#a2abb8',
  ['--xd-ink-muted' as string]: '#6e7785',
  ['--xd-ink-subtle' as string]: '#4c5360',
  ['--xd-border' as string]: '#22252e',
  ['--xd-border-strong' as string]: '#313644',
  ['--xd-border-subtle' as string]: '#181b22',
  ['--xd-accent' as string]: '#5e6ad2',
  ['--xd-accent-hover' as string]: '#6e7ae2',
  ['--xd-accent-soft' as string]: 'rgba(94, 106, 210, 0.16)',
  ['--xd-accent-border' as string]: 'rgba(94, 106, 210, 0.45)',
  ['--xd-commit' as string]: '#2ea071',
  ['--xd-commit-soft' as string]: 'rgba(46, 160, 113, 0.16)',
  ['--xd-sketch' as string]: '#e59934',
  ['--xd-sketch-soft' as string]: 'rgba(229, 153, 52, 0.18)',
  ['--xd-danger' as string]: '#e5484d',
  ['--xd-danger-soft' as string]: 'rgba(229, 72, 77, 0.16)',
  ['--background' as string]: '#0b0c0e',
  ['--foreground' as string]: '#f3f5f8',
  ['--border' as string]: '#22252e',
  ['--input' as string]: '#22252e',
  ['--ring' as string]: '#5e6ad2',
}

export const OP_TYPES = new Set<MarbleOp['type']>([
  'setText',
  'setInner',
  'setAttr',
  'insert',
  'move',
  'remove',
  'assignId',
])

export function shortSha(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  }
  return Math.random().toString(16).slice(2, 14)
}

export function relativeTime(iso: string): string {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return iso
  const minutes = Math.round((Date.now() - then) / 60000)
  if (Math.abs(minutes) < 1) return 'just now'
  if (Math.abs(minutes) < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 36) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 28) return `${days}d ago`
  return new Date(then).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

export function resolveOpenIds(
  availableDocs: MarbleDocumentFile[],
  ids: string[] | undefined,
  active?: string,
): string[] {
  const known = new Set(availableDocs.map((doc) => doc.id))
  const open = (ids ?? []).filter((id) => known.has(id))
  if (
    active &&
    active !== 'home' &&
    known.has(active) &&
    !open.includes(active)
  ) {
    return [active, ...open]
  }
  return open
}

export function toManaged(subscription: AISubscription): ManagedSubscription {
  return {
    ...subscription,
    models: subscription.models.map((model) => ({
      ...model,
      promptLabel: `${subscription.name} · ${model.name}`,
    })),
  }
}

export function clip(text: string, max = 120): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1)}…`
}

export function isMarbleOp(value: unknown): value is MarbleOp {
  if (!value || typeof value !== 'object') return false
  const type = (value as { type?: unknown }).type
  return typeof type === 'string' && OP_TYPES.has(type as MarbleOp['type'])
}

export function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value)
  }
  return value.replace(/["\\]/g, '\\$&')
}

export function elementsFromSource(
  source: string,
  ids: string[],
): SelectedMarbleElement[] {
  let nodes: ReturnType<typeof inspectMarbleNodes> = []
  try {
    nodes = inspectMarbleNodes(source)
  } catch {
    return []
  }
  const byId = new Map(nodes.map((node) => [node.id, nodeToElement(node)]))
  return ids
    .map((id) => byId.get(id))
    .filter((item): item is SelectedMarbleElement => Boolean(item))
}

export function fallbackNodes(source: string): StageNode[] {
  let records: ReturnType<typeof inspectMarbleNodes> = []
  try {
    records = inspectMarbleNodes(source)
  } catch {
    return []
  }
  const picked = records
    .filter((node) => node.affordances.length > 0)
    .slice(0, 14)
  const list = picked.length > 0 ? picked : records.slice(0, 8)
  return list.map((node, index) => ({
    id: node.id,
    tagName: node.tagName,
    textPreview: clip(node.text, 80),
    sourceSlice: node.sourceSlice.slice(0, 200),
    affordances: node.affordances,
    rect: { left: 4, top: 4 + index * 6.4, width: 92, height: 5.6 },
  }))
}

export function measureNodes(
  frame: HTMLIFrameElement,
  source: string,
  selectedIds: string[],
): StageNode[] {
  const doc = frame.contentDocument
  const host = frame.getBoundingClientRect()
  if (!doc || host.width < 20 || host.height < 20) return fallbackNodes(source)
  let records: ReturnType<typeof inspectMarbleNodes> = []
  try {
    records = inspectMarbleNodes(source)
  } catch {
    return []
  }
  const measured: StageNode[] = []
  for (const record of records) {
    const el = doc.querySelector(`[data-marble-id="${cssEscape(record.id)}"]`)
    if (!el) continue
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
      id: record.id,
      tagName: record.tagName,
      textPreview: clip(record.text, 80),
      sourceSlice: record.sourceSlice.slice(0, 200),
      affordances: record.affordances,
      rect: box,
    })
  }
  const ranked = measured
    .filter(
      (node) =>
        node.rect.width * node.rect.height > 16 ||
        selectedIds.includes(node.id),
    )
    .sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)
    .slice(0, 24)
  return ranked.length > 0 ? ranked : fallbackNodes(source)
}

export function seedSelection(
  availableDocs: MarbleDocumentFile[],
  active: string | undefined,
  ids: string[] | undefined,
): Record<string, SelectedMarbleElement[]> {
  if (!active || active === 'home' || !ids?.length) return {}
  const doc = availableDocs.find((item) => item.id === active)
  if (!doc) return {}
  const elements = elementsFromSource(doc.source, ids)
  if (!elements.length) return {}
  return { [doc.id]: elements }
}

export function modeFromShortcut(key: string): CanvasInteractionMode | null {
  if (key === '1') return 'direct'
  if (key === '2') return 'select'
  if (key === '3') return 'sketch'
  if (key === '4') return 'source'
  return null
}

export function actionForIntent(
  kind: MarbleIntentKind,
): MarbleActionKind | undefined {
  if (kind === 'scale') return 'scale'
  if (kind === 'factory') return 'factory'
  if (kind === 'fork-alt') return 'fork_alt'
  if (kind === 'dtrt' || kind === 'polish') return 'dtrt'
  return undefined
}

export function providerFor(
  modelId: string,
  models: ConnectedModelOption[],
): AIProviderId {
  const match = models.find((model) => model.id === modelId)
  if (match) return match.providerId
  if (isGrokBuildModelId(modelId)) return 'grok-build'
  if (isOpenCodeModelId(modelId)) return 'opencode-go'
  if (modelId.startsWith('antigravity/') || modelId.startsWith('gemini')) {
    return 'antigravity'
  }
  if (modelId.startsWith('claude')) return 'claude'
  if (modelId.includes('gpt') || modelId.includes('openai')) return 'openai'
  if (modelId.includes('grok') || modelId.startsWith('xai/')) return 'xai'
  return 'antigravity'
}

export function cleanStageNote(note: string): string {
  return note.replace(/^Stage\s+\d+\s+of\s+\d+:\s*/i, '')
}

export function messageId(prefix: string): string {
  return `${prefix}-${shortSha()}`
}

export function canCommit(role: SimulatedRole): boolean {
  return (
    role === 'owner' ||
    role === 'edit_with_ai_byok' ||
    role === 'edit_with_ai_shared'
  )
}

export function effectivePermission(role: SimulatedRole): SharePermissionLevel {
  if (role === 'owner') return 'edit_with_ai_shared'
  return role
}

export function matchesQuery(doc: MarbleDocumentFile, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  const haystack = [
    doc.title,
    doc.fileName,
    doc.description,
    doc.folder,
    doc.tags.join(' '),
  ]
    .join(' ')
    .toLowerCase()
  return haystack.includes(needle)
}

export function compareDocs(
  a: MarbleDocumentFile,
  b: MarbleDocumentFile,
  sort: SortOption,
): number {
  if (Boolean(a.isEvergreen) !== Boolean(b.isEvergreen)) {
    return a.isEvergreen ? -1 : 1
  }
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
  if (sort === 'nodes') return b.nodeCount - a.nodeCount
  if (sort === 'size') return b.byteSize - a.byteSize
  if (sort === 'title') return a.title.localeCompare(b.title)
  return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
}

export function forCard(doc: MarbleDocumentFile): MarbleDocumentFile {
  return { ...doc, updatedAt: relativeTime(doc.updatedAt) }
}

export function toBlueprint(doc: MarbleDocumentFile): MarbleTemplateBlueprint {
  return {
    id: doc.id,
    title: doc.title,
    fileName: doc.fileName,
    category: doc.category,
    description: doc.description,
    nodeCount: doc.nodeCount,
    byteSize: doc.byteSize,
    affordances: [],
    recommendedModel: MODEL_FOR[doc.category],
    previewHighlights: [],
  }
}

export function adoptDocument(
  doc: MarbleDocumentFile,
  existing: MarbleDocumentFile[],
): MarbleDocumentFile {
  const slugs = new Set(existing.map((item) => item.slug))
  const ids = new Set(existing.map((item) => item.id))
  let id = doc.id
  if (ids.has(id)) id = `doc-${shortSha()}`
  let slug = doc.slug || 'app'
  let n = 2
  const base = slug
  while (slugs.has(slug)) {
    slug = `${base}-${n}`
    n += 1
  }
  return {
    ...doc,
    id,
    slug,
    fileName: `${slug}.mrbl`,
    isTemplate: false,
    folder: doc.folder || 'Workspace',
  }
}

export function coalesceCheckpoint(
  existing: MarbleCheckpoint[],
  next: MarbleCheckpoint,
  op: MarbleOp,
): MarbleCheckpoint[] {
  const tip = existing.at(0)
  if (
    op.type === 'setText' &&
    tip &&
    tip.label === next.label &&
    Date.now() - tip.timestamp < 1200
  ) {
    return [
      { ...tip, timestamp: next.timestamp, source: next.source },
      ...existing.slice(1),
    ]
  }
  return [next, ...existing].slice(0, 40)
}

export function isShared(doc: MarbleDocumentFile): boolean {
  return doc.share.isPublicLinkEnabled || doc.share.collaborators.length > 0
}

export function folderDiskPath(
  folderList: DriveFolder[],
  folderId: string | null | undefined,
): string {
  if (!folderId) return ''
  return getFolderAncestors(folderList, folderId)
    .map((folder) => folder.name)
    .join('/')
}

export function normalizeSeedTemplate(
  tpl: MarbleDocumentFile,
): MarbleDocumentFile {
  return {
    ...tpl,
    isTemplate: true,
    isEvergreen: false,
    starred: false,
    pinned: false,
    folder: tpl.folder || TEMPLATES_FOLDER_NAME,
  }
}

export function slugifyLocalTitle(
  title: string,
  fallback = 'untitled',
): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\.mrbl$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug || fallback
}

export function uniqueSlugForDocs(
  baseTitle: string,
  docs: readonly MarbleDocumentFile[],
  excludeDocId?: string,
  fallback = 'untitled',
): string {
  const used = new Set(
    docs.filter((doc) => doc.id !== excludeDocId).map((doc) => doc.slug),
  )
  const base = slugifyLocalTitle(baseTitle, fallback)
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) {
    candidate = `${base}-${suffix}`
    suffix += 1
  }
  return candidate
}

export function serializeDocMeta(doc: MarbleDocumentFile) {
  return {
    id: doc.id,
    slug: doc.slug,
    title: doc.title,
    description: doc.description,
    category: doc.category,
    isEvergreen: doc.isEvergreen,
    templateId: doc.templateId,
    version: doc.version,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    createdBy: doc.createdBy,
    lastEditedBy: doc.lastEditedBy,
    starred: doc.starred,
    pinned: doc.pinned,
    tags: doc.tags,
    share: doc.share,
  }
}
