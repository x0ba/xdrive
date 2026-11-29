import type { NewAppMode, PrimaryNavId } from '#/components/design-system'
import {
  appendQueryParams,
  chatThreadHref,
  docHref,
  folderIdHref,
  navHref,
  newAppModeToModal,
  serializeSelectedNodeIds,
} from '#/lib/routing'
import type { AiSidebarTab, CombinedWorkspaceSearch } from '#/lib/routing'
import {
  buildClientSearchIndex,
  DriveSearchError,
  fetchDriveSearch,
} from '#/lib/search'
import type {
  SearchDriveOptions,
  SearchFilterType,
  SearchResultItem,
} from '#/lib/search'
import type {
  CanvasInteractionMode,
  MarbleDocumentFile,
  SelectedMarbleElement,
  SharePermissionLevel,
} from '#/lib/types'
import { isMeaningfulChatThread } from './chat-threads'
import type { XDriveWorkspaceContext } from './context'
import type { SimulatedRole } from './types'

export function bindRoutingActions(ctx: XDriveWorkspaceContext) {
  ctx.cleanRouteSearch = (
    raw: Record<string, unknown>,
  ): Record<string, string> => {
    const cleaned: Record<string, string> = {}
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === 'string' && value.trim().length > 0) {
        cleaned[key] = value
      }
    }
    return cleaned
  }

  ctx.updateRouteSearch = function updateRouteSearch(
    updater: (prev: CombinedWorkspaceSearch) => CombinedWorkspaceSearch,
    options?: { replace?: boolean },
  ) {
    const { cleanRouteSearch, isRouted, latestLocationRef, router } = ctx

    if (!isRouted) return
    const current = latestLocationRef.current
    const prevCleaned = cleanRouteSearch(
      current.search as Record<string, unknown>,
    )
    const nextCleaned = cleanRouteSearch(
      updater(current.search) as Record<string, unknown>,
    )
    const prevHref = appendQueryParams(current.pathname, prevCleaned)
    const nextHref = appendQueryParams(current.pathname, nextCleaned)
    if (nextHref === prevHref) return
    latestLocationRef.current = {
      pathname: current.pathname,
      search: nextCleaned,
    }
    void router.navigate({
      href: nextHref,
      replace: options?.replace ?? false,
    })
  }

  ctx.buildCurrentHrefWithSearch = function buildCurrentHrefWithSearch(
    patch: Partial<Record<keyof CombinedWorkspaceSearch, string | undefined>>,
  ): string {
    const { routeSearch, workspaceRoute } = ctx

    const pathname = workspaceRoute?.pathname ?? '/drive'
    const merged: Record<string, string | undefined> = {
      ...(routeSearch as Record<string, string | undefined>),
      ...patch,
    }
    return appendQueryParams(pathname, merged)
  }

  ctx.setAiSidebarOpen = function setAiSidebarOpen(
    next: boolean | ((prev: boolean) => boolean),
  ) {
    const {
      aiSidebarOpen,
      isRouted,
      setLocalAiSidebarOpen,
      updateRouteSearch,
    } = ctx

    const resolved = typeof next === 'function' ? next(aiSidebarOpen) : next
    if (!isRouted) {
      setLocalAiSidebarOpen(resolved)
      return
    }
    updateRouteSearch((prev) => ({
      ...prev,
      ai: resolved ? (prev.ai ?? 'chat') : undefined,
    }))
  }

  ctx.setAiSidebarTab = function setAiSidebarTab(next: AiSidebarTab) {
    const { isRouted, setLocalAiSidebarTab, updateRouteSearch } = ctx

    if (!isRouted) {
      setLocalAiSidebarTab(next)
      return
    }
    updateRouteSearch((prev) => ({ ...prev, ai: next }))
  }

  ctx.setNewAppModalMode = function setNewAppModalMode(
    next: NewAppMode | null,
  ) {
    const { isRouted, setLocalNewAppModalMode, updateRouteSearch } = ctx

    if (!isRouted) {
      setLocalNewAppModalMode(next)
      return
    }
    updateRouteSearch((prev) => ({
      ...prev,
      modal: next
        ? newAppModeToModal(next)
        : prev.modal === 'new-agent' || prev.modal === 'new-template'
          ? undefined
          : prev.modal,
      shareDoc: next ? undefined : prev.shareDoc,
    }))
  }

  ctx.setImportModalOpen = function setImportModalOpen(open: boolean) {
    const {
      isRouted,
      setImportSubmitError,
      setLocalImportModalOpen,
      updateRouteSearch,
    } = ctx

    setImportSubmitError(null)
    if (!isRouted) {
      setLocalImportModalOpen(open)
      return
    }
    updateRouteSearch((prev) => ({
      ...prev,
      modal: open ? 'import' : prev.modal === 'import' ? undefined : prev.modal,
      shareDoc: open ? undefined : prev.shareDoc,
    }))
  }

  ctx.setShareId = function setShareId(
    next: string | null | ((prev: string | null) => string | null),
  ) {
    const { activeDoc, isRouted, setLocalShareId, shareId, updateRouteSearch } =
      ctx

    const resolved = typeof next === 'function' ? next(shareId) : next
    if (!isRouted) {
      setLocalShareId(resolved)
      return
    }
    updateRouteSearch((prev) => ({
      ...prev,
      modal: resolved
        ? 'share'
        : prev.modal === 'share'
          ? undefined
          : prev.modal,
      shareDoc:
        resolved && (!activeDoc || resolved !== activeDoc.id)
          ? resolved
          : undefined,
    }))
  }

  ctx.setSimulatedRole = function setSimulatedRole(next: SimulatedRole) {
    const { isRouted, routeMatch, setLocalSimulatedRole, updateRouteSearch } =
      ctx

    if (!isRouted) {
      setLocalSimulatedRole(next)
      return
    }
    setLocalSimulatedRole(next)
    if (routeMatch?.kind === 'doc') {
      updateRouteSearch(
        (prev) => ({
          ...prev,
          role: next === 'owner' ? undefined : next,
        }),
        { replace: true },
      )
    }
  }

  ctx.setSearchQuery = function setSearchQuery(next: string) {
    const { isRouted, setLocalSearchQuery, updateRouteSearch } = ctx

    setLocalSearchQuery(next)
    if (!isRouted) return
    updateRouteSearch(
      (prev) => ({
        ...prev,
        q: next.trim() ? next : undefined,
      }),
      { replace: true },
    )
  }

  ctx.setSearchTypeFilter = function setSearchTypeFilter(
    next: SearchFilterType,
  ) {
    const { isRouted, setLocalSearchTypeFilter, updateRouteSearch } = ctx

    setLocalSearchTypeFilter(next)
    if (!isRouted) return
    updateRouteSearch(
      (prev) => ({
        ...prev,
        type: next === 'all' ? undefined : next,
      }),
      { replace: true },
    )
  }

  ctx.setSearchIncludeTrash = function setSearchIncludeTrash(next: boolean) {
    const { isRouted, setLocalSearchIncludeTrash, updateRouteSearch } = ctx

    setLocalSearchIncludeTrash(next)
    if (!isRouted) return
    updateRouteSearch(
      (prev) => ({
        ...prev,
        trash: next ? '1' : undefined,
      }),
      { replace: true },
    )
  }

  ctx.searchClientFallback = function searchClientFallback(
    options: SearchDriveOptions,
  ) {
    const { allDocsRef, chatThreadsRef, clientSearchIndexRef, foldersRef } = ctx

    const currentDocs = allDocsRef.current
    const currentFolders = foldersRef.current
    const currentThreads = chatThreadsRef.current
    const cached = clientSearchIndexRef.current
    const index =
      cached &&
      cached.docs === currentDocs &&
      cached.folders === currentFolders &&
      cached.chatThreads === currentThreads
        ? cached.index
        : buildClientSearchIndex({
            docs: currentDocs,
            folders: currentFolders,
            chatThreads: currentThreads,
          })
    if (!cached || cached.index !== index) {
      clientSearchIndexRef.current = {
        docs: currentDocs,
        folders: currentFolders,
        chatThreads: currentThreads,
        index,
      }
    }
    return index.search(options)
  }

  ctx.runWorkspaceSearch = async function runWorkspaceSearch(
    options: SearchDriveOptions,
    signal?: AbortSignal,
  ) {
    const { searchClientFallback, syncWithServer } = ctx

    if (!syncWithServer) {
      return searchClientFallback(options)
    }
    try {
      return await fetchDriveSearch(options, { signal })
    } catch (error) {
      if (error instanceof DriveSearchError && error.code === 'UNAVAILABLE') {
        return searchClientFallback(options)
      }
      throw error
    }
  }

  ctx.openSearchResult = function openSearchResult(item: SearchResultItem) {
    const {
      handleSelectChatThread,
      isRouted,
      navigateToFolder,
      navigateWithGlobalSearch,
      openDocument,
      visit,
    } = ctx

    if (item.type === 'folder') {
      navigateToFolder(item.id)
      return
    }
    if (item.type === 'chat') {
      handleSelectChatThread(item.id)
      if (!isRouted) visit('home', 'chat')
      return
    }
    if (item.trashed) {
      if (isRouted) {
        navigateWithGlobalSearch(item.href)
      } else {
        visit('home', 'trash')
      }
      return
    }
    openDocument(item.id)
  }

  ctx.navigateWithGlobalSearch = function navigateWithGlobalSearch(
    pathname: string,
    extraSearch?: Record<string, string | undefined>,
    options?: { replace?: boolean },
  ) {
    const { cleanRouteSearch, latestLocationRef, router } = ctx

    const currentAi = latestLocationRef.current.search.ai
    const nextSearch = cleanRouteSearch({
      ...(currentAi ? { ai: currentAi } : {}),
      ...extraSearch,
    })
    latestLocationRef.current = {
      pathname,
      search: nextSearch,
    }
    void router.navigate({
      href: appendQueryParams(pathname, nextSearch),
      replace: options?.replace ?? false,
    })
  }

  ctx.visit = function visit(
    tabId: 'home' | string,
    nextNav: PrimaryNavId,
    options?: { role?: SharePermissionLevel; replace?: boolean },
  ) {
    const {
      activeChatThreadIdRef,
      allDocsRef,
      chatThreadsRef,
      currentFolderId,
      findDoc,
      foldersRef,
      isRouted,
      navigateWithGlobalSearch,
      setLocalActiveTabId,
      setLocalNav,
      setTrail,
    } = ctx

    setLocalActiveTabId(tabId)
    setLocalNav(nextNav)
    setTrail((prev) => {
      const trimmed = prev.places.slice(0, prev.cursor + 1)
      const last = trimmed.at(-1)
      if (last && last.tabId === tabId && last.nav === nextNav) return prev
      const places = [...trimmed, { tabId, nav: nextNav }]
      return { cursor: places.length - 1, places }
    })
    if (!isRouted) return
    if (tabId !== 'home') {
      const targetDoc =
        allDocsRef.current.find((doc) => doc.id === tabId) ?? findDoc(tabId)
      const targetPath = targetDoc
        ? docHref(targetDoc)
        : `/d/${encodeURIComponent(tabId)}`
      navigateWithGlobalSearch(
        targetPath,
        options?.role ? { role: options.role } : undefined,
        { replace: options?.replace },
      )
      return
    }
    if (nextNav === 'drive' && currentFolderId) {
      navigateWithGlobalSearch(
        folderIdHref(currentFolderId, foldersRef.current),
        undefined,
        { replace: options?.replace },
      )
      return
    }
    if (nextNav === 'chat') {
      const activeThread = chatThreadsRef.current.find(
        (t) => t.id === activeChatThreadIdRef.current,
      )
      const targetChatPath =
        activeThread && isMeaningfulChatThread(activeThread)
          ? chatThreadHref(activeThread.id)
          : '/chat'
      navigateWithGlobalSearch(targetChatPath, undefined, {
        replace: options?.replace,
      })
      return
    }
    navigateWithGlobalSearch(navHref(nextNav), undefined, {
      replace: options?.replace,
    })
  }

  ctx.go = function go(delta: -1 | 1) {
    const {
      isRouted,
      router,
      setLocalActiveTabId,
      setLocalNav,
      setTrail,
      trail,
    } = ctx

    if (isRouted) {
      if (delta === -1) {
        router.history.back()
      } else {
        router.history.forward()
      }
      return
    }
    const cursor = trail.cursor + delta
    const place = trail.places.at(cursor)
    if (!place) return
    setTrail({ ...trail, cursor })
    setLocalActiveTabId(place.tabId)
    setLocalNav(place.nav)
  }

  ctx.openDocument = function openDocument(
    id: string,
    options?: { role?: SharePermissionLevel; doc?: MarbleDocumentFile },
  ) {
    const {
      allDocsRef,
      findDoc,
      isRouted,
      nav,
      navigateWithGlobalSearch,
      setLocalSimulatedRole,
      setOpenTabIds,
      visit,
    } = ctx

    setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
    if (options?.role) {
      setLocalSimulatedRole(options.role)
    }
    if (isRouted) {
      const targetDoc =
        options?.doc ??
        allDocsRef.current.find((doc) => doc.id === id) ??
        findDoc(id)
      const targetPath = targetDoc
        ? docHref(targetDoc)
        : `/d/${encodeURIComponent(id)}`
      navigateWithGlobalSearch(
        targetPath,
        options?.role ? { role: options.role } : undefined,
      )
      return
    }
    visit(id, nav, { role: options?.role })
  }

  ctx.closeTab = function closeTab(id: string) {
    const {
      activeTabRef,
      isRouted,
      nav,
      navigateWithGlobalSearch,
      openTabIds,
      setOpenTabIds,
      visit,
    } = ctx

    setOpenTabIds((prev) => prev.filter((tabId) => tabId !== id))
    if (activeTabRef.current !== id) return
    const remaining = openTabIds.filter((tabId) => tabId !== id)
    const fallbackId = remaining[remaining.length - 1]
    if (fallbackId) {
      visit(fallbackId, nav)
    } else if (isRouted) {
      navigateWithGlobalSearch('/drive')
    } else {
      visit('home', nav)
    }
  }

  ctx.setMode = function setMode(id: string, next: CanvasInteractionMode) {
    const { activeTabRef, isRouted, setModes, updateRouteSearch } = ctx

    setModes((prev) => ({ ...prev, [id]: next }))
    if (isRouted && activeTabRef.current === id) {
      updateRouteSearch((prev) => ({
        ...prev,
        mode: next === 'direct' ? undefined : next,
      }))
    }
  }

  ctx.setDocSelection = function setDocSelection(
    id: string,
    elements: SelectedMarbleElement[],
  ) {
    const { activeTabRef, isRouted, setSelection, updateRouteSearch } = ctx

    setSelection((prev) => ({ ...prev, [id]: elements }))
    if (isRouted && activeTabRef.current === id) {
      updateRouteSearch(
        (prev) => ({
          ...prev,
          node: serializeSelectedNodeIds(elements.map((el) => el.id)),
        }),
        { replace: true },
      )
    }
  }
}
