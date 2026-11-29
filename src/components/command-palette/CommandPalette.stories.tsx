import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Meta, StoryObj } from '@storybook/tanstack-react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { FileSearch } from 'lucide-react'
import type { DriveChatThread } from '#/lib/ai/drive-chat-types'
import { INITIAL_AI_SUBSCRIPTIONS } from '#/lib/marble/subscriptions-seed'
import {
  INITIAL_WORKSPACE_DOCS,
  PREDEFINED_MARBLE_TEMPLATES,
} from '#/lib/marble/templates'
import {
  DriveSearchError,
  buildClientSearchIndex,
  searchResultKey,
} from '#/lib/search'
import type {
  SearchDriveOptions,
  SearchDriveResponse,
  SearchResultItem,
} from '#/lib/search'
import type { DriveFolder, MarbleDocumentFile } from '#/lib/types'
import { XDriveWorkspace } from '#/components/workspace/XDriveWorkspace'
import { CommandPalette } from './CommandPalette'
import { createDriveSearchCommandSource } from './drive-search-source'
import { CommandSourceRegistry } from './registry'
import { createBuiltinCommandSources, createNavigationSource } from './sources'
import type { CommandContext, CommandItem, CommandSource } from './types'

const DEMO_FOLDERS: DriveFolder[] = [
  {
    id: 'folder-papers',
    name: 'Papers',
    parentId: null,
    color: 'default',
    createdAt: '2026-11-01T09:00:00.000Z',
    updatedAt: '2026-11-21T10:00:00.000Z',
  },
  {
    id: 'folder-surface-codes',
    name: 'Surface Codes',
    parentId: 'folder-papers',
    color: 'accent',
    createdAt: '2026-11-04T09:00:00.000Z',
    updatedAt: '2026-11-22T15:00:00.000Z',
  },
  {
    id: 'folder-lab',
    name: 'Lab',
    parentId: null,
    color: 'commit',
    createdAt: '2026-11-02T09:00:00.000Z',
    updatedAt: '2026-11-20T11:30:00.000Z',
  },
]

const DEMO_THREADS: DriveChatThread[] = [
  {
    id: 'chat-decoder-ablation',
    title: 'Compare decoder thresholds',
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-23T09:15:00.000Z',
    modelId: 'antigravity/default',
    reasoningEffort: 'high',
    mode: 'review',
    pinned: true,
    messages: [
      {
        id: 'm1',
        role: 'user',
        content: 'Summarize distance 7 logical error results.',
        createdAt: '2026-11-23T09:15:00.000Z',
      },
    ],
  },
  {
    id: 'chat-slides-prep',
    title: 'Group meeting slides outline',
    createdAt: '2026-11-19T14:00:00.000Z',
    updatedAt: '2026-11-22T16:40:00.000Z',
    modelId: 'antigravity/default',
    reasoningEffort: 'medium',
    mode: 'ask',
    messages: [
      {
        id: 'm2',
        role: 'user',
        content: 'Draft speaker notes for slide 2.',
        createdAt: '2026-11-22T16:40:00.000Z',
      },
    ],
  },
]

const DEMO_CONTEXT: Omit<CommandContext, 'signal'> = {
  pathname: '/drive',
  activeNav: 'drive',
  currentFolderId: null,
  activeDoc: null,
  theme: 'dark',
}

const LIGHT_TOKEN_VARS: CSSProperties = {
  colorScheme: 'light',
  ['--xd-canvas' as string]: '#ffffff',
  ['--xd-rail' as string]: '#f7f8fa',
  ['--xd-elevated' as string]: '#f1f3f7',
  ['--xd-surface-hover' as string]: '#eaeef4',
  ['--xd-surface-active' as string]: '#e2e7f0',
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
}

function makeDemoSources(
  callbacks: {
    onOpenDocument?: (docId: string) => void
    onOpenChatThread?: (threadId: string) => void
    onOpenFolder?: (folderId: string | null) => void
    onToggleTheme?: () => void
    onStartAiPrompt?: (prompt?: string) => void
    onCreateWhiteboard?: () => void
  } = {},
): CommandSource[] {
  return createBuiltinCommandSources({
    docs: INITIAL_WORKSPACE_DOCS,
    trashedDocs: [],
    folders: DEMO_FOLDERS,
    templates: PREDEFINED_MARBLE_TEMPLATES,
    chatThreads: DEMO_THREADS,
    subscriptions: INITIAL_AI_SUBSCRIPTIONS,
    trashRetentionDays: 30,
    theme: 'dark',
    activeDoc: null,
    isDocTemplate: (doc) => doc.isTemplate,
    aiSidebarOpen: false,
    onOpenDocument: callbacks.onOpenDocument ?? (() => {}),
    onOpenFolder: callbacks.onOpenFolder ?? (() => {}),
    onOpenChatThread: callbacks.onOpenChatThread ?? (() => {}),
    onOpenNav: () => {},
    onOpenRecent: () => {},
    onOpenSettingsProvider: () => {},
    onCreateBlankDocument: () => {},
    onCreateFromTemplate: () => {},
    onOpenNewTemplateModal: () => {},
    onOpenNewAiAgentModal: () => {},
    onCreateFolder: () => {},
    onCreateWhiteboard: callbacks.onCreateWhiteboard ?? (() => {}),
    onStartAiPrompt: callbacks.onStartAiPrompt ?? (() => {}),
    onToggleTheme: callbacks.onToggleTheme ?? (() => {}),
    onToggleAiSidebar: () => {},
  })
}

