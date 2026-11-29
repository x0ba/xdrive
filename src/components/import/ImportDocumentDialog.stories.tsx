import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/tanstack-react'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { seedDriveFolders } from '#/components/design-system/DriveExplorer'
import { INITIAL_WORKSPACE_DOCS, MAX_PDF_IMPORT_BYTES } from '#/lib/marble'
import type { ImportedMarbleDraft } from '#/lib/marble'
import { ImportDocumentDialog } from './ImportDocumentDialog'

function ImportDialogDemo({
  initialOpen = true,
  initialFolderId = null,
  simulateServerBusy = false,
  initialSubmitError = null,
}: {
  initialOpen?: boolean
  initialFolderId?: string | null
  simulateServerBusy?: boolean
  initialSubmitError?: string | null
}) {
  const { folders } = seedDriveFolders(INITIAL_WORKSPACE_DOCS)
  const [open, setOpen] = useState(initialOpen)
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(
    initialSubmitError,
  )
  const [importedResult, setImportedResult] = useState<{
    title: string
    folderId: string | null
    draft: ImportedMarbleDraft
  } | null>(null)

  return (
    <div className="flex h-[620px] flex-col items-center justify-center gap-3 bg-[var(--xd-canvas)] p-6 text-[var(--xd-ink)]">
      <button
        type="button"
        onClick={() => {
          setSubmitError(null)
          setOpen(true)
        }}
        className="rounded bg-[var(--xd-accent)] px-3.5 py-1.5 text-[12.5px] font-medium text-white"
      >
        Open Import Dialog
      </button>

      {importedResult && (
        <div
          data-testid="imported-summary"
          className="max-w-md rounded border border-[var(--xd-border)] bg-[var(--xd-rail)] p-3 text-[12px]"
        >
          <p className="font-medium text-[var(--xd-ink)]">
            Imported {importedResult.title} ({importedResult.draft.format})
          </p>
          <p className="mt-1 text-[var(--xd-ink-secondary)]">
            Folder: {importedResult.folderId ?? 'My Drive'} ·{' '}
            {importedResult.draft.stats.blockCount} blocks
          </p>
        </div>
      )}

      <ImportDocumentDialog
        open={open}
        folders={folders}
        initialFolderId={initialFolderId}
        busy={busy}
        submitError={submitError}
        onClose={() => {
          if (!busy) setOpen(false)
        }}
        onImport={async (input) => {
          if (simulateServerBusy) {
            setBusy(true)
            setSubmitError(null)
            await new Promise((resolve) => setTimeout(resolve, 60))
            setBusy(false)
            setSubmitError(
              'Destination folder "Missing" no longer exists on disk.',
            )
            return
          }
          setImportedResult(input)
          setOpen(false)
        }}
      />
    </div>
  )
}

/**
 * Dialog for importing `.pdf` and `.md` / `.markdown` files into addressable Marble (`.mrbl`) documents.
 *
 * @summary PDF and Markdown file importer dialog
 */
const meta = {
  title: 'xDrive Workspace/Import Document Dialog',
  component: ImportDocumentDialog,
  args: {
    open: true,
    onClose: () => {},
    onImport: () => {},
  },
  parameters: {
    layout: 'fullscreen',
  },
  tags: ['autodocs'],
} satisfies Meta<typeof ImportDocumentDialog>

export default meta
type Story = StoryObj<typeof meta>

/**
 * Empty import dropzone displaying accepted formats, size limits, and file picker trigger.
 *
 * @summary Empty PDF and Markdown import dropzone
 */
export const DefaultEmptyDropzone: Story = {
  name: 'Empty Dropzone',
  render: () => <ImportDialogDemo />,
  play: async () => {
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', {
      name: 'Import PDF or Markdown',
    })
    await expect(
      within(dialog).getByText('Drop a PDF or Markdown file here'),
    ).toBeVisible()
    await expect(
      within(dialog).getByText(/PDF \(\.pdf, up to 15 MB\)/i),
    ).toBeVisible()
    await expect(
      within(dialog).getByRole('button', { name: /Import as \.mrbl/i }),
    ).toBeDisabled()
  },
}

