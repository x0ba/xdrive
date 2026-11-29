import type { NewAppMode } from '#/components/design-system'
import { appendQueryParams, newAppModeToModal } from '#/lib/routing'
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
import type { SimulatedRole } from '../workspace-model'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindRouteState(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.updateRouteSearch = function updateRouteSearch(
    updater: (prev: CombinedWorkspaceSearch) => CombinedWorkspaceSearch,
    options?: { replace?: boolean },
  ) {
    if (!deps.isRouted) return
    const current = deps.latestLocationRef.current
    const prevCleaned = deps.cleanRouteSearch(
      current.search as Record<string, unknown>,
    )
    const nextCleaned = deps.cleanRouteSearch(
      updater(current.search) as Record<string, unknown>,
    )
    const prevHref = appendQueryParams(current.pathname, prevCleaned)
    const nextHref = appendQueryParams(current.pathname, nextCleaned)
    if (nextHref === prevHref) return
    deps.latestLocationRef.current = {
      pathname: current.pathname,
      search: nextCleaned,
    }
    void deps.router.navigate({
      href: nextHref,
      replace: options?.replace ?? false,
    })
  }

  api.buildCurrentHrefWithSearch = function buildCurrentHrefWithSearch(
    patch: Partial<Record<keyof CombinedWorkspaceSearch, string | undefined>>,
  ): string {
    const pathname = deps.workspaceRoute?.pathname ?? '/drive'
    const merged: Record<string, string | undefined> = {
      ...(deps.routeSearch as Record<string, string | undefined>),
      ...patch,
    }
    return appendQueryParams(pathname, merged)
  }

  api.setAiSidebarOpen = function setAiSidebarOpen(
    next: boolean | ((prev: boolean) => boolean),
  ) {
    const resolved =
      typeof next === 'function' ? next(deps.aiSidebarOpen) : next
    if (!deps.isRouted) {
      deps.setLocalAiSidebarOpen(resolved)
      return
    }
    api.updateRouteSearch((prev) => ({
      ...prev,
      ai: resolved ? (prev.ai ?? 'chat') : undefined,
    }))
  }

  api.setAiSidebarTab = function setAiSidebarTab(next: AiSidebarTab) {
    if (!deps.isRouted) {
      deps.setLocalAiSidebarTab(next)
      return
    }
    api.updateRouteSearch((prev) => ({ ...prev, ai: next }))
  }

  api.setNewAppModalMode = function setNewAppModalMode(
    next: NewAppMode | null,
  ) {
    if (!deps.isRouted) {
      deps.setLocalNewAppModalMode(next)
      return
    }
    api.updateRouteSearch((prev) => ({
      ...prev,
      modal: next
        ? newAppModeToModal(next)
        : prev.modal === 'new-agent' || prev.modal === 'new-template'
          ? undefined
          : prev.modal,
      shareDoc: next ? undefined : prev.shareDoc,
    }))
  }

  api.setImportModalOpen = function setImportModalOpen(open: boolean) {
    deps.setImportSubmitError(null)
    if (!deps.isRouted) {
      deps.setLocalImportModalOpen(open)
      return
    }
    api.updateRouteSearch((prev) => ({
      ...prev,
      modal: open ? 'import' : prev.modal === 'import' ? undefined : prev.modal,
      shareDoc: open ? undefined : prev.shareDoc,
    }))
  }

  api.setShareId = function setShareId(
    next: string | null | ((prev: string | null) => string | null),
  ) {
    const resolved = typeof next === 'function' ? next(deps.shareId) : next
    if (!deps.isRouted) {
      deps.setLocalShareId(resolved)
      return
    }
    api.updateRouteSearch((prev) => ({
      ...prev,
      modal: resolved
        ? 'share'
        : prev.modal === 'share'
          ? undefined
          : prev.modal,
      shareDoc:
        resolved && (!deps.activeDoc || resolved !== deps.activeDoc.id)
          ? resolved
          : undefined,
    }))
  }

  api.setSimulatedRole = function setSimulatedRole(next: SimulatedRole) {
    if (!deps.isRouted) {
      deps.setLocalSimulatedRole(next)
      return
    }
    deps.setLocalSimulatedRole(next)
    if (deps.routeMatch?.kind === 'doc') {
      api.updateRouteSearch(
        (prev) => ({
          ...prev,
          role: next === 'owner' ? undefined : next,
        }),
        { replace: true },
      )
    }
  }

  api.setSearchQuery = function setSearchQuery(next: string) {
    deps.setLocalSearchQuery(next)
    if (!deps.isRouted) return
    api.updateRouteSearch(
      (prev) => ({
        ...prev,
        q: next.trim() ? next : undefined,
      }),
      { replace: true },
    )
  }

  api.setSearchTypeFilter = function setSearchTypeFilter(
    next: SearchFilterType,
  ) {
    deps.setLocalSearchTypeFilter(next)
    if (!deps.isRouted) return
    api.updateRouteSearch(
      (prev) => ({
        ...prev,
        type: next === 'all' ? undefined : next,
      }),
      { replace: true },
    )
  }

  api.setSearchIncludeTrash = function setSearchIncludeTrash(next: boolean) {
    deps.setLocalSearchIncludeTrash(next)
    if (!deps.isRouted) return
    api.updateRouteSearch(
      (prev) => ({
        ...prev,
        trash: next ? '1' : undefined,
      }),
      { replace: true },
    )
  }

  api.searchClientFallback = function searchClientFallback(
    options: SearchDriveOptions,
  ) {
    const currentDocs = deps.allDocsRef.current
    const currentFolders = deps.foldersRef.current
    const currentThreads = deps.chatThreadsRef.current
    const cached = deps.clientSearchIndexRef.current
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
      deps.clientSearchIndexRef.current = {
        docs: currentDocs,
        folders: currentFolders,
        chatThreads: currentThreads,
        index,
      }
    }
    return index.search(options)
  }

  api.runWorkspaceSearch = async function runWorkspaceSearch(
    options: SearchDriveOptions,
    signal?: AbortSignal,
  ) {
    if (!deps.syncWithServer) {
      return api.searchClientFallback(options)
    }
    try {
      return await fetchDriveSearch(options, { signal })
    } catch (error) {
      if (error instanceof DriveSearchError && error.code === 'UNAVAILABLE') {
        return api.searchClientFallback(options)
      }
      throw error
    }
  }

  api.openSearchResult = function openSearchResult(item: SearchResultItem) {
    if (item.type === 'folder') {
      api.navigateToFolder(item.id)
      return
    }
    if (item.type === 'chat') {
      api.handleSelectChatThread(item.id)
      if (!deps.isRouted) api.visit('home', 'chat')
      return
    }
    if (item.trashed) {
      if (deps.isRouted) {
        api.navigateWithGlobalSearch(item.href)
      } else {
        api.visit('home', 'trash')
      }
      return
    }
    api.openDocument(item.id)
  }
}