function PaletteStoryFrame({
  defaultOpen = true,
  initialQuery = '',
  sources,
  registry,
  lightTheme = false,
  onSelectLog,
}: {
  defaultOpen?: boolean
  initialQuery?: string
  sources?: CommandSource[]
  registry?: CommandSourceRegistry
  lightTheme?: boolean
  onSelectLog?: (message: string) => void
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [lastAction, setLastAction] = useState<string>('None yet')
  const [portalEl, setPortalEl] = useState<HTMLDivElement | null>(null)

  const resolvedSources = useMemo(
    () =>
      sources ??
      makeDemoSources({
        onOpenDocument: (docId) => {
          const msg = `Opened document ${docId}`
          setLastAction(msg)
          onSelectLog?.(msg)
        },
        onOpenChatThread: (threadId) => {
          const msg = `Opened chat ${threadId}`
          setLastAction(msg)
          onSelectLog?.(msg)
        },
        onOpenFolder: (folderId) => {
          const msg = `Opened folder ${folderId ?? 'root'}`
          setLastAction(msg)
          onSelectLog?.(msg)
        },
        onToggleTheme: () => {
          const msg = 'Toggled theme'
          setLastAction(msg)
          onSelectLog?.(msg)
        },
        onStartAiPrompt: (prompt) => {
          const msg = `Started AI prompt: ${prompt ?? ''}`
          setLastAction(msg)
          onSelectLog?.(msg)
        },
        onCreateWhiteboard: () => {
          const msg = 'Created new whiteboard'
          setLastAction(msg)
          onSelectLog?.(msg)
        },
      }),
    [sources, onSelectLog],
  )

  return (
    <div
      ref={setPortalEl}
      className={lightTheme ? 'min-h-[560px] p-6' : 'dark min-h-[560px] p-6'}
      style={
        lightTheme
          ? {
              ...LIGHT_TOKEN_VARS,
              backgroundColor: 'var(--xd-canvas)',
              color: 'var(--xd-ink)',
            }
          : {
              backgroundColor: 'var(--xd-canvas)',
              color: 'var(--xd-ink)',
            }
      }
    >
      <div className="mx-auto flex max-w-2xl items-center justify-between rounded-lg border border-[var(--xd-border)] bg-[var(--xd-rail)] px-4 py-3">
        <div>
          <p className="text-[13px] font-medium text-[var(--xd-ink)]">
            xDrive Command Palette Demo
          </p>
          <p className="mt-0.5 text-[11.5px] text-[var(--xd-ink-muted)]">
            Last selected: <span className="xd-mono">{lastAction}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-8 items-center gap-2 rounded-md border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-3 text-[12px] font-medium text-[var(--xd-ink)] transition-colors hover:bg-[var(--xd-surface-hover)]"
        >
          <span>Open palette</span>
          <kbd className="xd-mono text-[10.5px] text-[var(--xd-ink-muted)]">
            ⌘K
          </kbd>
        </button>
      </div>

      <CommandPalette
        open={open}
        onOpenChange={setOpen}
        sources={resolvedSources}
        registry={registry}
        context={{
          ...DEMO_CONTEXT,
          theme: lightTheme ? 'light' : 'dark',
        }}
        initialQuery={initialQuery}
        portalContainer={portalEl}
      />
    </div>
  )
}

/**
 * Accessible Cmd/Ctrl-K command palette with fuzzy matching, section grouping,
 * and extensible `CommandSource` registry support.
 *
 * @summary Command palette dialog states and keyboard interactions
 */
const meta = {
  title: 'xDrive Command Palette/CommandPalette',
  component: CommandPalette,
  parameters: {
    layout: 'fullscreen',
  },
  tags: ['autodocs'],
} satisfies Meta<typeof CommandPalette>

export default meta
type Story = StoryObj<typeof meta>

/**
 * Default empty-query state showing Recent, Navigate, Create, and Actions sections.
 *
 * @summary Empty query grouped palette view
 */
export const Empty: Story = {
  args: {
    open: true,
    onOpenChange: () => {},
    sources: [],
    context: DEMO_CONTEXT,
  },
  render: () => <PaletteStoryFrame defaultOpen initialQuery="" />,
  play: async () => {
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', { name: 'Command palette' })
    const scope = within(dialog)
    await expect(scope.getByRole('group', { name: 'Recent' })).toBeVisible()
    await expect(scope.getByRole('group', { name: 'Navigate' })).toBeVisible()
    await expect(scope.getByRole('group', { name: 'Create' })).toBeVisible()
    await expect(scope.getByRole('group', { name: 'Actions' })).toBeVisible()
  },
}

/**
 * Fuzzy search results state highlighting matching substrings and surfacing
 * the prefilled AI prompt fallback action.
 *
 * @summary Fuzzy matched results with highlighted spans
 */
export const WithResults: Story = {
  args: { ...Empty.args },
  render: () => <PaletteStoryFrame defaultOpen initialQuery="surface" />,
  play: async () => {
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', { name: 'Command palette' })
    const scope = within(dialog)
    await expect(
      await scope.findByRole('option', {
        name: /Surface Codes/i,
      }),
    ).toBeVisible()
    await expect(
      scope.getByRole('option', {
        name: /Threshold of the Rotated Surface Code/i,
      }),
    ).toBeVisible()
    await expect(
      scope.getByRole('option', { name: /Ask AI: "surface"/i }),
    ).toBeVisible()
  },
}

/**
 * Explicit zero-results empty state when no source returns a match (e.g. when
 * catch-all AI prompt fallback is omitted by a custom source set).
 *
 * @summary Zero-match empty state
 */
export const NoResults: Story = {
  args: { ...Empty.args },
  render: () => {
    const navOnly = createNavigationSource({
      docs: INITIAL_WORKSPACE_DOCS,
      trashedDocs: [],
      folders: DEMO_FOLDERS,
      templates: PREDEFINED_MARBLE_TEMPLATES,
      chatThreads: DEMO_THREADS,
      subscriptions: INITIAL_AI_SUBSCRIPTIONS,
      trashRetentionDays: 30,
      theme: 'dark',
      activeDoc: null,
      isDocTemplate: (doc) => doc.isTemplate,
      aiSidebarOpen: false,
      onOpenDocument: () => {},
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
    return (
      <PaletteStoryFrame
        defaultOpen
        initialQuery="zzzz-not-found"
        sources={[navOnly]}
      />
    )
  },
  play: async () => {
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', { name: 'Command palette' })
    const empty = await within(dialog).findByTestId('command-palette-empty')
    await expect(empty).toBeVisible()
    await expect(
      within(empty).getByText('No results for "zzzz-not-found"'),
    ).toBeVisible()
  },
}

const onAsyncSelectionLog = fn()

function AsyncSourceDemoHarness({
  onSelectItem,
}: {
  onSelectItem?: (id: string) => void
}) {
  const [open, setOpen] = useState(true)
  const [portalEl, setPortalEl] = useState<HTMLDivElement | null>(null)

  const sources = useMemo(
    () =>
      makeDemoSources({
        onOpenChatThread: (threadId) => onSelectItem?.(`chat:${threadId}`),
        onOpenDocument: (docId) => onSelectItem?.(`doc:${docId}`),
      }),
    [onSelectItem],
  )
  const registry = useMemo(() => {
    const reg = new CommandSourceRegistry()
    const asyncSearchSource: CommandSource = {
      id: 'external:drive-search',
      label: 'Search Results',
      priority: 95,
      minQueryLength: 2,
      getItems: (query, ctx) =>
        new Promise<CommandItem[]>((resolve) => {
          const timer = window.setTimeout(() => {
            resolve([
              {
                id: 'search:content-hit-1',
                label: 'Decoder Freeze Notes (body match)',
                subtitle: `Matched full-text query "${query}" in Lab/week-12.mrbl`,
                section: 'drive-search',
                sectionLabel: 'Search Results',
                icon: <FileSearch className="h-3.5 w-3.5" />,
                alwaysMatch: true,
                score: 6000,
                badge: 'Content',
                onSelect: () => onSelectItem?.('search:content-hit-1'),
              },
            ])
          }, 550)
          ctx.signal.addEventListener(
            'abort',
            () => {
              window.clearTimeout(timer)
              resolve([])
            },
            { once: true },
          )
        }),
    }
    reg.register(asyncSearchSource)
    return reg
  }, [onSelectItem])

  return (
    <div
      ref={setPortalEl}
      className="dark min-h-[560px] p-6"
      style={{
        backgroundColor: 'var(--xd-canvas)',
        color: 'var(--xd-ink)',
      }}
    >
      <div className="mx-auto flex max-w-2xl items-center justify-between rounded-lg border border-[var(--xd-border)] bg-[var(--xd-rail)] px-4 py-3">
        <span className="text-[12.5px] text-[var(--xd-ink-secondary)]">
          External async `CommandSource` simulation
        </span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-7 items-center rounded bg-[var(--xd-accent)] px-2.5 text-[12px] font-medium text-white"
        >
          Open palette
        </button>
      </div>
      <CommandPalette
        open={open}
        onOpenChange={setOpen}
        sources={sources}
        registry={registry}
        context={DEMO_CONTEXT}
        initialQuery="decoder"
        portalContainer={portalEl}
      />
    </div>
  )
}

/**
 * Combines instant built-in sources with a pending async external `CommandSource`,
 * displaying the loading indicator until the async source resolves and keeping the
 * active selection locked by item ID when higher-ranked async results insert above it.
 *
 * @summary Progressive loading with stable selection across async updates
 */
export const LoadingAsyncSource: Story = {
  args: { ...Empty.args },
  render: () => <AsyncSourceDemoHarness onSelectItem={onAsyncSelectionLog} />,
  play: async () => {
    onAsyncSelectionLog.mockClear()
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', { name: 'Command palette' })
    const scope = within(dialog)

    await expect(
      await scope.findByTestId('command-palette-async-pending'),
    ).toBeVisible()
    const syncOption = scope.getByRole('option', {
      name: /Compare decoder thresholds/i,
    })
    await expect(syncOption).toBeVisible()
    await expect(syncOption).toHaveAttribute('aria-selected', 'true')

    await waitFor(
      () => {
        expect(scope.queryByTestId('command-palette-async-pending')).toBeNull()
        const asyncHit = scope.getByRole('option', {
          name: /Decoder Freeze Notes \(body match\)/i,
        })
        expect(asyncHit).toBeVisible()
        expect(asyncHit).toHaveAttribute('aria-selected', 'false')
        expect(
          scope.getByRole('option', { name: /Compare decoder thresholds/i }),
        ).toHaveAttribute('aria-selected', 'true')
      },
      { timeout: 3000 },
    )

    await userEvent.keyboard('{Enter}')
    await waitFor(() => {
      expect(onAsyncSelectionLog).toHaveBeenCalledTimes(1)
      expect(onAsyncSelectionLog).toHaveBeenCalledWith(
        'chat:chat-decoder-ablation',
      )
    })
  },
}

const onActionSelected = fn()

/**
 * Full keyboard-first flow verifying ArrowDown, ArrowUp, Enter execution, and Escape closing.
 *
 * @summary Keyboard navigation, selection, and Escape handling
 */
export const KeyboardNavigation: Story = {
  args: { ...Empty.args },
  render: () => (
    <PaletteStoryFrame
      defaultOpen
      initialQuery=""
      onSelectLog={onActionSelected}
    />
  ),
  play: async ({ canvasElement }) => {
    onActionSelected.mockClear()
    const canvas = within(canvasElement)
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', { name: 'Command palette' })
    const combobox = within(dialog).getByRole('combobox')

    const initialActive = combobox.getAttribute('aria-activedescendant')
    await expect(initialActive).toBeTruthy()

    await userEvent.keyboard('{ArrowDown}')
    const secondActive = combobox.getAttribute('aria-activedescendant')
    await expect(secondActive).toBeTruthy()
    await expect(secondActive).not.toBe(initialActive)

    await userEvent.keyboard('{ArrowUp}')
    await expect(combobox.getAttribute('aria-activedescendant')).toBe(
      initialActive,
    )

    await userEvent.keyboard('{Enter}')
    await waitFor(() => {
      expect(onActionSelected).toHaveBeenCalledTimes(1)
      expect(body.queryByRole('dialog', { name: 'Command palette' })).toBeNull()
    })

    // Reopen via trigger button and close with Escape
    await userEvent.click(canvas.getByRole('button', { name: /Open palette/i }))
    await expect(
      await body.findByRole('dialog', { name: 'Command palette' }),
    ).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => {
      expect(body.queryByRole('dialog', { name: 'Command palette' })).toBeNull()
    })
  },
}

/**
 * Alabaster Lab light-theme rendering verifying token contrast and border clarity.
 *
 * @summary Light theme palette showcase
 */
export const LightTheme: Story = {
  args: { ...Empty.args },
  render: () => (
    <PaletteStoryFrame defaultOpen initialQuery="whiteboard" lightTheme />
  ),
}

/**
 * Full workspace integration verifying global Cmd/Ctrl-K open/close,
 * document navigation, theme toggling, AI prompt prefill, and editor shortcut preservation.
 *
 * @summary Full workspace Cmd/Ctrl-K integration
 */
export const WorkspaceIntegration: Story = {
  args: { ...Empty.args },
  render: () => (
    <XDriveWorkspace
      initialTheme="dark"
      initialNav="drive"
      initialActiveTabId="home"
      initialDocs={INITIAL_WORKSPACE_DOCS}
      initialTemplates={PREDEFINED_MARBLE_TEMPLATES}
      initialAiSidebarOpen={false}
    />
  ),
  play: async ({ canvasElement }) => {
    // Default user-event delay is 0, which inserts a setTimeout between
    // keystrokes. Under a full parallel Storybook run those timers starve
    // and this workspace flow exceeds the 15s test timeout. `delay: null`
    // keeps the same keyboard sequence without yielding between keys.
    const user = userEvent.setup({ delay: null })
    const body = within(document.body)
    const workspace = canvasElement.querySelector<HTMLElement>(
      '[data-component="xdrive-workspace"]',
    )
    expect(workspace).not.toBeNull()
    await expect(workspace!.classList.contains('dark')).toBe(true)

    // 1. Open palette via global Ctrl-K and jump to a document
    await user.keyboard('{Control>}k{/Control}')
    const dialog1 = await body.findByRole('dialog', { name: 'Command palette' })
    const combobox1 = within(dialog1).getByRole('combobox')
    await user.type(combobox1, 'threshold rotated')
    await expect(
      await within(dialog1).findByRole('option', {
        name: /Threshold of the Rotated Surface Code/i,
      }),
    ).toBeVisible()
    await user.keyboard('{Enter}')

    await expect(
      await within(workspace!).findByText(
        'threshold-rotated-surface-code.mrbl',
      ),
    ).toBeVisible()

    // 2. Reopen palette and toggle theme to light
    await user.keyboard('{Control>}k{/Control}')
    const dialog2 = await body.findByRole('dialog', { name: 'Command palette' })
    await user.type(within(dialog2).getByRole('combobox'), 'light theme')
    await expect(
      await within(dialog2).findByRole('option', {
        name: /Switch to light theme/i,
      }),
    ).toBeVisible()
    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(workspace!.classList.contains('dark')).toBe(false)
    })

    // 3. Create a truly blank document (not copied from a populated template)
    await user.keyboard('{Control>}k{/Control}')
    const dialogBlank = await body.findByRole('dialog', {
      name: 'Command palette',
    })
    await user.type(
      within(dialogBlank).getByRole('combobox'),
      'New blank document',
    )
    const blankOption = await within(dialogBlank).findByRole('option', {
      name: /^New blank document,/i,
    })
    await user.click(blankOption)

    const blankDocBody = await within(workspace!).findByRole('textbox', {
      name: 'Document body',
    })
    await waitFor(() => {
      expect(blankDocBody.textContent.trim()).toBe('')
    })

    // 4. Start AI prompt prefilled from palette query
    await user.keyboard('{Control>}k{/Control}')
    const dialog3 = await body.findByRole('dialog', { name: 'Command palette' })
    await user.type(
      within(dialog3).getByRole('combobox'),
      'summarize recent ablations',
    )
    const askAiOption = await within(dialog3).findByRole('option', {
      name: /Ask AI: "summarize recent ablations"/i,
    })
    await user.click(askAiOption)

    const chatComposer = await within(
      workspace!,
    ).findByLabelText<HTMLTextAreaElement>('Message xDrive Assistant')
    await waitFor(() => {
      expect(chatComposer.value).toBe('summarize recent ablations')
    })

    // Clear the prefilled draft so returning to chat later must keep it cleared
    await user.clear(chatComposer)
    await expect(chatComposer.value).toBe('')

    // 5. Open NotesApp and confirm Cmd/Ctrl-K inserts a link instead of opening palette
    await user.keyboard('{Control>}k{/Control}')
    const dialog4 = await body.findByRole('dialog', { name: 'Command palette' })
    await user.type(within(dialog4).getByRole('combobox'), 'week 12 head')
    await expect(
      await within(dialog4).findByRole('option', {
        name: /Week 12: Head Ablations/i,
      }),
    ).toBeVisible()
    await user.keyboard('{Enter}')

    const notesEditor = await within(
      workspace!,
    ).findByLabelText<HTMLTextAreaElement>('Note markdown editor')
    await user.click(notesEditor)
    await user.keyboard('{Control>}k{/Control}')
    await waitFor(() => {
      expect(notesEditor.value).toContain('[link text](https://)')
      expect(body.queryByRole('dialog', { name: 'Command palette' })).toBeNull()
    })

    // 6. Remount Drive Chat and verify the consumed prefill prompt does not return
    const sidebarNav = within(workspace!).getByRole('navigation', {
      name: 'Primary Workspace Navigation',
    })
    const chatLink = within(sidebarNav).getByRole('link', { name: 'Chat' })
    await user.click(chatLink)
    const remountedComposer = await within(
      workspace!,
    ).findByLabelText<HTMLTextAreaElement>('Message xDrive Assistant')
    await expect(remountedComposer.value).toBe('')
  },
}

