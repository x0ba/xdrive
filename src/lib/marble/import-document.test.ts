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

  it('treats dollar-sign patterns in retitleImportedMarbleDraft as literal text', () => {
    const draft = importMarkdownToMarble(
      '# Initial Heading\n\nBody stays intact.',
      { fileName: 'markers.md' },
    )

    for (const marker of ['$&', '$$', "$'", '$`', '$1', 'Budget $& / $$100']) {
      const retitled = retitleImportedMarbleDraft(draft, marker)
      expect(retitled.title).toBe(marker)

      const state = readEmbeddedDocsState(retitled.source)
      expect(state.title).toBe(marker)
      expect(state.html.match(/<h1\b/g)).toHaveLength(1)

      const escapedExpected = marker.replace(/&/g, '&amp;')
      expect(state.html).toContain(
        `<h1 id="heading-title" data-marble-id="doc-title">${escapedExpected}</h1>`,
      )
      expect(state.html).toContain('<p data-marble-id=')
      expect(state.html).toContain('Body stays intact.')
      expect(examine('markers.mrbl', retitled.source)).toEqual([])

      const renamedAgain = retitleImportedMarbleDraft(retitled, 'After Marker')
      expect(renamedAgain.docsState.html).toContain(
        '<h1 id="heading-title" data-marble-id="doc-title">After Marker</h1>',
      )
    }
  })
})

