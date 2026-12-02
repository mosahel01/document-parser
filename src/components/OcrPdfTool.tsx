import { useEffect, useRef, useState } from 'react'
import { DownloadBar } from './DownloadBar'
import { FileDrop } from './FileDrop'
import { PdfPreview } from './PdfPreview'
import { downloadBlob } from '../tools/download'
import { formatSize } from '../lib/format'
import { MAX_OCR_PAGES, extractPdfTables, type PdfToExcelProgress } from '../tools/pdfToExcel'
import { ocrOutputName, ocrPdf } from '../tools/ocrPdf'
import type { PdfPageTable } from '../tools/pdfTable'

function stageLabel(progress: PdfToExcelProgress): string {
  if (progress.stage === 'reading') {
    return `Reading text from page ${progress.page} of ${progress.total}…`
  }
  if (progress.stage === 'ocr') {
    return `OCR page ${progress.page} of ${progress.total}${progress.detail ? ` · ${progress.detail}` : ''}`
  }
  return 'Adding the invisible text layer…'
}

export function OcrPdfTool({ initialFiles }: { initialFiles?: File[] }) {
  const [file, setFile] = useState<File | null>(initialFiles?.[0] ?? null)
  const [pages, setPages] = useState<PdfPageTable[]>([])
  const [scannedPages, setScannedPages] = useState<number[]>([])
  const [busy, setBusy] = useState<'reading' | 'running' | null>(
    initialFiles?.[0] ? 'reading' : null,
  )
  const [progress, setProgress] = useState<PdfToExcelProgress | null>(null)
  const [result, setResult] = useState<Blob | null>(null)
  const [error, setError] = useState<string | null>(null)

  const initial = useRef(initialFiles?.[0] ?? null)

  async function open(target: File) {
    setFile(target)
    setPages([])
    setScannedPages([])
    setResult(null)
    setError(null)
    setBusy('reading')
    setProgress(null)

    try {
      const inspected = await extractPdfTables(target, setProgress)
      setPages(inspected.pages)
      setScannedPages(inspected.scannedPages)
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : 'The PDF could not be read.',
      )
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  useEffect(() => {
    const target = initial.current
    if (!target) return
    initial.current = null
    void open(target)
    // The handed-over file is opened once, when this tab first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function runOcr() {
    if (!file || pages.length === 0) return
    setBusy('running')
    setProgress(null)
    setResult(null)
    setError(null)

    try {
      setResult(await ocrPdf(file, pages, setProgress))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'OCR failed.')
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  const tooMany = scannedPages.length > MAX_OCR_PAGES

  return (
    <div className="space-y-6">
      <FileDrop
        accept=".pdf,application/pdf"
        multiple={false}
        onFiles={(files) => {
          const target = files[0]
          if (target) void open(target)
        }}
        label={file ? file.name : 'Drop a scanned PDF to make it searchable'}
        hint={`English OCR adds an invisible text layer over the pages. Up to ${MAX_OCR_PAGES} scanned pages at a time.`}
      />

      {file && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-line bg-surface px-4 py-3">
          <div>
            <p className="text-sm font-medium text-ink">{file.name}</p>
            <p className="text-sm text-faint">
              {formatSize(file.size)}
              {pages.length > 0 && ` · ${pages.length} pages`}
              {scannedPages.length > 0 && ` · ${scannedPages.length} without text`}
            </p>
          </div>
          {pages.length > 0 && scannedPages.length === 0 && (
            <p className="text-sm text-good">
              Every page already has selectable text.
            </p>
          )}
        </div>
      )}

      {busy && (
        <p className="border border-line bg-surface px-4 py-3 text-sm text-muted">
          {progress
            ? stageLabel(progress)
            : busy === 'reading'
              ? 'Reading the PDF…'
              : 'Preparing OCR…'}
        </p>
      )}

      {error && (
        <p className="border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad">
          {error}
        </p>
      )}

      {pages.length > 0 && scannedPages.length > 0 && (
        <section className="space-y-3 border border-line bg-surface px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">
                {scannedPages.length} page
                {scannedPages.length === 1 ? '' : 's'} need OCR
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Pages with an existing text layer are left exactly as they are.
                The recognised words are added invisibly, so the scan looks the
                same but becomes searchable.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void runOcr()}
              disabled={busy !== null || tooMany}
              className="cursor-pointer rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy === 'running' ? 'Running OCR…' : 'Run OCR'}
            </button>
          </div>

          {tooMany && (
            <p className="text-sm text-bad">
              This PDF has {scannedPages.length} scanned pages. OCR runs up to{' '}
              {MAX_OCR_PAGES} at a time, so split the file first.
            </p>
          )}
        </section>
      )}

      {result && file && (
        <section className="grid gap-6 lg:grid-cols-[minmax(0,440px)_1fr] lg:items-start">
          <PdfPreview blob={result} title={`${ocrOutputName(file)} preview`} />
          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-ink">Searchable copy ready</h2>
            <p className="text-sm leading-relaxed text-muted">
              The original pages are untouched. Invisible words sit over the{' '}
              {scannedPages.length} scanned page
              {scannedPages.length === 1 ? '' : 's'}, so searching, selecting, and
              copying now work.
            </p>
          </div>
        </section>
      )}

      {result && file && (
        <DownloadBar
          note={`${formatSize(result.size)} · ${scannedPages.length} page${scannedPages.length === 1 ? '' : 's'} OCR'd`}
        >
          <button
            type="button"
            onClick={() => downloadBlob(result, ocrOutputName(file))}
            className="cursor-pointer rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover"
          >
            Download {ocrOutputName(file)}
          </button>
        </DownloadBar>
      )}
    </div>
  )
}
