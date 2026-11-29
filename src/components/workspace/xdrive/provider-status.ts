import {
  applyAntigravityStatusToSubscriptions,
  authenticateAntigravity,
  fetchAntigravityStatus,
  installAntigravityBinary,
  logoutAntigravity,
} from '#/lib/ai/antigravity-client'
import { toXDriveAntigravityModelId } from '#/lib/ai/antigravity-types'
import type {
  AntigravityAuthMethodId,
  AntigravityRuntimeStatus,
} from '#/lib/ai/antigravity-types'
import {
  applyGrokBuildStatusToSubscriptions,
  fetchGrokBuildStatus,
} from '#/lib/ai/grok-build-client'
import {
  isGrokBuildModelId,
  toXDriveGrokBuildModelId,
} from '#/lib/ai/grok-build-types'
import type { GrokBuildRuntimeStatus } from '#/lib/ai/grok-build-types'
import {
  applyOpenCodeGoStatusToSubscriptions,
  fetchOpenCodeGoStatus,
  isOpenCodeUsable,
} from '#/lib/ai/opencode-go-client'
import {
  isOpenCodeModelId,
  toXDriveOpenCodeGoModelId,
} from '#/lib/ai/opencode-go-types'
import type { OpenCodeGoRuntimeStatus } from '#/lib/ai/opencode-go-types'
import type { WorkspaceApi, WorkspaceDeps } from './workspace-deps'

