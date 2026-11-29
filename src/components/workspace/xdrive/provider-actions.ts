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
import type { XDriveWorkspaceContext } from './context'

export function bindProviderActions(ctx: XDriveWorkspaceContext) {
  ctx.applyLiveAntigravityStatus = function applyLiveAntigravityStatus(
    status: AntigravityRuntimeStatus,
  ) {
    const { setAntigravityStatus, setModelId, setRoles, setSubscriptions } = ctx

    setAntigravityStatus(status)
    setSubscriptions((prev) =>
      applyAntigravityStatusToSubscriptions(prev, status),
    )
    if (status.authenticated) {
      const preferred = status.currentModelId
        ? toXDriveAntigravityModelId(status.currentModelId)
        : status.models[0]
          ? toXDriveAntigravityModelId(status.models[0].id)
          : 'antigravity/default'
      setModelId((current) =>
        current === 'antigravity/default' ||
        (!current.startsWith('antigravity/') &&
          !isOpenCodeModelId(current) &&
          !isGrokBuildModelId(current))
          ? preferred
          : current,
      )
      setRoles((prev) => ({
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

  ctx.applyLiveOpenCodeGoStatus = function applyLiveOpenCodeGoStatus(
    status: OpenCodeGoRuntimeStatus,
  ) {
    const { setModelId, setOpenCodeGoStatus, setRoles, setSubscriptions } = ctx

    setOpenCodeGoStatus(status)
    setSubscriptions((prev) =>
      applyOpenCodeGoStatusToSubscriptions(prev, status),
    )
    if (isOpenCodeUsable(status)) {
      const preferred = status.currentModelId
        ? toXDriveOpenCodeGoModelId(status.currentModelId)
        : status.models[0]
          ? toXDriveOpenCodeGoModelId(status.models[0].id)
          : 'opencode-go/glm-5.3'
      setModelId((current) =>
        current === 'antigravity/default' ? preferred : current,
      )
      setRoles((prev) => ({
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

  ctx.applyLiveGrokBuildStatus = function applyLiveGrokBuildStatus(
    status: GrokBuildRuntimeStatus,
  ) {
    const { setGrokBuildStatus, setModelId, setRoles, setSubscriptions } = ctx

    setGrokBuildStatus(status)
    setSubscriptions((prev) =>
      applyGrokBuildStatusToSubscriptions(prev, status),
    )
    if (status.authenticated) {
      const preferred = status.currentModelId
        ? toXDriveGrokBuildModelId(status.currentModelId)
        : status.models[0]
          ? toXDriveGrokBuildModelId(status.models[0].id)
          : 'grok-build/grok-4.7'
      setModelId((current) =>
        current === 'antigravity/default' ? preferred : current,
      )
      setRoles((prev) => ({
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

  ctx.refreshGrokBuild = async function refreshGrokBuild(
    forceRefresh: boolean = true,
  ) {
    const { applyLiveGrokBuildStatus, setGrokBuildBusy, setGrokBuildError } =
      ctx

    setGrokBuildBusy('refresh')
    setGrokBuildError(null)
    try {
      const status = await fetchGrokBuildStatus(forceRefresh)
      applyLiveGrokBuildStatus(status)
    } catch (error) {
      setGrokBuildError(
        error instanceof Error
          ? error.message
          : 'Could not reach Grok Build ACP backend.',
      )
    } finally {
      setGrokBuildBusy(null)
    }
  }

  ctx.refreshOpenCodeGo = async function refreshOpenCodeGo(
    forceRefresh: boolean = true,
  ) {
    const { applyLiveOpenCodeGoStatus, setOpenCodeGoBusy, setOpenCodeGoError } =
      ctx

    setOpenCodeGoBusy('refresh')
    setOpenCodeGoError(null)
    try {
      const status = await fetchOpenCodeGoStatus(forceRefresh)
      applyLiveOpenCodeGoStatus(status)
    } catch (error) {
      setOpenCodeGoError(
        error instanceof Error
          ? error.message
          : 'Could not reach OpenCode backend.',
      )
    } finally {
      setOpenCodeGoBusy(null)
    }
  }

  ctx.refreshAntigravity = async function refreshAntigravity() {
    const {
      applyLiveAntigravityStatus,
      setAntigravityBusy,
      setAntigravityError,
    } = ctx

    setAntigravityBusy('refresh')
    setAntigravityError(null)
    try {
      const status = await fetchAntigravityStatus()
      applyLiveAntigravityStatus(status)
    } catch (error) {
      setAntigravityError(
        error instanceof Error
          ? error.message
          : 'Could not reach Antigravity ACP backend.',
      )
    } finally {
      setAntigravityBusy(null)
    }
  }

  ctx.handleAuthenticateAntigravity =
    async function handleAuthenticateAntigravity(
      methodId: AntigravityAuthMethodId | string,
      options?: { apiKey?: string },
    ) {
      const {
        applyLiveAntigravityStatus,
        setAgentStatus,
        setAntigravityBusy,
        setAntigravityError,
      } = ctx

      setAntigravityBusy(methodId)
      setAntigravityError(null)
      try {
        const status = await authenticateAntigravity(methodId, options)
        applyLiveAntigravityStatus(status)
        if (status.authenticated) {
          setAgentStatus(
            `Connected Google Antigravity (${status.tier || 'Google AI Plan'}) with ${status.models.length || 1} model${status.models.length === 1 ? '' : 's'}.`,
          )
        }
      } catch (error) {
        setAntigravityError(
          error instanceof Error
            ? error.message
            : 'Google Antigravity sign-in failed.',
        )
      } finally {
        setAntigravityBusy(null)
      }
    }

  ctx.handleLogoutAntigravity = async function handleLogoutAntigravity() {
    const {
      applyLiveAntigravityStatus,
      setAgentStatus,
      setAntigravityBusy,
      setAntigravityError,
    } = ctx

    setAntigravityBusy('logout')
    setAntigravityError(null)
    try {
      const status = await logoutAntigravity()
      applyLiveAntigravityStatus(status)
      setAgentStatus('Signed out of Google Antigravity.')
    } catch (error) {
      setAntigravityError(
        error instanceof Error ? error.message : 'Sign-out failed.',
      )
    } finally {
      setAntigravityBusy(null)
    }
  }

  ctx.handleInstallAntigravityBinary =
    async function handleInstallAntigravityBinary() {
      const {
        applyLiveAntigravityStatus,
        setAgentStatus,
        setAntigravityBusy,
        setAntigravityError,
      } = ctx

      setAntigravityBusy('install')
      setAntigravityError(null)
      try {
        const status = await installAntigravityBinary()
        applyLiveAntigravityStatus(status)
        setAgentStatus(
          'Installed official Google Antigravity ACP binary from the ACP Registry.',
        )
      } catch (error) {
        setAntigravityError(
          error instanceof Error
            ? error.message
            : 'Failed to install official Antigravity ACP binary.',
        )
      } finally {
        setAntigravityBusy(null)
      }
    }
}
