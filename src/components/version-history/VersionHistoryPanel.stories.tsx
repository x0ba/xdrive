import { useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/tanstack-react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import {
  createLocalNamedVersion,
  getLocalVersionDetail,
  restoreLocalVersion,
} from '#/lib/marble/local-version-history'
import type { LocalDocVersionHistory } from '#/lib/marble/local-version-history'
import type {
  DocumentVersionDetail,
  DocumentVersionSummary,
} from '#/lib/marble/version-history-types'
import { VersionHistoryPanel } from './VersionHistoryPanel'

const NOW_MS = Date.parse('2026-11-28T11:00:00.000Z')

const SRC_V1 = `<!doctype html>
<html lang="en" data-marble="1">
<head><meta charset="utf-8"><title>Lab Notes</title></head>
<body>
  <script type="application/json" data-marble-notes-state="1">${JSON.stringify({
    notebookTitle: 'Lab Notes',
    activeNoteId: 'note-1',
    notes: [
      {
        id: 'note-1',
        title: 'Ablation Sweep',
        folder: 'Lab',
        body: 'Seed list: 4\nDecoder: MWPM v1\nStatus: Baseline run',
      },
    ],
  })}</script>
</body>
</html>`

const SRC_V2 = `<!doctype html>
<html lang="en" data-marble="1">
<head><meta charset="utf-8"><title>Lab Notes</title></head>
<body>
  <script type="application/json" data-marble-notes-state="1">${JSON.stringify({
    notebookTitle: 'Lab Notes',
    activeNoteId: 'note-1',
    notes: [
      {
        id: 'note-1',
        title: 'Ablation Sweep',
        folder: 'Lab',
        body: 'Seed list: 8\nDecoder: MWPM v1\nStatus: Expanded sweep',
      },
    ],
  })}</script>
</body>
</html>`

const SRC_CURRENT = `<!doctype html>
<html lang="en" data-marble="1">
<head><meta charset="utf-8"><title>Lab Notes</title></head>
<body>
  <script type="application/json" data-marble-notes-state="1">${JSON.stringify({
    notebookTitle: 'Lab Notes',
    activeNoteId: 'note-1',
    notes: [
      {
        id: 'note-1',
        title: 'Ablation Sweep',
        folder: 'Lab',
        body: 'Seed list: 8\nDecoder: Sparse Blossom v2\nStatus: Ready for paper',
      },
    ],
  })}</script>
</body>
</html>`

const VERSIONS: DocumentVersionSummary[] = [
  {
    id: 'v-3',
    docId: 'doc-lab-notes',
    slug: 'lab-notes',
    title: 'Lab Notes',
    category: 'notebook',
    kind: 'auto',
    trigger: 'pre-restore',
    label: 'Before restoring "Initial baseline"',
    createdAt: '2026-11-28T10:45:00.000Z',
    contentHash: 'h3',
    byteSize: SRC_V2.length,
    nodeCount: 3,
    author: 'You',
  },
  {
    id: 'v-2',
    docId: 'doc-lab-notes',
    slug: 'lab-notes',
    title: 'Lab Notes',
    category: 'notebook',
    kind: 'named',
    trigger: 'manual',
    label: 'Expanded seed list',
    createdAt: '2026-11-28T09:50:00.000Z',
    contentHash: 'h2',
    byteSize: SRC_V2.length,
    nodeCount: 3,
    author: 'You',
  },
  {
    id: 'v-1',
    docId: 'doc-lab-notes',
    slug: 'lab-notes',
    title: 'Lab Notes',
    category: 'notebook',
    kind: 'auto',
    trigger: 'autosave',
    createdAt: '2026-11-28T08:15:00.000Z',
    contentHash: 'h1',
    byteSize: SRC_V1.length,
    nodeCount: 3,
    author: 'You',
  },
]

const LOADED: Record<string, DocumentVersionDetail> = {
  'v-3': { ...VERSIONS[0], source: SRC_V2 },
  'v-2': { ...VERSIONS[1], source: SRC_V2 },
  'v-1': { ...VERSIONS[2], source: SRC_V1 },
}

/**
 * Full split-pane version history panel with timeline filtering, diff preview, named snapshot creation, and restore flow.
 *
 * @summary Per-document version history panel
 */
const meta = {
  title: 'xDrive Version History/Version History Panel',
  component: VersionHistoryPanel,
  parameters: {
    layout: 'fullscreen',
  },
  tags: ['autodocs'],
  decorators: [
    (Story) => (
      <div className="h-[620px] w-full bg-[var(--xd-canvas)]">
        <Story />
      </div>
    ),
  ],
  args: {
    docId: 'doc-lab-notes',
    fileName: 'lab-notes.mrbl',
    title: 'Lab Notes',
    currentSource: SRC_CURRENT,
    versions: VERSIONS,
    initialSelectedVersionId: 'v-1',
    initialLoadedVersions: LOADED,
    nowMs: NOW_MS,
    onClose: fn(),
  },
} satisfies Meta<typeof VersionHistoryPanel>

export default meta
type Story = StoryObj<typeof meta>

/**
 * Populated timeline showing auto, named, and pre-restore entries plus filtering and naming workflow.
 *
 * @summary Timeline with mixed versions
 */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('All (3)')
    await canvas.findByText('Named (1)')

    // Switch to Named filter
    await userEvent.click(canvas.getByRole('button', { name: 'Named (1)' }))
    await canvas.findByText('Expanded seed list')

    // Switch back to All and create a new named version locally
    await userEvent.click(canvas.getByRole('button', { name: 'All (3)' }))
    await userEvent.click(
      canvas.getByRole('button', { name: 'Name current version' }),
    )
    const input = canvas.getByLabelText('Version label')
    await userEvent.type(input, 'Pre-submission freeze')
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }))

    await canvas.findByText('All (4)')
    await canvas.findByText('Named (2)')
    const namedMatches = await canvas.findAllByText('Pre-submission freeze')
    expect(namedMatches.length).toBeGreaterThanOrEqual(1)
  },
}

