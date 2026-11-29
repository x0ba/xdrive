import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  AlertCircle,
  CornerDownLeft,
  Loader2,
  RotateCcw,
  Search,
  X,
} from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { cn } from '#/lib/utils'
import { DRIVE_SEARCH_SOURCE_ID } from './drive-search-source'
import {
  FUZZY_SCORE_TIERS,
  normalizeQuery,
  splitHighlightRanges,
} from './fuzzy'
import { executeCommandSources, mergeCommandSources } from './registry'
import type { CommandQueryState, CommandSourceRegistry } from './registry'
import type {
  CommandContext,
  CommandItem,
  CommandSource,
  RankedCommandItem,
} from './types'

export interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  sources: readonly CommandSource[]
  /** Optional shared registry whose dynamic sources are merged with `sources`. */
  registry?: CommandSourceRegistry
  context: Omit<CommandContext, 'signal'>
  initialQuery?: string
  placeholder?: string
  emptyStateTitle?: string
  emptyStateHint?: string
  /** Optional cap per section while the search input is empty. */
  maxItemsPerSectionWhenEmpty?: number
  /** Optional portal target (defaults to `[data-component="xdrive-workspace"]` or `document.body`). */
  portalContainer?: HTMLElement | null
}

function findNextEnabledIndex(
  items: ReadonlyArray<{ item: CommandItem }>,
  startIndex: number,
  direction: 1 | -1,
): number {
  if (items.length === 0) return -1
  for (let offset = 1; offset <= items.length; offset++) {
    const idx = (startIndex + direction * offset + items.length) % items.length
    if (!items[idx]?.item.disabled) return idx
  }
  return -1
}

function findEdgeEnabledIndex(
  items: ReadonlyArray<{ item: CommandItem }>,
  edge: 'first' | 'last',
): number {
  if (items.length === 0) return -1
  if (edge === 'first') {
    return items.findIndex((entry) => !entry.item.disabled)
  }
  for (let i = items.length - 1; i >= 0; i--) {
    if (!items[i]?.item.disabled) return i
  }
  return -1
}

function shouldAutoPromoteSelection(
  preserved: RankedCommandItem,
  topCandidate: RankedCommandItem | undefined,
  userMoved: boolean,
): boolean {
  if (userMoved || !topCandidate || topCandidate.item.isFallback) {
    return false
  }
  if (preserved.item.isFallback) {
    return true
  }
  const isWeakNonLabelMatch =
    preserved.labelRanges.length === 0 &&
    preserved.matchScore < FUZZY_SCORE_TIERS.SUBSTRING
  return isWeakNonLabelMatch && topCandidate.matchScore > preserved.matchScore
}