const onDriveSearchSelect = fn()

function DriveContentSearchHarness({
  onSelectLog,
}: {
  onSelectLog?: (message: string) => void
}) {
  const index = useMemo(
    () =>
      buildClientSearchIndex({
        docs: INITIAL_WORKSPACE_DOCS,
        folders: DEMO_FOLDERS,
        chatThreads: DEMO_THREADS,
      }),
    [],
  )
  const sources = useMemo(
    () =>
      makeDemoSources({
        onOpenDocument: (docId) => onSelectLog?.(`doc:${docId}`),
        onOpenFolder: (folderId) =>
          onSelectLog?.(`folder:${folderId ?? 'root'}`),
        onOpenChatThread: (threadId) => onSelectLog?.(`chat:${threadId}`),
        onStartAiPrompt: (prompt) => onSelectLog?.(`ai:${prompt ?? ''}`),
      }),
    [onSelectLog],
  )
  const registry = useMemo(() => {
    const reg = new CommandSourceRegistry()
    reg.register(
      createDriveSearchCommandSource({
        debounceMs: 40,
        searchFn: async (opts) => index.search(opts),
        onOpenResult: (item) => onSelectLog?.(`${item.type}:${item.id}`),
        onOpenFullSearch: (query) => onSelectLog?.(`full-search:${query}`),
      }),
    )
    return reg
  }, [index, onSelectLog])

  return (
    <PaletteStoryFrame
      defaultOpen
      initialQuery=""
      sources={sources}
      registry={registry}
      onSelectLog={onSelectLog}
    />
  )
}

