import type { PrimaryNavId } from '#/components/design-system'
import {
  appendQueryParams,
  chatThreadHref,
  docHref,
  folderIdHref,
  navHref,
  serializeSelectedNodeIds,
} from '#/lib/routing'
import type {
  CanvasInteractionMode,
  MarbleDocumentFile,
  SelectedMarbleElement,
  SharePermissionLevel,
} from '#/lib/types'
import { isMeaningfulChatThread } from '../workspace-model'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindNavigation(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.patchFile = function patchFile(
    id: string,
    updater: (doc: MarbleDocumentFile) => MarbleDocumentFile,
  ) {
    deps.allDocsRef.current = deps.allDocsRef.current.map((doc) =>
      doc.id === id ? updater(doc) : doc,
    )
    deps.setDocs((prev) =>
      prev.some((doc) => doc.id === id)
        ? prev.map((doc) => (doc.id === id ? updater(doc) : doc))
        : prev,
    )
  }

  api.navigateWithGlobalSearch = function navigateWithGlobalSearch(
    pathname: string,
    extraSearch?: Record<string, string | undefined>,
    options?: { replace?: boolean },
  ) {
    const currentAi = deps.latestLocationRef.current.search.ai
    const nextSearch = deps.cleanRouteSearch({
      ...(currentAi ? { ai: currentAi } : {}),
      ...extraSearch,
    })
    deps.latestLocationRef.current = {
      pathname,
      search: nextSearch,
    }
    void deps.router.navigate({
      href: appendQueryParams(pathname, nextSearch),
      replace: options?.replace ?? false,
    })
  }

  api.visit = function visit(
    tabId: 'home' | string,
    nextNav: PrimaryNavId,
    options?: { role?: SharePermissionLevel; replace?: boolean },
  ) {
    deps.setLocalActiveTabId(tabId)
    deps.setLocalNav(nextNav)
    deps.setTrail((prev) => {
      const trimmed = prev.places.slice(0, prev.cursor + 1)
      const last = trimmed.at(-1)
      if (last && last.tabId === tabId && last.nav === nextNav) return prev
      const places = [...trimmed, { tabId, nav: nextNav }]
      return { cursor: places.length - 1, places }
    })
    if (!deps.isRouted) return
    if (tabId !== 'home') {
      const targetDoc =
        deps.allDocsRef.current.find((doc) => doc.id === tabId) ??
        deps.findDoc(tabId)
      const targetPath = targetDoc
        ? docHref(targetDoc)
        : `/d/${encodeURIComponent(tabId)}`
      api.navigateWithGlobalSearch(
        targetPath,
        options?.role ? { role: options.role } : undefined,
        { replace: options?.replace },
      )
      return
    }
    if (nextNav === 'drive' && deps.currentFolderId) {
      api.navigateWithGlobalSearch(
        folderIdHref(deps.currentFolderId, deps.foldersRef.current),
        undefined,
        { replace: options?.replace },
      )
      return
    }
    if (nextNav === 'chat') {
      const activeThread = deps.chatThreadsRef.current.find(
        (t) => t.id === deps.activeChatThreadIdRef.current,
      )
      const targetChatPath =
        activeThread && isMeaningfulChatThread(activeThread)
          ? chatThreadHref(activeThread.id)
          : '/chat'
      api.navigateWithGlobalSearch(targetChatPath, undefined, {
        replace: options?.replace,
      })
      return
    }
    api.navigateWithGlobalSearch(navHref(nextNav), undefined, {
      replace: options?.replace,
    })
  }

  api.go = function go(delta: -1 | 1) {
    if (deps.isRouted) {
      if (delta === -1) {
        deps.router.history.back()
      } else {
        deps.router.history.forward()
      }
      return
    }
    const cursor = deps.trail.cursor + delta
    const place = deps.trail.places.at(cursor)
    if (!place) return
    deps.setTrail({ ...deps.trail, cursor })
    deps.setLocalActiveTabId(place.tabId)
    deps.setLocalNav(place.nav)
  }

  api.openDocument = function openDocument(
    id: string,
    options?: { role?: SharePermissionLevel; doc?: MarbleDocumentFile },
  ) {
    deps.setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
    if (options?.role) {
      deps.setLocalSimulatedRole(options.role)
    }
    if (deps.isRouted) {
      const targetDoc =
        options?.doc ??
        deps.allDocsRef.current.find((doc) => doc.id === id) ??
        deps.findDoc(id)
      const targetPath = targetDoc
        ? docHref(targetDoc)
        : `/d/${encodeURIComponent(id)}`
      api.navigateWithGlobalSearch(
        targetPath,
        options?.role ? { role: options.role } : undefined,
      )
      return
    }
    api.visit(id, deps.nav, { role: options?.role })
  }

  api.closeTab = function closeTab(id: string) {
    deps.setOpenTabIds((prev) => prev.filter((tabId) => tabId !== id))
    if (deps.activeTabRef.current !== id) return
    const remaining = deps.openTabIds.filter((tabId) => tabId !== id)
    const fallbackId = remaining[remaining.length - 1]
    if (fallbackId) {
      api.visit(fallbackId, deps.nav)
    } else if (deps.isRouted) {
      api.navigateWithGlobalSearch('/drive')
    } else {
      api.visit('home', deps.nav)
    }
  }

  api.setMode = function setMode(id: string, next: CanvasInteractionMode) {
    deps.setModes((prev) => ({ ...prev, [id]: next }))
    if (deps.isRouted && deps.activeTabRef.current === id) {
      api.updateRouteSearch((prev) => ({
        ...prev,
        mode: next === 'direct' ? undefined : next,
      }))
    }
  }

  api.setDocSelection = function setDocSelection(
    id: string,
    elements: SelectedMarbleElement[],
  ) {
    deps.setSelection((prev) => ({ ...prev, [id]: elements }))
    if (deps.isRouted && deps.activeTabRef.current === id) {
      api.updateRouteSearch(
        (prev) => ({
          ...prev,
          node: serializeSelectedNodeIds(elements.map((el) => el.id)),
        }),
        { replace: true },
      )
    }
  }
}