/**
 * Clicking Restore opens the confirmation dialog and delegates to onRestoreVersion.
 *
 * @summary Restore flow confirmation
 */
export const RestoreFlow: Story = {
  args: {
    onRestoreVersion: fn(async () => {}),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      canvas.getByRole('button', { name: 'Restore this version' }),
    )
    await canvas.findByRole('dialog', { name: 'Restore this version?' })
    await userEvent.click(
      canvas.getByRole('button', { name: 'Restore version' }),
    )
    expect(args.onRestoreVersion).toHaveBeenCalledTimes(1)
  },
}

/**
 * Empty state before any auto or named snapshot has been captured.
 *
 * @summary Empty history state
 */
export const Empty: Story = {
  args: {
    versions: [],
    initialSelectedVersionId: null,
    initialLoadedVersions: {},
  },
}

const CACHED_SOURCE = `<!doctype html><html><body><p data-marble-id="p1">Cached preview sentence about distance seven.</p></body></html>`
const CURRENT_SOURCE = `<!doctype html><html><body><p data-marble-id="p1">Current document sentence.</p></body></html>`

const CACHED_SWITCH_VERSIONS: DocumentVersionSummary[] = [
  {
    id: 'v-fail',
    docId: 'doc-lab-notes',
    slug: 'lab-notes',
    title: 'Lab Notes',
    category: 'document',
    kind: 'auto',
    trigger: 'autosave',
    label: 'Broken snapshot',
    createdAt: '2026-11-28T10:40:00.000Z',
    contentHash: 'h-fail',
    byteSize: 120,
    nodeCount: 1,
  },
  {
    id: 'v-cached',
    docId: 'doc-lab-notes',
    slug: 'lab-notes',
    title: 'Lab Notes',
    category: 'document',
    kind: 'named',
    trigger: 'manual',
    label: 'Cached checkpoint',
    createdAt: '2026-11-28T09:00:00.000Z',
    contentHash: 'h-cached',
    byteSize: CACHED_SOURCE.length,
    nodeCount: 1,
  },
]

/**
 * After a snapshot request fails, selecting an already cached version clears the error and shows the comparison.
 *
 * @summary Cached selection clears a stale load error
 */