/**
 * Cmd-K command palette wired with `createDriveSearchCommandSource` over local
 * document contents, verifying body-only content matches, snippet highlights,
 * fallback promotion, and direct navigation on Enter.
 *
 * @summary Full-text Drive content search inside the command palette
 */
export const DriveContentSearch: Story = {
  args: { ...Empty.args },
  render: () => <DriveContentSearchHarness onSelectLog={onDriveSearchSelect} />,
  play: async ({ canvasElement }) => {
    onDriveSearchSelect.mockClear()
    const user = userEvent.setup({ delay: null })
    const canvas = within(canvasElement)
    const body = within(document.body)

    const dialog1 = await body.findByRole('dialog', { name: 'Command palette' })
    const combobox1 = within(dialog1).getByRole('combobox')
    await user.type(combobox1, 'Chinchilla')

    const group1 = await within(dialog1).findByRole('group', {
      name: 'Drive Search',
    })
    const hit1 = await within(group1).findByRole('option', {
      name: /Scaling Bench: Argon vs Flash/i,
    })
    await expect(hit1).toBeVisible()
    await expect(hit1).toHaveTextContent(/Chinchilla token budget/i)
    await expect(hit1).toHaveAttribute('aria-selected', 'true')

    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(onDriveSearchSelect).toHaveBeenCalledWith(
        'document:ws-scaling-bench',
      )
      expect(body.queryByRole('dialog', { name: 'Command palette' })).toBeNull()
    })

    // Reopen and verify multi-document body match
    await user.click(canvas.getByRole('button', { name: /Open palette/i }))
    const dialog2 = await body.findByRole('dialog', { name: 'Command palette' })
    await user.type(within(dialog2).getByRole('combobox'), 'depolarizing')

    const group2 = await within(dialog2).findByRole('group', {
      name: 'Drive Search',
    })
    await expect(
      await within(group2).findByRole('option', {
        name: /Threshold of the Rotated Surface Code/i,
      }),
    ).toBeVisible()
    await expect(
      within(group2).getByRole('option', {
        name: /Logical Memory Specification/i,
      }),
    ).toBeVisible()
  },
}

