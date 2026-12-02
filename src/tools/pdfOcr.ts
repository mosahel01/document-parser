import { renderPdfPages } from '../lib/pdfRaster'
import workerUrl from 'tesseract.js/dist/worker.min.js?url'
import coreUrl from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url'
import languageUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url'
import { MAX_OCR_PAGES, type PdfToExcelProgress } from './pdfToExcel'
import type { PdfPageTable, PdfTextItem } from './pdfTable'

type OcrBbox = {
  x0: number
  y0: number
  x1: number
  y1: number
}

type OcrWord = {
  text: string
  bbox: OcrBbox
}

type OcrLine = { words?: OcrWord[] }
type OcrParagraph = { lines?: OcrLine[] }
type OcrBlock = { paragraphs?: OcrParagraph[] }
type OcrPage = { blocks?: OcrBlock[] | null }

function wordsFromPage(page: OcrPage): OcrWord[] {
  const words: OcrWord[] = []
  for (const block of page.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        for (const word of line.words ?? []) {
          const text = word.text.replace(/\s+/g, ' ').trim()
          if (text !== '') words.push({ ...word, text })
        }
      }
    }
  }
  return words
}

/**
 * OCR only the pages that had no text layer. Tesseract.js does its recognition
 * in a Web Worker; the module and the language data are fetched only after the
 * visitor turns OCR on, so normal PDF-to-Excel never pays for them.
 */
export async function ocrScannedPages(
  file: File,
  pages: PdfPageTable[],
  onProgress?: (progress: PdfToExcelProgress) => void,
): Promise<Map<number, PdfTextItem[]>> {
  const scanned = pages.filter((page) => !page.hasText).map((page) => page.page)
  if (scanned.length === 0) return new Map()

  const targets = scanned.slice(0, MAX_OCR_PAGES)
  if (scanned.length > MAX_OCR_PAGES) {
    throw new Error(
      `OCR is limited to ${MAX_OCR_PAGES} scanned pages at a time so the browser stays responsive. This file has ${scanned.length}.`,
    )
  }

  const images = await renderPdfPages(file, {
    dpi: 200,
    format: 'png',
    pages: targets,
    maxPages: MAX_OCR_PAGES,
  })

  const result = new Map<number, PdfTextItem[]>()
  const { createWorker, OEM } = await import('tesseract.js')

  // The language file is served from this app too, so OCR never reaches a CDN.
  const languageResponse = await fetch(languageUrl)
  if (!languageResponse.ok) {
    throw new Error('The OCR language data could not be loaded from this app.')
  }
  const language = new Uint8Array(await languageResponse.arrayBuffer())

  let worker: Awaited<ReturnType<typeof createWorker>> | null = null
  let currentPage = 0
  let currentTotal = images.length

  try {
    worker = await createWorker([{ code: 'eng', data: language }], OEM.LSTM_ONLY, {
      // The worker script and the OCR engine are served from this app, not a
      // CDN, so a file and its text never travel farther than this tab.
      workerPath: workerUrl,
      corePath: coreUrl,
      logger: (message) => {
        if (currentPage === 0) return
        onProgress?.({
          stage: 'ocr',
          page: currentPage,
          total: currentTotal,
          detail: `${message.status} ${Math.round(message.progress * 100)}%`,
        })
      },
    })

    for (let index = 0; index < images.length; index += 1) {
      const image = images[index]
      currentPage = index + 1
      currentTotal = images.length
      onProgress?.({
        stage: 'ocr',
        page: currentPage,
        total: currentTotal,
        detail: `Reading page ${image.page}…`,
      })

      const recognized = await worker.recognize(
        image.blob,
        {},
        { blocks: true, text: true },
      )
      const words = wordsFromPage(recognized.data as OcrPage)
      const scaleX = image.pointWidth / image.width
      const scaleY = image.pointHeight / image.height

      result.set(
        image.page,
        words.map((word) => ({
          text: word.text,
          x: word.bbox.x0 * scaleX,
          // Tesseract measures from the top of the bitmap; PDF items use the
          // baseline measured from the bottom of the page.
          y: (image.height - word.bbox.y1) * scaleY,
          width: Math.max(1, (word.bbox.x1 - word.bbox.x0) * scaleX),
          height: Math.max(1, (word.bbox.y1 - word.bbox.y0) * scaleY),
        })),
      )
    }
  } finally {
    if (worker) await worker.terminate()
  }

  return result
}