/**
 * Full Markdown upload flow inspecting extracted structure, editing title and folder, and submitting.
 *
 * @summary Markdown import flow into .mrbl
 */
export const ImportMarkdownFileFlow: Story = {
  name: 'Import Markdown File',
  render: () => <ImportDialogDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', {
      name: 'Import PDF or Markdown',
    })

    const mdContent = [
      '# Decoder Calibration Log',
      '',
      'Baseline threshold measurements for distance-7 surface codes.',
      '',
      '## Checklist',
      '',
      '- [x] Freeze random seeds',
      '- [ ] Export defect residuals',
      '',
      '| Distance | Error |',
      '| --- | --- |',
      '| d=5 | 1.6e-3 |',
    ].join('\n')
    const mdFile = new File([mdContent], 'decoder-calibration.md', {
      type: 'text/markdown',
    })

    const fileInput = within(dialog).getByLabelText<HTMLInputElement>(
      'Choose a PDF or Markdown file',
    )
    await userEvent.upload(fileInput, mdFile)

    await waitFor(() =>
      expect(within(dialog).getByText('decoder-calibration.md')).toBeVisible(),
    )
    await expect(within(dialog).getByText(/2 headings/i)).toBeVisible()
    await expect(within(dialog).getByText(/1 table/i)).toBeVisible()

    const titleInput =
      within(dialog).getByLabelText<HTMLInputElement>('Document title')
    await expect(titleInput.value).toBe('Decoder Calibration Log')
    await userEvent.clear(titleInput)
    await userEvent.type(titleInput, 'Surface Code Calibration')

    const folderSelect =
      within(dialog).getByLabelText<HTMLSelectElement>('Destination folder')
    if (folderSelect.options.length > 1) {
      await userEvent.selectOptions(folderSelect, folderSelect.options[1].value)
    }

    await userEvent.click(
      within(dialog).getByRole('button', { name: /Import as \.mrbl/i }),
    )

    const summary = await canvas.findByTestId('imported-summary')
    await expect(summary).toHaveTextContent(
      'Imported Surface Code Calibration (markdown)',
    )
  },
}

/**
 * Generates a real multi-page PDF with `pdf-lib` inside Chromium, extracts it via `unpdf`, and converts it to `.mrbl`.
 *
 * @summary Real PDF extraction and import flow in browser
 */
export const ImportPdfFileFlow: Story = {
  name: 'Import PDF File',
  render: () => <ImportDialogDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', {
      name: 'Import PDF or Markdown',
    })

    const pdfDoc = await PDFDocument.create()
    pdfDoc.setTitle('Cryostat Noise Memo')
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
    const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold)

    const page1 = pdfDoc.addPage([612, 792])
    page1.drawText('Cryostat Noise Memo', {
      x: 54,
      y: 736,
      size: 20,
      font: bold,
    })
    page1.drawText('1. Telemetry Summary', {
      x: 54,
      y: 696,
      size: 14,
      font: bold,
    })
    page1.drawText('Base stage held at 12 mK during the calibration window.', {
      x: 54,
      y: 672,
      size: 11,
      font,
    })

    const page2 = pdfDoc.addPage([612, 792])
    page2.drawText('2. Next Steps', {
      x: 54,
      y: 736,
      size: 14,
      font: bold,
    })
    page2.drawText('Repeat sweep after attenuator swap.', {
      x: 54,
      y: 712,
      size: 11,
      font,
    })

    const pdfBytes = await pdfDoc.save()
    const pdfFile = new File(
      [new Uint8Array(pdfBytes)],
      'cryostat-noise-memo.pdf',
      { type: 'application/pdf' },
    )

    const fileInput = within(dialog).getByLabelText<HTMLInputElement>(
      'Choose a PDF or Markdown file',
    )
    await userEvent.upload(fileInput, pdfFile)

    await waitFor(
      () => {
        expect(
          within(dialog).getByText('cryostat-noise-memo.pdf'),
        ).toBeVisible()
        expect(within(dialog).getByText(/2 pages/i)).toBeVisible()
      },
      { timeout: 10_000 },
    )

    const titleInput =
      within(dialog).getByLabelText<HTMLInputElement>('Document title')
    await expect(titleInput.value).toBe('Cryostat Noise Memo')

    await userEvent.click(
      within(dialog).getByRole('button', { name: /Import as \.mrbl/i }),
    )

    const summary = await canvas.findByTestId('imported-summary')
    await expect(summary).toHaveTextContent(
      'Imported Cryostat Noise Memo (pdf)',
    )
  },
}

