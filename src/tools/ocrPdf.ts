import {
  RotationTypes,
  StandardFonts,
  degrees,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib'
import type { Box } from '../lib/pageGeometry'
import { winAnsiSafe } from './docxToPdf'
import { ocrScannedPages } from './pdfOcr'
import { openPdf, savePdf } from './pdf'
import type { PdfToExcelProgress } from './pdfToExcel'
import type { PdfPageTable, PdfTextItem } from './pdfTable'

export type OcrPdfProgress = PdfToExcelProgress

type Visible = {
  box: Box
  rotation: number
  width: number
  height: number
}

/** A page's quarter-turn, normalised to 0, 90, 180, or 270. */
function rotationOf(page: PDFPage): number {
  const rotation = page.getRotation()
  const angle =
    rotation.type === RotationTypes.Radians
      ? (rotation.angle * 180) / Math.PI
      : rotation.angle
  return ((Math.round(angle / 90) * 90) % 360 + 360) % 360
}

function visiblePage(page: PDFPage): Visible {
  const box = page.getCropBox()
  const rotation = rotationOf(page)
  const sideways = rotation === 90 || rotation === 270

  return {
    box,
    rotation,
    width: sideways ? box.height : box.width,
    height: sideways ? box.width : box.height,
  }
}

/**
 * Turn a point measured from the bottom-left of the page as it is seen into a
 * point in the page's own coordinates. OCR words are measured on the rendered,
 * upright page, so a rotated scan still gets its text over the right picture.
 */
export function visiblePointToPage(
  box: Box,
  rotation: number,
  x: number,
  y: number,
): { x: number; y: number } {
  switch (rotation) {
    case 90:
      return { x: box.x + y, y: box.y + box.height - x }
    case 180:
      return { x: box.x + box.width - x, y: box.y + box.height - y }
    case 270:
      return { x: box.x + box.width - y, y: box.y + x }
    default:
      return { x: box.x + x, y: box.y + y }
  }
}

function addTextLayer(
  page: PDFPage,
  words: PdfTextItem[],
  font: PDFFont,
): void {
  const view = visiblePage(page)

  for (const word of words) {
    const text = winAnsiSafe(word.text).trim()
    if (text === '') continue

    const point = visiblePointToPage(view.box, view.rotation, word.x, word.y)

    page.drawText(text, {
      x: point.x,
      y: point.y,
      size: Math.max(1, Math.min(word.height, 72)),
      font,
      // The picture already carries the ink. The words are added only so the
      // PDF gains a searchable, selectable text layer.
      opacity: 0,
      rotate: degrees(view.rotation),
    })
  }
}

/**
 * OCR the pages that have no text layer and write an invisible layer of the
 * recognized words over the original scan. The pages look unchanged, but the
 * file can now be searched, selected, and copied.
 */
export async function ocrPdf(
  file: File,
  pages: PdfPageTable[],
  onProgress?: (progress: OcrPdfProgress) => void,
): Promise<Blob> {
  const scanned = pages.filter((page) => !page.hasText)

  if (scanned.length === 0) {
    throw new Error(
      `"${file.name}" already has selectable text on every page. OCR would not add anything.`,
    )
  }

  const items = await ocrScannedPages(file, pages, onProgress)
  if (items.size === 0) {
    throw new Error('OCR did not find any words to add.')
  }

  onProgress?.({
    stage: 'exporting',
    page: scanned.length,
    total: scanned.length,
  })

  const document = await openPdf(file, async (pdf) => {
    const font = await pdf.embedFont(StandardFonts.Helvetica)

    for (const [pageNumber, words] of items) {
      const page = pdf.getPage(pageNumber - 1)
      addTextLayer(page, words, font)
    }

    return pdf
  })

  return savePdf(document)
}

export function ocrOutputName(file: File): string {
  const stem = file.name.replace(/\.[^.]+$/, '') || 'document'
  return `${stem}-ocr.pdf`
}