export function bindProviderStatus(deps: WorkspaceDeps, api: WorkspaceApi) {
  api.applyLiveAntigravityStatus = function applyLiveAntigravityStatus(
    status: AntigravityRuntimeStatus,
  ) {
    deps.setAntigravityStatus(status)
    deps.setSubscriptions((prev) =>
      applyAntigravityStatusToSubscriptions(prev, status),
    )
    if (status.authenticated) {
      const preferred = status.currentModelId
        ? toXDriveAntigravityModelId(status.currentModelId)
        : status.models[0]
          ? toXDriveAntigravityModelId(status.models[0].id)
          : 'antigravity/default'
      deps.setModelId((current) =>
        current === 'antigravity/default' ||
        (!current.startsWith('antigravity/') &&
          !isOpenCodeModelId(current) &&
          !isGrokBuildModelId(current))
          ? preferred
          : current,
      )
      deps.setRoles((prev) => ({
        implementation:
          prev.implementation === 'antigravity/default'
            ? preferred
            : prev.implementation,
        exploration:
          prev.exploration === 'antigravity/default'
            ? preferred
            : prev.exploration,
        review: prev.review === 'antigravity/default' ? preferred : prev.review,
        design: prev.design === 'antigravity/default' ? preferred : prev.design,
      }))
    }
  }

  api.applyLiveOpenCodeGoStatus = function applyLiveOpenCodeGoStatus(
    status: OpenCodeGoRuntimeStatus,
  ) {
    deps.setOpenCodeGoStatus(status)
    deps.setSubscriptions((prev) =>
      applyOpenCodeGoStatusToSubscriptions(prev, status),
    )
    if (isOpenCodeUsable(status)) {
      const preferred = status.currentModelId
        ? toXDriveOpenCodeGoModelId(status.currentModelId)
        : status.models[0]
          ? toXDriveOpenCodeGoModelId(status.models[0].id)
          : 'opencode-go/glm-5.3'
      deps.setModelId((current) =>
        current === 'antigravity/default' ? preferred : current,
      )
      deps.setRoles((prev) => ({
        implementation:
          prev.implementation === 'antigravity/default'
            ? preferred
            : prev.implementation,
        exploration:
          prev.exploration === 'antigravity/default'
            ? preferred
            : prev.exploration,
        review: prev.review === 'antigravity/default' ? preferred : prev.review,
        design: prev.design === 'antigravity/default' ? preferred : prev.design,
      }))
    }
  }

  api.applyLiveGrokBuildStatus = function applyLiveGrokBuildStatus(
    status: GrokBuildRuntimeStatus,
  ) {
    deps.setGrokBuildStatus(status)
    deps.setSubscriptions((prev) =>
      applyGrokBuildStatusToSubscriptions(prev, status),
    )
    if (status.authenticated) {
      const preferred = status.currentModelId
        ? toXDriveGrokBuildModelId(status.currentModelId)
        : status.models[0]
          ? toXDriveGrokBuildModelId(status.models[0].id)
          : 'grok-build/grok-4.7'
      deps.setModelId((current) =>
        current === 'antigravity/default' ? preferred : current,
      )
      deps.setRoles((prev) => ({
        implementation:
          prev.implementation === 'antigravity/default'
            ? preferred
            : prev.implementation,
        exploration:
          prev.exploration === 'antigravity/default'
            ? preferred
            : prev.exploration,
        review: prev.review === 'antigravity/default' ? preferred : prev.review,
        design: prev.design === 'antigravity/default' ? preferred : prev.design,
      }))
    }
  }

  api.refreshGrokBuild = async function refreshGrokBuild(forceRefresh = true) {
    deps.setGrokBuildBusy('refresh')
    deps.setGrokBuildError(null)
    try {
      const status = await fetchGrokBuildStatus(forceRefresh)
      api.applyLiveGrokBuildStatus(status)
    } catch (error) {
      deps.setGrokBuildError(
        error instanceof Error
          ? error.message
          : 'Could not reach Grok Build ACP backend.',
      )
    } finally {
      deps.setGrokBuildBusy(null)
    }
  }

  api.refreshOpenCodeGo = async function refreshOpenCodeGo(
    forceRefresh = true,
  ) {
    deps.setOpenCodeGoBusy('refresh')
    deps.setOpenCodeGoError(null)
    try {
      const status = await fetchOpenCodeGoStatus(forceRefresh)
      api.applyLiveOpenCodeGoStatus(status)
    } catch (error) {
      deps.setOpenCodeGoError(
        error instanceof Error
          ? error.message
          : 'Could not reach OpenCode backend.',
      )
    } finally {
      deps.setOpenCodeGoBusy(null)
    }
  }

  api.refreshAntigravity = async function refreshAntigravity() {
    deps.setAntigravityBusy('refresh')
    deps.setAntigravityError(null)
    try {
      const status = await fetchAntigravityStatus()
      api.applyLiveAntigravityStatus(status)
    } catch (error) {
      deps.setAntigravityError(
        error instanceof Error
          ? error.message
          : 'Could not reach Antigravity ACP backend.',
      )
    } finally {
      deps.setAntigravityBusy(null)
    }
  }

  api.handleAuthenticateAntigravity =
    async function handleAuthenticateAntigravity(
      methodId: AntigravityAuthMethodId | string,
      options?: { apiKey?: string },
    ) {
      deps.setAntigravityBusy(methodId)
      deps.setAntigravityError(null)
      try {
        const status = await authenticateAntigravity(methodId, options)
        api.applyLiveAntigravityStatus(status)
        if (status.authenticated) {
          deps.setAgentStatus(
            `Connected Google Antigravity (${status.tier || 'Google AI Plan'}) with ${status.models.length || 1} model${status.models.length === 1 ? '' : 's'}.`,
          )
        }
      } catch (error) {
        deps.setAntigravityError(
          error instanceof Error
            ? error.message
            : 'Google Antigravity sign-in failed.',
        )
      } finally {
        deps.setAntigravityBusy(null)
      }
    }

  api.handleLogoutAntigravity = async function handleLogoutAntigravity() {
    deps.setAntigravityBusy('logout')
    deps.setAntigravityError(null)
    try {
      const status = await logoutAntigravity()
      api.applyLiveAntigravityStatus(status)
      deps.setAgentStatus('Signed out of Google Antigravity.')
    } catch (error) {
      deps.setAntigravityError(
        error instanceof Error ? error.message : 'Sign-out failed.',
      )
    } finally {
      deps.setAntigravityBusy(null)
    }
  }

  api.handleInstallAntigravityBinary =
    async function handleInstallAntigravityBinary() {
      deps.setAntigravityBusy('install')
      deps.setAntigravityError(null)
      try {
        const status = await installAntigravityBinary()
        api.applyLiveAntigravityStatus(status)
        deps.setAgentStatus(
          'Installed official Google Antigravity ACP binary from the ACP Registry.',
        )
      } catch (error) {
        deps.setAntigravityError(
          error instanceof Error
            ? error.message
            : 'Failed to install official Antigravity ACP binary.',
        )
      } finally {
        deps.setAntigravityBusy(null)
      }
    }
}