const PAGINATION_SAMPLE_RESULTS: SearchResultItem[] = Array.from(
  { length: 7 },
  (_, index) => {
    const snippet = `Syndrome calibration log #${index + 1} with depolarizing noise sweep notes.`
    const start = snippet.indexOf('depolarizing')
    return {
      id: `paginated-doc-${index + 1}`,
      type: 'document',
      title: `Lattice Calibration Run ${index + 1}`,
      href: `/d/paginated-doc-${index + 1}/lattice-calibration-run-${index + 1}`,
      score: 100 - index * 5,
      snippet,
      snippetMatches: [{ start, end: start + 'depolarizing'.length }],
      titleMatches: [],
      matchedFields: ['body'],
      location: 'Lab',
      updatedAt: `2026-11-2${Math.min(7, index + 1)}T10:00:00.000Z`,
      trashed: false,
      category: 'document',
      fileName: `lattice-calibration-${index + 1}.mrbl`,
    }
  },
)

function DriveSearchPaginationHarness({
  recordedCalls,
  onSelectLog,
}: {
  recordedCalls: SearchDriveOptions[]
  onSelectLog?: (message: string) => void
}) {
  const sources = useMemo(() => makeDemoSources(), [])
  const registry = useMemo(() => {
    const reg = new CommandSourceRegistry()
    reg.register(
      createDriveSearchCommandSource({
        debounceMs: 25,
        pageSize: 3,
        searchFn: async (opts): Promise<SearchDriveResponse> => {
          recordedCalls.push({
            ...opts,
            excludeKeys: opts.excludeKeys ? [...opts.excludeKeys] : undefined,
          })
          const excluded = new Set(opts.excludeKeys ?? [])
          const eligible = PAGINATION_SAMPLE_RESULTS.filter(
            (item) => !excluded.has(searchResultKey(item)),
          )
          const limit = opts.limit ?? 3
          const offset = opts.offset ?? 0
          const page = eligible.slice(offset, offset + limit)
          return {
            query: opts.query,
            terms: ['depolarizing'],
            results: page,
            total: PAGINATION_SAMPLE_RESULTS.length,
            hasMore: offset + page.length < eligible.length,
            counts: {
              all: PAGINATION_SAMPLE_RESULTS.length,
              document: PAGINATION_SAMPLE_RESULTS.length,
              whiteboard: 0,
              folder: 0,
              chat: 0,
            },
            tookMs: 3,
            indexedCount: PAGINATION_SAMPLE_RESULTS.length,
          }
        },
        onOpenResult: (item) => onSelectLog?.(`open:${item.id}`),
        onOpenFullSearch: (query) => onSelectLog?.(`full-search:${query}`),
      }),
    )
    return reg
  }, [recordedCalls, onSelectLog])

  return (
    <PaletteStoryFrame
      defaultOpen
      initialQuery="depolarizing"
      sources={sources}
      registry={registry}
      onSelectLog={onSelectLog}
    />
  )
}

