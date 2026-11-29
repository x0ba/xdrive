import type { MarbleDocumentFile } from '#/lib/types'
import type {
  DocumentVersionDetail,
  DocumentVersionSummary,
} from './version-history-types'

const MAX_LABEL_LENGTH = 120

export interface LocalDocVersionHistory {
  versions: DocumentVersionSummary[]
  detailsById: Record<string, DocumentVersionDetail>
}

function countNodesForSource(source: string): number {
  return source.match(/data-marble-id\s*=\s*(?:"[^"]*"|'[^']*')/g)?.length ?? 0
}

function byteSizeForSource(source: string): number {
  return new TextEncoder().encode(source).byteLength
}

function toSummary(detail: DocumentVersionDetail): DocumentVersionSummary {
  const { source: _source, ...summary } = detail
  return summary
}

function collectExistingIds(existing?: LocalDocVersionHistory): Set<string> {
  const ids = new Set<string>()
  if (!existing) return ids
  for (const item of existing.versions) {
    ids.add(item.id)
  }
  for (const id of Object.keys(existing.detailsById)) {
    ids.add(id)
  }
  return ids
}

/**
 * Compute a deterministic 64-bit hex fingerprint (dual 32-bit FNV-1a) without Node `crypto`.
 */
export function hashLocalVersionSource(source: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x811c9dc5 ^ 0x9e3779b9
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i)
    h1 ^= code & 0xff
    h1 = Math.imul(h1, 0x01000193)
    h1 ^= code >>> 8
    h1 = Math.imul(h1, 0x01000193)

    h2 ^= code ^ (i & 0xff)
    h2 = Math.imul(h2, 0x01000193)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

/**
 * Mint a unique client-local version identifier given a millisecond timestamp and existing IDs.
 */
export function mintLocalVersionId(
  nowMs: number,
  existingIds: ReadonlySet<string>,
): string {
  const base = `v-local-${nowMs}`
  if (!existingIds.has(base)) return base
  let suffix = 1
  while (existingIds.has(`${base}-${suffix}`)) {
    suffix += 1
  }
  return `${base}-${suffix}`
}

/**
 * Record a named snapshot of the current local document state and return updated history.
 */
export function createLocalNamedVersion(input: {
  doc: Pick<MarbleDocumentFile, 'id' | 'slug' | 'title' | 'category'>
  source: string
  label: string
  author?: string
  nowMs?: number
  existing?: LocalDocVersionHistory
}): {
  created: DocumentVersionDetail
  next: LocalDocVersionHistory
} {
  const cleanLabel = input.label.trim().slice(0, MAX_LABEL_LENGTH)
  if (!cleanLabel) {
    throw new Error('Enter a label for this version')
  }

  const nowMs = input.nowMs ?? Date.now()
  const existingIds = collectExistingIds(input.existing)
  const id = mintLocalVersionId(nowMs, existingIds)
  const author = input.author?.trim()

  const summary: DocumentVersionSummary = {
    id,
    docId: input.doc.id,
    slug: input.doc.slug,
    title: input.doc.title,
    category: input.doc.category,
    kind: 'named',
    trigger: 'manual',
    label: cleanLabel,
    createdAt: new Date(nowMs).toISOString(),
    contentHash: hashLocalVersionSource(input.source),
    byteSize: byteSizeForSource(input.source),
    nodeCount: countNodesForSource(input.source),
    ...(author ? { author } : {}),
  }

  const created: DocumentVersionDetail = {
    ...summary,
    source: input.source,
  }

  return {
    created,
    next: {
      versions: [summary, ...(input.existing?.versions ?? [])],
      detailsById: {
        ...(input.existing?.detailsById ?? {}),
        [created.id]: created,
      },
    },
  }
}

/**
 * Retrieve a previously stored local version snapshot detail, or `null` if unavailable.
 */
export function getLocalVersionDetail(
  existing: LocalDocVersionHistory | undefined,
  versionId: string,
): DocumentVersionDetail | null {
  return existing?.detailsById[versionId] ?? null
}

/**
 * Prepare an undoable local restore by snapshotting `currentSource` as a pre-restore entry
 * and returning the target version's source alongside updated local history.
 */
export function restoreLocalVersion(input: {
  doc: Pick<
    MarbleDocumentFile,
    'id' | 'slug' | 'title' | 'category' | 'trashedAt'
  >
  currentSource: string
  versionId: string
  author?: string
  nowMs?: number
  existing?: LocalDocVersionHistory
}): {
  restoredSource: string
  restoredVersion: DocumentVersionSummary
  preRestoreVersion: DocumentVersionDetail
  next: LocalDocVersionHistory
} {
  if (input.doc.trashedAt) {
    throw new Error('Cannot restore version while document is in Trash')
  }

  const target = getLocalVersionDetail(input.existing, input.versionId)
  if (!target) {
    throw new Error(
      `Version "${input.versionId}" is not available in local history`,
    )
  }

  const nowMs = input.nowMs ?? Date.now()
  const existingIds = collectExistingIds(input.existing)
  const preRestoreId = mintLocalVersionId(nowMs, existingIds)
  const author = input.author?.trim()
  const preRestoreLabel = target.label
    ? `Before restoring "${target.label}"`.slice(0, MAX_LABEL_LENGTH)
    : 'Before restore'

  const preRestoreSummary: DocumentVersionSummary = {
    id: preRestoreId,
    docId: input.doc.id,
    slug: input.doc.slug,
    title: input.doc.title,
    category: input.doc.category,
    kind: 'auto',
    trigger: 'pre-restore',
    label: preRestoreLabel,
    createdAt: new Date(nowMs).toISOString(),
    contentHash: hashLocalVersionSource(input.currentSource),
    byteSize: byteSizeForSource(input.currentSource),
    nodeCount: countNodesForSource(input.currentSource),
    ...(author ? { author } : {}),
  }

  const preRestoreVersion: DocumentVersionDetail = {
    ...preRestoreSummary,
    source: input.currentSource,
  }

  return {
    restoredSource: target.source,
    restoredVersion: toSummary(target),
    preRestoreVersion,
    next: {
      versions: [preRestoreSummary, ...(input.existing?.versions ?? [])],
      detailsById: {
        ...(input.existing?.detailsById ?? {}),
        [preRestoreVersion.id]: preRestoreVersion,
      },
    },
  }
}
