import { deriveDocIsTemplate } from '#/components/workspace/template-workspace-helpers'
import type { MarbleDocumentFile } from '#/lib/types'
import type { XDriveWorkspaceContext } from './context'

export function bindDocLookup(ctx: XDriveWorkspaceContext) {
  ctx.isDocTemplate = (doc: MarbleDocumentFile): boolean => {
    const { folders, templateFolderIds } = ctx
    return deriveDocIsTemplate(doc, folders, templateFolderIds)
  }

  ctx.findDoc = (id: string | null | undefined) => {
    const { library } = ctx
    return library.find((doc) => doc.id === id) ?? null
  }

  ctx.findDocByIdOrSlug = (key: string | null | undefined) => {
    const { library } = ctx

    if (!key) return null
    return (
      library.find((doc) => doc.id === key) ??
      library.find((doc) => doc.slug === key) ??
      null
    )
  }

  ctx.findTrashedDocByIdOrSlug = (key: string | null | undefined) => {
    const { trashedDocs } = ctx

    if (!key) return null
    return (
      trashedDocs.find((doc) => doc.id === key) ??
      trashedDocs.find((doc) => doc.slug === key) ??
      null
    )
  }
}