const recordedPaginationCalls: SearchDriveOptions[] = []
const onPaginationAction = fn()

/**
 * Exercises stable `excludeKeys` / `hasMore` inline pagination inside the
 * Drive Search section without closing the palette or duplicating hits.
 *
 * @summary Inline Load more pagination with excludeKeys
 */
export const DriveSearchPagination: Story = {
  args: { ...Empty.args },
  render: () => {
    recordedPaginationCalls.length = 0
    return (
      <DriveSearchPaginationHarness
        recordedCalls={recordedPaginationCalls}
        onSelectLog={onPaginationAction}
      />
    )
  },
  play: async () => {
    onPaginationAction.mockClear()
    const user = userEvent.setup({ delay: null })
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', { name: 'Command palette' })
    const scope = within(dialog)

    const group = await scope.findByRole('group', { name: 'Drive Search' })
    await expect(
      await within(group).findByRole('option', {
        name: /Lattice Calibration Run 1/i,
      }),
    ).toBeVisible()
    await expect(
      within(group).getByRole('option', { name: /Lattice Calibration Run 3/i }),
    ).toBeVisible()
    await expect(
      within(group).queryByRole('option', {
        name: /Lattice Calibration Run 4/i,
      }),
    ).toBeNull()

    const loadMore1 = within(group).getByRole('option', {
      name: /Load more Drive results, Showing 3 of 7 matches/i,
    })
    await expect(loadMore1).toBeVisible()
    await expect(
      within(group).getByRole('option', {
        name: /View all 7 results in Search/i,
      }),
    ).toBeVisible()

    // Click Load more -> keeps palette open, passes first 3 excludeKeys
    await user.click(loadMore1)
    await expect(
      await within(group).findByRole('option', {
        name: /Lattice Calibration Run 6/i,
      }),
    ).toBeVisible()
    expect(recordedPaginationCalls[1]?.excludeKeys).toEqual([
      'document:paginated-doc-1',
      'document:paginated-doc-2',
      'document:paginated-doc-3',
    ])

    const loadMore2 = within(group).getByRole('option', {
      name: /Load more Drive results, Showing 6 of 7 matches/i,
    })
    await user.click(loadMore2)
    await expect(
      await within(group).findByRole('option', {
        name: /Lattice Calibration Run 7/i,
      }),
    ).toBeVisible()
    await waitFor(() => {
      expect(
        within(group).queryByRole('option', {
          name: /Load more Drive results/i,
        }),
      ).toBeNull()
    })
  },
}

