import type { PrimaryNavId } from '#/components/design-system'
import type {
  CanvasInteractionMode,
  DriveFolder,
  MarbleDocumentFile,
  MarbleOp,
  SharePermissionLevel,
} from '#/lib/types'

export interface XDriveWorkspaceProps {
  initialTheme?: 'dark' | 'light'
  initialNav?: PrimaryNavId
  initialActiveTabId?: 'home' | string
  initialDocs?: MarbleDocumentFile[]
  initialTemplates?: MarbleDocumentFile[]
  initialOpenDocIds?: string[]
  initialTrashedDocIds?: string[]
  trashRetentionDays?: number
  initialMode?: CanvasInteractionMode
  initialAiSidebarOpen?: boolean
  initialSimulatedRole?: SharePermissionLevel | 'owner'
  initialSelectedIds?: string[]
  syncWithServer?: boolean
}

export type SimulatedRole = SharePermissionLevel | 'owner'

export type Place = { tabId: 'home' | string; nav: PrimaryNavId }

export type Trail = { cursor: number; places: Place[] }

export type LivePreview = { docId: string; ops: MarbleOp[]; run: number }

export type NamerState = {
  sourceId: string
  title: string
  mode: 'duplicate' | 'use-template'
}

export type FolderModalState =
  | { mode: 'create'; parentId: string | null }
  | { mode: 'rename'; folder: DriveFolder }

export type PermanentDeleteTarget =
  { mode: 'single'; doc: MarbleDocumentFile } | { mode: 'empty' }

export type TrashUndoBanner = {
  docId: string
  title: string
  pending?: boolean
}

export type RichEditorKind =
  'notes' | 'docs' | 'slides' | 'latex' | 'whiteboard'
