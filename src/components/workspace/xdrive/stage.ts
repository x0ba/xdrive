import type {
  ConnectedModelOption,
  MarbleIntentKind,
  StageNode,
} from '#/components/collaborator'
import { nodeToElement } from '#/components/workspace/MarbleSourceInspector'
import { isGrokBuildModelId } from '#/lib/ai/grok-build-types'
import { isOpenCodeModelId } from '#/lib/ai/opencode-go-types'
import { inspectMarbleNodes } from '#/lib/marble'
import type { MarbleActionKind } from '#/lib/marble'
import type {
  AIProviderId,
  CanvasInteractionMode,
  MarbleDocumentFile,
  MarbleOp,
  SelectedMarbleElement,
} from '#/lib/types'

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
