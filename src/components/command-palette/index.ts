export { CommandPalette } from './CommandPalette'
export type { CommandPaletteProps } from './CommandPalette'

export { createBlankDocumentFile } from './blank-document'
export type { CreateBlankDocumentOptions } from './blank-document'

export { WorkspaceCommandPalette } from './WorkspaceCommandPalette'
export type { WorkspaceCommandPaletteProps } from './WorkspaceCommandPalette'

export {
  CommandSourceRegistry,
  defaultCommandRegistry,
  executeCommandSources,
  mergeCommandSources,
  registerCommandSource,
} from './registry'
export type { CommandQueryState, CommandSourceError } from './registry'

export {
  FUZZY_SCORE_TIERS,
  fuzzyMatch,
  groupRankedItems,
  mergeRanges,
  normalizeQuery,
  parseRecencyMs,
  rankCommandItems,
  scoreCommandItem,
  splitHighlightRanges,
} from './fuzzy'

export {
  formatCommandPaletteShortcut,
  getCommandPaletteShortcutKeys,
  isCommandPaletteShortcut,
  isMacPlatform,
  shouldIgnoreCommandPaletteShortcut,
  useCommandPaletteShortcutLabel,
} from './shortcuts'
export type { PlatformLikeNavigator } from './shortcuts'

export {
  createActionsSource,
  createBuiltinCommandSources,
  createCreateSource,
  createNavigationSource,
  createRecentSource,
} from './sources'
export type { WorkspaceCommandSourceDeps } from './sources'

export {
  DEFAULT_DRIVE_SEARCH_DEBOUNCE_MS,
  DEFAULT_DRIVE_SEARCH_MIN_QUERY_LENGTH,
  DEFAULT_DRIVE_SEARCH_PAGE_SIZE,
  DRIVE_SEARCH_SECTION_ID,
  DRIVE_SEARCH_SECTION_LABEL,
  DRIVE_SEARCH_SOURCE_ID,
  compactSearchSnippet,
  computeDriveSearchPaletteScore,
  createDriveSearchCommandSource,
  driveSearchCommandItemId,
  toHighlightTuples,
} from './drive-search-source'
export type { DriveSearchCommandSourceOptions } from './drive-search-source'

export { BUILTIN_SECTION_LABELS, BUILTIN_SECTION_ORDER } from './types'
export type {
  CommandContext,
  CommandItem,
  CommandSectionGroup,
  CommandSectionId,
  CommandSource,
  FuzzyMatchResult,
  RankedCommandItem,
} from './types'
