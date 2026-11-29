import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchDriveSearch } from './client'

const EMPTY_COUNTS = {
  all: 0,
  document: 0,
  whiteboard: 0,
  folder: 0,
  chat: 0,
}

describe('fetchDriveSearch', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses GET /api/search when excludeKeys is absent or empty and preserves hasMore', async () => {
    const fetchMock = vi.fn(async () => {
      return Response.json({
        ok: true,
        query: 'lattice',
        terms: ['lattice'],
        results: [],
        total: 0,
        hasMore: false,
        counts: EMPTY_COUNTS,
        tookMs: 1.2,
        indexedCount: 10,
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await fetchDriveSearch({
      query: 'lattice',
      types: ['document'],
      includeTrash: true,
      limit: 25,
      excludeKeys: [],
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toContain('/api/search?')
    expect(url).toContain('q=lattice')
    expect(url).toContain('types=document')
    expect(url).toContain('includeTrash=1')
    expect(url).toContain('limit=25')
    expect(init.method).toBe('GET')
    expect(result.hasMore).toBe(false)
  })

  it('uses POST /api/search with JSON body when excludeKeys is non-empty', async () => {
    const fetchMock = vi.fn(async () => {
      return Response.json({
        ok: true,
        query: 'lattice',
        terms: ['lattice'],
        results: [],
        total: 55,
        hasMore: true,
        counts: { ...EMPTY_COUNTS, all: 55, document: 55 },
        tookMs: 2.1,
        indexedCount: 55,
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await fetchDriveSearch({
      query: 'lattice',
      types: ['document', 'whiteboard'],
      includeTrash: false,
      limit: 50,
      offset: 0,
      excludeKeys: ['document:doc-1', 'whiteboard:wb-2'],
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe('/api/search')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      query: 'lattice',
      types: ['document', 'whiteboard'],
      limit: 50,
      offset: 0,
      excludeKeys: ['document:doc-1', 'whiteboard:wb-2'],
    })
    expect(result.hasMore).toBe(true)
  })
})
