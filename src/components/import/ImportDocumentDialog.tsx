import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FileCode2,
  FileText,
  FileUp,
  Folder,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'

import { getFolderPathLabel } from '#/components/design-system/DriveExplorer'
import { formatBytes } from '#/components/design-system/NavigationShell'
import { importFileToMarbleDraft } from '#/lib/marble'
import type { ImportedMarbleDraft } from '#/lib/marble'
import type { DriveFolder } from '#/lib/types'

export interface ImportDocumentDialogProps {
  open: boolean
  folders?: DriveFolder[]
  initialFolderId?: string | null
  busy?: boolean
  submitError?: string | null
  parseFile?: (file: File) => Promise<ImportedMarbleDraft>
  onClose: () => void
  onImport: (input: {
    draft: ImportedMarbleDraft
    title: string
    folderId: string | null
  }) => void | Promise<void>
}

function formatImportSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  return formatBytes(bytes)
}

export function ImportDocumentDialog({
  open,
  folders = [],
  initialFolderId = null,
  busy = false,
  submitError = null,
  parseFile = importFileToMarbleDraft,
  onClose,
  onImport,
}: ImportDocumentDialogProps) {
  const titleInputId = useId()
  const folderSelectId = useId()
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const dropzoneButtonRef = useRef<HTMLButtonElement | null>(null)
  const titleInputRef = useRef<HTMLInputElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)
  const parseSeqRef = useRef(0)

  const [draft, setDraft] = useState<ImportedMarbleDraft | null>(null)
  const [title, setTitle] = useState('')
  const [folderId, setFolderId] = useState<string | null>(initialFolderId)
  const [parsing, setParsing] = useState(false)
  const [parsingFileName, setParsingFileName] = useState<string | null>(null)
  const [parseError, setParseError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)

  if (open && !wasOpenRef.current) {
    previousFocusRef.current =
      typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
  }
  wasOpenRef.current = open

  useEffect(() => {
    parseSeqRef.current += 1
    if (open) {
      setDraft(null)
      setTitle('')
      setFolderId(initialFolderId)
      setParsing(false)
      setParsingFileName(null)
      setParseError(null)
      setDragOver(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    } else {
      setParsing(false)
      setDragOver(false)
    }
  }, [open, initialFolderId])

  const folderOptions = useMemo(() => {
    const list: Array<{ id: string | null; label: string }> = [
      { id: null, label: 'My Drive' },
    ]
    const walk = (parentId: string | null) => {
      const children = folders
        .filter((f) => f.parentId === parentId)
        .sort((a, b) => a.name.localeCompare(b.name))
      for (const child of children) {
        list.push({
          id: child.id,
          label: `My Drive / ${getFolderPathLabel(folders, child.id)}`,
        })
        walk(child.id)
      }
    }
    walk(null)
    return list
  }, [folders])

  const portalContainer =
    typeof document !== 'undefined'
      ? (anchorRef.current?.closest<HTMLElement>(
          '[data-component="xdrive-workspace"]',
        ) ??
        document.querySelector<HTMLElement>(
          '[data-component="xdrive-workspace"]',
        ) ??
        document.body)
      : undefined

  async function handleFileSelected(file: File | undefined | null) {
    if (!file || busy) return
    const seq = parseSeqRef.current + 1
    parseSeqRef.current = seq

    setParseError(null)
    setParsing(true)
    setParsingFileName(file.name)

    try {
      const nextDraft = await parseFile(file)
      if (parseSeqRef.current !== seq) return
      setDraft(nextDraft)
      setTitle(nextDraft.title)
      setParseError(null)
    } catch (error) {
      if (parseSeqRef.current !== seq) return
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Could not import this file.'
      setDraft(null)
      setTitle('')
      setParseError(message)
    } finally {
      if (parseSeqRef.current === seq) {
        setParsing(false)
        setParsingFileName(null)
      }
    }
  }

  function triggerFilePicker() {
    if (busy || parsing || !fileInputRef.current) return
    fileInputRef.current.value = ''
    fileInputRef.current.click()
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!draft || parsing || busy) return
    const cleanTitle = title.trim()
    if (!cleanTitle) return
    void onImport({
      draft,
      title: cleanTitle,
      folderId,
    })
  }

  const activeError = parseError ?? submitError

  return (
    <>
      <span ref={anchorRef} className="hidden" aria-hidden="true" />
      <DialogPrimitive.Root
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !busy) {
            onClose()
          }
        }}
      >
        <DialogPrimitive.Portal container={portalContainer}>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-black/55" />
          <DialogPrimitive.Content
            aria-label="Import PDF or Markdown"
            onEscapeKeyDown={(event) => {
              if (busy) {
                event.preventDefault()
              }
            }}
            onPointerDownOutside={(event) => {
              if (busy) {
                event.preventDefault()
              }
            }}
            onInteractOutside={(event) => {
              if (busy) {
                event.preventDefault()
              }
            }}
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              if (draft) {
                titleInputRef.current?.focus()
              } else {
                dropzoneButtonRef.current?.focus()
              }
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              const target = previousFocusRef.current
              previousFocusRef.current = null
              if (target && target.isConnected) {
                target.focus()
              }
            }}
            className="fixed top-1/2 left-1/2 z-[91] flex max-h-[86vh] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] text-[var(--xd-ink)] shadow-2xl outline-none"
          >
            <header className="flex items-center justify-between border-b border-[var(--xd-border)] bg-[var(--xd-rail)] px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded border border-[var(--xd-accent-border)] bg-[var(--xd-accent-soft)] text-[var(--xd-accent)]">
                  <FileUp className="h-3.5 w-3.5" />
                </span>
                <div>
                  <DialogPrimitive.Title className="text-[13.5px] font-semibold leading-tight">
                    Import PDF or Markdown
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description className="text-[11px] text-[var(--xd-ink-muted)]">
                    Convert a .pdf or .md file into an editable .mrbl document
                  </DialogPrimitive.Description>
                </div>
              </div>
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  disabled={busy}
                  aria-label="Close import dialog"
                  className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--xd-ink-muted)] transition-colors hover:bg-[var(--xd-surface-hover)] hover:text-[var(--xd-ink)] disabled:opacity-40"
                >
                  <X className="h-4 w-4" />
                </button>
              </DialogPrimitive.Close>
            </header>

            <form
              onSubmit={handleSubmit}
              className="flex min-h-0 flex-1 flex-col overflow-y-auto"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.md,.markdown,application/pdf,text/markdown"
                aria-label="Choose a PDF or Markdown file"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  void handleFileSelected(file)
                }}
                className="sr-only"
              />

              <div className="space-y-4 p-4">
                {!draft ? (
                  <div
                    onDragOver={(event) => {
                      event.preventDefault()
                      if (!busy && !parsing) setDragOver(true)
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(event) => {
                      event.preventDefault()
                      setDragOver(false)
                      if (busy || parsing) return
                      const file = event.dataTransfer.files[0]
                      void handleFileSelected(file)
                    }}
                    className={`flex flex-col items-center justify-center rounded-lg border border-dashed px-5 py-8 text-center transition-colors ${
                      dragOver
                        ? 'border-[var(--xd-accent)] bg-[var(--xd-accent-soft)]'
                        : 'border-[var(--xd-border-strong)] bg-[var(--xd-rail)]/60'
                    }`}
                  >
                    {parsing ? (
                      <>
                        <Loader2 className="h-7 w-7 animate-spin text-[var(--xd-accent)]" />
                        <p className="mt-3 text-[13px] font-medium text-[var(--xd-ink)]">
                          Extracting structure from{' '}
                          <span className="xd-mono">{parsingFileName}</span>…
                        </p>
                        <p className="mt-1 text-[11.5px] text-[var(--xd-ink-muted)]">
                          Mapping headings, lists, and text into Marble blocks
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] text-[var(--xd-accent)]">
                          <FileUp className="h-5 w-5" />
                        </div>
                        <p className="mt-3 text-[13px] font-medium text-[var(--xd-ink)]">
                          Drop a PDF or Markdown file here
                        </p>
                        <p className="mt-1 text-[11.5px] text-[var(--xd-ink-muted)]">
                          PDF (.pdf, up to 15 MB) · Markdown (.md, .markdown, up
                          to 2 MB)
                        </p>
                        <button
                          ref={dropzoneButtonRef}
                          type="button"
                          disabled={busy}
                          onClick={triggerFilePicker}
                          className="mt-4 inline-flex h-8 items-center gap-1.5 rounded bg-[var(--xd-accent)] px-3.5 text-[12px] font-medium text-white transition-colors hover:bg-[var(--xd-accent-hover)] disabled:opacity-45"
                        >
                          <FileUp className="h-3.5 w-3.5" />
                          <span>Choose file</span>
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-[var(--xd-border)] bg-[var(--xd-rail)] p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] text-[var(--xd-accent)]">
                            {draft.format === 'pdf' ? (
                              <FileText className="h-4 w-4" />
                            ) : (
                              <FileCode2 className="h-4 w-4" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[12.5px] font-medium text-[var(--xd-ink)]">
                                {draft.sourceFileName}
                              </span>
                              <span className="rounded border border-[var(--xd-accent-border)] bg-[var(--xd-accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--xd-accent)] uppercase">
                                {draft.format === 'pdf' ? 'PDF' : 'Markdown'}
                              </span>
                            </div>
                            <p className="xd-tabular mt-0.5 text-[11px] text-[var(--xd-ink-muted)]">
                              {formatImportSize(draft.stats.sourceByteSize)} ·{' '}
                              {draft.stats.pageCount !== undefined
                                ? `${draft.stats.pageCount} ${draft.stats.pageCount === 1 ? 'page' : 'pages'} · `
                                : ''}
                              {draft.stats.headingCount}{' '}
                              {draft.stats.headingCount === 1
                                ? 'heading'
                                : 'headings'}
                              {draft.stats.listCount > 0
                                ? ` · ${draft.stats.listCount} ${draft.stats.listCount === 1 ? 'list' : 'lists'}`
                                : ''}
                              {draft.stats.tableCount > 0
                                ? ` · ${draft.stats.tableCount} ${draft.stats.tableCount === 1 ? 'table' : 'tables'}`
                                : ''}
                              {draft.stats.codeBlockCount > 0
                                ? ` · ${draft.stats.codeBlockCount} code`
                                : ''}
                              {' · '}
                              {draft.stats.wordCount} words
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={busy || parsing}
                          onClick={triggerFilePicker}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-2 text-[11.5px] font-medium text-[var(--xd-ink-secondary)] transition-colors hover:bg-[var(--xd-surface-hover)] hover:text-[var(--xd-ink)] disabled:opacity-45"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>Replace</span>
                        </button>
                      </div>

                      {draft.previewText && (
                        <p className="mt-2.5 line-clamp-2 rounded border border-[var(--xd-border)] bg-[var(--xd-canvas)] px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--xd-ink-secondary)]">
                          {draft.previewText}
                        </p>
                      )}

                      <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--xd-commit)]">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Ready to save as an addressable{' '}
                          <span className="xd-mono">.mrbl</span> document (
                          {draft.stats.blockCount} blocks)
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor={titleInputId}
                          className="mb-1 block text-[11.5px] font-medium text-[var(--xd-ink-secondary)]"
                        >
                          Document title
                        </label>
                        <input
                          ref={titleInputRef}
                          id={titleInputId}
                          type="text"
                          value={title}
                          disabled={busy}
                          onChange={(event) => setTitle(event.target.value)}
                          placeholder="Document title"
                          className="h-8 w-full rounded border border-[var(--xd-border-strong)] bg-[var(--xd-rail)] px-2.5 text-[12.5px] text-[var(--xd-ink)] placeholder:text-[var(--xd-ink-muted)] focus:border-[var(--xd-accent)] focus:bg-[var(--xd-canvas)] focus:outline-none disabled:opacity-55"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={folderSelectId}
                          className="mb-1 block text-[11.5px] font-medium text-[var(--xd-ink-secondary)]"
                        >
                          Destination folder
                        </label>
                        <div className="relative flex items-center">
                          <Folder className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--xd-ink-muted)]" />
                          <select
                            id={folderSelectId}
                            aria-label="Destination folder"
                            value={folderId ?? ''}
                            disabled={busy}
                            onChange={(event) =>
                              setFolderId(event.target.value || null)
                            }
                            className="h-8 w-full appearance-none rounded border border-[var(--xd-border-strong)] bg-[var(--xd-rail)] pr-7 pl-8 text-[12.5px] text-[var(--xd-ink)] focus:border-[var(--xd-accent)] focus:bg-[var(--xd-canvas)] focus:outline-none disabled:opacity-55"
                          >
                            {folderOptions.map((opt) => (
                              <option
                                key={opt.id ?? '__root__'}
                                value={opt.id ?? ''}
                                className="bg-[var(--xd-canvas)] text-[var(--xd-ink)]"
                              >
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[var(--xd-ink-muted)]" />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded border border-[var(--xd-danger)]/40 bg-[var(--xd-danger-soft)] px-3 py-2 text-[12px] text-[var(--xd-danger)]"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{activeError}</span>
                  </div>
                )}
              </div>

              <footer className="flex items-center justify-end gap-2 border-t border-[var(--xd-border)] bg-[var(--xd-rail)]/60 px-4 py-2.5">
                <DialogPrimitive.Close asChild>
                  <button
                    type="button"
                    disabled={busy}
                    className="inline-flex h-7.5 items-center rounded border border-[var(--xd-border-strong)] bg-[var(--xd-canvas)] px-3 text-[12px] font-medium text-[var(--xd-ink-secondary)] transition-colors hover:bg-[var(--xd-surface-hover)] hover:text-[var(--xd-ink)] disabled:opacity-45"
                  >
                    Cancel
                  </button>
                </DialogPrimitive.Close>
                <button
                  type="submit"
                  disabled={!draft || parsing || busy || !title.trim()}
                  className="inline-flex h-7.5 items-center gap-1.5 rounded bg-[var(--xd-accent)] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[var(--xd-accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {busy ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Importing…</span>
                    </>
                  ) : (
                    <>
                      <FileUp className="h-3.5 w-3.5" />
                      <span>Import as .mrbl</span>
                    </>
                  )}
                </button>
              </footer>
            </form>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  )
}
