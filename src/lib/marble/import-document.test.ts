// @ts-expect-error @bdhmin/marble has no type declarations.
import * as marbleDoctor from '@bdhmin/marble/doctor'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'

import { extractMarbleDocumentText } from '#/lib/search/extract'
import { inspectMarbleNodes } from './engine-client'
import {
  MAX_MARKDOWN_IMPORT_BYTES,
  MAX_PDF_IMPORT_BYTES,
  MAX_PDF_IMPORT_PAGES,
  MarbleImportError,
  createImportedDocumentFile,
  detectImportFormat,
  extractPdfStructuredBlocks,
  importFileToMarbleDraft,
  importMarkdownToMarble,
  importPdfToMarble,
  retitleImportedMarbleDraft,
  stripExtensionToTitle,
} from './import-document'

const examine = marbleDoctor.examine as (
  file: string,
  source: string,
) => Array<{ level: string; line: number; message: string }>

function readEmbeddedDocsState(source: string) {
  const match = source.match(
    /<script type="application\/json" data-marble-docs-state="1">([\s\S]*?)<\/script>/,
  )
  expect(match).not.toBeNull()
  return JSON.parse(match![1].replace(/<\\\//g, '</')) as {
    title: string
    html: string
    pageSetup: {
      showHeaderFooter: boolean
      headerText: string
      footerText: string
    }
    comments: unknown[]
  }
}

async function createTestPdf(
  build: (doc: PDFDocument) => Promise<void>,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  await build(doc)
  return await doc.save()
}

describe('detectImportFormat & stripExtensionToTitle', () => {
  it('detects .pdf, .md, and .markdown strictly by extension first', () => {
    expect(detectImportFormat('report.pdf', 'application/pdf')).toBe('pdf')
    expect(detectImportFormat('REPORT.PDF')).toBe('pdf')
    expect(detectImportFormat('notes.md', 'text/plain')).toBe('markdown')
    expect(detectImportFormat('notes.markdown')).toBe('markdown')

    // Rejects unsupported formats even with text/plain or text/html MIME
    expect(detectImportFormat('page.html', 'text/html')).toBeNull()
    expect(detectImportFormat('doc.txt', 'text/plain')).toBeNull()
    expect(detectImportFormat('archive.zip', 'application/zip')).toBeNull()
    expect(detectImportFormat('photo.png', 'image/png')).toBeNull()

    // Falls back to MIME only when filename has no extension
    expect(detectImportFormat('untitled', 'application/pdf')).toBe('pdf')
    expect(detectImportFormat('untitled', 'text/markdown')).toBe('markdown')
    expect(detectImportFormat('untitled', 'text/plain')).toBeNull()
  })

  it('humanizes filenames into clean document titles', () => {
    expect(stripExtensionToTitle('surface_code-spec.md')).toBe(
      'surface code spec',
    )
    expect(stripExtensionToTitle('C:\\docs\\QEC Paper.PDF')).toBe('QEC Paper')
    expect(stripExtensionToTitle('.md', 'Fallback')).toBe('Fallback')
  })
})

describe('importMarkdownToMarble', () => {
  it('maps headings, inline formatting, lists, tasks, blockquotes, code, tables, and hr into valid .mrbl', () => {
    const md = `---
title: "Fault-Tolerant Decoder Notes"
description: "Notes on distance-7 matching thresholds"
---

# Ignored Duplicate Or Distinct Heading

Lead paragraph with **bold**, *italic*, ~~struck~~, \`p_th = 0.01\`, [safe](https://example.com/spec), and [unsafe](javascript:alert(1)).

## Architecture

### Matching Graph

#### Sub-detail

- Bullet one
  - Nested bullet
- Bullet two

1. First step
2. Second step

- [x] Freeze seeds
- [ ] Run ablation

> Always validate threshold collapse on held-out seeds.

\`\`\`ts
const threshold = 0.0104
\`\`\`

| Distance | Logical Error |
| :--- | ---: |
| d = 5 | 1.6e-3 |
| d = 7 | 6.2e-4 |

---
`
    const draft = importMarkdownToMarble(md, { fileName: 'decoder-notes.md' })

    expect(draft.format).toBe('markdown')
    expect(draft.title).toBe('Fault-Tolerant Decoder Notes')
    expect(draft.description).toBe('Notes on distance-7 matching thresholds')
    expect(draft.tags).toEqual(['imported', 'markdown'])
    expect(draft.stats.headingCount).toBe(5)
    expect(draft.stats.tableCount).toBe(1)
    expect(draft.stats.listCount).toBe(4) // 1 ul + 1 nested ul + 1 ol + 1 checklist
    expect(draft.stats.codeBlockCount).toBe(1)
    expect(draft.stats.wordCount).toBeGreaterThan(20)

    const state = readEmbeddedDocsState(draft.source)
    expect(state.title).toBe('Fault-Tolerant Decoder Notes')
    expect(state.pageSetup.showHeaderFooter).toBe(false)
    expect(state.html).toContain('data-marble-id="doc-title"')
    expect(state.html).toContain('id="heading-title"')
    expect(state.html).toContain('id="heading-architecture"')
    expect(state.html).toContain('id="heading-matching-graph"')
    expect(state.html).toMatch(/<h4\b[^>]*>Sub-detail<\/h4>/)
    expect(state.html).toContain('<strong>bold</strong>')
    expect(state.html).toContain('<em>italic</em>')
    expect(state.html).toContain('<del>struck</del>')
    expect(state.html).toContain('<code>p_th = 0.01</code>')
    expect(state.html).toContain(
      '<a href="https://example.com/spec" target="_blank" rel="noopener noreferrer">safe</a>',
    )
    // Dangerous javascript: scheme is neutralized to plain text
    expect(state.html).not.toContain('javascript:')
    expect(state.html).toContain('unsafe')
    expect(state.html).toContain('class="xd-doc-checklist"')
    expect(state.html).toContain('<input type="checkbox" checked>')
    expect(state.html).toContain('<pre data-marble-id=')
    expect(state.html).toContain('data-lang="ts"')
    expect(state.html).toContain('<table data-marble-id=')
    expect(state.html).toContain('<hr data-marble-id=')

    // Marble invariants: 0 doctor errors/warnings, addressable nodes, search text
    expect(examine('decoder-notes.mrbl', draft.source)).toEqual([])
    const nodes = inspectMarbleNodes(draft.source)
    expect(nodes.some((node) => node.id === 'doc-title')).toBe(true)
    expect(nodes.length).toBeGreaterThan(8)
    const searchable = extractMarbleDocumentText(draft.source)
    expect(searchable).toContain('Fault-Tolerant Decoder Notes')
    expect(searchable).toContain('Matching Graph')
    expect(searchable).toContain('Always validate threshold collapse')
  })

  it('reuses the leading H1 as doc-title without duplicating it and dedupes duplicate heading ids', () => {
    const md = `# Overview

## Details

## Details
`
    const draft = importMarkdownToMarble(md, { fileName: 'overview.md' })
    expect(draft.title).toBe('Overview')

    const h1Count = (draft.docsState.html.match(/<h1\b/g) ?? []).length
    expect(h1Count).toBe(1)
    expect(draft.docsState.html).toContain('id="heading-details"')
    expect(draft.docsState.html).toContain('id="heading-details-2"')
    expect(examine('overview.mrbl', draft.source)).toEqual([])
  })

  it('neutralizes raw HTML, script tags, data URIs, and image tracking tags', () => {
    const md = `# Safe Doc

<script>window.__xss = true</script>

<img src="x" onerror="alert(1)" />

![Diagram](https://example.com/diagram.png)

[Bad](data:text/html,<script>alert(1)</script>)
`
    const draft = importMarkdownToMarble(md, { fileName: 'safe.md' })
    expect(draft.source).not.toContain('<script>window.__xss')
    expect(draft.source).not.toContain('onerror=')
    expect(draft.source).not.toContain('<img')
    expect(draft.source).not.toContain('data:text/html')
    expect(draft.source).toContain('[Image: Diagram]')
    expect(examine('safe.mrbl', draft.source)).toEqual([])
  })

  it('rejects empty, binary, oversized, and over-char Markdown files', () => {
    expect(() => importMarkdownToMarble('')).toThrowError(MarbleImportError)
    expect(() => importMarkdownToMarble('   \n\t  ')).toThrowError(/empty/i)
    expect(() =>
      importMarkdownToMarble('---\ntitle: Only Meta\n---\n'),
    ).toThrowError(/no content/i)
    expect(() => importMarkdownToMarble('bad\u0000binary')).toThrowError(
      /binary/i,
    )

    const tooBig = 'a'.repeat(MAX_MARKDOWN_IMPORT_BYTES + 1)
    expect(() => importMarkdownToMarble(tooBig)).toThrowError(/2 MB/i)
  })
})

describe('extractPdfStructuredBlocks & importPdfToMarble', () => {
  it('extracts headings, paragraphs, bullets, numbered lists, monospace code, and de-hyphenates lines', () => {
    const result = extractPdfStructuredBlocks([
      {
        pageNumber: 1,
        items: [
          {
            str: 'Cryostat Calibration Report',
            x: 50,
            y: 740,
            width: 240,
            height: 22,
            fontSize: 22,
            fontName: 'g_d0_f1',
          },
          {
            str: '1. Experimental Setup',
            x: 50,
            y: 700,
            width: 160,
            height: 15,
            fontSize: 15,
            fontName: 'g_d0_f2',
          },
          {
            str: 'The dilution refrigerator maintains mil-',
            x: 50,
            y: 675,
            width: 220,
            height: 11,
            fontSize: 11,
            fontName: 'g_d0_f3',
          },
          {
            str: 'likelvin stability across runs.',
            x: 50,
            y: 660,
            width: 180,
            height: 11,
            fontSize: 11,
            fontName: 'g_d0_f3',
          },
          {
            str: '• First bullet item',
            x: 60,
            y: 630,
            width: 120,
            height: 11,
            fontSize: 11,
            fontName: 'g_d0_f3',
          },
          {
            str: '• Second bullet item',
            x: 60,
            y: 615,
            width: 130,
            height: 11,
            fontSize: 11,
            fontName: 'g_d0_f3',
          },
          {
            str: '1. Calibrate squid gain',
            x: 60,
            y: 590,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'g_d0_f3',
          },
          {
            str: '2. Record noise floor',
            x: 60,
            y: 575,
            width: 135,
            height: 11,
            fontSize: 11,
            fontName: 'g_d0_f3',
          },
          {
            str: 'const baseTempMk = 12',
            x: 50,
            y: 545,
            width: 150,
            height: 10,
            fontSize: 10,
            fontName: 'g_d0_f5',
            fontFamily: 'monospace',
          },
        ],
      },
      {
        pageNumber: 2,
        items: [
          {
            str: '2. Next Page Results',
            x: 50,
            y: 740,
            width: 160,
            height: 15,
            fontSize: 15,
            fontName: 'g_d0_f2',
          },
          {
            str: 'Residuals stayed flat.',
            x: 50,
            y: 715,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'g_d0_f3',
          },
        ],
      },
    ])

    expect(result.blocks[0]).toEqual({
      type: 'heading',
      level: 1,
      text: 'Cryostat Calibration Report',
    })
    expect(result.blocks).toContainEqual({
      type: 'heading',
      level: 2,
      text: '1. Experimental Setup',
    })
    expect(result.blocks).toContainEqual({
      type: 'paragraph',
      text: 'The dilution refrigerator maintains millikelvin stability across runs.',
    })
    expect(result.blocks).toContainEqual({
      type: 'list',
      ordered: false,
      items: ['First bullet item', 'Second bullet item'],
    })
    expect(result.blocks).toContainEqual({
      type: 'list',
      ordered: true,
      items: ['Calibrate squid gain', 'Record noise floor'],
    })
    expect(result.blocks).toContainEqual({
      type: 'code',
      text: 'const baseTempMk = 12',
    })
    expect(result.blocks).toContainEqual({ type: 'hr', pageBreak: true })
  })

  it('parses a real multi-page PDF built with pdf-lib into a Marble Doctor-clean .mrbl doc', async () => {
    const pdfBytes = await createTestPdf(async (doc) => {
      doc.setTitle('Quantum Error Mitigation Memo')
      doc.setSubject('Summary of threshold calibration experiments')
      const font = await doc.embedFont(StandardFonts.Helvetica)
      const bold = await doc.embedFont(StandardFonts.HelveticaBold)
      const mono = await doc.embedFont(StandardFonts.Courier)

      const p1 = doc.addPage([612, 792])
      p1.drawText('Quantum Error Mitigation Memo', {
        x: 54,
        y: 736,
        size: 20,
        font: bold,
      })
      p1.drawText('1. Overview', {
        x: 54,
        y: 696,
        size: 14,
        font: bold,
      })
      p1.drawText(
        'Distance-seven rotated surface code sweeps remained below threshold.',
        { x: 54, y: 672, size: 11, font },
      )
      p1.drawText('- Verify decoder commit hash', {
        x: 64,
        y: 646,
        size: 11,
        font,
      })
      p1.drawText('- Publish raw defect counts', {
        x: 64,
        y: 630,
        size: 11,
        font,
      })
      p1.drawText('const logicalError = 6.2e-4;', {
        x: 54,
        y: 600,
        size: 10,
        font: mono,
      })

      const p2 = doc.addPage([612, 792])
      p2.drawText('2. Conclusion', { x: 54, y: 736, size: 14, font: bold })
      p2.drawText('Freeze the matching graph prior to final sweep.', {
        x: 54,
        y: 712,
        size: 11,
        font,
      })
    })

    const draft = await importPdfToMarble(pdfBytes, {
      fileName: 'qem-memo.pdf',
    })

    expect(draft.format).toBe('pdf')
    expect(draft.title).toBe('Quantum Error Mitigation Memo')
    expect(draft.description).toBe(
      'Summary of threshold calibration experiments',
    )
    expect(draft.tags).toEqual(['imported', 'pdf'])
    expect(draft.stats.pageCount).toBe(2)
    expect(draft.stats.headingCount).toBeGreaterThanOrEqual(3)
    expect(draft.stats.listCount).toBe(1)
    expect(draft.stats.codeBlockCount).toBe(1)

    expect(draft.docsState.html).toContain('data-marble-id="doc-title"')
    expect(draft.docsState.html).toContain('data-page-break="true"')
    expect(draft.docsState.html).toContain('<pre data-marble-id=')
    expect(draft.docsState.html).toContain('Verify decoder commit hash')

    expect(examine('qem-memo.mrbl', draft.source)).toEqual([])
    const nodes = inspectMarbleNodes(draft.source)
    expect(nodes.some((n) => n.id === 'doc-title')).toBe(true)
    const searchText = extractMarbleDocumentText(draft.source)
    expect(searchText).toContain('Quantum Error Mitigation Memo')
    expect(searchText).toContain('Freeze the matching graph')
  })

  it('rejects empty, oversized, corrupt, blank-page, and >200-page PDFs safely', async () => {
    await expect(importPdfToMarble(new Uint8Array(0))).rejects.toMatchObject({
      code: 'EMPTY_FILE',
    })

    await expect(
      importPdfToMarble(new Uint8Array(MAX_PDF_IMPORT_BYTES + 1)),
    ).rejects.toMatchObject({
      code: 'FILE_TOO_LARGE',
    })

    await expect(
      importPdfToMarble(new TextEncoder().encode('<html>not a pdf</html>')),
    ).rejects.toMatchObject({
      code: 'INVALID_PDF',
    })

    await expect(
      importPdfToMarble(new TextEncoder().encode('%PDF-1.7\ncorrupt-body')),
    ).rejects.toMatchObject({
      code: 'INVALID_PDF',
    })

    const blankPdf = await createTestPdf(async (doc) => {
      doc.addPage([612, 792])
    })
    await expect(importPdfToMarble(blankPdf)).rejects.toMatchObject({
      code: 'NO_EXTRACTABLE_TEXT',
    })

    const tooManyPagesPdf = await createTestPdf(async (doc) => {
      for (let i = 0; i < MAX_PDF_IMPORT_PAGES + 1; i++) {
        doc.addPage([200, 200])
      }
    })
    await expect(importPdfToMarble(tooManyPagesPdf)).rejects.toMatchObject({
      code: 'TOO_MANY_PAGES',
    })
  })
})

describe('importFileToMarbleDraft, retitleImportedMarbleDraft, and createImportedDocumentFile', () => {
  it('validates file format and size before reading bytes and creates a MarbleDocumentFile', async () => {
    const htmlFile = {
      name: 'page.html',
      type: 'text/html',
      size: 20,
      arrayBuffer: async () => {
        throw new Error('Should not read unsupported files')
      },
    }
    await expect(importFileToMarbleDraft(htmlFile)).rejects.toMatchObject({
      code: 'UNSUPPORTED_FORMAT',
    })

    const hugePdfFile = {
      name: 'huge.pdf',
      type: 'application/pdf',
      size: MAX_PDF_IMPORT_BYTES + 100,
      arrayBuffer: async () => {
        throw new Error('Should not read huge files')
      },
    }
    await expect(importFileToMarbleDraft(hugePdfFile)).rejects.toMatchObject({
      code: 'FILE_TOO_LARGE',
    })

    const mdBytes = new TextEncoder().encode(
      '# Initial Title\n\nImported paragraph content.',
    )
    const mdFile = {
      name: 'lab-log.md',
      type: 'text/markdown',
      size: mdBytes.byteLength,
      arrayBuffer: async () => mdBytes.buffer,
    }

    const draft = await importFileToMarbleDraft(mdFile)
    const retitled = retitleImportedMarbleDraft(draft, 'Renamed Lab Log')
    expect(retitled.title).toBe('Renamed Lab Log')
    expect(retitled.source).toContain('<title>Renamed Lab Log</title>')
    expect(retitled.docsState.html).toContain('Renamed Lab Log')
    expect(examine('renamed-lab-log.mrbl', retitled.source)).toEqual([])

    const docFile = createImportedDocumentFile(retitled, {
      folderName: 'Papers',
      folderId: 'folder-papers',
      authorName: 'Ada Lovelace',
    })
    expect(docFile.category).toBe('document')
    expect(docFile.isTemplate).toBe(false)
    expect(docFile.isEvergreen).toBe(false)
    expect(docFile.slug).toBe('renamed-lab-log')
    expect(docFile.fileName).toBe('renamed-lab-log.mrbl')
    expect(docFile.folder).toBe('Papers')
    expect(docFile.folderId).toBe('folder-papers')
    expect(docFile.createdBy.initials).toBe('AL')
    expect(docFile.nodeCount).toBeGreaterThan(1)
    expect(docFile.byteSize).toBeGreaterThan(200)
  })
})