export const ClearsErrorOnCachedSwitch: Story = {
  args: {
    currentSource: CURRENT_SOURCE,
    versions: CACHED_SWITCH_VERSIONS,
    initialSelectedVersionId: 'v-fail',
    initialLoadedVersions: {
      'v-cached': { ...CACHED_SWITCH_VERSIONS[1], source: CACHED_SOURCE },
    },
    onLoadVersion: async () => {
      throw new Error('Snapshot request failed')
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const alert = await canvas.findByRole('alert')
    expect(alert.textContent).toContain('Snapshot request failed')
    await userEvent.click(
      canvas.getByRole('button', { name: /Cached checkpoint/ }),
    )
    expect(canvas.queryByRole('alert')).toBeNull()
    expect(
      canvas.getByRole('tablist', { name: 'Version comparison view' }),
    ).toBeVisible()
  },
}

function LocalReopenAndRestoreHarness() {
  const [open, setOpen] = useState(true)
  const [source, setSource] = useState(SRC_V1)
  const [history, setHistory] = useState<LocalDocVersionHistory>({
    versions: [],
    detailsById: {},
  })
  const historyRef = useRef(history)
  historyRef.current = history

  const doc = {
    id: 'doc-lab-notes',
    slug: 'lab-notes',
    title: 'Lab Notes',
    category: 'notebook' as const,
    trashedAt: null,
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--xd-border)] bg-[var(--xd-rail)] px-3 py-2">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="rounded border border-[var(--xd-border)] bg-[var(--xd-canvas)] px-2.5 py-1 text-[12px]"
        >
          {open ? 'Hide history' : 'Show history'}
        </button>
        <button
          type="button"
          onClick={() => setSource(SRC_CURRENT)}
          className="rounded border border-[var(--xd-border)] bg-[var(--xd-canvas)] px-2.5 py-1 text-[12px]"
        >
          Apply local edit
        </button>
        <span data-testid="local-source-state" className="text-[11px]">
          {source.includes('Sparse Blossom v2') ? 'edited' : 'baseline'}
        </span>
      </div>

      {open && (
        <VersionHistoryPanel
          key={doc.id}
          docId={doc.id}
          fileName="lab-notes.mrbl"
          title={doc.title}
          currentSource={source}
          versions={history.versions}
          initialLoadedVersions={history.detailsById}
          onLoadVersion={async (_docId, versionId) => {
            const detail = getLocalVersionDetail(historyRef.current, versionId)
            if (!detail) {
              throw new Error('Snapshot missing from local history')
            }
            return detail
          }}
          onCreateNamedVersion={async (label) => {
            const result = createLocalNamedVersion({
              doc,
              source,
              label,
              author: 'You',
              existing: historyRef.current,
            })
            historyRef.current = result.next
            setHistory(result.next)
            return result.next.versions
          }}
          onRestoreVersion={async (version) => {
            const restored = restoreLocalVersion({
              doc,
              currentSource: source,
              versionId: version.id,
              author: 'You',
              existing: historyRef.current,
            })
            historyRef.current = restored.next
            setHistory(restored.next)
            setSource(restored.restoredSource)
            setOpen(false)
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

/**
 * Local mode preserves named snapshot details across panel close/reopen and restores content with a pre-restore backup.
 *
 * @summary Local reopen and restore workflow
 */
export const LocalReopenAndRestore: Story = {
  render: () => <LocalReopenAndRestoreHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)

    await userEvent.click(
      canvas.getAllByRole('button', { name: 'Name current version' })[0],
    )
    await userEvent.type(canvas.getByLabelText('Version label'), 'Checkpoint 1')
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }))

    await canvas.findByText(
      'This snapshot matches the current document byte-for-byte.',
    )
    expect(
      canvas.queryByText(
        /Select a version from the timeline to compare it with the current document/i,
      ),
    ).toBeNull()

    await userEvent.click(canvas.getByRole('button', { name: 'Hide history' }))
    await userEvent.click(
      canvas.getByRole('button', { name: 'Apply local edit' }),
    )
    expect(canvas.getByTestId('local-source-state')).toHaveTextContent('edited')

    await userEvent.click(canvas.getByRole('button', { name: 'Show history' }))
    const checkpointMatches = await canvas.findAllByText('Checkpoint 1')
    expect(checkpointMatches.length).toBeGreaterThanOrEqual(1)
    expect(
      canvas.queryByText(
        /Select a version from the timeline to compare it with the current document/i,
      ),
    ).toBeNull()
    await expect(
      canvas.getByRole('tablist', { name: 'Version comparison view' }),
    ).toBeVisible()

    await userEvent.click(
      canvas.getByRole('button', { name: 'Restore this version' }),
    )
    await canvas.findByRole('dialog', { name: 'Restore this version?' })
    await userEvent.click(
      canvas.getByRole('button', { name: 'Restore version' }),
    )

    await waitFor(() => {
      expect(canvas.getByTestId('local-source-state')).toHaveTextContent(
        'baseline',
      )
    })

    await userEvent.click(canvas.getByRole('button', { name: 'Show history' }))
    const preRestoreMatches = await canvas.findAllByText(
      'Before restoring "Checkpoint 1"',
    )
    expect(preRestoreMatches.length).toBeGreaterThanOrEqual(1)
    expect(
      canvas.queryByText(
        /Select a version from the timeline to compare it with the current document/i,
      ),
    ).toBeNull()
  },
}
