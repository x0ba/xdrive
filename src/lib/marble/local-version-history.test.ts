import { describe, expect, it } from 'vitest'

import {
  createLocalNamedVersion,
  getLocalVersionDetail,
  hashLocalVersionSource,
  mintLocalVersionId,
  restoreLocalVersion,
} from './local-version-history'

const BASE_DOC = {
  id: 'doc-local-1',
  slug: 'local-notes',
  title: 'Local Notes',
  category: 'document' as const,
  trashedAt: null as string | null,
}

const SOURCE_V1 =
  '<!doctype html><html><body><h1 data-marble-id="h1">Draft 1</h1><p data-marble-id="p1">Original baseline text.</p></body></html>'
const SOURCE_V2 =
  '<!doctype html><html><body><h1 data-marble-id="h1">Draft 2</h1><p data-marble-id="p1">Edited second revision.</p></body></html>'

describe('local-version-history', () => {
  it('hashes sources deterministically and mints unique version IDs on timestamp collisions', () => {
    expect(hashLocalVersionSource(SOURCE_V1)).toBe(
      hashLocalVersionSource(SOURCE_V1),
    )
    expect(hashLocalVersionSource(SOURCE_V1)).not.toBe(
      hashLocalVersionSource(SOURCE_V2),
    )
    expect(hashLocalVersionSource(SOURCE_V1)).toMatch(/^[0-9a-f]{16}$/)

    const seen = new Set(['v-local-1700000000000', 'v-local-1700000000000-1'])
    expect(mintLocalVersionId(1700000000000, seen)).toBe(
      'v-local-1700000000000-2',
    )
  })

  it('creates named versions newest-first, trims and caps labels, and rejects blank labels', () => {
    expect(() =>
      createLocalNamedVersion({
        doc: BASE_DOC,
        source: SOURCE_V1,
        label: '   ',
      }),
    ).toThrow('Enter a label for this version')

    const longLabel = `  ${'A'.repeat(150)}  `
    const first = createLocalNamedVersion({
      doc: BASE_DOC,
      source: SOURCE_V1,
      label: longLabel,
      author: 'You',
      nowMs: 1_700_000_000_000,
    })

    expect(first.created.kind).toBe('named')
    expect(first.created.trigger).toBe('manual')
    expect(first.created.label).toBe('A'.repeat(120))
    expect(first.created.nodeCount).toBe(2)
    expect(first.created.byteSize).toBe(
      new TextEncoder().encode(SOURCE_V1).byteLength,
    )
    expect(first.next.versions).toHaveLength(1)
    expect(getLocalVersionDetail(first.next, first.created.id)?.source).toBe(
      SOURCE_V1,
    )

    const second = createLocalNamedVersion({
      doc: BASE_DOC,
      source: SOURCE_V2,
      label: 'Second checkpoint',
      author: 'You',
      nowMs: 1_700_000_000_000,
      existing: first.next,
    })

    expect(second.created.id).not.toBe(first.created.id)
    expect(second.next.versions.map((v) => v.id)).toEqual([
      second.created.id,
      first.created.id,
    ])
    expect(getLocalVersionDetail(second.next, first.created.id)?.source).toBe(
      SOURCE_V1,
    )
    expect(getLocalVersionDetail(second.next, second.created.id)?.source).toBe(
      SOURCE_V2,
    )
    expect(getLocalVersionDetail(second.next, 'missing-id')).toBeNull()
  })

  it('restores a saved local snapshot, creates a pre-restore backup, and supports undoing the restore', () => {
    const named = createLocalNamedVersion({
      doc: BASE_DOC,
      source: SOURCE_V1,
      label: 'Before rewrite',
      author: 'You',
      nowMs: 1_700_000_001_000,
    })

    const restored = restoreLocalVersion({
      doc: BASE_DOC,
      currentSource: SOURCE_V2,
      versionId: named.created.id,
      author: 'You',
      nowMs: 1_700_000_002_000,
      existing: named.next,
    })

    expect(restored.restoredSource).toBe(SOURCE_V1)
    expect(restored.restoredVersion.id).toBe(named.created.id)
    expect(restored.preRestoreVersion.kind).toBe('auto')
    expect(restored.preRestoreVersion.trigger).toBe('pre-restore')
    expect(restored.preRestoreVersion.label).toBe(
      'Before restoring "Before rewrite"',
    )
    expect(restored.preRestoreVersion.source).toBe(SOURCE_V2)
    expect(restored.next.versions.map((v) => v.id)).toEqual([
      restored.preRestoreVersion.id,
      named.created.id,
    ])
    expect(
      getLocalVersionDetail(restored.next, restored.preRestoreVersion.id)
        ?.source,
    ).toBe(SOURCE_V2)

    // Restoring the pre-restore snapshot undoes the restore back to SOURCE_V2.
    const undone = restoreLocalVersion({
      doc: BASE_DOC,
      currentSource: SOURCE_V1,
      versionId: restored.preRestoreVersion.id,
      author: 'You',
      nowMs: 1_700_000_003_000,
      existing: restored.next,
    })
    expect(undone.restoredSource).toBe(SOURCE_V2)
    expect(undone.next.versions).toHaveLength(3)

    // Unlabeled version falls back to "Before restore".
    const unlabeledHistory = {
      versions: [
        {
          ...restored.preRestoreVersion,
          id: 'v-unlabeled',
          label: undefined,
        },
      ],
      detailsById: {
        'v-unlabeled': {
          ...restored.preRestoreVersion,
          id: 'v-unlabeled',
          label: undefined,
        },
      },
    }
    const fromUnlabeled = restoreLocalVersion({
      doc: BASE_DOC,
      currentSource: SOURCE_V1,
      versionId: 'v-unlabeled',
      nowMs: 1_700_000_004_000,
      existing: unlabeledHistory,
    })
    expect(fromUnlabeled.preRestoreVersion.label).toBe('Before restore')
  })

  it('rejects restoring trashed documents or missing version IDs', () => {
    const named = createLocalNamedVersion({
      doc: BASE_DOC,
      source: SOURCE_V1,
      label: 'Baseline',
      nowMs: 1_700_000_005_000,
    })

    expect(() =>
      restoreLocalVersion({
        doc: { ...BASE_DOC, trashedAt: '2026-11-28T00:00:00.000Z' },
        currentSource: SOURCE_V2,
        versionId: named.created.id,
        existing: named.next,
      }),
    ).toThrow('Cannot restore version while document is in Trash')

    expect(() =>
      restoreLocalVersion({
        doc: BASE_DOC,
        currentSource: SOURCE_V2,
        versionId: 'v-does-not-exist',
        existing: named.next,
      }),
    ).toThrow('Version "v-does-not-exist" is not available in local history')
  })
})
