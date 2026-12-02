import { formatSize } from '../lib/format'
import {
  buildPageTables,
  mergePageTables,
  reconstructPageTable,
  type PdfPageTable,
  type PdfRawPage,
  type PdfTextItem,
} from './pdfTable'

/** pdf.js reads the whole file, so the same cap as the other PDF tools applies. */
export const MAX_PDF_BYTES = 100 * 1024 * 1024

/** OCR is much slower than text extraction; this keeps a scan from filling a tab. */
export const MAX_OCR_PAGES = 20

export type PdfToExcelProgress = {
  stage: 'reading' | 'ocr' | 'exporting'
  page: number
  total: number
  detail?: string
}

export type ExcelSheetMode = 'per-page' | 'single'

export type PdfToExcelResult = {
  pages: PdfPageTable[]
  scannedPages: number[]
}

function makeWorker(): Worker {
  return new Worker(new URL('../workers/pdfTable.worker.ts', import.meta.url), {
    type: 'module',
  })
}

/**
 * Read every page's text items in a Web Worker. The main thread only receives
 * coordinates, so a large PDF does not freeze the preview while it is parsed.
 */
export async function extractPdfTables(
  file: File,
  onProgress?: (progress: PdfToExcelProgress) => void,
): Promise<PdfToExcelResult> {
  if (file.size > MAX_PDF_BYTES) {
    throw new Error(
      `"${file.name}" is ${formatSize(file.size)}. PDFs over ${formatSize(MAX_PDF_BYTES)} are not opened in the browser, because the tab would run out of memory.`,
    )
  }

  const data = await file.arrayBuffer()
  const worker = makeWorker()

  try {
    const rawPages = await new Promise<PdfRawPage[]>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<import('../workers/pdfTable.worker').PdfTableWorkerResponse>) => {
        const message = event.data
        if (message.type === 'progress') {
          onProgress?.({
            stage: 'reading',
            page: message.page,
            total: message.total,
          })
        } else if (message.type === 'done') {
          resolve(message.pages)
        } else {
          reject(new Error(message.message))
        }
      }
      worker.onerror = (event) => {
        reject(new Error(event.message || 'The PDF text worker stopped unexpectedly.'))
      }
      worker.postMessage({ data }, [data])
    })

    const pages = buildPageTables(rawPages)
    const scannedPages = pages.filter((page) => !page.hasText).map((page) => page.page)
    return { pages, scannedPages }
  } catch (problem) {
    const reason = problem instanceof Error ? problem.message : String(problem)
    if (reason.includes(file.name)) throw problem
    throw new Error(`"${file.name}" could not be read as a PDF. ${reason}`)
  } finally {
    worker.terminate()
  }
}

/**
 * Replace pages that have no text layer with OCR words. Only the scanned pages
 * are rendered; pages with a real text layer keep their exact coordinates.
 */
export function applyOcrItems(
  page: PdfPageTable,
  items: PdfTextItem[],
): PdfPageTable {
  return reconstructPageTable({
    page: page.page,
    width: page.width,
    height: page.height,
    items,
  })
}

export function mergeOcrPages(
  pages: PdfPageTable[],
  ocrItems: Map<number, PdfTextItem[]>,
): PdfPageTable[] {
  return pages.map((page) => {
    const items = ocrItems.get(page.page)
    return items && items.length > 0 ? applyOcrItems(page, items) : page
  })
}

function worksheetName(page: number): string {
  return `Page ${page}`
}

function columnWidths(rows: string[][]): number[] {
  const width = Math.max(0, ...rows.map((row) => row.length))
  return Array.from({ length: width }, (_, column) => {
    const longest = Math.max(
      0,
      ...rows.map((row) => (row[column] ?? '').length),
    )
    return Math.min(55, Math.max(10, longest + 2))
  })
}

async function addRows(
  worksheet: import('exceljs').Worksheet,
  rows: string[][],
  header: string[] | null = null,
) {
  if (header) worksheet.addRow(header)
  for (const row of rows) worksheet.addRow(row)

  const allRows = header ? [header, ...rows] : rows
  const widths = columnWidths(allRows)
  widths.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width
  })

  worksheet.eachRow((row) => {
    row.alignment = { vertical: 'top', wrapText: true }
  })
}

/**
 * Build a clean workbook. ExcelJS is imported only when the visitor asks for
 * the download, so it stays out of the first paint and out of the PDF tools.
 */
export async function tablesToXlsx(
  pages: PdfPageTable[],
  mode: ExcelSheetMode,
  onProgress?: (progress: PdfToExcelProgress) => void,
): Promise<Blob> {
  const sheets = pages.filter((page) => page.rows.length > 0)
  if (sheets.length === 0) {
    throw new Error('There is no table data to put in a workbook yet.')
  }

  onProgress?.({ stage: 'exporting', page: 0, total: sheets.length })
  const { Workbook } = await import('exceljs')
  const workbook = new Workbook()
  workbook.creator = 'MergePDF'
  workbook.created = new Date()

  if (mode === 'per-page') {
    for (const page of sheets) {
      const worksheet = workbook.addWorksheet(worksheetName(page.page))
      await addRows(worksheet, page.rows)
      onProgress?.({ stage: 'exporting', page: page.page, total: sheets.length })
    }
  } else {
    const worksheet = workbook.addWorksheet('Table')
    const merged = mergePageTables(sheets, sheets.length > 1)
    const header = sheets.length > 1
      ? ['Page', ...Array.from({ length: Math.max(0, ...sheets.map((page) => Math.max(0, ...page.rows.map((row) => row.length)))) }, (_, index) => `Column ${index + 1}`)]
      : null
    await addRows(worksheet, merged, header)
    onProgress?.({ stage: 'exporting', page: sheets.length, total: sheets.length })
  }

  const buffer = await workbook.xlsx.writeBuffer()
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

export function outputName(file: File): string {
  const stem = file.name.replace(/\.[^.]+$/, '') || 'document'
  return `${stem}.xlsx`
}
