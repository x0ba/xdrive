import { Lexer } from 'marked'
import type { Token, Tokens } from 'marked'

import { serializeDocsToMarbleSource } from '#/components/apps/docs/serialization'
import { DEFAULT_DOCS_PAGE_SETUP } from '#/components/apps/docs/types'
import type { DocsState } from '#/components/apps/docs/types'
import { buildPublicDocShareUrl, slugifySegment } from '#/lib/routing'
import type { MarbleDocumentFile } from '#/lib/types'
import { byteSizeOf, countMarbleNodes, escapeText } from './engine-client'

export const MAX_PDF_IMPORT_BYTES = 15 * 1024 * 1024
export const MAX_MARKDOWN_IMPORT_BYTES = 2 * 1024 * 1024
export const MAX_PDF_IMPORT_PAGES = 200
export const MAX_IMPORTED_TEXT_CHARS = 500_000
export const MAX_IMPORTED_MARBLE_BYTES = 4 * 1024 * 1024

export const SUPPORTED_IMPORT_EXTENSIONS = ['.pdf', '.md', '.markdown'] as const

export type MarbleImportFormat = 'pdf' | 'markdown'

export type MarbleImportErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'EMPTY_FILE'
  | 'FILE_TOO_LARGE'
  | 'INVALID_PDF'
  | 'ENCRYPTED_PDF'
  | 'TOO_MANY_PAGES'
  | 'NO_EXTRACTABLE_TEXT'
  | 'CONTENT_TOO_LARGE'
  | 'PARSE_FAILED'

export class MarbleImportError extends Error {
  readonly code: MarbleImportErrorCode

  constructor(code: MarbleImportErrorCode, message: string) {
    super(message)
    this.name = 'MarbleImportError'
    this.code = code
  }
}

export interface ImportedMarbleStats {
  format: MarbleImportFormat
  sourceFileName: string
  sourceByteSize: number
  pageCount?: number
  headingCount: number
  blockCount: number
  tableCount: number
  listCount: number
  codeBlockCount: number
  wordCount: number
}

export interface ImportedMarbleDraft {
  format: MarbleImportFormat
  title: string
  description: string
  sourceFileName: string
  source: string
  previewText: string
  tags: string[]
  stats: ImportedMarbleStats
  docsState: DocsState
}

export interface ImportDocumentOptions {
  fileName?: string
  titleOverride?: string
}

export interface CreateImportedDocumentOptions {
  folderName?: string
  folderId?: string | null
  authorName?: string
  id?: string
}

export interface PdfRawTextItem {
  str: string
  x: number
  y: number
  width: number
  height: number
  fontSize: number
  fontName: string
  fontFamily?: string
  hasEOL?: boolean
}

export interface PdfRawPageInput {
  pageNumber: number
  items: readonly PdfRawTextItem[]
  pageWidth?: number
  pageHeight?: number
  pageYMin?: number
}

