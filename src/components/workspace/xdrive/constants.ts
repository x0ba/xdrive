import type { CSSProperties } from 'react'
import type { MarbleAppCategory } from '#/lib/types'
import type { SimulatedRole } from './types'

export const YOU = { name: 'You', initials: 'YO' }

export const ROLE_LABEL: Record<SimulatedRole, string> = {
  owner: 'Owner',
  view_only: 'View only',
  comment_annotate: 'Propose',
  edit_no_ai: 'Edit only',
  edit_with_ai_byok: 'BYOK AI',
  edit_with_ai_shared: 'Shared AI',
}

export const SIM_ROLES: SimulatedRole[] = [
  'view_only',
  'comment_annotate',
  'edit_no_ai',
  'edit_with_ai_byok',
  'edit_with_ai_shared',
]

export const MODEL_FOR: Record<MarbleAppCategory, string> = {
  latex: 'Grok 4.7',
  notebook: 'Claude Sonnet',
  document: 'Gemini 4 Argon',
  slides: 'Grok 4.7',
  matrix: 'DeepSeek Flash',
  sandbox: 'Grok 4.7 Build Fast',
  whiteboard: 'Grok 4.7',
  custom: 'Grok 4.7',
}

export const LIGHT_VARS: CSSProperties = {
  colorScheme: 'light',
  ['--xd-canvas' as string]: '#ffffff',
  ['--xd-rail' as string]: '#f7f8fa',
  ['--xd-elevated' as string]: '#f1f3f7',
  ['--xd-surface-hover' as string]: '#eaeef4',
  ['--xd-surface-active' as string]: '#e2e7f0',
  ['--xd-glass' as string]: 'rgba(255, 255, 255, 0.86)',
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
  ['--xd-commit' as string]: '#1f9d6b',
  ['--xd-commit-soft' as string]: 'rgba(31, 157, 107, 0.12)',
  ['--xd-sketch' as string]: '#d9822b',
  ['--xd-sketch-soft' as string]: 'rgba(217, 130, 43, 0.14)',
  ['--xd-danger' as string]: '#e5484d',
  ['--xd-danger-soft' as string]: 'rgba(229, 72, 77, 0.12)',
  ['--background' as string]: '#ffffff',
  ['--foreground' as string]: '#0f131a',
  ['--border' as string]: '#e3e8ee',
  ['--input' as string]: '#e3e8ee',
  ['--ring' as string]: '#5e6ad2',
}

export const DARK_VARS: CSSProperties = {
  colorScheme: 'dark',
  ['--xd-canvas' as string]: '#0b0c0e',
  ['--xd-rail' as string]: '#101216',
  ['--xd-elevated' as string]: '#161920',
  ['--xd-surface-hover' as string]: '#1c2029',
  ['--xd-surface-active' as string]: '#232834',
  ['--xd-glass' as string]: 'rgba(16, 18, 22, 0.88)',
  ['--xd-ink' as string]: '#f3f5f8',
  ['--xd-ink-secondary' as string]: '#a2abb8',
  ['--xd-ink-muted' as string]: '#6e7785',
  ['--xd-ink-subtle' as string]: '#4c5360',
  ['--xd-border' as string]: '#22252e',
  ['--xd-border-strong' as string]: '#313644',
  ['--xd-border-subtle' as string]: '#181b22',
  ['--xd-accent' as string]: '#5e6ad2',
  ['--xd-accent-hover' as string]: '#6e7ae2',
  ['--xd-accent-soft' as string]: 'rgba(94, 106, 210, 0.16)',
  ['--xd-accent-border' as string]: 'rgba(94, 106, 210, 0.45)',
  ['--xd-commit' as string]: '#2ea071',
  ['--xd-commit-soft' as string]: 'rgba(46, 160, 113, 0.16)',
  ['--xd-sketch' as string]: '#e59934',
  ['--xd-sketch-soft' as string]: 'rgba(229, 153, 52, 0.18)',
  ['--xd-danger' as string]: '#e5484d',
  ['--xd-danger-soft' as string]: 'rgba(229, 72, 77, 0.16)',
  ['--background' as string]: '#0b0c0e',
  ['--foreground' as string]: '#f3f5f8',
  ['--border' as string]: '#22252e',
  ['--input' as string]: '#22252e',
  ['--ring' as string]: '#5e6ad2',
}
