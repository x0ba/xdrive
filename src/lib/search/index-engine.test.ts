import { describe, expect, it } from 'vitest'

import {
  DriveSearchIndex,
  buildSnippetAndHighlights,
  findHighlightRanges,
  tokenize,
} from './index-engine'
import type { IndexableItem } from './types'

function makeItem(
  overrides: Partial<IndexableItem> & { id: string },
): IndexableItem {
  const type = overrides.type ?? 'document'
  return {
    key: `${type}:${overrides.id}`,
    type,
    title: overrides.title ?? `Item ${overrides.id}`,
    href: overrides.href ?? `/d/${overrides.id}/item`,
    body: overrides.body ?? '',
    description: overrides.description ?? '',
    location: overrides.location ?? 'My Drive',
    path: overrides.path ?? `${overrides.id}.mrbl`,
    tags: overrides.tags ?? [],
    trashed: overrides.trashed ?? false,
    updatedAt: overrides.updatedAt ?? '2026-11-26T12:00:00.000Z',
    ...overrides,
  }
}

describe('DriveSearchIndex & tokenizer', () => {
  it('normalizes Unicode diacritics, casing, and punctuation', () => {
    expect(tokenize('Schrödinger’s QEC-Threshold v2!')).toEqual([
      'schrodinger',
      's',
      'qec',
      'threshold',
      'v2',
    ])
  })

  it('matches composed (NFC) and decomposed (NFD) accented words identically with intact highlight ranges', () => {
    const decomposed = 'nai\u0308ve'
    const composed = 'na\u00efve'
    expect(tokenize(decomposed)).toEqual(['naive'])
    expect(tokenize(composed)).toEqual(['naive'])

    const index = new DriveSearchIndex()
    index.upsert(
      makeItem({
        id: 'nfd-doc',
        title: `NFD ${decomposed} decoder`,
        body: `Decomposed ${decomposed} threshold benchmark.`,
      }),
    )
    index.upsert(
      makeItem({
        id: 'nfc-doc',
        title: `NFC ${composed} decoder`,
        body: `Composed ${composed} threshold benchmark.`,
      }),
    )

    expect(index.search({ query: composed }).total).toBe(2)
    expect(index.search({ query: decomposed }).total).toBe(2)
    expect(index.search({ query: 'naive' }).total).toBe(2)

    const sample = `Use ${decomposed} matching`
    expect(
      findHighlightRanges(sample, ['naive']).map((r) =>
        sample.slice(r.start, r.end),
      ),
    ).toEqual([decomposed])
    expect(
      findHighlightRanges(sample, ['nai']).map((r) =>
        sample.slice(r.start, r.end),
      ),
    ).toEqual(['nai\u0308'])
    expect(
      findHighlightRanges(sample, ['naiv']).map((r) =>
        sample.slice(r.start, r.end),
      ),
    ).toEqual(['nai\u0308v'])
  })

  it('ranks title matches above body matches and exact matches above prefix matches', () => {
    const index = new DriveSearchIndex()
    index.upsert(
      makeItem({
        id: 'body-match',
        title: 'Lab Log',
        body: 'Ran a quick simulation for quantum error mitigation.',
      }),
    )
    index.upsert(
      makeItem({
        id: 'prefix-title',
        title: 'Quantization Notes',
        body: 'Model compression experiments.',
      }),
    )
    index.upsert(
      makeItem({
        id: 'exact-title',
        title: 'Quantum Memory',
        body: 'Distance seven surface code.',
      }),
    )

    const res = index.search({ query: 'quant' })
    expect(res.results.map((r) => r.id)).toEqual([
      'prefix-title',
      'exact-title',
      'body-match',
    ])

    const exact = index.search({ query: 'quantum' })
    expect(exact.results.map((r) => r.id)).toEqual([
      'exact-title',
      'body-match',
    ])
    expect(exact.results[0].matchedFields).toContain('title')
    expect(exact.results[1].matchedFields).toContain('body')
  })

  it('enforces multi-term AND matching across fields', () => {
    const index = new DriveSearchIndex()
    index.upsert(
      makeItem({
        id: 'both',
        title: 'Surface Code Notes',
        body: 'PyMatching decoder benchmark results.',
      }),
    )
    index.upsert(
      makeItem({
        id: 'only-one',
        title: 'Surface Roughness',
        body: 'Material calibration.',
      }),
    )

    const res = index.search({ query: 'surface pymatching' })
    expect(res.total).toBe(1)
    expect(res.results[0].id).toBe('both')
  })

  it('computes per-type counts before type filtering and filters cleanly', () => {
    const index = new DriveSearchIndex()
    index.upsert(
      makeItem({
        id: 'doc-1',
        type: 'document',
        title: 'Surface Architecture',
      }),
    )
    index.upsert(
      makeItem({
        id: 'wb-1',
        type: 'whiteboard',
        title: 'Topology Diagram',
        body: 'Surface lattice sketch',
      }),
    )
    index.upsert(
      makeItem({
        id: 'fld-1',
        type: 'folder',
        title: 'Surface Codes',
        href: '/f/fld-1/surface-codes',
      }),
    )
    index.upsert(
      makeItem({
        id: 'chat-1',
        type: 'chat',
        title: 'QEC Chat',
        href: '/chat/chat-1',
        body: 'Check the surface code threshold.',
        messageCount: 3,
      }),
    )

    const filtered = index.search({ query: 'surface', types: ['whiteboard'] })
    expect(filtered.counts).toEqual({
      all: 4,
      document: 1,
      whiteboard: 1,
      folder: 1,
      chat: 1,
    })
    expect(filtered.total).toBe(1)
    expect(filtered.results[0].id).toBe('wb-1')

    const chatOnly = index.search({ query: 'surface', types: ['chat'] })
    expect(chatOnly.results[0].matchedFields).toEqual(['messages'])
  })

  it('excludes trashed items unless includeTrash is true', () => {
    const index = new DriveSearchIndex()
    index.upsert(
      makeItem({
        id: 'active-1',
        title: 'Active Ablation',
        trashed: false,
      }),
    )
    index.upsert(
      makeItem({
        id: 'trashed-1',
        title: 'Trashed Ablation',
        trashed: true,
        trashedAt: '2026-11-27T00:00:00.000Z',
      }),
    )

    const defaultRes = index.search({ query: 'ablation' })
    expect(defaultRes.results.map((r) => r.id)).toEqual(['active-1'])
    expect(defaultRes.counts.all).toBe(1)

    const withTrash = index.search({ query: 'ablation', includeTrash: true })
    expect(withTrash.results.map((r) => r.id)).toEqual([
      'active-1',
      'trashed-1',
    ])
    expect(withTrash.counts.all).toBe(2)
  })

  it('removes stale terms on incremental upsert and remove', () => {
    const index = new DriveSearchIndex()
    index.upsert(
      makeItem({
        id: 'doc-1',
        title: 'Alpha Protocol',
        body: 'Original alpha token.',
      }),
    )
    expect(index.search({ query: 'alpha' }).total).toBe(1)

    index.upsert(
      makeItem({
        id: 'doc-1',
        title: 'Beta Protocol',
        body: 'Replaced beta token.',
      }),
    )
    expect(index.search({ query: 'alpha' }).total).toBe(0)
    expect(index.search({ query: 'beta' }).total).toBe(1)

    expect(index.remove('document:doc-1')).toBe(true)
    expect(index.search({ query: 'beta' }).total).toBe(0)
    expect(index.size).toBe(0)
  })

  it('produces exact UTF-16 highlight ranges and multi-term snippet windows', () => {
    const text = 'Schrödinger equation and quantum decoder'
    const ranges = findHighlightRanges(text, ['schrodinger', 'quant'])
    expect(ranges.map((r) => text.slice(r.start, r.end))).toEqual([
      'Schrödinger',
      'quant',
    ])

    const longBody = [
      'Introductory notes covering general lab hygiene and weekly setup.',
      'Another long paragraph about calibration baselines and cooling cycles in cryostat two.',
      'Finally, the rotated surface code achieves sub-threshold error suppression using sparse blossom matching.',
      'Trailing remarks about hardware scheduling.',
    ].join(' ')

    const { snippet, snippetMatches } = buildSnippetAndHighlights(
      {
        type: 'document',
        body: longBody,
        description: '',
        location: 'My Drive',
      },
      ['surface', 'blossom'],
      130,
    )

    expect(snippet.startsWith('…')).toBe(true)
    expect(
      snippetMatches.map((m) => snippet.slice(m.start, m.end).toLowerCase()),
    ).toEqual(['surface', 'blossom'])
  })

  it('keeps pagination stable across rank drops, rank rises, insertions, and deletions via excludeKeys', () => {
    const index = new DriveSearchIndex()
    for (let i = 1; i <= 10; i += 1) {
      const num = String(i).padStart(2, '0')
      const updatedAt = new Date(
        Date.UTC(2026, 10, 28, 12, 0, 20 - i),
      ).toISOString()
      index.upsert(
        makeItem({
          id: `doc-${num}`,
          title: i === 1 ? 'Lattice' : `Quantum Note ${num}`,
          body: `lattice telemetry sample ${num}`,
          updatedAt,
        }),
      )
    }

    // Page 1 of 5 -> doc-01 (exact title bonus) + doc-02..doc-05
    const page1 = index.search({ query: 'lattice', limit: 5, offset: 0 })
    expect(page1.total).toBe(10)
    expect(page1.hasMore).toBe(true)
    const seen = page1.results.map((r) => `${r.type}:${r.id}`)
    expect(page1.results.map((r) => r.id)).toEqual([
      'doc-01',
      'doc-02',
      'doc-03',
      'doc-04',
      'doc-05',
    ])

    // Greptile P2 case: demote rank-#1 doc-01 to last rank AND promote unseen doc-09 to rank #1.
    index.upsert(
      makeItem({
        id: 'doc-01',
        title: 'Quantum Note 01',
        body: 'lattice',
        updatedAt: '2026-11-01T00:00:00.000Z',
      }),
    )
    index.upsert(
      makeItem({
        id: 'doc-09',
        title: 'Lattice',
        body: 'lattice telemetry sample 09',
        updatedAt: '2026-11-29T00:00:00.000Z',
      }),
    )

    const page2 = index.search({
      query: 'lattice',
      limit: 5,
      offset: 0,
      excludeKeys: seen,
    })
    expect(page2.total).toBe(10)
    expect(page2.hasMore).toBe(false)
    expect(page2.results.map((r) => r.id)).toEqual([
      'doc-09',
      'doc-06',
      'doc-07',
      'doc-08',
      'doc-10',
    ])

    const allIds = [...page1.results, ...page2.results].map((r) => r.id)
    expect(new Set(allIds).size).toBe(10)
    expect(allIds).not.toContain(undefined)
  })

  it('tracks hasMore accurately across 3+ pages with concurrent additions and deletions', () => {
    const index = new DriveSearchIndex()
    for (let i = 1; i <= 9; i += 1) {
      const num = String(i).padStart(2, '0')
      index.upsert(
        makeItem({
          id: `doc-${num}`,
          title: `Note ${num}`,
          body: 'stabilizer threshold data',
          updatedAt: new Date(
            Date.UTC(2026, 10, 28, 12, 0, 30 - i),
          ).toISOString(),
        }),
      )
    }

    const p1 = index.search({ query: 'stabilizer', limit: 3 })
    expect(p1.hasMore).toBe(true)
    const seenKeys = p1.results.map((r) => `${r.type}:${r.id}`)

    // Delete 2 already-seen docs (total shrinks to 7) and insert 1 brand-new unseen doc (total becomes 8, unseen becomes 7).
    index.remove('document:doc-01')
    index.remove('document:doc-02')
    index.upsert(
      makeItem({
        id: 'doc-10',
        title: 'Stabilizer',
        body: 'stabilizer threshold data',
        updatedAt: '2026-11-29T01:00:00.000Z',
      }),
    )

    const p2 = index.search({
      query: 'stabilizer',
      limit: 3,
      excludeKeys: seenKeys,
    })
    expect(p2.total).toBe(8)
    expect(p2.hasMore).toBe(true)
    expect(p2.results[0].id).toBe('doc-10')
    seenKeys.push(...p2.results.map((r) => `${r.type}:${r.id}`))

    // Even when displayed count (6 + 3 = 9) > current total (8) due to deleted page-1 items,
    // remaining unseen items still come through without getting stuck.
    const p3 = index.search({
      query: 'stabilizer',
      limit: 3,
      excludeKeys: seenKeys,
    })
    expect(p3.hasMore).toBe(true)
    expect(p3.results).toHaveLength(3)
    seenKeys.push(...p3.results.map((r) => `${r.type}:${r.id}`))

    const p4 = index.search({
      query: 'stabilizer',
      limit: 3,
      excludeKeys: seenKeys,
    })
    expect(p4.hasMore).toBe(false)
    expect(p4.results).toHaveLength(1)

    const collectedIds = [
      ...p1.results,
      ...p2.results,
      ...p3.results,
      ...p4.results,
    ].map((r) => r.id)
    expect(new Set(collectedIds).size).toBe(10)
  })

  it('uses entry key as a deterministic final tie-breaker', () => {
    const index = new DriveSearchIndex()
    const ts = '2026-11-28T12:00:00.000Z'
    index.upsert(
      makeItem({
        id: 'zeta',
        title: 'Identical Title',
        body: 'tiebreaker',
        updatedAt: ts,
      }),
    )
    index.upsert(
      makeItem({
        id: 'alpha',
        title: 'Identical Title',
        body: 'tiebreaker',
        updatedAt: ts,
      }),
    )

    const res = index.search({ query: 'tiebreaker' })
    expect(res.results.map((r) => r.id)).toEqual(['alpha', 'zeta'])
  })
})
