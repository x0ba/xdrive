import { createElement } from 'react'
import { Folder, Loader2, MessageSquare, Search } from 'lucide-react'
import {
  getCategoryIcon,
  getCategoryLabel,
} from '#/components/design-system/NavigationShell'
import { searchHref } from '#/lib/routing'
import { searchResultKey } from '#/lib/search/types'
import type {
  SearchDriveOptions,
  SearchDriveResponse,
  SearchItemType,
  SearchMatchRange,
  SearchResultItem,
} from '#/lib/search/types'
import { normalizeQuery } from './fuzzy'
import type { CommandItem, CommandSource } from './types'

export const DRIVE_SEARCH_SOURCE_ID = 'external:drive-search'
export const DRIVE_SEARCH_SECTION_ID = 'drive-search'
export const DRIVE_SEARCH_SECTION_LABEL = 'Drive Search'
export const DEFAULT_DRIVE_SEARCH_DEBOUNCE_MS = 200
export const DEFAULT_DRIVE_SEARCH_MIN_QUERY_LENGTH = 2
export const DEFAULT_DRIVE_SEARCH_PAGE_SIZE = 8

export interface DriveSearchCommandSourceOptions {
  searchFn: (
    options: SearchDriveOptions,
    signal?: AbortSignal,
  ) => Promise<SearchDriveResponse>
  onOpenResult: (item: SearchResultItem) => void | Promise<void>
  onOpenFullSearch?: (query: string) => void | Promise<void>
  id?: string
  label?: string
  priority?: number
  minQueryLength?: number
  debounceMs?: number
  pageSize?: number
  includeTrash?: boolean
  types?: readonly SearchItemType[]
}

interface ActiveSearchSession {
  normalizedQuery: string
  results: SearchResultItem[]
  total: number
  hasMore: boolean
  loadingMore: boolean
  loadMoreError: string | null
}

function isAbortError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  )
}

function formatRelativeAge(iso?: string): string {
  if (!iso) return ''
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return ''
  const minutes = Math.round((Date.now() - ms) / 60_000)
  if (Math.abs(minutes) < 1) return 'just now'
  if (Math.abs(minutes) < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 36) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 28) return `${days}d ago`
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

/**
 * Map a Drive search result to the canonical `CommandItem` ID used by
 * built-in navigation items so title matches deduplicate instead of appearing twice.
 */
export function driveSearchCommandItemId(
  item: Pick<SearchResultItem, 'id' | 'type' | 'trashed'>,
): string {
  if (item.trashed) {
    return `drive-search:trash:${item.type}:${item.id}`
  }
  switch (item.type) {
    case 'folder':
      return `nav:folder:${item.id}`
    case 'chat':
      return `nav:chat:${item.id}`
    case 'document':
    case 'whiteboard':
      return `nav:doc:${item.id}`
  }
}

/**
 * Convert `{ start, end }` match objects into validated `[start, end]` tuples.
 */
export function toHighlightTuples(
  ranges?: readonly SearchMatchRange[],
): Array<[number, number]> {
  if (!ranges || ranges.length === 0) return []
  const tuples: Array<[number, number]> = []
  for (const range of ranges) {
    if (
      Number.isFinite(range.start) &&
      Number.isFinite(range.end) &&
      range.start >= 0 &&
      range.end > range.start
    ) {
      tuples.push([range.start, range.end])
    }
  }
  return tuples
}

/**
 * Trim a Drive search snippet to a compact window centered around its first
 * highlighted match while preserving exact shifted UTF-16 highlight offsets.
 */
