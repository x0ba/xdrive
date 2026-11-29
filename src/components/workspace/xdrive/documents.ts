import type { ManagedSubscription } from '#/components/collaborator'
import { getFolderAncestors } from '#/components/design-system'
import type {
  MarbleTemplateBlueprint,
  SortOption,
} from '#/components/design-system'
import { TEMPLATES_FOLDER_NAME } from '#/lib/marble'
import type {
  AISubscription,
  DriveFolder,
  MarbleCheckpoint,
  MarbleDocumentFile,
  MarbleOp,
  SharePermissionLevel,
} from '#/lib/types'
import { MODEL_FOR } from './constants'
import { relativeTime, shortSha } from './stage'
import type { RichEditorKind, SimulatedRole } from './types'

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