describe('PR #33 review regression coverage (Markdown & PDF fidelity)', () => {
  it('renders GFM tables inside blockquotes and preserves Markdown list child block order', () => {
    const md = `# Nested Block Fidelity

> Quoted intro.
>
> | Distance | Logical Error |
> | :--- | ---: |
> | d = 5 | 1.6e-3 |
> | d = 7 | 6.2e-4 |

1. Item intro paragraph.

   \`\`\`ts
   const stabilizer = 'XZZX'
   \`\`\`

   Explanation following code.

   | Param | Target |
   | --- | --- |
   | Gain | 14 dB |

   > Nested quote inside item.

   - Nested sub-bullet

- Tight intro
  \`\`\`js
  stepOne()
  \`\`\`
  Tight trailing text

- [x] Verify setup

  \`\`\`py
  check_setup()
  \`\`\`

  Confirm calibration output.
`
    const draft = importMarkdownToMarble(md, { fileName: 'nested.md' })
    const html = draft.docsState.html

    // 1. Quoted table & list table are both preserved with alignment and stats
    expect(draft.stats.tableCount).toBe(2)
    expect(draft.stats.codeBlockCount).toBe(3)
    expect(html).toMatch(
      /<blockquote[^>]*>[\s\S]*<table><thead><tr><th style="text-align:left">Distance<\/th><th style="text-align:right">Logical Error<\/th><\/tr><\/thead><tbody><tr><td style="text-align:left">d = 5<\/td><td style="text-align:right">1\.6e-3<\/td><\/tr>/,
    )
    expect(html).toContain('<td>14 dB</td>')
    const searchable = extractMarbleDocumentText(draft.source)
    expect(searchable).toContain('1.6e-3')
    expect(searchable).toContain('14 dB')

    // 2. Loose multi-block list item keeps exact source order
    const looseIdxIntro = html.indexOf('Item intro paragraph.')
    const looseIdxCode = html.indexOf("const stabilizer = 'XZZX'")
    const looseIdxExpl = html.indexOf('Explanation following code.')
    const looseIdxTable = html.indexOf('<th>Param</th>')
    const looseIdxQuote = html.indexOf('Nested quote inside item.')
    const looseIdxSub = html.indexOf('Nested sub-bullet')
    expect(looseIdxIntro).toBeGreaterThan(-1)
    expect(looseIdxCode).toBeGreaterThan(looseIdxIntro)
    expect(looseIdxExpl).toBeGreaterThan(looseIdxCode)
    expect(looseIdxTable).toBeGreaterThan(looseIdxExpl)
    expect(looseIdxQuote).toBeGreaterThan(looseIdxTable)
    expect(looseIdxSub).toBeGreaterThan(looseIdxQuote)

    // 3. Tight list item keeps intro -> code -> trailing text in order
    const tightIntro = html.indexOf('Tight intro')
    const tightCode = html.indexOf('stepOne()')
    const tightTrail = html.indexOf('Tight trailing text')
    expect(tightIntro).toBeGreaterThan(-1)
    expect(tightCode).toBeGreaterThan(tightIntro)
    expect(tightTrail).toBeGreaterThan(tightCode)

    // 4. Multi-block checklist item keeps label -> code -> explanation in order
    const taskLabel = html.indexOf('<span>Verify setup</span></label>')
    const taskCode = html.indexOf('check_setup()')
    const taskExpl = html.indexOf('Confirm calibration output.')
    expect(taskLabel).toBeGreaterThan(-1)
    expect(taskCode).toBeGreaterThan(taskLabel)
    expect(taskExpl).toBeGreaterThan(taskCode)

    expect(examine('nested.mrbl', draft.source)).toEqual([])
  })

  it('splits multi-column PDF pages into reading order without splitting hanging list bullets', async () => {
    // A. Offset Y baselines between left and right columns + spanning header/footer
    const extracted = extractPdfStructuredBlocks([
      {
        pageNumber: 1,
        pageWidth: 612,
        pageHeight: 792,
        items: [
          {
            str: 'Two-Column Cryostat Study',
            x: 150,
            y: 742,
            width: 310,
            height: 20,
            fontSize: 20,
            fontName: 'Bold',
          },
          // Left column (x=54..260), slightly offset Ys from right column
          {
            str: '1. Left Column Heading',
            x: 54,
            y: 695,
            width: 165,
            height: 14,
            fontSize: 14,
            fontName: 'Bold',
          },
          {
            str: 'Left sentence alpha leads directly into',
            x: 54,
            y: 672,
            width: 210,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'left sentence beta without interruption.',
            x: 54,
            y: 657,
            width: 210,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          // Right column (x=324..554)
          {
            str: '2. Right Column Heading',
            x: 324,
            y: 691,
            width: 170,
            height: 14,
            fontSize: 14,
            fontName: 'Bold',
          },
          {
            str: 'Right sentence gamma describes a separate',
            x: 324,
            y: 668,
            width: 220,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'right sentence delta calibration pass.',
            x: 324,
            y: 653,
            width: 215,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          // Full-width conclusion spanning both columns
          {
            str: 'Full width concluding remark spanning across both page columns safely.',
            x: 54,
            y: 600,
            width: 490,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
        ],
      },
    ])

    expect(extracted.blocks).toEqual([
      { type: 'heading', level: 1, text: 'Two-Column Cryostat Study' },
      { type: 'heading', level: 2, text: '1. Left Column Heading' },
      {
        type: 'paragraph',
        text: 'Left sentence alpha leads directly into left sentence beta without interruption.',
      },
      { type: 'heading', level: 2, text: '2. Right Column Heading' },
      {
        type: 'paragraph',
        text: 'Right sentence gamma describes a separate right sentence delta calibration pass.',
      },
      {
        type: 'paragraph',
        text: 'Full width concluding remark spanning across both page columns safely.',
      },
    ])

    // Hanging-indent bullets with narrow marker column must NOT be split apart
    const bulletResult = extractPdfStructuredBlocks([
      {
        pageNumber: 1,
        pageWidth: 612,
        pageHeight: 792,
        items: [
          {
            str: '•',
            x: 54,
            y: 700,
            width: 5,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'First hanging bullet item',
            x: 74,
            y: 700,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '•',
            x: 54,
            y: 684,
            width: 5,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Second hanging bullet item',
            x: 74,
            y: 684,
            width: 150,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
        ],
      },
    ])
    expect(bulletResult.blocks).toEqual([
      {
        type: 'list',
        ordered: false,
        items: ['First hanging bullet item', 'Second hanging bullet item'],
      },
    ])

    // B. Real pdf-lib two-column PDF roundtrip
    const pdfBytes = await createTestPdf(async (doc) => {
      const font = await doc.embedFont(StandardFonts.Helvetica)
      const bold = await doc.embedFont(StandardFonts.HelveticaBold)
      const p1 = doc.addPage([612, 792])
      p1.drawText('Dual Column Manuscript', {
        x: 180,
        y: 740,
        size: 18,
        font: bold,
      })
      p1.drawText('Left Section', { x: 54, y: 696, size: 13, font: bold })
      p1.drawText('Left first paragraph line stays grouped.', {
        x: 54,
        y: 676,
        size: 11,
        font,
      })
      p1.drawText('Left second paragraph line finishes column one.', {
        x: 54,
        y: 660,
        size: 11,
        font,
      })

      p1.drawText('Right Section', { x: 326, y: 696, size: 13, font: bold })
      p1.drawText('Right first paragraph line opens column two.', {
        x: 326,
        y: 676,
        size: 11,
        font,
      })
      p1.drawText('Right second paragraph line closes column two.', {
        x: 326,
        y: 660,
        size: 11,
        font,
      })
    })
    const draft = await importPdfToMarble(pdfBytes, {
      fileName: 'two-column.pdf',
    })
    const html = draft.docsState.html
    const leftFinish = html.indexOf('finishes column one.')
    const rightOpen = html.indexOf('Right Section')
    expect(leftFinish).toBeGreaterThan(-1)
    expect(rightOpen).toBeGreaterThan(leftFinish)
    expect(examine('two-column.mrbl', draft.source)).toEqual([])
  })

  it('keeps PDF label/value rows and table rows together before column reading order', () => {
    const labelValue = extractPdfStructuredBlocks([
      {
        pageNumber: 1,
        pageWidth: 612,
        pageHeight: 792,
        items: [
          {
            str: 'Name',
            x: 54,
            y: 720,
            width: 36,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Alice',
            x: 300,
            y: 720,
            width: 36,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Date',
            x: 54,
            y: 680,
            width: 32,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '2026-01-05',
            x: 300,
            y: 680,
            width: 78,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
        ],
      },
    ])

    expect(labelValue.blocks).toEqual([
      { type: 'paragraph', text: 'Name Alice' },
      { type: 'paragraph', text: 'Date 2026-01-05' },
    ])

    const table = extractPdfStructuredBlocks([
      {
        pageNumber: 1,
        pageWidth: 612,
        pageHeight: 792,
        items: [
          {
            str: 'Param',
            x: 54,
            y: 700,
            width: 42,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Before',
            x: 220,
            y: 700,
            width: 48,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'After',
            x: 400,
            y: 700,
            width: 40,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Gain',
            x: 54,
            y: 676,
            width: 36,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '10 dB',
            x: 220,
            y: 676,
            width: 36,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '14 dB',
            x: 400,
            y: 676,
            width: 36,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Phase',
            x: 54,
            y: 652,
            width: 42,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '2 deg',
            x: 220,
            y: 652,
            width: 40,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '5 deg',
            x: 400,
            y: 652,
            width: 40,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
        ],
      },
    ])

    expect(table.blocks).toEqual([
      { type: 'paragraph', text: 'Param Before After' },
      { type: 'paragraph', text: 'Gain 10 dB 14 dB' },
      { type: 'paragraph', text: 'Phase 2 deg 5 deg' },
    ])
  })

  it('reads short PDF bullet columns down each column instead of merging rows', () => {
    const extracted = extractPdfStructuredBlocks([
      {
        pageNumber: 1,
        pageWidth: 612,
        pageHeight: 792,
        items: [
          {
            str: '• Left alpha line',
            x: 54,
            y: 700,
            width: 80,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '• Right alpha line',
            x: 324,
            y: 700,
            width: 88,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '• Left beta line',
            x: 54,
            y: 686,
            width: 80,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '• Right beta line',
            x: 324,
            y: 686,
            width: 88,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
        ],
      },
    ])

    expect(extracted.blocks).toEqual([
      {
        type: 'list',
        ordered: false,
        items: ['Left alpha line', 'Left beta line'],
      },
      {
        type: 'list',
        ordered: false,
        items: ['Right alpha line', 'Right beta line'],
      },
    ])
  })

  it('reads three columns of full sentences down each column', () => {
    const extracted = extractPdfStructuredBlocks([
      {
        pageNumber: 1,
        pageWidth: 612,
        pageHeight: 792,
        items: [
          {
            str: 'Alpha column opens with a full sentence here.',
            x: 54,
            y: 700,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Beta column opens with a full sentence here.',
            x: 220,
            y: 700,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Gamma column opens with a full sentence here.',
            x: 386,
            y: 700,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Alpha column closes with its second sentence.',
            x: 54,
            y: 676,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Beta column closes with its second sentence.',
            x: 220,
            y: 676,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Gamma column closes with its second sentence.',
            x: 386,
            y: 676,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
        ],
      },
    ])

    expect(extracted.blocks).toEqual([
      {
        type: 'paragraph',
        text: 'Alpha column opens with a full sentence here.',
      },
      {
        type: 'paragraph',
        text: 'Alpha column closes with its second sentence.',
      },
      {
        type: 'paragraph',
        text: 'Beta column opens with a full sentence here.',
      },
      {
        type: 'paragraph',
        text: 'Beta column closes with its second sentence.',
      },
      {
        type: 'paragraph',
        text: 'Gamma column opens with a full sentence here.',
      },
      {
        type: 'paragraph',
        text: 'Gamma column closes with its second sentence.',
      },
    ])
  })

  it('strips margin running headers/footers while preserving Experiment 1/2/3 titles and mid-page lines', async () => {
    // 1. Direct regression for Experiment 1 / Experiment 2 / Experiment 3 at top of pages
    const experiments = extractPdfStructuredBlocks([
      {
        pageNumber: 1,
        pageHeight: 792,
        items: [
          {
            str: 'Experiment 1',
            x: 54,
            y: 724,
            width: 110,
            height: 15,
            fontSize: 15,
            fontName: 'Bold',
          },
          {
            str: 'Summary',
            x: 54,
            y: 620,
            width: 60,
            height: 11,
            fontSize: 11,
            fontName: 'Bold',
          },
          {
            str: 'Baseline sweep details on page one.',
            x: 54,
            y: 596,
            width: 220,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Cryostat Notes — Page 1',
            x: 54,
            y: 28,
            width: 140,
            height: 9,
            fontSize: 9,
            fontName: 'Regular',
          },
        ],
      },
      {
        pageNumber: 2,
        pageHeight: 792,
        items: [
          {
            str: 'Experiment 2',
            x: 54,
            y: 724,
            width: 110,
            height: 15,
            fontSize: 15,
            fontName: 'Bold',
          },
          {
            str: 'Summary',
            x: 54,
            y: 620,
            width: 60,
            height: 11,
            fontSize: 11,
            fontName: 'Bold',
          },
          {
            str: 'Cooldown trace details on page two.',
            x: 54,
            y: 596,
            width: 220,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Cryostat Notes — Page 2',
            x: 54,
            y: 28,
            width: 140,
            height: 9,
            fontSize: 9,
            fontName: 'Regular',
          },
        ],
      },
      {
        pageNumber: 3,
        pageHeight: 792,
        items: [
          {
            str: 'Experiment 3',
            x: 54,
            y: 724,
            width: 110,
            height: 15,
            fontSize: 15,
            fontName: 'Bold',
          },
          {
            str: 'Summary',
            x: 54,
            y: 620,
            width: 60,
            height: 11,
            fontSize: 11,
            fontName: 'Bold',
          },
          {
            str: 'Final readout details on page three.',
            x: 54,
            y: 596,
            width: 220,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: 'Cryostat Notes — Page 3',
            x: 54,
            y: 28,
            width: 140,
            height: 9,
            fontSize: 9,
            fontName: 'Regular',
          },
        ],
      },
    ])

    expect(experiments.plainText).toContain('Experiment 1')
    expect(experiments.plainText).toContain('Experiment 2')
    expect(experiments.plainText).toContain('Experiment 3')
    expect(experiments.plainText).toContain('Summary')
    expect(experiments.plainText).not.toContain('Cryostat Notes')

    // 2. Real 3-page pdf-lib document with top margin header & bottom margin footer
    const pdfBytes = await createTestPdf(async (doc) => {
      const font = await doc.embedFont(StandardFonts.Helvetica)
      const bold = await doc.embedFont(StandardFonts.HelveticaBold)
      for (const idx of [1, 2, 3]) {
        const p = doc.addPage([612, 792])
        p.drawText(`Header Journal | ${idx}`, {
          x: 54,
          y: 766,
          size: 9,
          font,
        })
        p.drawText(`Experiment ${idx}`, { x: 54, y: 700, size: 15, font: bold })
        p.drawText(`Observations for run number ${idx} recorded.`, {
          x: 54,
          y: 672,
          size: 11,
          font,
        })
        p.drawText(String(idx), { x: 300, y: 26, size: 9, font })
      }
    })

    const draft = await importPdfToMarble(pdfBytes, {
      fileName: 'experiments.pdf',
    })
    expect(draft.docsState.html).toContain('Experiment 1')
    expect(draft.docsState.html).toContain('Experiment 2')
    expect(draft.docsState.html).toContain('Experiment 3')
    expect(draft.docsState.html).not.toContain('Header Journal')
    expect(examine('experiments.mrbl', draft.source)).toEqual([])
  })

  it('preserves PDF monospace indentation and internal spacing', async () => {
    // A. Raw items carrying explicit leading whitespace + aligned x offsets
    const rawExtracted = extractPdfStructuredBlocks([
      {
        pageNumber: 1,
        items: [
          {
            str: 'def step(x):',
            x: 54,
            y: 700,
            width: 72,
            height: 10,
            fontSize: 10,
            fontName: 'Courier',
            fontFamily: 'monospace',
          },
          {
            str: '    return x  +  1',
            x: 54,
            y: 686,
            width: 108,
            height: 10,
            fontSize: 10,
            fontName: 'Courier',
            fontFamily: 'monospace',
          },
        ],
      },
    ])
    expect(rawExtracted.blocks).toEqual([
      { type: 'code', text: 'def step(x):\n    return x  +  1' },
    ])

    // B. Real pdf-lib Courier Python sample (where PDF.js encodes leading indents via x offsets)
    const pdfBytes = await createTestPdf(async (doc) => {
      const bold = await doc.embedFont(StandardFonts.HelveticaBold)
      const mono = await doc.embedFont(StandardFonts.Courier)
      const p1 = doc.addPage([612, 792])
      p1.drawText('Python Script Sample', {
        x: 54,
        y: 736,
        size: 18,
        font: bold,
      })
      p1.drawText('def calibrate(gain):', {
        x: 54,
        y: 690,
        size: 10,
        font: mono,
      })
      p1.drawText('    if gain > 0:', { x: 54, y: 676, size: 10, font: mono })
      p1.drawText('        return gain  *  2', {
        x: 54,
        y: 662,
        size: 10,
        font: mono,
      })
      p1.drawText('    return 0', { x: 54, y: 648, size: 10, font: mono })
    })

    const draft = await importPdfToMarble(pdfBytes, {
      fileName: 'python-sample.pdf',
    })
    const codeMatch = draft.docsState.html.match(
      /<pre data-marble-id="[^"]+"><code>([\s\S]*?)<\/code><\/pre>/,
    )
    expect(codeMatch).not.toBeNull()
    expect(codeMatch![1]).toBe(
      [
        'def calibrate(gain):',
        '    if gain &gt; 0:',
        '        return gain  *  2',
        '    return 0',
      ].join('\n'),
    )
    expect(examine('python-sample.mrbl', draft.source)).toEqual([])
  })

  it('preserves starting step numbers on PDF ordered lists across breaks and custom starts', async () => {
    const extracted = extractPdfStructuredBlocks([
      {
        pageNumber: 1,
        items: [
          {
            str: '4. Start at step four',
            x: 54,
            y: 720,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '5. Continue to step five',
            x: 54,
            y: 704,
            width: 150,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
          {
            str: '8. Jump to step eight',
            x: 54,
            y: 688,
            width: 140,
            height: 11,
            fontSize: 11,
            fontName: 'Regular',
          },
        ],
      },
    ])

    expect(extracted.blocks).toEqual([
      {
        type: 'list',
        ordered: true,
        start: 4,
        items: ['Start at step four', 'Continue to step five'],
      },
      {
        type: 'list',
        ordered: true,
        start: 8,
        items: ['Jump to step eight'],
      },
    ])

    // Multi-page PDF list continuing across a page break (1, 2 -> break -> 3, 4)
    const pdfBytes = await createTestPdf(async (doc) => {
      const font = await doc.embedFont(StandardFonts.Helvetica)
      const bold = await doc.embedFont(StandardFonts.HelveticaBold)
      const p1 = doc.addPage([612, 792])
      p1.drawText('Checklist Procedure', {
        x: 54,
        y: 740,
        size: 18,
        font: bold,
      })
      p1.drawText('1. Pump vacuum chamber', { x: 54, y: 700, size: 11, font })
      p1.drawText('2. Engage pulse tube', { x: 54, y: 684, size: 11, font })

      const p2 = doc.addPage([612, 792])
      p2.drawText('3. Verify 4K stage', { x: 54, y: 720, size: 11, font })
      p2.drawText('4. Open needle valve', { x: 54, y: 704, size: 11, font })
    })

    const draft = await importPdfToMarble(pdfBytes, { fileName: 'steps.pdf' })
    expect(draft.docsState.html).toContain(
      '<ol data-marble-id="blk-1"><li>Pump vacuum chamber</li><li>Engage pulse tube</li></ol>',
    )
    expect(draft.docsState.html).toContain(
      '<ol data-marble-id="blk-3" start="3"><li>Verify 4K stage</li><li>Open needle valve</li></ol>',
    )
    expect(examine('steps.mrbl', draft.source)).toEqual([])
  })
})