export function compactSearchSnippet(
  snippet: string,
  matches: readonly SearchMatchRange[],
  maxChars = 132,
): { text: string; ranges: Array<[number, number]> } {
  if (!snippet || !snippet.trim()) {
    return { text: '', ranges: [] }
  }

  const limit = Math.max(24, Math.trunc(maxChars))
  const validRanges = toHighlightTuples(matches)
    .filter(([start]) => start < snippet.length)
    .map(([start, end]): [number, number] => [
      start,
      Math.min(snippet.length, end),
    ])

  if (snippet.length <= limit) {
    return { text: snippet, ranges: validRanges }
  }

  if (validRanges.length === 0) {
    let end = Math.max(1, limit - 1)
    if (end < snippet.length && !/\s/.test(snippet[end])) {
      let scan = end
      while (scan > 0 && end - scan <= 16 && !/\s/.test(snippet[scan - 1])) {
        scan -= 1
      }
      if (scan > 0 && /\s/.test(snippet[scan - 1])) {
        end = scan
      }
    }
    while (end > 1 && /\s/.test(snippet[end - 1])) {
      end -= 1
    }
    return { text: `${snippet.slice(0, end)}…`, ranges: [] }
  }

  const firstMatch = validRanges[0]

  let start = Math.max(0, firstMatch[0] - 36)
  if (start > 0 && !/\s/.test(snippet[start - 1])) {
    let scan = start
    while (
      scan < firstMatch[0] &&
      scan - start <= 18 &&
      !/\s/.test(snippet[scan])
    ) {
      scan += 1
    }
    if (scan < firstMatch[0] && /\s/.test(snippet[scan])) {
      start = scan
    }
  }
  while (start < firstMatch[0] && /\s/.test(snippet[start])) {
    start += 1
  }
  if (start > firstMatch[0]) {
    start = firstMatch[0]
  }

  const needsPrefix = start > 0
  const availableWithoutSuffix = Math.max(1, limit - (needsPrefix ? 1 : 0))
  let end = snippet.length
  let needsSuffix = false

  if (snippet.length - start > availableWithoutSuffix) {
    needsSuffix = true
    const approxEnd = start + Math.max(1, availableWithoutSuffix - 1)
    end = Math.min(snippet.length, approxEnd)
    if (end < snippet.length && !/\s/.test(snippet[end])) {
      let scan = end
      while (
        scan > start &&
        end - scan <= 16 &&
        !/\s/.test(snippet[scan - 1])
      ) {
        scan -= 1
      }
      if (
        scan > start &&
        /\s/.test(snippet[scan - 1]) &&
        scan >= firstMatch[1]
      ) {
        end = scan
      }
    }
    while (end > start + 1 && /\s/.test(snippet[end - 1])) {
      end -= 1
    }
  }

  const core = snippet.slice(start, end)
  const prefix = needsPrefix ? '…' : ''
  const suffix = needsSuffix ? '…' : ''
  const shiftedRanges: Array<[number, number]> = []

  for (const [rStart, rEnd] of validRanges) {
    const clampedStart = Math.max(0, rStart - start)
    const clampedEnd = Math.min(core.length, rEnd - start)
    if (clampedEnd > clampedStart) {
      shiftedRanges.push([
        clampedStart + prefix.length,
        clampedEnd + prefix.length,
      ])
    }
  }

  return {
    text: `${prefix}${core}${suffix}`,
    ranges: shiftedRanges,
  }
}

/**
 * Map a Drive search rank index monotonically into `[1800, 2800]` so content
 * matches preserve backend BM25 ordering, remain below exact/prefix/substring
 * title hits in `Navigate` (`3000..5500`), and stay well above fallback actions.
 */
export function computeDriveSearchPaletteScore(rankIndex: number): number {
  return Math.max(1800, 2800 - Math.max(0, rankIndex) * 4)
}

function renderSearchResultIcon(item: SearchResultItem) {
  switch (item.type) {
    case 'folder':
      return createElement(Folder, { className: 'h-3.5 w-3.5' })
    case 'chat':
      return createElement(MessageSquare, { className: 'h-3.5 w-3.5' })
    case 'whiteboard':
      return getCategoryIcon('whiteboard')
    case 'document':
      return getCategoryIcon(item.category ?? 'document')
  }
}

function resolveSearchResultBadge(item: SearchResultItem): string {
  if (item.trashed) return 'In Trash'
  if (item.isTemplate) return 'Template'
  switch (item.type) {
    case 'whiteboard':
      return 'Whiteboard'
    case 'folder':
      return 'Folder'
    case 'chat':
      return 'Chat'
    case 'document':
      return getCategoryLabel(item.category ?? 'document')
  }
}

