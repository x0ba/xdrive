import { afterEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_AI_SUBSCRIPTIONS } from '#/lib/marble/subscriptions-seed'
import {
  INITIAL_WORKSPACE_DOCS,
  PREDEFINED_MARBLE_TEMPLATES,
} from '#/lib/marble/templates'
import {
  DriveSearchError,
  buildClientSearchIndex,
  fetchDriveSearch,
  searchResultKey,
} from '#/lib/search'
import type { SearchDriveResponse, SearchResultItem } from '#/lib/search'
import type { DriveFolder } from '#/lib/types'
import {
  compactSearchSnippet,
  createDriveSearchCommandSource,
  driveSearchCommandItemId,
} from './drive-search-source'
import { executeCommandSources } from './registry'
import { createBuiltinCommandSources } from './sources'
import type { CommandContext } from './types'

const SAMPLE_FOLDERS: DriveFolder[] = [
  {
    id: 'folder-benches',
    name: 'Benches',
    parentId: null,
    color: 'default',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
  },
]

function makeCtx(signal?: AbortSignal): CommandContext {
  return {
    pathname: '/drive',
    activeNav: 'drive',
    currentFolderId: null,
    activeDoc: null,
    theme: 'dark',
    signal: signal ?? new AbortController().signal,
  }
}

function makeHit(index: number): SearchResultItem {
  return {
    id: `doc-${index}`,
    type: 'document',
    title: `Calibration Note ${index}`,
    href: `/d/doc-${index}/calibration-note-${index}`,
    score: 100 - index,
    snippet: `Sweep iteration ${index} recorded depolarizing threshold drift.`,
    snippetMatches: [{ start: 29, end: 41 }],
    titleMatches: [],
    matchedFields: ['body'],
    location: 'Lab',
    updatedAt: `2026-11-${String(10 + index).padStart(2, '0')}T12:00:00.000Z`,
    trashed: false,
    category: 'document',
    fileName: `calibration-note-${index}.mrbl`,
  }
}

describe('drive-search-source helpers', () => {
  it('recenters compactSearchSnippet around late matches with shifted UTF-16 ranges', () => {
    const empty = compactSearchSnippet('   ', [])
    expect(empty).toEqual({ text: '', ranges: [] })

    const short = compactSearchSnippet('Short Chinchilla snippet', [
      { start: 6, end: 16 },
    ])
    expect(short).toEqual({
      text: 'Short Chinchilla snippet',
      ranges: [[6, 16]],
    })

    const longSnippet =
      'Introductory experimental setup notes covering the dilution stage wiring and baseline telemetry before discussing the Chinchilla token budget sweep results in detail.'
    const matchStart = longSnippet.indexOf('Chinchilla')
    const matchEnd = matchStart + 'Chinchilla'.length
    const compacted = compactSearchSnippet(
      longSnippet,
      [{ start: matchStart, end: matchEnd }],
      96,
    )
    expect(compacted.text.length).toBeLessThanOrEqual(96)
    expect(compacted.text.startsWith('…')).toBe(true)
    expect(compacted.ranges).toHaveLength(1)
    const [rStart, rEnd] = compacted.ranges[0]
    expect(compacted.text.slice(rStart, rEnd)).toBe('Chinchilla')
  })

  it('maps search items to canonical built-in command ids when not trashed', () => {
    expect(
      driveSearchCommandItemId({
        id: 'd1',
        type: 'document',
        trashed: false,
      }),
    ).toBe('nav:doc:d1')
    expect(
      driveSearchCommandItemId({
        id: 'w1',
        type: 'whiteboard',
        trashed: false,
      }),
    ).toBe('nav:doc:w1')
    expect(
      driveSearchCommandItemId({
        id: 'f1',
        type: 'folder',
        trashed: false,
      }),
    ).toBe('nav:folder:f1')
    expect(
      driveSearchCommandItemId({
        id: 'c1',
        type: 'chat',
        trashed: false,
      }),
    ).toBe('nav:chat:c1')
    expect(
      driveSearchCommandItemId({
        id: 'd2',
        type: 'document',
        trashed: true,
      }),
    ).toBe('drive-search:trash:document:d2')
  })
})