export type PdfExtractedBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; start?: number; items: string[] }
  | { type: 'code'; text: string }
  | { type: 'hr'; pageBreak?: boolean }

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function createDocId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `doc-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
  }
  return `doc-${Math.random().toString(16).slice(2, 14)}`
}

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'YO'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

export function stripExtensionToTitle(
  fileName: string,
  fallback = 'Imported document',
): string {
  const base = fileName.trim().split(/[/\\]/).pop() ?? ''
  const withoutExt = base.replace(/\.(?:pdf|md|markdown)$/i, '').trim()
  if (!withoutExt) return fallback
  const humanized = withoutExt
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return humanized || fallback
}

export function detectImportFormat(
  fileName: string,
  mimeType?: string,
): MarbleImportFormat | null {
  const baseName = (fileName.trim().split(/[/\\]/).pop() ?? '').toLowerCase()
  const dotIdx = baseName.lastIndexOf('.')
  if (dotIdx > 0 && dotIdx < baseName.length - 1) {
    const ext = baseName.slice(dotIdx)
    if (ext === '.pdf') return 'pdf'
    if (ext === '.md' || ext === '.markdown') return 'markdown'
    return null
  }

  const normalizedMime = (mimeType ?? '').split(';', 1)[0].trim().toLowerCase()
  if (normalizedMime === 'application/pdf') return 'pdf'
  if (
    normalizedMime === 'text/markdown' ||
    normalizedMime === 'text/x-markdown'
  ) {
    return 'markdown'
  }
  return null
}

function stripControlChars(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 0x20 && code !== 0x7f) {
      out += value.charAt(i)
    }
  }
  return out
}

function normalizeUrlForHref(rawUrl: string): string | null {
  const cleaned = stripControlChars(rawUrl).trim()
  if (!cleaned) return null
  if (cleaned.startsWith('#')) return cleaned
  if (cleaned.startsWith('/') && !cleaned.startsWith('//')) return cleaned

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(cleaned)
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase()
    if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') {
      return cleaned
    }
    return null
  }

  // Relative URL without explicit scheme (e.g. "./notes.md", "docs/spec.pdf")
  return cleaned
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length >= 2) {
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return trimmed
        .slice(1, -1)
        .replace(/\\(["'\\])/g, '$1')
        .trim()
    }
  }
  return trimmed
}

function parseFrontmatter(input: string): {
  title?: string
  description?: string
  body: string
} {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(input)
  if (!match) {
    return { body: input }
  }

  const block = match[1]
  let title: string | undefined
  let description: string | undefined
  for (const line of block.split('\n')) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim())
    if (!kv) continue
    const key = kv[1].toLowerCase()
    const val = unquoteYamlScalar(kv[2])
    if (!val) continue
    if (key === 'title' && !title) title = val
    if ((key === 'description' || key === 'summary') && !description) {
      description = val
    }
  }

  return {
    title,
    description,
    body: input.slice(match[0].length),
  }
}

function countWordsInText(text: string): number {
  const clean = text.trim()
  if (!clean) return 0
  return clean.split(/\s+/).filter(Boolean).length
}

function buildPreviewText(text: string, max = 240): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= max) return normalized
  return `${normalized.slice(0, max - 1).trimEnd()}…`
}

function buildDescription(
  candidate: string | undefined,
  firstBodyText: string,
  fileName: string,
): string {
  const trimmedCandidate = candidate?.replace(/\s+/g, ' ').trim()
  if (trimmedCandidate) {
    return trimmedCandidate.length <= 140
      ? trimmedCandidate
      : `${trimmedCandidate.slice(0, 139).trimEnd()}…`
  }
  const cleanBody = firstBodyText.replace(/\s+/g, ' ').trim()
  if (cleanBody) {
    return cleanBody.length <= 140
      ? cleanBody
      : `${cleanBody.slice(0, 139).trimEnd()}…`
  }
  return `Imported from ${fileName}`
}

class BlockIdAllocator {
  private blockCounter = 0
  private usedHeadingIds = new Set<string>(['heading-title'])

  nextBlockId(): string {
    this.blockCounter += 1
    return `blk-${this.blockCounter}`
  }

  allocHeadingId(text: string, isPrimaryTitle = false): string {
    if (isPrimaryTitle) {
      return 'heading-title'
    }
    const base = `heading-${slugifySegment(text, 'section')}`
    let candidate = base
    let suffix = 2
    while (this.usedHeadingIds.has(candidate)) {
      candidate = `${base}-${suffix}`
      suffix += 1
    }
    this.usedHeadingIds.add(candidate)
    return candidate
  }
}

function stripRawHtmlSnippet(raw: string): string {
  const withoutComments = raw.replace(/<!--[\s\S]*?-->/g, ' ')
  const withoutScripts = withoutComments
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
  return withoutScripts
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function plainTextFromInlineTokens(
  tokens: readonly Token[] | undefined,
): string {
  if (!tokens || tokens.length === 0) return ''
  const parts: string[] = []
  for (const token of tokens) {
    switch (token.type) {
      case 'text': {
        const t = token as Tokens.Text
        parts.push(t.tokens ? plainTextFromInlineTokens(t.tokens) : t.text)
        break
      }
      case 'escape':
      case 'codespan':
        parts.push((token as Tokens.Escape | Tokens.Codespan).text)
        break
      case 'strong':
      case 'em':
      case 'del': {
        const wrapped = token as Tokens.Strong | Tokens.Em | Tokens.Del
        parts.push(
          wrapped.tokens.length > 0
            ? plainTextFromInlineTokens(wrapped.tokens)
            : wrapped.text,
        )
        break
      }
      case 'link': {
        const link = token as Tokens.Link
        parts.push(
          link.tokens.length > 0
            ? plainTextFromInlineTokens(link.tokens)
            : link.text,
        )
        break
      }
      case 'image': {
        const img = token as Tokens.Image
        const alt = img.text.trim()
        if (alt) parts.push(alt)
        break
      }
      case 'br':
        parts.push(' ')
        break
      case 'checkbox':
        break
      case 'html': {
        const raw = (token as Tokens.HTML).raw
        const text = stripRawHtmlSnippet(raw)
        if (text) parts.push(text)
        break
      }
      default: {
        const generic = token as Tokens.Generic
        if (generic.tokens) {
          parts.push(plainTextFromInlineTokens(generic.tokens))
        } else if (typeof generic.text === 'string') {
          parts.push(generic.text)
        }
      }
    }
  }
  return parts.join('')
}

function renderInlineTokens(tokens: readonly Token[] | undefined): string {
  if (!tokens || tokens.length === 0) return ''
  const out: string[] = []
  for (const token of tokens) {
    switch (token.type) {
      case 'text': {
        const t = token as Tokens.Text
        out.push(
          t.tokens && t.tokens.length > 0
            ? renderInlineTokens(t.tokens)
            : escapeText(t.text),
        )
        break
      }
      case 'escape':
        out.push(escapeText((token as Tokens.Escape).text))
        break
      case 'codespan':
        out.push(`<code>${escapeText((token as Tokens.Codespan).text)}</code>`)
        break
      case 'strong': {
        const t = token as Tokens.Strong
        out.push(
          `<strong>${t.tokens.length > 0 ? renderInlineTokens(t.tokens) : escapeText(t.text)}</strong>`,
        )
        break
      }
      case 'em': {
        const t = token as Tokens.Em
        out.push(
          `<em>${t.tokens.length > 0 ? renderInlineTokens(t.tokens) : escapeText(t.text)}</em>`,
        )
        break
      }
      case 'del': {
        const t = token as Tokens.Del
        out.push(
          `<del>${t.tokens.length > 0 ? renderInlineTokens(t.tokens) : escapeText(t.text)}</del>`,
        )
        break
      }
      case 'br':
        out.push('<br>')
        break
      case 'link': {
        const link = token as Tokens.Link
        const labelHtml =
          link.tokens.length > 0
            ? renderInlineTokens(link.tokens)
            : escapeText(link.text)
        const safeHref = normalizeUrlForHref(link.href)
        if (!safeHref) {
          out.push(labelHtml)
          break
        }
        const titleAttr = link.title ? ` title="${escapeAttr(link.title)}"` : ''
        const externalAttrs = safeHref.startsWith('#')
          ? ''
          : ' target="_blank" rel="noopener noreferrer"'
        out.push(
          `<a href="${escapeAttr(safeHref)}"${externalAttrs}${titleAttr}>${labelHtml}</a>`,
        )
        break
      }
      case 'image': {
        const img = token as Tokens.Image
        const alt = img.text.trim() || 'image'
        const safeHref = normalizeUrlForHref(img.href)
        if (safeHref && /^https?:/i.test(safeHref)) {
          out.push(
            `<a href="${escapeAttr(safeHref)}" target="_blank" rel="noopener noreferrer">[Image: ${escapeText(alt)}]</a>`,
          )
        } else {
          out.push(`<span>[Image: ${escapeText(alt)}]</span>`)
        }
        break
      }
      case 'html': {
        const raw = (token as Tokens.HTML).raw.trim()
        if (/^<br\s*\/?>$/i.test(raw)) {
          out.push('<br>')
        } else {
          const text = stripRawHtmlSnippet(raw)
          if (text) out.push(escapeText(text))
        }
        break
      }
      case 'checkbox':
        break
      default: {
        const generic = token as Tokens.Generic
        if (generic.tokens && generic.tokens.length > 0) {
          out.push(renderInlineTokens(generic.tokens))
        } else if (typeof generic.text === 'string' && generic.text) {
          out.push(escapeText(generic.text))
        }
      }
    }
  }
  return out.join('')
}

interface MarkdownFragmentResult {
  html: string
  plainChunks: string[]
  listCount: number
  tableCount: number
  codeBlockCount: number
}

function renderTableToken(
  tbl: Tokens.Table,
  topLevelAttr: string,
): { html: string; plainChunks: string[] } {
  const plainChunks: string[] = []

  const renderCells = (cells: readonly Tokens.TableCell[], tag: 'th' | 'td') =>
    cells
      .map((cell) => {
        const alignAttr = cell.align ? ` style="text-align:${cell.align}"` : ''
        const inner =
          cell.tokens.length > 0
            ? renderInlineTokens(cell.tokens)
            : escapeText(cell.text)
        const pt =
          plainTextFromInlineTokens(cell.tokens).trim() || cell.text.trim()
        if (pt) plainChunks.push(pt)
        return `<${tag}${alignAttr}>${inner}</${tag}>`
      })
      .join('')

  const headRow = renderCells(tbl.header, 'th')
  const bodyRows = tbl.rows
    .map((row) => `<tr>${renderCells(row, 'td')}</tr>`)
    .join('')

  return {
    html: `<table${topLevelAttr}><thead><tr>${headRow}</tr></thead><tbody>${bodyRows}</tbody></table>`,
    plainChunks,
  }
}

function renderListToken(
  list: Tokens.List,
  topLevelAttr: string,
): MarkdownFragmentResult {
  const isChecklist = !list.ordered && list.items.some((item) => item.task)
  const tag = list.ordered ? 'ol' : 'ul'
  const startAttr =
    list.ordered && typeof list.start === 'number' && list.start !== 1
      ? ` start="${String(list.start)}"`
      : ''
  const classAttr = isChecklist ? ' class="xd-doc-checklist"' : ''
  let listCount = 1
  let tableCount = 0
  let codeBlockCount = 0
  const plainChunks: string[] = []

  const itemsHtml = list.items
    .map((item) => {
      const significant = item.tokens.filter(
        (token) => token.type !== 'checkbox' && token.type !== 'space',
      )
      const hasStructuredSibling = significant.some(
        (token) =>
          token.type === 'code' ||
          token.type === 'table' ||
          token.type === 'blockquote' ||
          token.type === 'heading' ||
          token.type === 'hr' ||
          token.type === 'html' ||
          token.type === 'paragraph',
      )
      const canInlineSingleTightOrPara = (idx: number, token: Token) => {
        if (item.task) return false
        if (
          significant.length === 1 &&
          (token.type === 'paragraph' || token.type === 'text')
        ) {
          return true
        }
        return (
          idx === 0 &&
          token.type === 'text' &&
          !hasStructuredSibling &&
          significant.slice(1).every((after) => after.type === 'list')
        )
      }

      const parts: string[] = []
      let taskLabelEmitted = !item.task

      const emitTaskLabel = (labelHtml: string) => {
        const checked = Boolean(item.checked)
        parts.push(
          `<label><input type="checkbox"${checked ? ' checked' : ''}> <span>${labelHtml}</span></label>`,
        )
        taskLabelEmitted = true
      }

      for (let idx = 0; idx < significant.length; idx++) {
        const child = significant[idx]

        if (child.type === 'list') {
          if (!taskLabelEmitted) emitTaskLabel(escapeText(item.text))
          const nested = renderListToken(child as Tokens.List, '')
          parts.push(nested.html)
          listCount += nested.listCount
          tableCount += nested.tableCount
          codeBlockCount += nested.codeBlockCount
          plainChunks.push(...nested.plainChunks)
          continue
        }

        if (child.type === 'paragraph') {
          const para = child as Tokens.Paragraph
          const inner = renderInlineTokens(para.tokens).trim()
          const pt = plainTextFromInlineTokens(para.tokens).trim()
          if (pt) plainChunks.push(pt)
          if (!taskLabelEmitted) {
            emitTaskLabel(inner || escapeText(item.text))
          } else if (inner) {
            parts.push(
              canInlineSingleTightOrPara(idx, child)
                ? inner
                : `<p>${inner}</p>`,
            )
          }
          continue
        }

        if (child.type === 'text') {
          const t = child as Tokens.Text
          const inner = (
            t.tokens ? renderInlineTokens(t.tokens) : escapeText(t.text)
          ).trim()
          const pt = (
            t.tokens ? plainTextFromInlineTokens(t.tokens) : t.text
          ).trim()
          if (pt) plainChunks.push(pt)
          if (!taskLabelEmitted) {
            emitTaskLabel(inner || escapeText(item.text))
          } else if (inner) {
            parts.push(
              canInlineSingleTightOrPara(idx, child)
                ? inner
                : `<p>${inner}</p>`,
            )
          }
          continue
        }

        if (!taskLabelEmitted) {
          emitTaskLabel('')
        }

        if (child.type === 'code') {
          const c = child as Tokens.Code
          const lang = c.lang?.trim()
          const langAttr = lang ? ` data-lang="${escapeAttr(lang)}"` : ''
          parts.push(`<pre${langAttr}><code>${escapeText(c.text)}</code></pre>`)
          codeBlockCount += 1
          if (c.text.trim()) plainChunks.push(c.text.trim())
          continue
        }

        if (child.type === 'table') {
          const renderedTable = renderTableToken(child as Tokens.Table, '')
          parts.push(renderedTable.html)
          tableCount += 1
          plainChunks.push(...renderedTable.plainChunks)
          continue
        }

        if (child.type === 'blockquote') {
          const bq = child as Tokens.Blockquote
          const inner = renderNestedBlocks(bq.tokens)
          if (inner.html) {
            parts.push(`<blockquote>${inner.html}</blockquote>`)
            listCount += inner.listCount
            tableCount += inner.tableCount
            codeBlockCount += inner.codeBlockCount
            plainChunks.push(...inner.plainChunks)
          }
          continue
        }

        if (child.type === 'heading') {
          const h = child as Tokens.Heading
          const level = Math.min(6, Math.max(1, h.depth))
          const inner = renderInlineTokens(h.tokens) || escapeText(h.text)
          parts.push(`<h${level}>${inner}</h${level}>`)
          const pt = plainTextFromInlineTokens(h.tokens).trim() || h.text.trim()
          if (pt) plainChunks.push(pt)
          continue
        }

        if (child.type === 'hr') {
          parts.push('<hr>')
          continue
        }

        if (child.type === 'html') {
          const clean = stripRawHtmlSnippet((child as Tokens.HTML).raw)
          if (clean) {
            parts.push(`<p>${escapeText(clean)}</p>`)
            plainChunks.push(clean)
          }
          continue
        }

        const generic = child as Tokens.Generic
        if (generic.tokens && generic.tokens.length > 0) {
          const inner = renderInlineTokens(generic.tokens).trim()
          if (inner) parts.push(`<p>${inner}</p>`)
          const pt = plainTextFromInlineTokens(generic.tokens).trim()
          if (pt) plainChunks.push(pt)
        } else if (typeof generic.text === 'string' && generic.text.trim()) {
          const clean = generic.text.trim()
          parts.push(`<p>${escapeText(clean)}</p>`)
          plainChunks.push(clean)
        }
      }

      if (!taskLabelEmitted) {
        emitTaskLabel(escapeText(item.text))
      } else if (parts.length === 0 && item.text.trim()) {
        parts.push(escapeText(item.text))
      }

      if (item.task) {
        const checked = Boolean(item.checked)
        return `<li data-checked="${String(checked)}">${parts.join('')}</li>`
      }
      return `<li>${parts.join('')}</li>`
    })
    .join('')

  return {
    html: `<${tag}${topLevelAttr}${startAttr}${classAttr}>${itemsHtml}</${tag}>`,
    plainChunks,
    listCount,
    tableCount,
    codeBlockCount,
  }
}

function renderNestedBlocks(tokens: readonly Token[]): MarkdownFragmentResult {
  const htmlParts: string[] = []
  const plainChunks: string[] = []
  let listCount = 0
  let tableCount = 0
  let codeBlockCount = 0

  for (const token of tokens) {
    switch (token.type) {
      case 'space':
      case 'def':
        break
      case 'heading': {
        const h = token as Tokens.Heading
        const level = Math.min(6, Math.max(1, h.depth))
        htmlParts.push(`<h${level}>${renderInlineTokens(h.tokens)}</h${level}>`)
        const text = plainTextFromInlineTokens(h.tokens).trim() || h.text.trim()
        if (text) plainChunks.push(text)
        break
      }
      case 'paragraph': {
        const p = token as Tokens.Paragraph
        const inner = renderInlineTokens(p.tokens).trim()
        if (inner) {
          htmlParts.push(`<p>${inner}</p>`)
          const text = plainTextFromInlineTokens(p.tokens).trim()
          if (text) plainChunks.push(text)
        }
        break
      }
      case 'list': {
        const rendered = renderListToken(token as Tokens.List, '')
        htmlParts.push(rendered.html)
        listCount += rendered.listCount
        tableCount += rendered.tableCount
        codeBlockCount += rendered.codeBlockCount
        plainChunks.push(...rendered.plainChunks)
        break
      }
      case 'code': {
        const c = token as Tokens.Code
        const lang = c.lang?.trim()
        const langAttr = lang ? ` data-lang="${escapeAttr(lang)}"` : ''
        htmlParts.push(
          `<pre${langAttr}><code>${escapeText(c.text)}</code></pre>`,
        )
        codeBlockCount += 1
        if (c.text.trim()) plainChunks.push(c.text.trim())
        break
      }
      case 'table': {
        const renderedTable = renderTableToken(token as Tokens.Table, '')
        htmlParts.push(renderedTable.html)
        tableCount += 1
        plainChunks.push(...renderedTable.plainChunks)
        break
      }
      case 'blockquote': {
        const bq = token as Tokens.Blockquote
        const nested = renderNestedBlocks(bq.tokens)
        if (nested.html) {
          htmlParts.push(`<blockquote>${nested.html}</blockquote>`)
          listCount += nested.listCount
          tableCount += nested.tableCount
          codeBlockCount += nested.codeBlockCount
          plainChunks.push(...nested.plainChunks)
        }
        break
      }
      case 'hr':
        htmlParts.push('<hr>')
        break
      case 'html': {
        const clean = stripRawHtmlSnippet((token as Tokens.HTML).raw)
        if (clean) {
          htmlParts.push(`<p>${escapeText(clean)}</p>`)
          plainChunks.push(clean)
        }
        break
      }
      default: {
        const generic = token as Tokens.Generic
        if (generic.tokens) {
          const inner = renderInlineTokens(generic.tokens).trim()
          if (inner) htmlParts.push(`<p>${inner}</p>`)
        } else if (typeof generic.text === 'string' && generic.text.trim()) {
          htmlParts.push(`<p>${escapeText(generic.text.trim())}</p>`)
          plainChunks.push(generic.text.trim())
        }
      }
    }
  }

  return {
    html: htmlParts.join(''),
    plainChunks,
    listCount,
    tableCount,
    codeBlockCount,
  }
}

function findFirstMarkdownH1(tokens: readonly Token[]): string | undefined {
  for (const token of tokens) {
    if (token.type === 'space' || token.type === 'def') continue
    if (token.type === 'heading' && (token as Tokens.Heading).depth === 1) {
      const h = token as Tokens.Heading
      const text = (plainTextFromInlineTokens(h.tokens) || h.text).trim()
      if (text) return text
    }
  }
  return undefined
}

function finalizeDocsDraft(input: {
  format: MarbleImportFormat
  title: string
  description: string
  fileName: string
  sourceByteSize: number
  pageCount?: number
  blocksHtml: string[]
  headingCount: number
  tableCount: number
  listCount: number
  codeBlockCount: number
  plainChunks: string[]
  tags: string[]
}): ImportedMarbleDraft {
  const html = input.blocksHtml.join('\n')
  const docsState: DocsState = {
    title: input.title,
    starred: false,
    folder: 'My Drive',
    html,
    pageSetup: {
      ...DEFAULT_DOCS_PAGE_SETUP,
      showHeaderFooter: false,
      headerText: input.title,
      footerText: '',
    },
    comments: [],
  }
  const source = serializeDocsToMarbleSource(docsState)
  if (byteSizeOf(source) > MAX_IMPORTED_MARBLE_BYTES) {
    throw new MarbleImportError(
      'CONTENT_TOO_LARGE',
      'Imported content exceeds the maximum 4 MB Marble document limit.',
    )
  }

  const combinedText = input.plainChunks.join('\n')
  return {
    format: input.format,
    title: input.title,
    description: input.description,
    sourceFileName: input.fileName,
    source,
    previewText: buildPreviewText(combinedText),
    tags: input.tags,
    stats: {
      format: input.format,
      sourceFileName: input.fileName,
      sourceByteSize: input.sourceByteSize,
      ...(input.pageCount !== undefined ? { pageCount: input.pageCount } : {}),
      headingCount: input.headingCount,
      blockCount: input.blocksHtml.length,
      tableCount: input.tableCount,
      listCount: input.listCount,
      codeBlockCount: input.codeBlockCount,
      wordCount: countWordsInText(combinedText),
    },
    docsState,
  }
}

export function importMarkdownToMarble(
  markdown: string,
  options: ImportDocumentOptions = {},
): ImportedMarbleDraft {
  const fileName = options.fileName?.trim() || 'imported.md'
  if (markdown.includes('\0')) {
    throw new MarbleImportError(
      'PARSE_FAILED',
      'File contains binary data and cannot be imported as Markdown.',
    )
  }
  const sourceByteSize = byteSizeOf(markdown)
  if (sourceByteSize === 0) {
    throw new MarbleImportError('EMPTY_FILE', 'The Markdown file is empty.')
  }
  if (sourceByteSize > MAX_MARKDOWN_IMPORT_BYTES) {
    throw new MarbleImportError(
      'FILE_TOO_LARGE',
      'Markdown file exceeds the 2 MB import limit.',
    )
  }

  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!normalized.trim()) {
    throw new MarbleImportError('EMPTY_FILE', 'The Markdown file is empty.')
  }

  const frontmatter = parseFrontmatter(normalized)
  const body = frontmatter.body
  if (!body.trim()) {
    throw new MarbleImportError(
      'EMPTY_FILE',
      'The Markdown file has no content to import.',
    )
  }
  if (body.length > MAX_IMPORTED_TEXT_CHARS) {
    throw new MarbleImportError(
      'CONTENT_TOO_LARGE',
      'Markdown text exceeds the 500,000 character import limit.',
    )
  }

  const tokens = new Lexer({ gfm: true, breaks: false }).lex(body)
  const firstH1Text = findFirstMarkdownH1(tokens)
  const resolvedTitle =
    options.titleOverride?.trim() ||
    frontmatter.title?.trim() ||
    firstH1Text ||
    stripExtensionToTitle(fileName, 'Imported Markdown')

  const ids = new BlockIdAllocator()
  const blocksHtml: string[] = []
  const plainChunks: string[] = []
  let headingCount = 0
  let tableCount = 0
  let listCount = 0
  let codeBlockCount = 0
  let firstParagraphText = ''
  let consumedDocTitle = false

  for (const token of tokens) {
    switch (token.type) {
      case 'space':
      case 'def':
        break
      case 'heading': {
        const h = token as Tokens.Heading
        const depth = Math.min(6, Math.max(1, h.depth))
        const text = (plainTextFromInlineTokens(h.tokens) || h.text).trim()
        if (!text) break
        const inlineHtml = renderInlineTokens(h.tokens) || escapeText(text)
        const useAsDocTitle =
          !consumedDocTitle &&
          depth === 1 &&
          blocksHtml.length === 0 &&
          text === resolvedTitle
        const marbleId = useAsDocTitle ? 'doc-title' : ids.nextBlockId()
        if (useAsDocTitle) consumedDocTitle = true
        const headingId =
          depth <= 3 ? ids.allocHeadingId(text, useAsDocTitle) : undefined
        const idAttr = headingId ? ` id="${escapeAttr(headingId)}"` : ''
        blocksHtml.push(
          `<h${depth}${idAttr} data-marble-id="${marbleId}">${inlineHtml}</h${depth}>`,
        )
        headingCount += 1
        plainChunks.push(text)
        break
      }
      case 'paragraph': {
        const p = token as Tokens.Paragraph
        const inner = renderInlineTokens(p.tokens).trim()
        if (!inner) break
        const text = plainTextFromInlineTokens(p.tokens).trim()
        if (!firstParagraphText && text) firstParagraphText = text
        blocksHtml.push(`<p data-marble-id="${ids.nextBlockId()}">${inner}</p>`)
        if (text) plainChunks.push(text)
        break
      }
      case 'list': {
        const marbleId = ids.nextBlockId()
        const rendered = renderListToken(
          token as Tokens.List,
          ` data-marble-id="${marbleId}"`,
        )
        blocksHtml.push(rendered.html)
        listCount += rendered.listCount
        tableCount += rendered.tableCount
        codeBlockCount += rendered.codeBlockCount
        if (!firstParagraphText && rendered.plainChunks[0]) {
          firstParagraphText = rendered.plainChunks[0]
        }
        plainChunks.push(...rendered.plainChunks)
        break
      }
      case 'blockquote': {
        const bq = token as Tokens.Blockquote
        const nested = renderNestedBlocks(bq.tokens)
        if (!nested.html) break
        blocksHtml.push(
          `<blockquote data-marble-id="${ids.nextBlockId()}">${nested.html}</blockquote>`,
        )
        listCount += nested.listCount
        tableCount += nested.tableCount
        codeBlockCount += nested.codeBlockCount
        if (!firstParagraphText && nested.plainChunks[0]) {
          firstParagraphText = nested.plainChunks[0]
        }
        plainChunks.push(...nested.plainChunks)
        break
      }
      case 'code': {
        const c = token as Tokens.Code
        const lang = c.lang?.trim()
        const langAttr = lang ? ` data-lang="${escapeAttr(lang)}"` : ''
        blocksHtml.push(
          `<pre data-marble-id="${ids.nextBlockId()}"${langAttr}><code>${escapeText(c.text)}</code></pre>`,
        )
        codeBlockCount += 1
        if (c.text.trim()) plainChunks.push(c.text.trim())
        break
      }
      case 'table': {
        const renderedTable = renderTableToken(
          token as Tokens.Table,
          ` data-marble-id="${ids.nextBlockId()}"`,
        )
        blocksHtml.push(renderedTable.html)
        tableCount += 1
        plainChunks.push(...renderedTable.plainChunks)
        break
      }
      case 'hr':
        blocksHtml.push(`<hr data-marble-id="${ids.nextBlockId()}">`)
        break
      case 'html': {
        const clean = stripRawHtmlSnippet((token as Tokens.HTML).raw)
        if (!clean) break
        blocksHtml.push(
          `<p data-marble-id="${ids.nextBlockId()}">${escapeText(clean)}</p>`,
        )
        if (!firstParagraphText) firstParagraphText = clean
        plainChunks.push(clean)
        break
      }
      default: {
        const generic = token as Tokens.Generic
        if (generic.tokens && generic.tokens.length > 0) {
          const inner = renderInlineTokens(generic.tokens).trim()
          if (inner) {
            blocksHtml.push(
              `<p data-marble-id="${ids.nextBlockId()}">${inner}</p>`,
            )
            const pt = plainTextFromInlineTokens(generic.tokens).trim()
            if (pt) plainChunks.push(pt)
          }
        } else if (typeof generic.text === 'string' && generic.text.trim()) {
          const clean = generic.text.trim()
          blocksHtml.push(
            `<p data-marble-id="${ids.nextBlockId()}">${escapeText(clean)}</p>`,
          )
          plainChunks.push(clean)
        }
      }
    }
  }

  if (blocksHtml.length === 0) {
    throw new MarbleImportError(
      'EMPTY_FILE',
      'No readable content was found in this Markdown file.',
    )
  }

  if (!consumedDocTitle) {
    blocksHtml.unshift(
      `<h1 id="${ids.allocHeadingId(resolvedTitle, true)}" data-marble-id="doc-title" data-generated-title="1">${escapeText(resolvedTitle)}</h1>`,
    )
    headingCount += 1
  }

  return finalizeDocsDraft({
    format: 'markdown',
    title: resolvedTitle,
    description: buildDescription(
      frontmatter.description,
      firstParagraphText || plainChunks[0] || '',
      fileName,
    ),
    fileName,
    sourceByteSize,
    blocksHtml,
    headingCount,
    tableCount,
    listCount,
    codeBlockCount,
    plainChunks,
    tags: ['imported', 'markdown'],
  })
}

interface PdfLine {
  y: number
  x: number
  text: string
  rawCodeText?: string
  charWidth?: number
  fontSize: number
  isBold: boolean
  isMono: boolean
  zoneId: number
}

interface PdfHorizontalSegment {
  items: PdfRawTextItem[]
  x0: number
  x1: number
  fontSize: number
  isMono: boolean
  textHint: string
}

interface PdfYRow {
  y: number
  avgFontSize: number
  items: PdfRawTextItem[]
  line: PdfLine
  segments: PdfHorizontalSegment[]
}

function isMonospaceFont(fontName: string, fontFamily?: string): boolean {
  const combined = `${fontName} ${fontFamily ?? ''}`
  return /mono|courier|consolas|menlo|monaco|inconsolata|code/i.test(combined)
}

function isBoldFont(fontName: string, fontFamily?: string): boolean {
  const combined = `${fontName} ${fontFamily ?? ''}`
  return /bold|black|heavy|semibold|demi/i.test(combined)
}

function estimateItemFontSize(item: PdfRawTextItem): number {
  return item.fontSize > 0 ? item.fontSize : item.height || 12
}

function estimateItemRight(item: PdfRawTextItem, fontSize: number): number {
  if (item.width > 0) return item.x + item.width
  const approxChars = /\S/.test(item.str)
    ? item.str.trimEnd().length
    : item.str.length
  return item.x + approxChars * fontSize * 0.5
}

function isHangingListMarker(text: string): boolean {
  const trimmed = text.trim()
  return (
    /^[•●◦▪▫‣⁃\-*–—]$/.test(trimmed) ||
    /^(?:\(\d{1,3}\)|\d{1,3}[.)])$/.test(trimmed)
  )
}

function buildPdfLineFromItems(
  rowItems: readonly PdfRawTextItem[],
  y: number,
  zoneId: number,
): PdfLine | null {
  if (rowItems.length === 0) return null
  const sorted = rowItems.slice().sort((a, b) => a.x - b.x)

  let totalNonSpaceChars = 0
  let weightedFontSize = 0
  let boldChars = 0
  let monoChars = 0
  let monoWidthSum = 0
  let monoCharLenSum = 0

  for (const item of sorted) {
    const compact = item.str.replace(/\s+/g, '')
    if (!compact) continue
    const fontSize = estimateItemFontSize(item)
    const charCount = compact.length
    totalNonSpaceChars += charCount
    weightedFontSize += fontSize * charCount
    if (isBoldFont(item.fontName, item.fontFamily)) boldChars += charCount
    if (isMonospaceFont(item.fontName, item.fontFamily)) {
      monoChars += charCount
      if (item.width > 0) {
        monoWidthSum += item.width
        monoCharLenSum += item.str.length
      }
    }
  }

  if (totalNonSpaceChars === 0) return null

  const avgFontSize = weightedFontSize / totalNonSpaceChars
  const isBold = boldChars / totalNonSpaceChars >= 0.65
  const isMono = monoChars / totalNonSpaceChars >= 0.7

  if (isMono) {
    const charWidth = Math.max(
      2,
      monoCharLenSum > 0 ? monoWidthSum / monoCharLenSum : avgFontSize * 0.6,
    )
    let rawCodeText = ''
    let prevRight: number | null = null
    let firstX: number | null = null

    for (const item of sorted) {
      if (/\S/.test(item.str)) {
        if (firstX === null) firstX = item.x
        if (rawCodeText.length > 0 && prevRight !== null) {
          const gap = item.x - prevRight
          if (gap > charWidth * 0.5) {
            rawCodeText += ' '.repeat(Math.max(1, Math.round(gap / charWidth)))
          }
        }
        rawCodeText += item.str
        const width = item.width > 0 ? item.width : item.str.length * charWidth
        prevRight = item.x + width
      } else {
        const spaceCount = Math.max(
          item.str.length,
          item.width > 0 ? Math.round(item.width / charWidth) : item.str.length,
        )
        if (spaceCount > 0) {
          if (firstX === null) {
            firstX = item.x
            rawCodeText += ' '.repeat(spaceCount)
          } else if (prevRight !== null) {
            const gap = item.x - prevRight
            const extraSpaces =
              gap > charWidth * 0.5 ? Math.round(gap / charWidth) : 0
            rawCodeText += ' '.repeat(extraSpaces + spaceCount)
          } else {
            rawCodeText += ' '.repeat(spaceCount)
          }
          const width = item.width > 0 ? item.width : spaceCount * charWidth
          prevRight = item.x + width
        }
      }
    }

    const cleanCodeText = rawCodeText.replace(/[ \t]+$/, '')
    const trimmed = cleanCodeText.trim()
    if (!trimmed || firstX === null) return null

    return {
      y,
      x: firstX,
      text: trimmed,
      rawCodeText: cleanCodeText,
      charWidth,
      fontSize: avgFontSize,
      isBold,
      isMono: true,
      zoneId,
    }
  }

  let text = ''
  let prevRight: number | null = null
  let firstProseX: number | null = null

  for (const item of sorted) {
    const fontSize = estimateItemFontSize(item)
    const chunk = item.str
    if (!chunk.trim()) {
      if (text && !text.endsWith(' ')) {
        text += ' '
      }
      prevRight = estimateItemRight(item, fontSize)
      continue
    }

    const leadingSpace = /^\s/.test(chunk)
    const cleanChunk = chunk.replace(/\s+/g, ' ').trim()
    if (!cleanChunk) continue

    if (firstProseX === null) firstProseX = item.x
    if (text.length > 0) {
      const gap = prevRight !== null ? item.x - prevRight : 0
      if (!text.endsWith(' ') && (leadingSpace || gap > fontSize * 0.18)) {
        text += ' '
      }
    }
    text += cleanChunk
    prevRight = estimateItemRight(item, fontSize)
  }

  const trimmed = text.replace(/\s+/g, ' ').trim()
  if (!trimmed || firstProseX === null) return null

  return {
    y,
    x: firstProseX,
    text: trimmed,
    fontSize: avgFontSize,
    isBold,
    isMono: false,
    zoneId,
  }
}

function partitionRowIntoSegments(
  rowItems: readonly PdfRawTextItem[],
  rowFontSize: number,
): PdfHorizontalSegment[] {
  const sorted = rowItems.slice().sort((a, b) => a.x - b.x)
  const segments: PdfHorizontalSegment[] = []
  const baseSplitGap = Math.max(rowFontSize * 1.8, 16)

  for (const item of sorted) {
    const itemFontSize = estimateItemFontSize(item)
    const itemRight = estimateItemRight(item, itemFontSize)
    const prevSeg = segments.at(-1)
    const hasInk = /\S/.test(item.str)

    if (!prevSeg) {
      if (!hasInk) continue
      segments.push({
        items: [item],
        x0: item.x,
        x1: itemRight,
        fontSize: itemFontSize,
        isMono: isMonospaceFont(item.fontName, item.fontFamily),
        textHint: item.str.trim(),
      })
      continue
    }

    const gap = item.x - prevSeg.x1
    const keepHangingWithRight =
      gap <= rowFontSize * 4 && isHangingListMarker(prevSeg.textHint)

    if (hasInk && gap > baseSplitGap && !keepHangingWithRight) {
      segments.push({
        items: [item],
        x0: item.x,
        x1: itemRight,
        fontSize: itemFontSize,
        isMono: isMonospaceFont(item.fontName, item.fontFamily),
        textHint: item.str.trim(),
      })
      continue
    }

    prevSeg.items.push(item)
    if (hasInk) {
      prevSeg.x1 = Math.max(prevSeg.x1, itemRight)
      prevSeg.textHint = prevSeg.textHint
        ? `${prevSeg.textHint} ${item.str.trim()}`
        : item.str.trim()
      if (!isMonospaceFont(item.fontName, item.fontFamily)) {
        prevSeg.isMono = false
      }
    }
  }

  return segments
}

function clusterItemsIntoYRows(items: readonly PdfRawTextItem[]): PdfYRow[] {
  const nonEmpty = items.filter((item) => item.str && item.str.length > 0)
  if (nonEmpty.length === 0) return []

  const sortedByY = nonEmpty
    .slice()
    .sort((a, b) => (Math.abs(b.y - a.y) > 0.5 ? b.y - a.y : a.x - b.x))

  const clusters: Array<{
    y: number
    avgFontSize: number
    items: PdfRawTextItem[]
  }> = []

  for (const item of sortedByY) {
    const fontSize = estimateItemFontSize(item)
    const target = clusters.find((cluster) => {
      const tol = Math.max(2, Math.min(fontSize, cluster.avgFontSize) * 0.45)
      return Math.abs(item.y - cluster.y) <= tol
    })
    if (target) {
      target.items.push(item)
      const count = target.items.length
      target.avgFontSize = (target.avgFontSize * (count - 1) + fontSize) / count
    } else {
      clusters.push({ y: item.y, avgFontSize: fontSize, items: [item] })
    }
  }

  clusters.sort((a, b) => b.y - a.y)

  const rows: PdfYRow[] = []
  for (const cluster of clusters) {
    const line = buildPdfLineFromItems(cluster.items, cluster.y, 0)
    if (!line) continue
    const segments = partitionRowIntoSegments(cluster.items, line.fontSize)
    if (segments.length === 0) continue
    rows.push({
      y: cluster.y,
      avgFontSize: line.fontSize,
      items: cluster.items,
      line,
      segments,
    })
  }
  return rows
}

interface EvaluatedBand {
  kind: 'spanning' | 'band'
  rows: PdfYRow[]
  validMultiColumn: boolean
  leftSegCount: number
  rightSegCount: number
  leftRowCount: number
  rightRowCount: number
  bothRowCount: number
  gutter: number
}

interface ClassifiedSplitRow {
  kind: 'spanning' | 'both' | 'left' | 'right'
  row: PdfYRow
  left: readonly PdfHorizontalSegment[]
  right: readonly PdfHorizontalSegment[]
}

function joinSegmentText(segments: readonly PdfHorizontalSegment[]): string {
  return segments
    .map((segment) => segment.textHint.trim())
    .filter((text) => text.length > 0)
    .join(' ')
}

function widestSegmentWidth(segments: readonly PdfHorizontalSegment[]): number {
  let widest = 0
  for (const segment of segments) {
    widest = Math.max(widest, segment.x1 - segment.x0)
  }
  return widest
}

function isProseColumnSide(
  text: string,
  width: number,
  fontSize: number,
): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  const words = trimmed.split(/\s+/).length
  if (trimmed.length >= 32 || words >= 6) return true
  return width >= Math.max(160, fontSize * 15)
}

function isListColumnText(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (isHangingListMarker(trimmed)) return true
  if (parseBulletPrefix(trimmed) !== null) return true
  return parseOrderedPrefix(trimmed) !== null
}

function isShortLabelText(
  text: string,
  width: number,
  fontSize: number,
): boolean {
  const trimmed = text.trim()
  if (!trimmed || isListColumnText(trimmed)) return false
  if (isProseColumnSide(trimmed, width, fontSize)) return false
  const words = trimmed.split(/\s+/).length
  return trimmed.length <= 24 && words <= 4
}

function labelValueGap(
  left: readonly PdfHorizontalSegment[],
  right: readonly PdfHorizontalSegment[],
): number {
  let leftEdge = -Infinity
  let rightEdge = Infinity
  for (const segment of left) leftEdge = Math.max(leftEdge, segment.x1)
  for (const segment of right) rightEdge = Math.min(rightEdge, segment.x0)
  return rightEdge - leftEdge
}

function isLabelValuePair(
  left: readonly PdfHorizontalSegment[],
  right: readonly PdfHorizontalSegment[],
  fontSize: number,
): boolean {
  const leftText = joinSegmentText(left)
  const rightText = joinSegmentText(right)
  if (isListColumnText(leftText) || isListColumnText(rightText)) return false
  const leftWidth = widestSegmentWidth(left)
  if (!isShortLabelText(leftText, leftWidth, fontSize)) return false
  // A form leaves a hole wider than the label. A reading column does not.
  return labelValueGap(left, right) > Math.max(leftWidth, fontSize * 4) * 1.5
}

function rowSegmentsAreProse(
  segments: readonly PdfHorizontalSegment[],
  fontSize: number,
): boolean {
  if (segments.length === 0) return false
  return segments.every((segment) =>
    isProseColumnSide(segment.textHint, segment.x1 - segment.x0, fontSize),
  )
}

function isRowOrientedBand(
  entries: readonly ClassifiedSplitRow[],
  medianFontSize: number,
): boolean {
  if (entries.length < 2) return false
  const paired = entries.filter((entry) => entry.kind === 'both')
  if (paired.length < 2 || paired.length / entries.length < 0.6) return false

  let tablePairs = 0
  let labelPairs = 0
  for (const entry of paired) {
    const leftText = joinSegmentText(entry.left)
    const rightText = joinSegmentText(entry.right)
    // Short bullets in parallel columns are lists, not table cells.
    if (isListColumnText(leftText) && isListColumnText(rightText)) continue
    // Three short cells are a table. Three full sentences are reading columns.
    if (
      entry.row.segments.length >= 3 &&
      !rowSegmentsAreProse(entry.row.segments, medianFontSize)
    ) {
      tablePairs += 1
      continue
    }
    if (isLabelValuePair(entry.left, entry.right, medianFontSize)) {
      labelPairs += 1
    }
  }

  const pairedCount = paired.length
  return (
    (tablePairs >= 2 && tablePairs / pairedCount >= 0.6) ||
    (labelPairs >= 2 && labelPairs / pairedCount >= 0.6)
  )
}

function evaluateCandidateSplit(
  rows: readonly PdfYRow[],
  splitX: number,
  medianFontSize: number,
): {
  bands: EvaluatedBand[]
  score: number
  minGutter: number
} | null {
  const minGutterThreshold = Math.max(12, medianFontSize * 1.2)
  const minColWidth = Math.max(28, medianFontSize * 2.4)

  const rowClasses = rows.map((row) => {
    const spanning = row.segments.some(
      (seg) => seg.x0 < splitX - 1 && seg.x1 > splitX + 1,
    )
    if (spanning) {
      return {
        row,
        kind: 'spanning' as const,
        left: [] as PdfHorizontalSegment[],
        right: [] as PdfHorizontalSegment[],
      }
    }
    const left = row.segments.filter((seg) => seg.x1 <= splitX + 1)
    const right = row.segments.filter((seg) => seg.x0 >= splitX - 1)
    if (left.length > 0 && right.length > 0) {
      return { row, kind: 'both' as const, left, right }
    }
    if (left.length > 0) {
      return { row, kind: 'left' as const, left, right }
    }
    return { row, kind: 'right' as const, left, right }
  })

  const bands: EvaluatedBand[] = []
  let idx = 0
  let totalScore = 0
  let minGutter = Infinity

  while (idx < rowClasses.length) {
    if (rowClasses[idx].kind === 'spanning') {
      const spanRows: PdfYRow[] = []
      while (idx < rowClasses.length && rowClasses[idx].kind === 'spanning') {
        spanRows.push(rowClasses[idx].row)
        idx += 1
      }
      bands.push({
        kind: 'spanning',
        rows: spanRows,
        validMultiColumn: false,
        leftSegCount: 0,
        rightSegCount: 0,
        leftRowCount: 0,
        rightRowCount: 0,
        bothRowCount: 0,
        gutter: 0,
      })
      continue
    }

    const slice: typeof rowClasses = []
    while (idx < rowClasses.length && rowClasses[idx].kind !== 'spanning') {
      slice.push(rowClasses[idx])
      idx += 1
    }

    let leftSegCount = 0
    let rightSegCount = 0
    let leftRowCount = 0
    let rightRowCount = 0
    let bothRowCount = 0
    let hasProse = false
    let minLeftX = Infinity
    let maxLeftX = -Infinity
    let minRightX = Infinity
    let maxRightX = -Infinity
    let leftMinY = Infinity
    let leftMaxY = -Infinity
    let rightMinY = Infinity
    let rightMaxY = -Infinity

    for (const entry of slice) {
      if (entry.kind === 'both') bothRowCount += 1
      if (entry.left.length > 0) {
        leftRowCount += 1
        leftMinY = Math.min(leftMinY, entry.row.y)
        leftMaxY = Math.max(leftMaxY, entry.row.y)
        for (const seg of entry.left) {
          leftSegCount += 1
          if (!seg.isMono) hasProse = true
          minLeftX = Math.min(minLeftX, seg.x0)
          maxLeftX = Math.max(maxLeftX, seg.x1)
        }
      }
      if (entry.right.length > 0) {
        rightRowCount += 1
        rightMinY = Math.min(rightMinY, entry.row.y)
        rightMaxY = Math.max(rightMaxY, entry.row.y)
        for (const seg of entry.right) {
          rightSegCount += 1
          if (!seg.isMono) hasProse = true
          minRightX = Math.min(minRightX, seg.x0)
          maxRightX = Math.max(maxRightX, seg.x1)
        }
      }
    }

    const gutter =
      leftSegCount > 0 && rightSegCount > 0 ? minRightX - maxLeftX : 0
    const leftWidth = leftSegCount > 0 ? maxLeftX - minLeftX : 0
    const rightWidth = rightSegCount > 0 ? maxRightX - minRightX : 0
    const yOverlaps =
      bothRowCount >= 1 ||
      Math.min(leftMaxY, rightMaxY) >=
        Math.max(leftMinY, rightMinY) - medianFontSize * 0.6
    const denseEnough =
      (leftRowCount >= 2 && rightRowCount >= 2) ||
      (bothRowCount >= 1 &&
        ((leftRowCount >= 2 && rightWidth >= 70) ||
          (rightRowCount >= 2 && leftWidth >= 70)))

    const rowOriented = isRowOrientedBand(slice, medianFontSize)
    const validMultiColumn =
      hasProse &&
      gutter >= minGutterThreshold &&
      leftWidth >= minColWidth &&
      rightWidth >= minColWidth &&
      yOverlaps &&
      denseEnough &&
      !rowOriented

    if (validMultiColumn) {
      totalScore += leftRowCount + rightRowCount + bothRowCount * 2
      minGutter = Math.min(minGutter, gutter)
    }

    bands.push({
      kind: 'band',
      rows: slice.map((entry) => entry.row),
      validMultiColumn,
      leftSegCount,
      rightSegCount,
      leftRowCount,
      rightRowCount,
      bothRowCount,
      gutter,
    })
  }

  if (totalScore === 0) return null
  return { bands, score: totalScore, minGutter }
}

function splitRowsIntoColumnOrderedLines(
  rows: readonly PdfYRow[],
  allocZoneId: () => number,
  depth = 0,
): PdfLine[] {
  if (rows.length === 0) return []

  const emitSingleColumn = (slice: readonly PdfYRow[]): PdfLine[] => {
    const zoneId = allocZoneId()
    const out: PdfLine[] = []
    for (const row of slice) {
      const rebuilt = buildPdfLineFromItems(row.items, row.y, zoneId)
      if (rebuilt) out.push(rebuilt)
    }
    return out
  }

  if (rows.length < 2 || depth >= 3) {
    return emitSingleColumn(rows)
  }

  const allSegments = rows.flatMap((row) => row.segments)
  if (allSegments.length < 2) {
    return emitSingleColumn(rows)
  }

  let minX = Infinity
  let maxX = -Infinity
  for (const seg of allSegments) {
    minX = Math.min(minX, seg.x0)
    maxX = Math.max(maxX, seg.x1)
  }
  const spanWidth = maxX - minX
  if (spanWidth < 160) {
    return emitSingleColumn(rows)
  }

  const fontSizes = rows
    .map((r) => r.avgFontSize)
    .slice()
    .sort((a, b) => a - b)
  const medianFontSize = fontSizes[Math.floor(fontSizes.length / 2)] || 12
  const minMargin = Math.max(28, medianFontSize * 2.4)
  const lowBound = minX + Math.max(spanWidth * 0.2, minMargin)
  const highBound = maxX - Math.max(spanWidth * 0.2, minMargin)
  if (lowBound >= highBound) {
    return emitSingleColumn(rows)
  }

  const rawCandidates: number[] = []
  const minGutterThreshold = Math.max(12, medianFontSize * 1.2)
  for (const row of rows) {
    for (let i = 0; i < row.segments.length - 1; i++) {
      const gap = row.segments[i + 1].x0 - row.segments[i].x1
      if (gap >= minGutterThreshold) {
        rawCandidates.push((row.segments[i].x1 + row.segments[i + 1].x0) / 2)
      }
    }
  }

  const edges = Array.from(
    new Set(allSegments.flatMap((seg) => [seg.x0, seg.x1])),
  ).sort((a, b) => a - b)
  for (let i = 0; i < edges.length - 1; i++) {
    if (edges[i + 1] - edges[i] >= 4) {
      rawCandidates.push((edges[i] + edges[i + 1]) / 2)
    }
  }
  for (const seg of allSegments) {
    rawCandidates.push(seg.x1 + minGutterThreshold * 0.5)
  }

  const deduped = new Map<number, number>()
  for (const candidate of rawCandidates) {
    if (candidate < lowBound || candidate > highBound) continue
    const bucket = Math.round(candidate / 3)
    if (!deduped.has(bucket)) {
      deduped.set(bucket, candidate)
    }
  }

  const centerX = (minX + maxX) / 2
  let bestSplitX: number | null = null
  let bestEval: {
    bands: EvaluatedBand[]
    score: number
    minGutter: number
  } | null = null

  for (const splitX of deduped.values()) {
    const evaluated = evaluateCandidateSplit(rows, splitX, medianFontSize)
    if (!evaluated) continue
    if (!bestEval) {
      bestSplitX = splitX
      bestEval = evaluated
      continue
    }
    if (evaluated.score !== bestEval.score) {
      if (evaluated.score > bestEval.score) {
        bestSplitX = splitX
        bestEval = evaluated
      }
      continue
    }
    if (Math.abs(evaluated.minGutter - bestEval.minGutter) > 1) {
      if (evaluated.minGutter > bestEval.minGutter) {
        bestSplitX = splitX
        bestEval = evaluated
      }
      continue
    }
    if (
      bestSplitX !== null &&
      Math.abs(splitX - centerX) < Math.abs(bestSplitX - centerX)
    ) {
      bestSplitX = splitX
      bestEval = evaluated
    }
  }

  if (bestSplitX === null || !bestEval) {
    return emitSingleColumn(rows)
  }

  const result: PdfLine[] = []
  let pendingSingleRows: PdfYRow[] = []

  const flushPendingSingle = () => {
    if (pendingSingleRows.length === 0) return
    result.push(...emitSingleColumn(pendingSingleRows))
    pendingSingleRows = []
  }

  for (const band of bestEval.bands) {
    if (!band.validMultiColumn) {
      pendingSingleRows.push(...band.rows)
      continue
    }

    flushPendingSingle()

    const leftRows: PdfYRow[] = []
    const rightRows: PdfYRow[] = []

    for (const row of band.rows) {
      const leftSegs = row.segments.filter((seg) => seg.x1 <= bestSplitX + 1)
      if (leftSegs.length > 0) {
        const leftItems = leftSegs.flatMap((seg) => seg.items)
        const leftLine = buildPdfLineFromItems(leftItems, row.y, 0)
        if (leftLine) {
          leftRows.push({
            y: row.y,
            avgFontSize: leftLine.fontSize,
            items: leftItems,
            line: leftLine,
            segments: leftSegs,
          })
        }
      }

      const rightSegs = row.segments.filter((seg) => seg.x0 >= bestSplitX - 1)
      if (rightSegs.length > 0) {
        const rightItems = rightSegs.flatMap((seg) => seg.items)
        const rightLine = buildPdfLineFromItems(rightItems, row.y, 0)
        if (rightLine) {
          rightRows.push({
            y: row.y,
            avgFontSize: rightLine.fontSize,
            items: rightItems,
            line: rightLine,
            segments: rightSegs,
          })
        }
      }
    }

    result.push(
      ...splitRowsIntoColumnOrderedLines(leftRows, allocZoneId, depth + 1),
    )
    result.push(
      ...splitRowsIntoColumnOrderedLines(rightRows, allocZoneId, depth + 1),
    )
  }

  flushPendingSingle()
  return result
}

function computeBodyFontSize(pages: readonly PdfYRow[][]): number {
  const buckets = new Map<number, number>()
  let totalWeight = 0

  for (const rows of pages) {
    for (const row of rows) {
      if (row.line.isMono) continue
      const rounded = Math.round(row.line.fontSize * 2) / 2
      const weight = row.line.text.length
      buckets.set(rounded, (buckets.get(rounded) ?? 0) + weight)
      totalWeight += weight
    }
  }

  if (totalWeight === 0) return 12
  const entries = Array.from(buckets.entries()).sort((a, b) => a[0] - b[0])
  let cumulative = 0
  const half = totalWeight / 2
  for (const [size, weight] of entries) {
    cumulative += weight
    if (cumulative >= half) return size
  }
  return entries[entries.length - 1]?.[0] ?? 12
}

function normalizeRunningHeaderKey(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim().toLowerCase()
  if (!cleaned) return ''

  // Standalone page number: "1", "- 2 -", "| 3 |", "[4]"
  if (/^(?:[-–—•·|[]\s*)?\d{1,4}(?:\s*[-–—•·|\]]+)?$/.test(cleaned)) {
    return '__page_num__'
  }
  // Explicit "Page 1 of 4", "1 / 4", "Page 3", "p. 3"
  if (/^(?:(?:page|p\.?)\s+)?\d{1,4}\s*(?:of|\/)\s*\d{1,4}$/.test(cleaned)) {
    return '__page_num_of__'
  }
  if (/^(?:page|p\.?)\s+\d{1,4}$/.test(cleaned)) {
    return '__page_num__'
  }
  // Running title + separator ("|", "-", "–", "—", "•", "·") + page number
  const trailingSep =
    /^(.+?)\s*(?:\||[-–—•·])\s*(?:(?:page|p\.?)\s*)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/.exec(
      cleaned,
    )
  if (trailingSep && trailingSep[1].trim()) {
    return `${trailingSep[1].trim()} | __page__`
  }
  // Running title + explicit "page N" / "p. N"
  const trailingWord =
    /^(.+?)\s+(?:page|p\.?)\s+\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/.exec(cleaned)
  if (trailingWord && trailingWord[1].trim()) {
    return `${trailingWord[1].trim()} | __page__`
  }
  // Leading page number + separator + running title
  const leadingSep =
    /^(?:(?:page|p\.?)\s*)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?\s*(?:\||[-–—•·])\s*(.+)$/.exec(
      cleaned,
    )
  if (leadingSep && leadingSep[1].trim()) {
    return `__page__ | ${leadingSep[1].trim()}`
  }

  return cleaned
}

function runningMarginKeyForRow(row: PdfYRow): string {
  const direct = normalizeRunningHeaderKey(row.line.text)
  if (direct.includes('__page')) return direct
  if (row.segments.length === 2) {
    const firstKey = normalizeRunningHeaderKey(row.segments[0].textHint)
    const secondKey = normalizeRunningHeaderKey(row.segments[1].textHint)
    if (secondKey === '__page_num__' || secondKey === '__page_num_of__') {
      return `${row.segments[0].textHint.replace(/\s+/g, ' ').trim().toLowerCase()} | __page__`
    }
    if (firstKey === '__page_num__' || firstKey === '__page_num_of__') {
      return `__page__ | ${row.segments[1].textHint.replace(/\s+/g, ' ').trim().toLowerCase()}`
    }
  }
  return direct
}

interface PdfPageRowSlice {
  rows: PdfYRow[]
  pageHeight?: number
  pageYMin?: number
}

function stripRepeatingRunningHeadersAndFooters(
  pages: PdfPageRowSlice[],
  bodyFontSize: number,
): void {
  if (pages.length < 3) return
  const threshold = Math.ceil(pages.length * 0.6)

  let globalMinY = Infinity
  let globalMaxY = -Infinity
  for (const page of pages) {
    for (const row of page.rows) {
      globalMinY = Math.min(globalMinY, row.y)
      globalMaxY = Math.max(globalMaxY, row.y)
    }
  }
  const inferredSpan =
    Number.isFinite(globalMinY) && Number.isFinite(globalMaxY)
      ? globalMaxY - globalMinY
      : 0

  const isMarginRowEligible = (
    page: PdfPageRowSlice,
    row: PdfYRow,
    edge: 'top' | 'bottom',
  ): boolean => {
    if (row.line.text.length > 100) return false
    // Preserve headings and bold section headers even near top/bottom edges
    if (row.line.fontSize > bodyFontSize * 1.05) return false
    if (row.line.isBold && row.line.fontSize >= bodyFontSize) return false

    if (page.pageHeight && page.pageHeight > 0) {
      const yMin = page.pageYMin ?? 0
      const topLimit = yMin + page.pageHeight * 0.9
      const bottomLimit = yMin + page.pageHeight * 0.1
      return edge === 'top' ? row.y >= topLimit : row.y <= bottomLimit
    }

    if (inferredSpan < 200) return false
    const marginDepth = Math.max(24, inferredSpan * 0.1)
    return edge === 'top'
      ? globalMaxY - row.y <= marginDepth
      : row.y - globalMinY <= marginDepth
  }

  interface MarginKeyStats {
    count: number
    minY: number
    maxY: number
  }
  const topStats = new Map<string, MarginKeyStats>()
  const bottomStats = new Map<string, MarginKeyStats>()

  const recordCandidate = (
    map: Map<string, MarginKeyStats>,
    key: string,
    y: number,
  ) => {
    if (!key) return
    const prev = map.get(key)
    if (prev) {
      prev.count += 1
      prev.minY = Math.min(prev.minY, y)
      prev.maxY = Math.max(prev.maxY, y)
    } else {
      map.set(key, { count: 1, minY: y, maxY: y })
    }
  }

  for (const page of pages) {
    if (page.rows.length < 2) continue
    const topRow = page.rows[0]
    if (isMarginRowEligible(page, topRow, 'top')) {
      recordCandidate(topStats, runningMarginKeyForRow(topRow), topRow.y)
    }
    const bottomRow = page.rows[page.rows.length - 1]
    if (isMarginRowEligible(page, bottomRow, 'bottom')) {
      recordCandidate(
        bottomStats,
        runningMarginKeyForRow(bottomRow),
        bottomRow.y,
      )
    }
  }

  const isConfirmedMarginRepeat = (
    stats: MarginKeyStats | undefined,
  ): boolean =>
    stats !== undefined &&
    stats.count >= threshold &&
    stats.maxY - stats.minY <= 12

  for (const page of pages) {
    if (page.rows.length >= 2) {
      const topRow = page.rows[0]
      if (
        isMarginRowEligible(page, topRow, 'top') &&
        isConfirmedMarginRepeat(topStats.get(runningMarginKeyForRow(topRow)))
      ) {
        page.rows.shift()
      }
    }
    if (page.rows.length >= 2) {
      const bottomRow = page.rows[page.rows.length - 1]
      if (
        isMarginRowEligible(page, bottomRow, 'bottom') &&
        isConfirmedMarginRepeat(
          bottomStats.get(runningMarginKeyForRow(bottomRow)),
        )
      ) {
        page.rows.pop()
      }
    }
  }
}

function joinWrappedText(prev: string, next: string): string {
  if (/[a-zA-Z]-$/.test(prev) && /^[a-z]/.test(next)) {
    return `${prev.slice(0, -1)}${next}`
  }
  return `${prev} ${next}`
}

function parseBulletPrefix(text: string): string | null {
  const unicodeMatch = /^[•●◦▪▫‣⁃]\s*(.+)$/.exec(text)
  if (unicodeMatch) return unicodeMatch[1].trim()
  const asciiMatch = /^[-*–—]\s+(.+)$/.exec(text)
  if (asciiMatch) return asciiMatch[1].trim()
  return null
}

function parseOrderedPrefix(
  text: string,
): { start: number; text: string } | null {
  const match = /^(?:\((\d{1,3})\)|(\d{1,3})[.)])\s+(.+)$/.exec(text)
  if (!match) return null
  const numStr = match.slice(1, 3).find(Boolean)
  const body = match[3].trim()
  if (!numStr || !body) return null
  const start = Number.parseInt(numStr, 10)
  if (!Number.isFinite(start) || start < 0) return null
  return { start, text: body }
}

function detectHeadingLevel(
  line: PdfLine,
  bodyFontSize: number,
  gapAbove: number | null,
  hasSeenH1: boolean,
): 1 | 2 | 3 | null {
  if (line.isMono) return null
  if (parseBulletPrefix(line.text)) {
    return null
  }

  const ratio = line.fontSize / Math.max(6, bodyFontSize)
  if (line.text.length <= 180) {
    if (ratio >= 1.55) return 1
    if (!hasSeenH1 && ratio >= 1.38) return 1
    if (ratio >= 1.25) return 2
    if (ratio >= 1.14) return 3
  }

  if (parseOrderedPrefix(line.text) !== null) {
    return null
  }

  if (
    line.isBold &&
    line.text.length <= 120 &&
    !/[.!?]$/.test(line.text) &&
    (gapAbove === null || gapAbove > line.fontSize * 1.35)
  ) {
    return 3
  }
  return null
}

export function extractPdfStructuredBlocks(pages: readonly PdfRawPageInput[]): {
  blocks: PdfExtractedBlock[]
  headingCount: number
  listCount: number
  codeBlockCount: number
  plainText: string
} {
  const pageRowSlices: PdfPageRowSlice[] = pages
    .map((page) => ({
      rows: clusterItemsIntoYRows(page.items),
      pageHeight: page.pageHeight,
      pageYMin: page.pageYMin,
    }))
    .filter((slice) => slice.rows.length > 0)

  if (pageRowSlices.length === 0) {
    return {
      blocks: [],
      headingCount: 0,
      listCount: 0,
      codeBlockCount: 0,
      plainText: '',
    }
  }

  const bodyFontSize = computeBodyFontSize(
    pageRowSlices.map((slice) => slice.rows),
  )
  stripRepeatingRunningHeadersAndFooters(pageRowSlices, bodyFontSize)

  let nextZone = 0
  const allocZoneId = () => {
    const id = nextZone
    nextZone += 1
    return id
  }

  const nonEmptyPages = pageRowSlices
    .map((slice) => splitRowsIntoColumnOrderedLines(slice.rows, allocZoneId))
    .filter((lines) => lines.length > 0)

  const blocks: PdfExtractedBlock[] = []
  let headingCount = 0
  let listCount = 0
  let codeBlockCount = 0
  let hasSeenH1 = false
  const plainChunks: string[] = []

  nonEmptyPages.forEach((lines, pageIndex) => {
    if (pageIndex > 0) {
      blocks.push({ type: 'hr', pageBreak: true })
    }

    let currentParagraph: {
      text: string
      lastY: number
      fontSize: number
    } | null = null
    let currentList: {
      ordered: boolean
      start?: number
      items: string[]
      lastY: number
      fontSize: number
    } | null = null
    let currentCode: {
      lines: Array<{ x: number; text: string; charWidth: number }>
      lastY: number
      fontSize: number
    } | null = null
    let currentHeading: {
      level: 1 | 2 | 3
      text: string
      lastY: number
      fontSize: number
    } | null = null

    const flushHeading = () => {
      if (!currentHeading) return
      blocks.push({
        type: 'heading',
        level: currentHeading.level,
        text: currentHeading.text,
      })
      headingCount += 1
      if (currentHeading.level === 1) hasSeenH1 = true
      plainChunks.push(currentHeading.text)
      currentHeading = null
    }

    const flushParagraph = () => {
      if (!currentParagraph) return
      blocks.push({ type: 'paragraph', text: currentParagraph.text })
      plainChunks.push(currentParagraph.text)
      currentParagraph = null
    }

    const flushList = () => {
      if (!currentList || currentList.items.length === 0) {
        currentList = null
        return
      }
      blocks.push({
        type: 'list',
        ordered: currentList.ordered,
        ...(currentList.ordered &&
        typeof currentList.start === 'number' &&
        currentList.start !== 1
          ? { start: currentList.start }
          : {}),
        items: currentList.items,
      })
      listCount += 1
      plainChunks.push(...currentList.items)
      currentList = null
    }

    const flushCode = () => {
      if (!currentCode || currentCode.lines.length === 0) {
        currentCode = null
        return
      }
      let baseX = Infinity
      const widths: number[] = []
      for (const entry of currentCode.lines) {
        baseX = Math.min(baseX, entry.x)
        if (entry.charWidth > 0) widths.push(entry.charWidth)
      }
      widths.sort((a, b) => a - b)
      const blockCharWidth =
        widths[Math.floor(widths.length / 2)] || currentCode.fontSize * 0.6

      const formattedLines = currentCode.lines.map((entry) => {
        const offsetPx = Math.max(0, entry.x - baseX)
        const offsetSpaces =
          offsetPx > blockCharWidth * 0.4
            ? Math.round(offsetPx / blockCharWidth)
            : 0
        return `${' '.repeat(offsetSpaces)}${entry.text}`
      })
      const joined = formattedLines.join('\n')
      blocks.push({ type: 'code', text: joined })
      codeBlockCount += 1
      plainChunks.push(joined)
      currentCode = null
    }

    const flushAll = () => {
      flushHeading()
      flushParagraph()
      flushList()
      flushCode()
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const prevLine = i > 0 ? lines[i - 1] : null
      const jumpedColumnOrUpward =
        prevLine !== null &&
        (prevLine.zoneId !== line.zoneId ||
          prevLine.y < line.y - Math.max(2, line.fontSize * 0.5))
      if (jumpedColumnOrUpward) {
        flushAll()
      }
      const gapAbove =
        prevLine && !jumpedColumnOrUpward ? prevLine.y - line.y : null

      if (line.isMono) {
        flushHeading()
        flushParagraph()
        flushList()
        const codeLine = {
          x: line.x,
          text: line.rawCodeText ?? line.text,
          charWidth: line.charWidth ?? line.fontSize * 0.6,
        }
        if (
          currentCode &&
          currentCode.lastY - line.y >= -2 &&
          currentCode.lastY - line.y <=
            Math.max(line.fontSize, currentCode.fontSize) * 2.1
        ) {
          currentCode.lines.push(codeLine)
          currentCode.lastY = line.y
        } else {
          flushCode()
          currentCode = {
            lines: [codeLine],
            lastY: line.y,
            fontSize: line.fontSize,
          }
        }
        continue
      }

      flushCode()

      const headingLevel = detectHeadingLevel(
        line,
        bodyFontSize,
        gapAbove,
        hasSeenH1 || currentHeading?.level === 1,
      )
      if (headingLevel !== null) {
        flushParagraph()
        flushList()
        if (
          currentHeading &&
          currentHeading.level === headingLevel &&
          currentHeading.lastY - line.y >= -2 &&
          currentHeading.lastY - line.y <= currentHeading.fontSize * 1.6
        ) {
          currentHeading.text = joinWrappedText(currentHeading.text, line.text)
          currentHeading.lastY = line.y
        } else {
          flushHeading()
          currentHeading = {
            level: headingLevel,
            text: line.text,
            lastY: line.y,
            fontSize: line.fontSize,
          }
        }
        continue
      }

      flushHeading()

      const bulletText = parseBulletPrefix(line.text)
      if (bulletText !== null) {
        flushParagraph()
        if (currentList && !currentList.ordered) {
          currentList.items.push(bulletText)
          currentList.lastY = line.y
          currentList.fontSize = line.fontSize
        } else {
          flushList()
          currentList = {
            ordered: false,
            items: [bulletText],
            lastY: line.y,
            fontSize: line.fontSize,
          }
        }
        continue
      }

      const orderedMatch = parseOrderedPrefix(line.text)
      if (orderedMatch !== null) {
        flushParagraph()
        if (
          currentList &&
          currentList.ordered &&
          currentList.start !== undefined &&
          orderedMatch.start === currentList.start + currentList.items.length
        ) {
          currentList.items.push(orderedMatch.text)
          currentList.lastY = line.y
          currentList.fontSize = line.fontSize
        } else {
          flushList()
          currentList = {
            ordered: true,
            start: orderedMatch.start,
            items: [orderedMatch.text],
            lastY: line.y,
            fontSize: line.fontSize,
          }
        }
        continue
      }

      if (
        currentList &&
        currentList.lastY - line.y >= -2 &&
        currentList.lastY - line.y <=
          Math.max(line.fontSize, currentList.fontSize) * 1.45
      ) {
        const lastIdx = currentList.items.length - 1
        currentList.items[lastIdx] = joinWrappedText(
          currentList.items[lastIdx],
          line.text,
        )
        currentList.lastY = line.y
        continue
      }

      flushList()

      if (
        currentParagraph &&
        currentParagraph.lastY - line.y >= -2 &&
        currentParagraph.lastY - line.y <=
          Math.max(line.fontSize, currentParagraph.fontSize) * 1.55
      ) {
        currentParagraph.text = joinWrappedText(
          currentParagraph.text,
          line.text,
        )
        currentParagraph.lastY = line.y
        currentParagraph.fontSize = line.fontSize
      } else {
        flushParagraph()
        currentParagraph = {
          text: line.text,
          lastY: line.y,
          fontSize: line.fontSize,
        }
      }
    }

    flushAll()
  })

  return {
    blocks,
    headingCount,
    listCount,
    codeBlockCount,
    plainText: plainChunks.join('\n'),
  }
}

function hasPdfSignature(bytes: Uint8Array): boolean {
  const scanLen = Math.min(bytes.byteLength, 1024)
  let header = ''
  for (let i = 0; i < scanLen; i++) {
    header += String.fromCharCode(bytes[i])
  }
  return header.includes('%PDF-')
}

function isUsablePdfMetaTitle(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 140) return false
  if (/^untitled(?:\s+document)?$/i.test(trimmed)) return false
  if (/\.pdf$/i.test(trimmed)) return false
  return true
}

export async function importPdfToMarble(
  inputBytes: Uint8Array | ArrayBuffer,
  options: ImportDocumentOptions = {},
): Promise<ImportedMarbleDraft> {
  const fileName = options.fileName?.trim() || 'imported.pdf'
  const rawBytes =
    inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes)
  const sourceByteSize = rawBytes.byteLength

  if (sourceByteSize === 0) {
    throw new MarbleImportError('EMPTY_FILE', 'The PDF file is empty.')
  }
  if (sourceByteSize > MAX_PDF_IMPORT_BYTES) {
    throw new MarbleImportError(
      'FILE_TOO_LARGE',
      'PDF file exceeds the 15 MB import limit.',
    )
  }
  if (!hasPdfSignature(rawBytes)) {
    throw new MarbleImportError(
      'INVALID_PDF',
      'This file does not appear to be a valid PDF.',
    )
  }

  const { getDocumentProxy } = await import('unpdf')
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | null = null

  try {
    try {
      // Pass a fresh copy so PDF.js never detaches caller-owned ArrayBuffers.
      pdf = await getDocumentProxy(new Uint8Array(rawBytes))
    } catch (error) {
      const name = error instanceof Error ? error.name : ''
      const message = error instanceof Error ? error.message : ''
      if (name === 'PasswordException' || /password/i.test(message)) {
        throw new MarbleImportError(
          'ENCRYPTED_PDF',
          'This PDF is password-protected and cannot be imported.',
        )
      }
      throw new MarbleImportError(
        'INVALID_PDF',
        'Could not read this PDF file. It may be corrupted or unsupported.',
      )
    }

    if (pdf.numPages <= 0) {
      throw new MarbleImportError('INVALID_PDF', 'This PDF contains no pages.')
    }
    if (pdf.numPages > MAX_PDF_IMPORT_PAGES) {
      throw new MarbleImportError(
        'TOO_MANY_PAGES',
        `PDF has ${pdf.numPages} pages, which exceeds the ${MAX_PDF_IMPORT_PAGES}-page import limit.`,
      )
    }

    const metadataResult = await pdf.getMetadata().catch(() => null)
    const metaInfo = metadataResult?.info as
      { Title?: unknown; Subject?: unknown } | undefined

    const rawPages: PdfRawPageInput[] = []
    let approxChars = 0

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber)
      try {
        const viewport = page.getViewport({ scale: 1 })
        const view =
          Array.isArray(page.view) && page.view.length === 4
            ? page.view
            : [0, 0, viewport.width, viewport.height]
        const pageWidth = Math.abs(view[2] - view[0]) || viewport.width
        const pageHeight = Math.abs(view[3] - view[1]) || viewport.height
        const pageYMin = Math.min(view[1], view[3])

        const textContent = await page.getTextContent()
        const styles = textContent.styles as Record<
          string,
          { fontFamily?: string } | undefined
        >
        const pageItems: PdfRawTextItem[] = []
        for (const entry of textContent.items) {
          if (!('str' in entry) || typeof entry.str !== 'string') continue
          const transform = Array.isArray(entry.transform)
            ? entry.transform
            : [12, 0, 0, 12, 0, 0]
          const c = Number(transform[2] ?? 0)
          const d = Number(transform[3] ?? 12)
          const e = Number(transform[4] ?? 0)
          const f = Number(transform[5] ?? 0)
          const fontSize = Math.hypot(c, d) || entry.height || 12
          const fontFamily = styles[entry.fontName]?.fontFamily ?? ''
          approxChars += entry.str.length
          if (approxChars > MAX_IMPORTED_TEXT_CHARS) {
            throw new MarbleImportError(
              'CONTENT_TOO_LARGE',
              'Extracted PDF text exceeds the 500,000 character import limit.',
            )
          }
          pageItems.push({
            str: entry.str,
            x: e,
            y: f,
            width: entry.width,
            height: entry.height,
            fontSize,
            fontName: entry.fontName,
            fontFamily,
            hasEOL: entry.hasEOL,
          })
        }
        rawPages.push({
          pageNumber,
          items: pageItems,
          pageWidth,
          pageHeight,
          pageYMin,
        })
      } finally {
        page.cleanup()
      }
    }

    const extracted = extractPdfStructuredBlocks(rawPages)
    if (
      extracted.blocks.length === 0 ||
      extracted.plainText.replace(/\s+/g, '').length === 0
    ) {
      throw new MarbleImportError(
        'NO_EXTRACTABLE_TEXT',
        'No extractable text was found in this PDF. Scanned or image-only PDFs are not supported without a text layer.',
      )
    }

    const firstH1Block = extracted.blocks.find(
      (block): block is Extract<PdfExtractedBlock, { type: 'heading' }> =>
        block.type === 'heading' &&
        block.level === 1 &&
        block.text.length <= 120,
    )
    const metaTitle = isUsablePdfMetaTitle(metaInfo?.Title)
      ? metaInfo.Title.trim()
      : undefined
    const resolvedTitle =
      options.titleOverride?.trim() ||
      metaTitle ||
      firstH1Block?.text ||
      stripExtensionToTitle(fileName, 'Imported PDF')

    const ids = new BlockIdAllocator()
    const blocksHtml: string[] = []
    let consumedDocTitle = false
    let firstParagraph = ''

    for (const block of extracted.blocks) {
      if (block.type === 'heading') {
        const useAsDocTitle =
          !consumedDocTitle &&
          block.level === 1 &&
          blocksHtml.length === 0 &&
          block.text === resolvedTitle
        const marbleId = useAsDocTitle ? 'doc-title' : ids.nextBlockId()
        if (useAsDocTitle) consumedDocTitle = true
        const headingId = ids.allocHeadingId(block.text, useAsDocTitle)
        blocksHtml.push(
          `<h${block.level} id="${escapeAttr(headingId)}" data-marble-id="${marbleId}">${escapeText(block.text)}</h${block.level}>`,
        )
        continue
      }

      if (block.type === 'paragraph') {
        if (!firstParagraph) firstParagraph = block.text
        blocksHtml.push(
          `<p data-marble-id="${ids.nextBlockId()}">${escapeText(block.text)}</p>`,
        )
        continue
      }

      if (block.type === 'list') {
        const tag = block.ordered ? 'ol' : 'ul'
        const startAttr =
          block.ordered && typeof block.start === 'number' && block.start !== 1
            ? ` start="${String(block.start)}"`
            : ''
        const itemsHtml = block.items
          .map((item) => `<li>${escapeText(item)}</li>`)
          .join('')
        if (!firstParagraph && block.items[0]) firstParagraph = block.items[0]
        blocksHtml.push(
          `<${tag} data-marble-id="${ids.nextBlockId()}"${startAttr}>${itemsHtml}</${tag}>`,
        )
        continue
      }

      if (block.type === 'code') {
        blocksHtml.push(
          `<pre data-marble-id="${ids.nextBlockId()}"><code>${escapeText(block.text)}</code></pre>`,
        )
        continue
      }

      const pageBreakAttr = block.pageBreak ? ' data-page-break="true"' : ''
      blocksHtml.push(
        `<hr data-marble-id="${ids.nextBlockId()}"${pageBreakAttr}>`,
      )
    }

    let headingCount = extracted.headingCount
    if (!consumedDocTitle) {
      blocksHtml.unshift(
        `<h1 id="${ids.allocHeadingId(resolvedTitle, true)}" data-marble-id="doc-title" data-generated-title="1">${escapeText(resolvedTitle)}</h1>`,
      )
      headingCount += 1
    }

    const subject =
      typeof metaInfo?.Subject === 'string'
        ? metaInfo.Subject.trim()
        : undefined

    return finalizeDocsDraft({
      format: 'pdf',
      title: resolvedTitle,
      description: buildDescription(
        subject,
        firstParagraph || extracted.plainText,
        fileName,
      ),
      fileName,
      sourceByteSize,
      pageCount: pdf.numPages,
      blocksHtml,
      headingCount,
      tableCount: 0,
      listCount: extracted.listCount,
      codeBlockCount: extracted.codeBlockCount,
      plainChunks: [extracted.plainText],
      tags: ['imported', 'pdf'],
    })
  } finally {
    if (pdf) {
      await pdf.loadingTask.destroy().catch(() => {})
    }
  }
}

export async function importFileToMarbleDraft(
  file: Pick<File, 'name' | 'type' | 'size' | 'arrayBuffer'>,
  options: ImportDocumentOptions = {},
): Promise<ImportedMarbleDraft> {
  const fileName = options.fileName?.trim() || file.name || 'imported'
  const format = detectImportFormat(fileName, file.type)
  if (!format) {
    throw new MarbleImportError(
      'UNSUPPORTED_FORMAT',
      'Only PDF (.pdf) and Markdown (.md, .markdown) files are supported.',
    )
  }

  if (file.size === 0) {
    throw new MarbleImportError(
      'EMPTY_FILE',
      `The ${format === 'pdf' ? 'PDF' : 'Markdown'} file is empty.`,
    )
  }

  const maxBytes =
    format === 'pdf' ? MAX_PDF_IMPORT_BYTES : MAX_MARKDOWN_IMPORT_BYTES
  if (file.size > maxBytes) {
    throw new MarbleImportError(
      'FILE_TOO_LARGE',
      format === 'pdf'
        ? 'PDF file exceeds the 15 MB import limit.'
        : 'Markdown file exceeds the 2 MB import limit.',
    )
  }

  const buffer = await file.arrayBuffer()
  if (format === 'pdf') {
    return await importPdfToMarble(buffer, { ...options, fileName })
  }

  const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer)
  return importMarkdownToMarble(text, { ...options, fileName })
}

export function retitleImportedMarbleDraft(
  draft: ImportedMarbleDraft,
  nextTitle: string,
): ImportedMarbleDraft {
  const cleanTitle = nextTitle.trim()
  if (!cleanTitle || cleanTitle === draft.title) return draft

  let nextHtml = draft.docsState.html
  const docTitleRe =
    /<h1([^>]*\bdata-marble-id="doc-title"[^>]*)>([\s\S]*?)<\/h1>/i
  const match = docTitleRe.exec(nextHtml)
  if (match) {
    const attrs = match[1]
    const innerText = match[2].replace(/<[^>]+>/g, '').trim()
    const isGenerated = /\bdata-generated-title="1"/i.test(attrs)
    if (
      isGenerated ||
      innerText === draft.title ||
      innerText === escapeText(draft.title)
    ) {
      nextHtml = nextHtml.replace(
        docTitleRe,
        () => `<h1${attrs}>${escapeText(cleanTitle)}</h1>`,
      )
    }
  }

  const nextDocsState: DocsState = {
    ...draft.docsState,
    title: cleanTitle,
    html: nextHtml,
    pageSetup: {
      ...draft.docsState.pageSetup,
      headerText: cleanTitle,
    },
  }
  const source = serializeDocsToMarbleSource(nextDocsState)
  return {
    ...draft,
    title: cleanTitle,
    source,
    docsState: nextDocsState,
  }
}

export function createImportedDocumentFile(
  draft: ImportedMarbleDraft,
  options: CreateImportedDocumentOptions = {},
): MarbleDocumentFile {
  const title = draft.title.trim() || 'Imported document'
  const folderName = options.folderName?.trim() || 'My Drive'
  const folderId = options.folderId ?? null
  const authorName = options.authorName?.trim() || 'You'
  const author = { name: authorName, initials: initialsFromName(authorName) }
  const now = new Date().toISOString()
  const id = options.id?.trim() || createDocId()
  const slug = slugifySegment(title, 'imported-document')

  return {
    id,
    slug,
    fileName: `${slug}.mrbl`,
    title,
    description: draft.description,
    category: 'document',
    isTemplate: false,
    isEvergreen: false,
    source: draft.source,
    nodeCount: countMarbleNodes(draft.source),
    byteSize: byteSizeOf(draft.source),
    version: 1,
    syncState: 'saved',
    createdAt: now,
    updatedAt: now,
    createdBy: author,
    lastEditedBy: author,
    starred: false,
    pinned: false,
    tags: [...draft.tags],
    folder: folderName,
    folderId,
    share: {
      isPublicLinkEnabled: false,
      publicLinkUrl: buildPublicDocShareUrl({ id, slug, title }),
      publicPermission: 'view_only',
      allowDuplication: true,
      sharedAiDailyLimit: 50,
      sharedAiUsedToday: 0,
      collaborators: [],
    },
    checkpoints: [],
    intentHistory: [],
  }
}