function DriveSearchErrorHarness({
  includeBuiltins = true,
}: {
  includeBuiltins?: boolean
}) {
  const index = useMemo(
    () =>
      buildClientSearchIndex({
        docs: INITIAL_WORKSPACE_DOCS,
        folders: DEMO_FOLDERS,
        chatThreads: DEMO_THREADS,
      }),
    [],
  )
  const sources = useMemo(
    () => (includeBuiltins ? makeDemoSources() : []),
    [includeBuiltins],
  )
  const registry = useMemo(() => {
    let attempts = 0
    const reg = new CommandSourceRegistry()
    reg.register(
      createDriveSearchCommandSource({
        debounceMs: 25,
        searchFn: async (opts) => {
          attempts += 1
          if (attempts === 1) {
            throw new DriveSearchError('Search index unavailable', {
              status: 500,
              code: 'HTTP_ERROR',
            })
          }
          return index.search(opts)
        },
        onOpenResult: () => {},
      }),
    )
    return reg
  }, [index])

  return (
    <PaletteStoryFrame
      defaultOpen
      initialQuery={includeBuiltins ? 'Chinchilla' : 'Chinchilla'}
      sources={sources}
      registry={registry}
    />
  )
}

/**
 * Surfaces Drive search failures as an inline alert while keeping built-in
 * sources usable, and recovers cleanly when the user clicks Retry.
 *
 * @summary Inline error banner with one-click Retry recovery
 */
export const DriveSearchErrorAndRetry: Story = {
  args: { ...Empty.args },
  render: () => <DriveSearchErrorHarness includeBuiltins />,
  play: async () => {
    const user = userEvent.setup({ delay: null })
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', { name: 'Command palette' })
    const scope = within(dialog)

    const alert = await scope.findByTestId('command-palette-error')
    await expect(alert).toBeVisible()
    await expect(alert).toHaveTextContent(/Search index unavailable/i)
    await expect(
      scope.getByRole('option', { name: /Ask AI: "Chinchilla"/i }),
    ).toBeVisible()

    await user.click(within(alert).getByRole('button', { name: /Retry/i }))

    await waitFor(() => {
      expect(scope.queryByTestId('command-palette-error')).toBeNull()
      expect(
        scope.getByRole('option', { name: /Scaling Bench: Argon vs Flash/i }),
      ).toBeVisible()
    })
  },
}

/**
 * Full error view when Drive Search is the sole source, recovering on Retry
 * and falling through to the empty state when a query has zero matches.
 *
 * @summary Zero-item Drive search error recovery and empty state
 */
export const DriveSearchOnlyErrorAndEmpty: Story = {
  args: { ...Empty.args },
  render: () => <DriveSearchErrorHarness includeBuiltins={false} />,
  play: async () => {
    const user = userEvent.setup({ delay: null })
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', { name: 'Command palette' })
    const scope = within(dialog)

    const alert = await scope.findByTestId('command-palette-error')
    await expect(alert).toBeVisible()
    await expect(alert).toHaveTextContent(/Unable to search Drive/i)

    await user.click(within(alert).getByRole('button', { name: /Try again/i }))
    await expect(
      await scope.findByRole('option', {
        name: /Scaling Bench: Argon vs Flash/i,
      }),
    ).toBeVisible()

    const combobox = scope.getByRole('combobox')
    await user.clear(combobox)
    await user.type(combobox, 'nonexistent-quorum-token')

    const empty = await scope.findByTestId('command-palette-empty')
    await expect(empty).toBeVisible()
    await expect(empty).toHaveTextContent(
      'No results for "nonexistent-quorum-token"',
    )
  },
}

/**
 * Full `XDriveWorkspace` integration in local mode (`syncWithServer={false}`),
 * verifying that Cmd/Ctrl-K searches document body text via `registerCommandSource`
 * and opens the selected document.
 *
 * @summary End-to-end workspace local-mode body content search via Cmd/Ctrl-K
 */
export const WorkspaceContentSearch: Story = {
  args: { ...Empty.args },
  render: () => (
    <XDriveWorkspace
      initialTheme="dark"
      initialNav="drive"
      initialActiveTabId="home"
      initialDocs={INITIAL_WORKSPACE_DOCS}
      initialTemplates={PREDEFINED_MARBLE_TEMPLATES}
      initialAiSidebarOpen={false}
    />
  ),
  play: async ({ canvasElement }) => {
    const user = userEvent.setup({ delay: null })
    const body = within(document.body)
    const workspace = canvasElement.querySelector<HTMLElement>(
      '[data-component="xdrive-workspace"]',
    )
    expect(workspace).not.toBeNull()

    await user.keyboard('{Control>}k{/Control}')
    const dialog = await body.findByRole('dialog', { name: 'Command palette' })
    await user.type(within(dialog).getByRole('combobox'), 'Chinchilla')

    const searchGroup = await within(dialog).findByRole('group', {
      name: 'Drive Search',
    })
    const hit = await within(searchGroup).findByRole('option', {
      name: /Scaling Bench: Argon vs Flash/i,
    })
    await expect(hit).toBeVisible()
    await expect(hit).toHaveTextContent(/Chinchilla token budget/i)
    await expect(hit).toHaveAttribute('aria-selected', 'true')

    await user.keyboard('{Enter}')
    await expect(
      await within(workspace!).findByText('scaling-bench-argon-flash.mrbl'),
    ).toBeVisible()
  },
}

const SERVER_MODE_EXTRA_DOCS: MarbleDocumentFile[] = Array.from(
  { length: 10 },
  (_, index) => {
    const num = index + 1
    const base = INITIAL_WORKSPACE_DOCS[0]
    const slug = `cryostat-run-${num}`
    return {
      ...base,
      id: `ws-cryostat-${num}`,
      slug,
      fileName: `${slug}.mrbl`,
      title: `Cryostat Run ${num}`,
      description: `Dilution fridge cooldown log #${num}`,
      category: 'document',
      isTemplate: false,
      starred: false,
      pinned: false,
      tags: ['cryostat', 'run'],
      folder: 'My Drive',
      folderId: null,
      updatedAt: `2026-11-${String(10 + num).padStart(2, '0')}T12:00:00.000Z`,
      source: `<!doctype html><html><body><article data-marble-id="doc-body"><h1>Cryostat Run ${num}</h1><p>Base stage cryostat telemetry held at 12 mK across cooldown cycle ${num}.</p></article></body></html>`,
    }
  },
)

