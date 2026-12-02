import { useEffect, useMemo, useRef, useState } from 'react'
import { DownloadBar } from './DownloadBar'
import { FileDrop } from './FileDrop'
import { downloadBlob } from '../tools/download'
import { formatSize } from '../lib/format'
import {
  extractPdfTables,
  mergeOcrPages,
  outputName,
  tablesToXlsx,
  type ExcelSheetMode,
  type PdfToExcelProgress,
} from '../tools/pdfToExcel'
import { ocrScannedPages } from '../tools/pdfOcr'
import type { PdfPageTable } from '../tools/pdfTable'

const PREVIEW_ROW_LIMIT = 200

function stageLabel(progress: PdfToExcelProgress): string {
  if (progress.stage === 'reading') {
    return `Reading text from page ${progress.page} of ${progress.total}…`
  }
  if (progress.stage === 'ocr') {
    return `OCR page ${progress.page} of ${progress.total}${progress.detail ? ` · ${progress.detail}` : ''}`
  }
  return 'Writing the workbook…'
}

function maxColumns(pages: PdfPageTable[]): number {
  return Math.max(0, ...pages.flatMap((page) => page.rows.map((row) => row.length)))
}

function PreviewTable({ page }: { page: PdfPageTable }) {
  const columns = maxColumns([page])
  const rows = page.rows.slice(0, PREVIEW_ROW_LIMIT)

  if (page.rows.length === 0) {
    return (
      <p className="border border-line bg-surface p-5 text-sm text-muted">
        {page.hasText
          ? 'This page has text, but no rows or columns were found.'
          : 'No selectable text was found on this page. Turn on Run OCR to read it as an image.'}
      </p>
    )
  }

  return (
    <div className="overflow-auto border border-line">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-sunk text-muted">
          <tr>
            <th className="px-3 py-2 font-mono text-xs">#</th>
            {Array.from({ length: columns }, (_, index) => (
              <th key={index} className="px-3 py-2 font-mono text-xs">
                Column {index + 1}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-t border-line">
              <td className="px-3 py-2 font-mono text-xs text-faint">
                {rowIndex + 1}
              </td>
              {Array.from({ length: columns }, (_, columnIndex) => (
                <td key={columnIndex} className="max-w-72 px-3 py-2 align-top text-ink">
                  {row[columnIndex] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {page.rows.length > rows.length && (
        <p className="border-t border-line bg-surface px-3 py-2 text-xs text-muted">
          Showing the first {PREVIEW_ROW_LIMIT} of {page.rows.length} rows. The
          workbook contains every row.
        </p>
      )}
    </div>
  )
}

export function PdfToExcelTool({ initialFiles }: { initialFiles?: File[] }) {
  const [file, setFile] = useState<File | null>(initialFiles?.[0] ?? null)
  const [pages, setPages] = useState<PdfPageTable[]>([])
  const [scannedPages, setScannedPages] = useState<number[]>([])
  const [busy, setBusy] = useState<'reading' | 'ocr' | 'exporting' | null>(
    initialFiles?.[0] ? 'reading' : null,
  )
  const [progress, setProgress] = useState<PdfToExcelProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sheetMode, setSheetMode] = useState<ExcelSheetMode>('per-page')
  const [previewPage, setPreviewPage] = useState(1)
  const [ocrRequested, setOcrRequested] = useState(false)

  const initial = useRef(initialFiles?.[0] ?? null)

  async function open(target: File) {
    setFile(target)
    setPages([])
    setScannedPages([])
    setError(null)
    setOcrRequested(false)
    setPreviewPage(1)
    setBusy('reading')
    setProgress(null)

    try {
      const result = await extractPdfTables(target, setProgress)
      setPages(result.pages)
      setScannedPages(result.scannedPages)
      const firstPage = result.pages.find((page) => page.rows.length > 0)?.page ?? 1
      setPreviewPage(firstPage)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The PDF could not be read.')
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
    setBusy('ocr')
    setError(null)
    setProgress(null)

    try {
      const items = await ocrScannedPages(file, pages, setProgress)
      setPages((current) => mergeOcrPages(current, items))
      setScannedPages([])
      setOcrRequested(true)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'OCR failed.')
      setOcrRequested(false)
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  async function download() {
    if (!file || pages.length === 0) return
    setBusy('exporting')
    setError(null)

    try {
      const blob = await tablesToXlsx(pages, sheetMode, setProgress)
      downloadBlob(blob, outputName(file))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The workbook could not be written.')
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  const selectablePages = useMemo(
    () => pages.filter((page) => page.rows.length > 0).length,
    [pages],
  )
  const selected = pages.find((page) => page.page === previewPage) ?? pages[0]

  return (
    <div className="space-y-6">
      <FileDrop
        accept=".pdf,application/pdf"
        multiple={false}
        onFiles={(files) => {
          const target = files[0]
          if (target) void open(target)
        }}
        label={file ? file.name : 'Drop a PDF to turn into a spreadsheet'}
        hint="Rows and columns are rebuilt from the text positions. Everything stays in this browser."
      />

      {file && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-line bg-surface px-4 py-3">
          <div>
            <p className="text-sm font-medium text-ink">{file.name}</p>
            <p className="text-sm text-faint">
              {formatSize(file.size)}
              {pages.length > 0 && ` · ${pages.length} pages`}
              {scannedPages.length > 0 && ` · ${scannedPages.length} scanned`}
            </p>
          </div>
          {pages.length > 0 && (
            <p className="text-sm text-muted">
              {selectablePages} page{selectablePages === 1 ? '' : 's'} with table data
            </p>
          )}
        </div>
      )}

      {busy && (
        <p className="border border-line bg-surface px-4 py-3 text-sm text-muted">
          {progress ? stageLabel(progress) : 'Preparing…'}
        </p>
      )}

      {error && (
        <p className="border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad">
          {error}
        </p>
      )}

      {pages.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border border-line bg-surface px-4 py-3">
            {scannedPages.length > 0 && (
              <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={ocrRequested}
                  disabled={busy !== null}
                  onChange={(event) => {
                    setOcrRequested(event.target.checked)
                    if (event.target.checked) void runOcr()
                  }}
                />
                Run OCR on {scannedPages.length} scanned page
                {scannedPages.length === 1 ? '' : 's'} (English)
              </label>
            )}

            <label className="flex items-center gap-2 text-sm text-ink">
              Workbook
              <select
                value={sheetMode}
                onChange={(event) => setSheetMode(event.target.value as ExcelSheetMode)}
                className="border border-line bg-paper px-2.5 py-1.5 text-sm text-ink outline-none focus:border-accent"
              >
                <option value="per-page">One sheet per page</option>
                <option value="single">One merged sheet</option>
              </select>
            </label>

            {ocrRequested && scannedPages.length === 0 && (
              <span className="text-sm text-muted">OCR applied</span>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {pages.map((page) => (
              <button
                key={page.page}
                type="button"
                onClick={() => setPreviewPage(page.page)}
                className={`cursor-pointer border px-3 py-1.5 text-sm ${
                  page.page === previewPage
                    ? 'border-accent bg-accent-soft text-ink'
                    : 'border-line bg-paper text-muted hover:text-ink'
                }`}
              >
                Page {page.page}
                {page.rows.length === 0 && ' · empty'}
              </button>
            ))}
          </div>

          {selected && <PreviewTable page={selected} />}
        </section>
      )}

      {file && selectablePages > 0 && (
        <DownloadBar
          note={`${selectablePages} page${selectablePages === 1 ? '' : 's'} ready · ${sheetMode === 'single' ? 'one merged sheet' : 'one sheet per page'}`}
        >
          <button
            type="button"
            onClick={() => void download()}
            disabled={busy !== null}
            className="cursor-pointer bg-accent px-4 py-2 text-sm font-medium text-accent-ink hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === 'exporting' ? 'Writing…' : `Download ${outputName(file)}`}
          </button>
        </DownloadBar>
      )}
    </div>
  )
}