describe('createDriveSearchCommandSource', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('skips short queries, cancels debounced runs on abort, caches trimmed queries, and resets cleanly', async () => {
    const searchFn = vi.fn(async ({ query }): Promise<SearchDriveResponse> => {
      return {
        query,
        terms: [query.toLowerCase()],
        results: [makeHit(1)],
        total: 1,
        hasMore: false,
        counts: { all: 1, document: 1, whiteboard: 0, folder: 0, chat: 0 },
        tookMs: 1,
        indexedCount: 1,
      }
    })

    const source = createDriveSearchCommandSource({
      debounceMs: 30,
      minQueryLength: 2,
      searchFn,
      onOpenResult: () => {},
    })

    // Below minQueryLength is skipped
    const shortState = await executeCommandSources([source], 'a', makeCtx(), {
      onUpdate: () => {},
    })
    expect(shortState.items).toEqual([])
    expect(searchFn).not.toHaveBeenCalled()

    // Aborted before debounce finishes -> never hits searchFn
    const abortCtrl = new AbortController()
    const abortedPromise = executeCommandSources(
      [source],
      'dep',
      makeCtx(abortCtrl.signal),
      { onUpdate: () => {} },
    )
    abortCtrl.abort()
    await abortedPromise
    expect(searchFn).not.toHaveBeenCalled()

    // Valid query executes once and caches across trailing spaces
    const firstState = await executeCommandSources(
      [source],
      'depolarizing',
      makeCtx(),
      { onUpdate: () => {} },
    )
    expect(firstState.items).toHaveLength(1)
    expect(searchFn).toHaveBeenCalledTimes(1)

    const cachedState = await executeCommandSources(
      [source],
      '  depolarizing  ',
      makeCtx(),
      { onUpdate: () => {} },
    )
    expect(cachedState.items).toHaveLength(1)
    expect(searchFn).toHaveBeenCalledTimes(1)

    // reset() clears cache so next query fetches again
    source.reset?.()
    await executeCommandSources([source], 'depolarizing', makeCtx(), {
      onUpdate: () => {},
    })
    expect(searchFn).toHaveBeenCalledTimes(2)
  })

  it('deduplicates title matches with built-in sources and surfaces body-only hits above Ask AI', async () => {
    const index = buildClientSearchIndex({
      docs: INITIAL_WORKSPACE_DOCS,
      folders: SAMPLE_FOLDERS,
      chatThreads: [],
    })
    const onOpenDocument = vi.fn()
    const onOpenResult = vi.fn()

    const builtins = createBuiltinCommandSources({
      docs: INITIAL_WORKSPACE_DOCS,
      trashedDocs: [],
      folders: SAMPLE_FOLDERS,
      templates: PREDEFINED_MARBLE_TEMPLATES,
      chatThreads: [],
      subscriptions: INITIAL_AI_SUBSCRIPTIONS,
      trashRetentionDays: 30,
      theme: 'dark',
      activeDoc: null,
      isDocTemplate: (doc) => doc.isTemplate,
      aiSidebarOpen: false,
      onOpenDocument,
      onOpenFolder: () => {},
      onOpenChatThread: () => {},
      onOpenNav: () => {},
      onOpenRecent: () => {},
      onOpenSettingsProvider: () => {},
      onCreateBlankDocument: () => {},
      onCreateFromTemplate: () => {},
      onOpenNewTemplateModal: () => {},
      onOpenNewAiAgentModal: () => {},
      onCreateFolder: () => {},
      onCreateWhiteboard: () => {},
      onStartAiPrompt: () => {},
      onToggleTheme: () => {},
      onToggleAiSidebar: () => {},
    })
    const driveSource = createDriveSearchCommandSource({
      debounceMs: 0,
      searchFn: async (opts) => index.search(opts),
      onOpenResult,
    })
    const allSources = [...builtins, driveSource]

    // Title query deduplicates nav:doc:ws-qec-threshold across builtin:navigate and Drive Search
    const titleState = await executeCommandSources(
      allSources,
      'Threshold of the Rotated Surface Code',
      makeCtx(),
      { onUpdate: () => {} },
    )
    const thresholdMatches = titleState.items.filter(
      (entry) => entry.item.id === 'nav:doc:ws-qec-threshold',
    )
    expect(thresholdMatches).toHaveLength(1)

    // Body-only term ("Chinchilla") finds ws-scaling-bench under Drive Search above Ask AI
    const bodyState = await executeCommandSources(
      allSources,
      'Chinchilla',
      makeCtx(),
      { onUpdate: () => {} },
    )
    expect(bodyState.groups[0]?.id).toBe('drive-search')
    const scalingHit = bodyState.groups[0]?.items.find(
      (entry) => entry.item.id === 'nav:doc:ws-scaling-bench',
    )
    expect(scalingHit).toBeDefined()
    expect(scalingHit?.item.snippet).toMatch(/Chinchilla token budget/i)

    await scalingHit!.item.onSelect()
    expect(onOpenResult).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'ws-scaling-bench', type: 'document' }),
    )
  })

  it('supports stable GET -> POST excludeKeys pagination via fetchDriveSearch and handles load-more/open-search errors', async () => {
    const page1Hits = [makeHit(1), makeHit(2)]
    const page2Hits = [makeHit(3)]

    let postAttempt = 0
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = (init?.method ?? 'GET').toUpperCase()
        if (method === 'GET') {
          expect(url).toContain('/api/search?')
          expect(url).toContain('q=depolarizing')
          expect(url).toContain('limit=2')
          return Response.json({
            ok: true,
            query: 'depolarizing',
            terms: ['depolarizing'],
            results: page1Hits,
            total: 3,
            hasMore: true,
            counts: { all: 3, document: 3, whiteboard: 0, folder: 0, chat: 0 },
            tookMs: 1.5,
            indexedCount: 3,
          })
        }

        postAttempt += 1
        if (postAttempt === 1) {
          return Response.json(
            { ok: false, error: 'Temporary search timeout' },
            { status: 503 },
          )
        }

        const body = JSON.parse(String(init?.body)) as {
          excludeKeys?: string[]
        }
        expect(body.excludeKeys).toEqual(page1Hits.map(searchResultKey))
        return Response.json({
          ok: true,
          query: 'depolarizing',
          terms: ['depolarizing'],
          results: page2Hits,
          total: 3,
          hasMore: false,
          counts: { all: 3, document: 3, whiteboard: 0, folder: 0, chat: 0 },
          tookMs: 1.1,
          indexedCount: 3,
        })
      },
    )
    vi.stubGlobal('fetch', fetchMock)

    const onOpenResult = vi.fn()
    const onOpenFullSearch = vi.fn()
    const source = createDriveSearchCommandSource({
      debounceMs: 0,
      pageSize: 2,
      searchFn: (opts, signal) => fetchDriveSearch(opts, { signal }),
      onOpenResult,
      onOpenFullSearch,
    })

    const notifications: number[] = []
    let notifyResolve: (() => void) | null = null
    const unsub = source.subscribe!(() => {
      notifications.push(notifications.length + 1)
      notifyResolve?.()
    })

    const state1 = await executeCommandSources(
      [source],
      'depolarizing',
      makeCtx(),
      { onUpdate: () => {} },
    )
    expect(state1.items.map((e) => e.item.id)).toEqual([
      'nav:doc:doc-1',
      'nav:doc:doc-2',
      'drive-search:load-more',
      'drive-search:open-full-search',
    ])

    const fullSearchItem = state1.items.find(
      (e) => e.item.id === 'drive-search:open-full-search',
    )
    await fullSearchItem!.item.onSelect()
    expect(onOpenFullSearch).toHaveBeenCalledWith('depolarizing')

    // First load-more triggers 503 error -> keeps page 1 results and offers Retry
    const loadMore1 = state1.items.find(
      (e) => e.item.id === 'drive-search:load-more',
    )
    const waitErrNotify = new Promise<void>((resolve) => {
      notifyResolve = () => {
        if (notifications.length >= 2) resolve()
      }
    })
    await loadMore1!.item.onSelect()
    await waitErrNotify

    const errorState = await executeCommandSources(
      [source],
      'depolarizing',
      makeCtx(),
      {
        onUpdate: () => {},
        immediateSourceIds: new Set([source.id]),
      },
    )
    const retryLoadMore = errorState.items.find(
      (e) => e.item.id === 'drive-search:load-more',
    )
    expect(retryLoadMore?.item.label).toBe('Retry loading more Drive results')
    expect(retryLoadMore?.item.subtitle).toContain('Temporary search timeout')

    // Retry load-more succeeds via POST /api/search with excludeKeys
    const prevCount = notifications.length
    const waitSuccessNotify = new Promise<void>((resolve) => {
      notifyResolve = () => {
        if (notifications.length >= prevCount + 2) resolve()
      }
    })
    await retryLoadMore!.item.onSelect()
    await waitSuccessNotify

    const state2 = await executeCommandSources(
      [source],
      'depolarizing',
      makeCtx(),
      {
        onUpdate: () => {},
        immediateSourceIds: new Set([source.id]),
      },
    )
    expect(state2.items.map((e) => e.item.id)).toEqual([
      'nav:doc:doc-1',
      'nav:doc:doc-2',
      'nav:doc:doc-3',
    ])
    expect(fetchMock).toHaveBeenCalledTimes(3)
    unsub()
  })

  it('surfaces HTTP 500 search failures in CommandQueryState.errors', async () => {
    const source = createDriveSearchCommandSource({
      debounceMs: 0,
      searchFn: async () => {
        throw new DriveSearchError('Search service offline', {
          status: 500,
          code: 'HTTP_ERROR',
        })
      },
      onOpenResult: () => {},
    })

    const state = await executeCommandSources([source], 'surface', makeCtx(), {
      onUpdate: () => {},
    })
    expect(state.items).toEqual([])
    expect(state.errors).toEqual([
      { sourceId: source.id, message: 'Search service offline' },
    ])
  })
})