const SERVER_MODE_DOCS: MarbleDocumentFile[] = [
  ...INITIAL_WORKSPACE_DOCS,
  ...SERVER_MODE_EXTRA_DOCS,
]

interface RecordedServerSearchRequest {
  method: string
  url: string
  body?: Record<string, unknown>
}

let recordedServerSearchCalls: RecordedServerSearchRequest[] = []

function WorkspaceServerModeSearchHarness() {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    recordedServerSearchCalls = []
    const index = buildClientSearchIndex({
      docs: SERVER_MODE_DOCS,
      folders: [],
      chatThreads: [],
    })
    const originalFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof Request
            ? input.url
            : String(input)
      const method = (init?.method ?? 'GET').toUpperCase()

      if (url.includes('/api/marble') && method === 'GET') {
        return new Response(
          JSON.stringify({
            ok: true,
            folders: [],
            docs: SERVER_MODE_DOCS,
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        )
      }

      if (url.includes('/api/drive-chat/threads') && method === 'GET') {
        return new Response(JSON.stringify({ ok: true, threads: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }

      if (url.includes('/api/ai/history') && method === 'GET') {
        return new Response(JSON.stringify({ ok: true, threads: {} }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }

      if (url.includes('/api/search')) {
        if (method === 'POST' && typeof init?.body === 'string') {
          const parsed = JSON.parse(init.body) as Record<string, unknown>
          recordedServerSearchCalls.push({ method, url, body: parsed })
          const res = index.search({
            query: typeof parsed.query === 'string' ? parsed.query : '',
            limit: typeof parsed.limit === 'number' ? parsed.limit : 8,
            offset: typeof parsed.offset === 'number' ? parsed.offset : 0,
            excludeKeys: Array.isArray(parsed.excludeKeys)
              ? (parsed.excludeKeys as string[])
              : undefined,
          })
          return new Response(JSON.stringify({ ok: true, ...res }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }

        const parsedUrl = new URL(url, window.location.origin)
        recordedServerSearchCalls.push({ method, url })
        const res = index.search({
          query: parsedUrl.searchParams.get('q') ?? '',
          limit: Number(parsedUrl.searchParams.get('limit') ?? '8'),
          offset: Number(parsedUrl.searchParams.get('offset') ?? '0'),
        })
        return new Response(JSON.stringify({ ok: true, ...res }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }

      return originalFetch(input, init)
    }
    setReady(true)
    return () => {
      window.fetch = originalFetch
    }
  }, [])

  if (!ready) return null
  return (
    <XDriveWorkspace
      syncWithServer
      initialTheme="dark"
      initialNav="drive"
      initialActiveTabId="home"
      initialDocs={[]}
      initialTemplates={PREDEFINED_MARBLE_TEMPLATES}
      initialAiSidebarOpen={false}
    />
  )
}

/**
 * Full `XDriveWorkspace` integration in server mode (`syncWithServer={true}`),
 * verifying debounced `GET /api/search`, `POST /api/search` `excludeKeys`
 * pagination, and opening the chosen hit document.
 *
 * @summary Server-mode workspace search debouncing and excludeKeys pagination
 */
export const WorkspaceServerModeSearch: Story = {
  args: { ...Empty.args },
  render: () => <WorkspaceServerModeSearchHarness />,
  play: async ({ canvasElement }) => {
    const user = userEvent.setup({ delay: null })
    const body = within(document.body)
    let workspace: HTMLElement | null = null
    await waitFor(() => {
      workspace = canvasElement.querySelector<HTMLElement>(
        '[data-component="xdrive-workspace"]',
      )
      expect(workspace).not.toBeNull()
    })

    // Wait for initial server workspace hydration before opening the palette
    await expect(
      await within(workspace!).findByRole('link', { name: 'Cryostat Run 1' }),
    ).toBeVisible()

    await user.keyboard('{Control>}k{/Control}')
    const dialog = await body.findByRole('dialog', { name: 'Command palette' })
    await user.type(within(dialog).getByRole('combobox'), 'telemetry')

    const group = await within(dialog).findByRole('group', {
      name: 'Drive Search',
    })
    await expect(
      await within(group).findByRole('option', { name: /Cryostat Run 10/i }),
    ).toBeVisible()

    const getCalls = recordedServerSearchCalls.filter(
      (call) => call.method === 'GET',
    )
    expect(getCalls).toHaveLength(1)
    expect(getCalls[0]?.url).toContain('q=telemetry')

    const loadMore = within(group).getByRole('option', {
      name: /Load more Drive results, Showing 8 of 10 matches/i,
    })
    await user.click(loadMore)

    const remainingOption = await within(group).findByRole('option', {
      name: /Cryostat Run 1,/i,
    })
    await expect(remainingOption).toBeVisible()

    const postCalls = recordedServerSearchCalls.filter(
      (call) => call.method === 'POST',
    )
    expect(postCalls).toHaveLength(1)
    expect(Array.isArray(postCalls[0]?.body?.excludeKeys)).toBe(true)
    expect((postCalls[0]?.body?.excludeKeys as string[]).length).toBe(8)

    await user.click(remainingOption)
    await expect(
      await within(workspace!).findByText('cryostat-run-1.mrbl'),
    ).toBeVisible()
  },
}