function HighlightedLabel({
  text,
  ranges,
}: {
  text: string
  ranges: ReadonlyArray<[number, number]>
}) {
  const segments = useMemo(
    () => splitHighlightRanges(text, ranges),
    [text, ranges],
  )
  return (
    <>
      {segments.map((segment, index) =>
        segment.matched ? (
          <span key={index} className="font-semibold text-[var(--xd-accent)]">
            {segment.text}
          </span>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </>
  )
}

const EMPTY_QUERY_STATE: CommandQueryState = {
  groups: [],
  items: [],
  pendingSourceIds: [],
  errors: [],
}

export function CommandPalette({
  open,
  onOpenChange,
  sources,
  registry,
  context,
  initialQuery = '',
  placeholder = 'Search documents, content, folders, chats, or commands…',
  emptyStateTitle,
  emptyStateHint = 'Try a document title, keyword from its contents, folder, chat, or command.',
  maxItemsPerSectionWhenEmpty = 6,
  portalContainer,
}: CommandPaletteProps) {
  const initialNormalized = normalizeQuery(initialQuery)
  const [query, setQuery] = useState(initialQuery)
  const [selection, setSelection] = useState<{
    query: string
    itemId: string | null
    userMoved: boolean
  }>({
    query: initialNormalized,
    itemId: null,
    userMoved: false,
  })
  const [registryVersion, setRegistryVersion] = useState(0)
  const [sourceRefresh, setSourceRefresh] = useState<{
    revision: number
    query: string
    immediateIds: ReadonlySet<string>
  }>({
    revision: 0,
    query: initialNormalized,
    immediateIds: new Set(),
  })
  const [resolvedResult, setResolvedResult] = useState<{
    query: string
    state: CommandQueryState
  }>({
    query: initialNormalized,
    state: EMPTY_QUERY_STATE,
  })
  const [workspacePortalTarget, setWorkspacePortalTarget] =
    useState<HTMLElement | null>(null)

  const listboxId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const optionRefs = useRef(new Map<number, HTMLButtonElement>())
  const skipRestoreFocusRef = useRef(false)
  const wasOpenRef = useRef(false)

  const normalizedQuery = normalizeQuery(query)
  const normalizedQueryRef = useRef(normalizedQuery)
  normalizedQueryRef.current = normalizedQuery

  useEffect(() => {
    if (!registry) return
    return registry.subscribe(() => {
      setRegistryVersion((v) => v + 1)
    })
  }, [registry])

  useEffect(() => {
    if (portalContainer !== undefined || typeof document === 'undefined') return
    if (!open) return
    setWorkspacePortalTarget(
      document.querySelector<HTMLElement>(
        '[data-component="xdrive-workspace"]',
      ),
    )
  }, [portalContainer, open])

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current
    wasOpenRef.current = open
    if (justOpened) {
      const nextNormalized = normalizeQuery(initialQuery)
      skipRestoreFocusRef.current = false
      setQuery(initialQuery)
      setSelection({ query: nextNormalized, itemId: null, userMoved: false })
      setSourceRefresh({
        revision: 0,
        query: nextNormalized,
        immediateIds: new Set(),
      })
    } else if (!open) {
      setResolvedResult({ query: '', state: EMPTY_QUERY_STATE })
      setSelection({ query: '', itemId: null, userMoved: false })
      setSourceRefresh({
        revision: 0,
        query: '',
        immediateIds: new Set(),
      })
    }
  }, [open, initialQuery])

  const effectiveSources = useMemo(() => {
    const dynamicSources = registry ? registry.getSources() : []
    return mergeCommandSources(sources, dynamicSources)
    // `registryVersion` tracks dynamic external registrations.
  }, [sources, registry, registryVersion])

  const effectiveSourcesRef = useRef(effectiveSources)
  effectiveSourcesRef.current = effectiveSources

  useEffect(() => {
    return () => {
      for (const source of effectiveSourcesRef.current) {
        source.reset?.()
      }
    }
  }, [])

  useEffect(() => {
    if (!open) {
      for (const source of effectiveSources) {
        source.reset?.()
      }
      return
    }

    const unsubs: Array<() => void> = []
    for (const source of effectiveSources) {
      if (source.subscribe) {
        unsubs.push(
          source.subscribe(() => {
            setSourceRefresh((prev) => ({
              revision: prev.revision + 1,
              query: normalizedQueryRef.current,
              immediateIds: new Set([
                ...(prev.query === normalizedQueryRef.current
                  ? prev.immediateIds
                  : []),
                source.id,
              ]),
            }))
          }),
        )
      }
    }
    return () => {
      for (const unsub of unsubs) {
        unsub()
      }
    }
  }, [open, effectiveSources])

  const stableContext = useMemo(
    () => ({
      pathname: context.pathname,
      activeNav: context.activeNav,
      currentFolderId: context.currentFolderId,
      activeDoc: context.activeDoc,
      theme: context.theme,
    }),
    [
      context.pathname,
      context.activeNav,
      context.currentFolderId,
      context.activeDoc,
      context.theme,
    ],
  )

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const fullContext: CommandContext = {
      ...stableContext,
      signal: controller.signal,
    }
    const immediateIds =
      sourceRefresh.query === normalizedQuery
        ? sourceRefresh.immediateIds
        : undefined

    void executeCommandSources(effectiveSources, normalizedQuery, fullContext, {
      immediateSourceIds: immediateIds,
      onUpdate: (nextState) => {
        if (!controller.signal.aborted) {
          setResolvedResult({ query: normalizedQuery, state: nextState })
        }
      },
    })

    return () => {
      controller.abort()
    }
  }, [open, normalizedQuery, effectiveSources, stableContext, sourceRefresh])

  const queryState = resolvedResult.state
  const isEmptyQuery = normalizedQuery.length === 0
  const isLoading = queryState.pendingSourceIds.length > 0

  const visibleGroups = useMemo(() => {
    if (!isEmptyQuery || maxItemsPerSectionWhenEmpty <= 0) {
      return queryState.groups
    }
    return queryState.groups
      .map((group) => ({
        ...group,
        items: group.items.slice(0, maxItemsPerSectionWhenEmpty),
      }))
      .filter((group) => group.items.length > 0)
  }, [queryState.groups, isEmptyQuery, maxItemsPerSectionWhenEmpty])

  const flatItems = useMemo(
    () => visibleGroups.flatMap((group) => group.items),
    [visibleGroups],
  )

  const activeIndex = useMemo(() => {
    if (flatItems.length === 0) return -1
    if (selection.query === normalizedQuery && selection.itemId !== null) {
      const preservedIndex = flatItems.findIndex(
        (entry) => entry.item.id === selection.itemId && !entry.item.disabled,
      )
      if (preservedIndex !== -1) {
        const preservedEntry = flatItems[preservedIndex]
        const firstEnabledIdx = findEdgeEnabledIndex(flatItems, 'first')
        const topEntry =
          firstEnabledIdx !== -1 ? flatItems[firstEnabledIdx] : undefined
        if (
          !shouldAutoPromoteSelection(
            preservedEntry,
            topEntry,
            selection.userMoved,
          )
        ) {
          return preservedIndex
        }
      }
    }
    return findEdgeEnabledIndex(flatItems, 'first')
  }, [flatItems, selection, normalizedQuery])

  useEffect(() => {
    if (!open || resolvedResult.query !== normalizedQuery) return
    setSelection((prev) => {
      if (prev.query === normalizedQuery && prev.itemId !== null) {
        const preserved = flatItems.find(
          (entry) => entry.item.id === prev.itemId && !entry.item.disabled,
        )
        if (preserved) {
          const firstIdx = findEdgeEnabledIndex(flatItems, 'first')
          const topEntry = firstIdx !== -1 ? flatItems[firstIdx] : undefined
          if (
            !shouldAutoPromoteSelection(preserved, topEntry, prev.userMoved)
          ) {
            return prev
          }
        }
      }
      const firstIdx = findEdgeEnabledIndex(flatItems, 'first')
      const nextItemId = firstIdx >= 0 ? flatItems[firstIdx].item.id : null
      if (
        prev.query === normalizedQuery &&
        prev.itemId === nextItemId &&
        !prev.userMoved
      ) {
        return prev
      }
      return { query: normalizedQuery, itemId: nextItemId, userMoved: false }
    })
  }, [open, normalizedQuery, resolvedResult.query, flatItems])

  useEffect(() => {
    if (activeIndex < 0) return
    const el = optionRefs.current.get(activeIndex)
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex, flatItems.length])

  const runItem = useCallback(
    (item: CommandItem) => {
      if (item.disabled) return
      if (item.keepOpen) {
        inputRef.current?.focus({ preventScroll: true })
        void item.onSelect()
        return
      }
      skipRestoreFocusRef.current = true
      onOpenChange(false)
      void item.onSelect()
    },
    [onOpenChange],
  )

  const selectIndex = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= flatItems.length) {
        setSelection({
          query: normalizedQueryRef.current,
          itemId: null,
          userMoved: true,
        })
        return
      }
      setSelection({
        query: normalizedQueryRef.current,
        itemId: flatItems[nextIndex].item.id,
        userMoved: true,
      })
    },
    [flatItems],
  )

  const handleQueryChange = useCallback((nextQuery: string) => {
    const nextNormalized = normalizeQuery(nextQuery)
    const prevNormalized = normalizedQueryRef.current
    setQuery(nextQuery)
    if (nextNormalized !== prevNormalized) {
      setSelection({ query: nextNormalized, itemId: null, userMoved: false })
      setSourceRefresh((prev) =>
        prev.immediateIds.size > 0
          ? { ...prev, immediateIds: new Set() }
          : prev,
      )
    }
  }, [])

  const handleRetryFailedSources = useCallback(() => {
    const failedIds = queryState.errors.map((err) => err.sourceId)
    if (failedIds.length === 0) return
    const failedSet = new Set(failedIds)
    for (const source of effectiveSources) {
      if (failedSet.has(source.id)) {
        source.reset?.()
      }
    }
    setSourceRefresh((prev) => ({
      revision: prev.revision + 1,
      query: normalizedQueryRef.current,
      immediateIds: failedSet,
    }))
    inputRef.current?.focus({ preventScroll: true })
  }, [effectiveSources, queryState.errors])

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      selectIndex(findNextEnabledIndex(flatItems, activeIndex, 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      selectIndex(
        findNextEnabledIndex(
          flatItems,
          activeIndex <= 0 ? flatItems.length : activeIndex,
          -1,
        ),
      )
      return
    }
    if (event.key === 'Home') {
      if (flatItems.length > 0) {
        event.preventDefault()
        selectIndex(findEdgeEnabledIndex(flatItems, 'first'))
      }
      return
    }
    if (event.key === 'End') {
      if (flatItems.length > 0) {
        event.preventDefault()
        selectIndex(findEdgeEnabledIndex(flatItems, 'last'))
      }
      return
    }
    if (event.key === 'Enter') {
      const selected = activeIndex >= 0 ? flatItems[activeIndex] : undefined
      if (selected && !selected.item.disabled) {
        event.preventDefault()
        runItem(selected.item)
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      onOpenChange(false)
    }
  }

  const activeOptionId =
    activeIndex >= 0 && flatItems[activeIndex]
      ? `${listboxId}-opt-${activeIndex}`
      : undefined

  const resolvedPortalContainer =
    portalContainer !== undefined
      ? (portalContainer ?? undefined)
      : (workspacePortalTarget ?? undefined)

  let globalOptionIndex = 0

  const hasErrors = queryState.errors.length > 0
  const primaryErrorMessage =
    queryState.errors[0]?.message ?? 'Unable to query search source'
  const isOnlyDriveSearchPending =
    queryState.pendingSourceIds.length === 1 &&
    queryState.pendingSourceIds[0] === DRIVE_SEARCH_SOURCE_ID
  const hasDriveSearchError = queryState.errors.some(
    (err) => err.sourceId === DRIVE_SEARCH_SOURCE_ID,
  )

  const liveAnnouncement = isLoading
    ? 'Searching workspace…'
    : flatItems.length === 0
      ? hasErrors
        ? `Search error: ${primaryErrorMessage}`
        : normalizedQuery
          ? `No results for ${normalizedQuery}`
          : 'No commands available'
      : `${flatItems.length} result${flatItems.length === 1 ? '' : 's'} available`

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal container={resolvedPortalContainer}>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          data-command-palette-dialog="true"
          aria-label="Command palette"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            inputRef.current?.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={(event) => {
            if (skipRestoreFocusRef.current) {
              skipRestoreFocusRef.current = false
              event.preventDefault()
            }
          }}
          className="fixed top-[13vh] left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-[580px] -translate-x-1/2 flex-col overflow-hidden rounded-lg border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] text-[var(--xd-ink)] shadow-2xl outline-none"
        >
          <DialogPrimitive.Title className="sr-only">
            Command palette
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            Search documents, folders, chat threads, settings, or run workspace
            commands using arrow keys and Enter.
          </DialogPrimitive.Description>

          <div className="flex h-11 items-center gap-2.5 border-b border-[var(--xd-border)] px-3.5">
            <Search
              aria-hidden="true"
              className="size-4 shrink-0 text-[var(--xd-ink-muted)]"
            />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={true}
              aria-autocomplete="list"
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              aria-label="Search commands and workspace items"
              value={query}
              onChange={(event) => handleQueryChange(event.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder={placeholder}
              spellCheck={false}
              autoComplete="off"
              className="h-full min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--xd-ink)] placeholder:text-[var(--xd-ink-muted)] outline-none"
            />
            {isLoading && (
              <Loader2
                aria-label="Loading search results"
                className="size-3.5 shrink-0 animate-spin text-[var(--xd-accent)]"
              />
            )}
            {query.length > 0 && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  handleQueryChange('')
                  inputRef.current?.focus({ preventScroll: true })
                }}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--xd-ink-muted)] transition-colors hover:bg-[var(--xd-surface-hover)] hover:text-[var(--xd-ink)]"
              >
                <X className="size-3.5" />
              </button>
            )}
            <button
              type="button"
              aria-label="Close command palette"
              onClick={() => onOpenChange(false)}
              className="xd-mono hidden h-5 shrink-0 items-center rounded border border-[var(--xd-border)] bg-[var(--xd-rail)] px-1.5 text-[10px] text-[var(--xd-ink-muted)] transition-colors hover:border-[var(--xd-border-strong)] hover:text-[var(--xd-ink)] sm:inline-flex"
            >
              Esc
            </button>
          </div>

          <div role="status" aria-live="polite" className="sr-only">
            {liveAnnouncement}
          </div>

          <div
            id={listboxId}
            role="listbox"
            aria-label="Command results"
            className="max-h-[min(420px,56vh)] overflow-y-auto py-1.5"
          >
            {isLoading && flatItems.length === 0 ? (
              <div
                data-testid="command-palette-loading"
                className="space-y-1.5 px-3 py-3"
              >
                <div className="flex items-center gap-2 text-[12px] text-[var(--xd-ink-muted)]">
                  <Loader2 className="size-3.5 animate-spin text-[var(--xd-accent)]" />
                  <span>Searching workspace…</span>
                </div>
                {[0, 1, 2].map((skeleton) => (
                  <div
                    key={skeleton}
                    aria-hidden="true"
                    className="flex h-10 items-center gap-2.5 rounded-md border border-[var(--xd-border-subtle)] bg-[var(--xd-rail)] px-2.5"
                  >
                    <div className="size-6 rounded bg-[var(--xd-elevated)]" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-2.5 w-2/5 rounded bg-[var(--xd-elevated)]" />
                      <div className="h-2 w-3/5 rounded bg-[var(--xd-surface-hover)]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : flatItems.length === 0 && hasErrors ? (
              <div
                role="alert"
                data-testid="command-palette-error"
                className="flex flex-col items-center justify-center px-6 py-10 text-center"
              >
                <div className="flex size-9 items-center justify-center rounded-md border border-[var(--xd-danger)]/35 bg-[var(--xd-danger-soft)] text-[var(--xd-danger)]">
                  <AlertCircle className="size-4" />
                </div>
                <p className="mt-3 text-[13px] font-medium text-[var(--xd-ink)]">
                  {hasDriveSearchError
                    ? 'Unable to search Drive'
                    : 'Unable to load command results'}
                </p>
                <p className="mt-1 max-w-xs text-[12px] text-[var(--xd-ink-muted)]">
                  {primaryErrorMessage}
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleRetryFailedSources}
                    className="inline-flex h-7 items-center gap-1.5 rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-2.5 text-[11.5px] font-medium text-[var(--xd-ink)] transition-colors hover:bg-[var(--xd-surface-hover)]"
                  >
                    <RotateCcw className="size-3" />
                    <span>Try again</span>
                  </button>
                  {normalizedQuery.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        handleQueryChange('')
                        inputRef.current?.focus({ preventScroll: true })
                      }}
                      className="inline-flex h-7 items-center rounded border border-[var(--xd-border)] bg-[var(--xd-rail)] px-2.5 text-[11.5px] font-medium text-[var(--xd-ink-secondary)] transition-colors hover:bg-[var(--xd-surface-hover)] hover:text-[var(--xd-ink)]"
                    >
                      Clear search
                    </button>
                  )}
                </div>
              </div>
            ) : flatItems.length === 0 ? (
              <div
                data-testid="command-palette-empty"
                className="flex flex-col items-center justify-center px-6 py-10 text-center"
              >
                <div className="flex size-9 items-center justify-center rounded-md border border-[var(--xd-border)] bg-[var(--xd-rail)] text-[var(--xd-ink-muted)]">
                  <Search className="size-4" />
                </div>
                <p className="mt-3 text-[13px] font-medium text-[var(--xd-ink)]">
                  {emptyStateTitle ??
                    (normalizedQuery
                      ? `No results for "${normalizedQuery}"`
                      : 'No commands available')}
                </p>
                <p className="mt-1 max-w-xs text-[12px] text-[var(--xd-ink-muted)]">
                  {emptyStateHint}
                </p>
                {normalizedQuery.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      handleQueryChange('')
                      inputRef.current?.focus({ preventScroll: true })
                    }}
                    className="mt-3 inline-flex h-7 items-center rounded border border-[var(--xd-border)] bg-[var(--xd-rail)] px-2.5 text-[11.5px] font-medium text-[var(--xd-ink-secondary)] transition-colors hover:bg-[var(--xd-surface-hover)] hover:text-[var(--xd-ink)]"
                  >
                    Clear search
                  </button>
                )}
              </div>
            ) : (
              visibleGroups.map((group) => {
                const groupHeadingId = `${listboxId}-group-${group.id}`
                return (
                  <div
                    key={group.id}
                    role="group"
                    aria-labelledby={groupHeadingId}
                    className="pb-1 last:pb-0"
                  >
                    <div
                      id={groupHeadingId}
                      className="px-3.5 pt-2 pb-1 text-[11px] font-medium text-[var(--xd-ink-muted)]"
                    >
                      {group.label}
                    </div>
                    {group.items.map((entry) => {
                      const optionIndex = globalOptionIndex
                      globalOptionIndex += 1
                      const optionId = `${listboxId}-opt-${optionIndex}`
                      const isActive = optionIndex === activeIndex
                      const { item } = entry
                      const hasSnippet = Boolean(item.snippet)

                      return (
                        <button
                          key={item.id}
                          ref={(node) => {
                            if (node) {
                              optionRefs.current.set(optionIndex, node)
                            } else {
                              optionRefs.current.delete(optionIndex)
                            }
                          }}
                          id={optionId}
                          type="button"
                          role="option"
                          tabIndex={-1}
                          aria-label={[
                            item.label,
                            item.snippet,
                            item.subtitle,
                            item.badge,
                          ]
                            .filter(Boolean)
                            .join(', ')}
                          aria-selected={isActive}
                          aria-disabled={item.disabled || undefined}
                          disabled={item.disabled}
                          onMouseMove={() => {
                            if (!item.disabled && activeIndex !== optionIndex) {
                              selectIndex(optionIndex)
                            }
                          }}
                          onClick={() => runItem(item)}
                          className={cn(
                            'mx-1.5 flex w-[calc(100%-0.75rem)] gap-2.5 rounded-md px-2.5 text-left transition-colors outline-none',
                            hasSnippet
                              ? 'items-start py-2'
                              : 'items-center py-1.5',
                            isActive
                              ? 'bg-[var(--xd-surface-active)] text-[var(--xd-ink)]'
                              : 'text-[var(--xd-ink-secondary)] hover:bg-[var(--xd-surface-hover)] hover:text-[var(--xd-ink)]',
                            item.disabled && 'cursor-not-allowed opacity-45',
                          )}
                        >
                          <span
                            className={cn(
                              'flex size-7 shrink-0 items-center justify-center rounded border transition-colors',
                              hasSnippet && 'mt-0.5',
                              isActive
                                ? 'border-[var(--xd-accent-border)] bg-[var(--xd-accent-soft)] text-[var(--xd-accent)]'
                                : 'border-[var(--xd-border)] bg-[var(--xd-rail)] text-[var(--xd-ink-muted)]',
                            )}
                          >
                            {item.icon ?? <Search className="h-3.5 w-3.5" />}
                          </span>

                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] font-medium text-[var(--xd-ink)]">
                              <HighlightedLabel
                                text={item.label}
                                ranges={entry.labelRanges}
                              />
                            </span>
                            {item.snippet && (
                              <span className="mt-0.5 line-clamp-2 block text-[11.5px] leading-snug text-[var(--xd-ink-secondary)]">
                                <HighlightedLabel
                                  text={item.snippet}
                                  ranges={item.snippetRanges ?? []}
                                />
                              </span>
                            )}
                            {item.subtitle && (
                              <span
                                className={cn(
                                  'block truncate text-[11px] text-[var(--xd-ink-muted)]',
                                  hasSnippet && 'mt-0.5',
                                )}
                              >
                                {item.subtitle}
                              </span>
                            )}
                          </span>

                          <span
                            className={cn(
                              'flex shrink-0 items-center gap-1.5',
                              hasSnippet && 'mt-0.5',
                            )}
                          >
                            {item.badge && (
                              <span className="rounded border border-[var(--xd-border)] bg-[var(--xd-rail)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--xd-ink-secondary)]">
                                {item.badge}
                              </span>
                            )}
                            {item.shortcut && item.shortcut.length > 0 ? (
                              <span className="inline-flex items-center gap-0.5">
                                {item.shortcut.map((key, keyIdx) => (
                                  <kbd
                                    key={keyIdx}
                                    className="xd-mono inline-flex h-5 min-w-5 items-center justify-center rounded border border-[var(--xd-border)] bg-[var(--xd-rail)] px-1 text-[10px] text-[var(--xd-ink-muted)]"
                                  >
                                    {key}
                                  </kbd>
                                ))}
                              </span>
                            ) : (
                              isActive && (
                                <CornerDownLeft
                                  aria-hidden="true"
                                  className="size-3.5 text-[var(--xd-ink-muted)]"
                                />
                              )
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )
              })
            )}

            {isLoading && flatItems.length > 0 && (
              <div
                data-testid="command-palette-async-pending"
                className="mx-1.5 mt-1 flex items-center gap-2 rounded-md border border-[var(--xd-border-subtle)] bg-[var(--xd-rail)] px-2.5 py-1.5 text-[11.5px] text-[var(--xd-ink-muted)]"
              >
                <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--xd-accent)]" />
                <span>
                  {isOnlyDriveSearchPending
                    ? 'Searching Drive…'
                    : 'Searching additional sources…'}
                </span>
              </div>
            )}

            {!isLoading && flatItems.length > 0 && hasErrors && (
              <div
                role="alert"
                data-testid="command-palette-error"
                className="mx-1.5 mt-1 flex items-center justify-between gap-2 rounded-md border border-[var(--xd-danger)]/35 bg-[var(--xd-danger-soft)]/45 px-2.5 py-1.5 text-[11.5px] text-[var(--xd-ink)]"
              >
                <span className="min-w-0 truncate text-[var(--xd-ink-secondary)]">
                  {hasDriveSearchError
                    ? `Drive search error: ${primaryErrorMessage}`
                    : primaryErrorMessage}
                </span>
                <button
                  type="button"
                  onClick={handleRetryFailedSources}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-2 text-[11px] font-medium text-[var(--xd-ink)] transition-colors hover:bg-[var(--xd-surface-hover)]"
                >
                  <RotateCcw className="size-3" />
                  <span>Retry</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--xd-border)] bg-[var(--xd-rail)] px-3.5 py-2 text-[11px] text-[var(--xd-ink-muted)]">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <kbd className="xd-mono rounded border border-[var(--xd-border)] bg-[var(--xd-canvas)] px-1 py-0.2 text-[10px]">
                  ↑↓
                </kbd>
                <span>Navigate</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="xd-mono rounded border border-[var(--xd-border)] bg-[var(--xd-canvas)] px-1 py-0.2 text-[10px]">
                  ↵
                </kbd>
                <span>Select</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="xd-mono rounded border border-[var(--xd-border)] bg-[var(--xd-canvas)] px-1 py-0.2 text-[10px]">
                  Esc
                </kbd>
                <span>Close</span>
              </span>
            </div>

            <span className="xd-tabular">
              {isLoading
                ? 'Searching…'
                : queryState.errors.length > 0
                  ? `${flatItems.length} result${flatItems.length === 1 ? '' : 's'} · source warning`
                  : `${flatItems.length} result${flatItems.length === 1 ? '' : 's'}`}
            </span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