/**
 * Verifies error banners for unsupported HTML, empty files, corrupt PDFs, and oversized PDFs, followed by valid recovery.
 *
 * @summary Import validation errors and recovery
 */
export const ErrorStatesAndRecovery: Story = {
  name: 'Error States & Recovery',
  render: () => <ImportDialogDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', {
      name: 'Import PDF or Markdown',
    })
    const fileInput = within(dialog).getByLabelText<HTMLInputElement>(
      'Choose a PDF or Markdown file',
    )

    // 1. Unsupported extension (.html) — disable accept filter temporarily like drag-and-drop / manual picker bypass
    await userEvent.upload(
      fileInput,
      new File(['<p>hello</p>'], 'notes.html', { type: 'text/html' }),
      { applyAccept: false },
    )
    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        /Only PDF \(\.pdf\) and Markdown/i,
      ),
    )

    // 2. Empty 0-byte Markdown
    await userEvent.upload(
      fileInput,
      new File([], 'empty.md', { type: 'text/markdown' }),
    )
    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent(/empty/i),
    )

    // 3. Corrupt PDF
    await userEvent.upload(
      fileInput,
      new File(['not really a pdf'], 'broken.pdf', { type: 'application/pdf' }),
    )
    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent(/valid PDF/i),
    )

    // 4. Oversized PDF (> 15 MB)
    await userEvent.upload(
      fileInput,
      new File([new Uint8Array(MAX_PDF_IMPORT_BYTES + 128)], 'oversized.pdf', {
        type: 'application/pdf',
      }),
    )
    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent(/15 MB/i),
    )

    // 5. Recover by uploading a valid Markdown file
    await userEvent.upload(
      fileInput,
      new File(['# Recovered Note\n\nClean content.'], 'recovered.md', {
        type: 'text/markdown',
      }),
    )
    await waitFor(() =>
      expect(within(dialog).getByText('recovered.md')).toBeVisible(),
    )
    await expect(within(dialog).queryByRole('alert')).toBeNull()

    await userEvent.click(
      within(dialog).getByRole('button', { name: /Import as \.mrbl/i }),
    )
    await expect(
      await canvas.findByTestId('imported-summary'),
    ).toHaveTextContent('Imported Recovered Note (markdown)')
  },
}

/**
 * Verifies locked in-flight `busy` state while saving and server `submitError` presentation without closing.
 *
 * @summary Busy loading state and server submit error
 */
export const BusyAndServerErrorState: Story = {
  name: 'Busy & Server Error State',
  render: () => <ImportDialogDemo simulateServerBusy />,
  play: async () => {
    const body = within(document.body)
    const dialog = await body.findByRole('dialog', {
      name: 'Import PDF or Markdown',
    })
    const fileInput = within(dialog).getByLabelText<HTMLInputElement>(
      'Choose a PDF or Markdown file',
    )

    await userEvent.upload(
      fileInput,
      new File(['# Server Sync Test\n\nBody text.'], 'sync-test.md', {
        type: 'text/markdown',
      }),
    )
    await waitFor(() =>
      expect(within(dialog).getByText('sync-test.md')).toBeVisible(),
    )

    await userEvent.click(
      within(dialog).getByRole('button', { name: /Import as \.mrbl/i }),
    )

    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: /Importing…/i }),
      ).toBeDisabled(),
    )
    await expect(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    ).toBeDisabled()

    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        /Destination folder "Missing" no longer exists/i,
      ),
    )
  },
}