function formatSearchResultSubtitle(item: SearchResultItem): string {
  const parts: string[] = []
  if (item.location) {
    parts.push(item.location)
  }
  if (item.fileName) {
    parts.push(item.fileName)
  } else if (item.type === 'chat' && typeof item.messageCount === 'number') {
    parts.push(
      `${item.messageCount} ${item.messageCount === 1 ? 'message' : 'messages'}`,
    )
  }
  const age = formatRelativeAge(item.updatedAt)
  if (age) {
    parts.push(age)
  }
  return parts.join(' · ')
}

/**
 * Create an extensible `CommandSource` that searches Drive document contents,
 * whiteboards, folders, and chat threads through `fetchDriveSearch` / local
 * fallback search, supporting debouncing and stable `excludeKeys` pagination.
 */
export function createDriveSearchCommandSource(
  options: DriveSearchCommandSourceOptions,
): CommandSource {
  const sourceId = options.id ?? DRIVE_SEARCH_SOURCE_ID
  const label = options.label ?? DRIVE_SEARCH_SECTION_LABEL
  const priority = options.priority ?? 85
  const minQueryLength = Math.max(
    1,
    Math.trunc(options.minQueryLength ?? DEFAULT_DRIVE_SEARCH_MIN_QUERY_LENGTH),
  )
  const debounceMs = Math.max(
    0,
    Math.trunc(options.debounceMs ?? DEFAULT_DRIVE_SEARCH_DEBOUNCE_MS),
  )
  const pageSize = Math.max(
    1,
    Math.trunc(options.pageSize ?? DEFAULT_DRIVE_SEARCH_PAGE_SIZE),
  )
  const includeTrash = Boolean(options.includeTrash)
  const types =
    options.types && options.types.length > 0 ? [...options.types] : undefined

  const listeners = new Set<() => void>()
  let session: ActiveSearchSession | null = null
  let loadMoreController: AbortController | null = null
  let queryGeneration = 0

  const notify = () => {
    for (const listener of listeners) {
      listener()
    }
  }

  const abortLoadMore = () => {
    if (loadMoreController) {
      loadMoreController.abort()
      loadMoreController = null
    }
  }

  const reset = () => {
    queryGeneration += 1
    abortLoadMore()
    session = null
  }

  const handleLoadMore = (targetQuery: string) => {
    if (
      !session ||
      session.normalizedQuery !== targetQuery ||
      session.loadingMore ||
      !session.hasMore
    ) {
      return
    }

    abortLoadMore()
    const controller = new AbortController()
    loadMoreController = controller
    const expectedGeneration = queryGeneration

    session = {
      ...session,
      loadingMore: true,
      loadMoreError: null,
    }
    notify()

    void options
      .searchFn(
        {
          query: targetQuery,
          limit: pageSize,
          offset: 0,
          excludeKeys: session.results.map(searchResultKey),
          ...(types ? { types } : {}),
          ...(includeTrash ? { includeTrash: true } : {}),
        },
        controller.signal,
      )
      .then((nextPage) => {
        if (
          controller.signal.aborted ||
          expectedGeneration !== queryGeneration ||
          !session ||
          session.normalizedQuery !== targetQuery
        ) {
          return
        }

        const seen = new Set(session.results.map(searchResultKey))
        const appended: SearchResultItem[] = []
        for (const item of nextPage.results) {
          const key = searchResultKey(item)
          if (seen.has(key)) continue
          seen.add(key)
          appended.push(item)
        }

        const mergedResults = [...session.results, ...appended]
        const nextHasMore =
          appended.length === 0
            ? false
            : typeof nextPage.hasMore === 'boolean'
              ? nextPage.hasMore
              : mergedResults.length < nextPage.total

        session = {
          normalizedQuery: targetQuery,
          results: mergedResults,
          total: nextPage.total,
          hasMore: nextHasMore,
          loadingMore: false,
          loadMoreError: null,
        }
        notify()
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbortError(error) ||
          expectedGeneration !== queryGeneration ||
          !session ||
          session.normalizedQuery !== targetQuery
        ) {
          return
        }
        session = {
          ...session,
          loadingMore: false,
          loadMoreError:
            error instanceof Error
              ? error.message
              : 'Unable to load more results',
        }
        notify()
      })
      .finally(() => {
        if (loadMoreController === controller) {
          loadMoreController = null
        }
      })
  }

  const buildSessionItems = (active: ActiveSearchSession): CommandItem[] => {
    const items: CommandItem[] = active.results.map((result, idx) => {
      const shouldShowSnippet =
        Boolean(result.snippet) &&
        (result.type !== 'folder' || result.snippetMatches.length > 0)
      const compacted = shouldShowSnippet
        ? compactSearchSnippet(result.snippet, result.snippetMatches)
        : null

      return {
        id: driveSearchCommandItemId(result),
        label: result.title,
        labelRanges: toHighlightTuples(result.titleMatches),
        ...(compacted && compacted.text
          ? {
              snippet: compacted.text,
              snippetRanges: compacted.ranges,
            }
          : {}),
        subtitle: formatSearchResultSubtitle(result),
        section: DRIVE_SEARCH_SECTION_ID,
        sectionLabel: label,
        icon: renderSearchResultIcon(result),
        href: result.href,
        updatedAt: result.updatedAt,
        badge: resolveSearchResultBadge(result),
        alwaysMatch: true,
        score: computeDriveSearchPaletteScore(idx),
        onSelect: () => options.onOpenResult(result),
      }
    })

    if (active.hasMore) {
      const showingSubtitle = active.loadMoreError
        ? active.loadMoreError
        : active.results.length < active.total
          ? `Showing ${active.results.length} of ${active.total} matches`
          : `Showing ${active.results.length} matches · more available`

      items.push({
        id: 'drive-search:load-more',
        label: active.loadingMore
          ? 'Loading more Drive results…'
          : active.loadMoreError
            ? 'Retry loading more Drive results'
            : 'Load more Drive results',
        labelRanges: [],
        subtitle: showingSubtitle,
        section: DRIVE_SEARCH_SECTION_ID,
        sectionLabel: label,
        icon: active.loadingMore
          ? createElement(Loader2, { className: 'h-3.5 w-3.5 animate-spin' })
          : createElement(Search, { className: 'h-3.5 w-3.5' }),
        alwaysMatch: true,
        keepOpen: true,
        disabled: active.loadingMore,
        score: 1700,
        onSelect: () => {
          handleLoadMore(active.normalizedQuery)
        },
      })

      if (options.onOpenFullSearch) {
        const openFullSearch = options.onOpenFullSearch
        items.push({
          id: 'drive-search:open-full-search',
          label: `View all ${active.total} results in Search`,
          labelRanges: [],
          subtitle: 'Filter by type or include trashed items',
          section: DRIVE_SEARCH_SECTION_ID,
          sectionLabel: label,
          icon: createElement(Search, { className: 'h-3.5 w-3.5' }),
          href: searchHref({ q: active.normalizedQuery }),
          alwaysMatch: true,
          score: 1650,
          onSelect: () => openFullSearch(active.normalizedQuery),
        })
      }
    }

    return items
  }

  return {
    id: sourceId,
    label,
    priority,
    minQueryLength,
    debounceMs,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    reset,
    getItems: (query, ctx) => {
      const normalized = normalizeQuery(query)
      if (normalized.length < minQueryLength) {
        reset()
        return []
      }

      if (session && session.normalizedQuery === normalized) {
        return buildSessionItems(session)
      }

      queryGeneration += 1
      const expectedGeneration = queryGeneration
      abortLoadMore()
      session = null

      return options
        .searchFn(
          {
            query: normalized,
            limit: pageSize,
            offset: 0,
            ...(types ? { types } : {}),
            ...(includeTrash ? { includeTrash: true } : {}),
          },
          ctx.signal,
        )
        .then((response) => {
          if (ctx.signal.aborted || expectedGeneration !== queryGeneration) {
            return []
          }

          const hasMore =
            typeof response.hasMore === 'boolean'
              ? response.hasMore
              : response.results.length < response.total

          session = {
            normalizedQuery: normalized,
            results: response.results,
            total: response.total,
            hasMore,
            loadingMore: false,
            loadMoreError: null,
          }

          return buildSessionItems(session)
        })
    },
  }
}
