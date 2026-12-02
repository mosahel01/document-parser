import { pdfjs } from '../lib/pdfjs'
import type { PdfRawPage, PdfTextItem } from '../tools/pdfTable'

export type PdfTableWorkerRequest = {
  data: ArrayBuffer
}

export type PdfTableWorkerResponse =
  | { type: 'progress'; page: number; total: number }
  | { type: 'done'; pages: PdfRawPage[] }
  | { type: 'error'; message: string }

/**
 * Parsing and text extraction stay off the main thread. The returned items are
 * plain numbers, so reconstructing the table never needs the PDF itself.
 */
self.onmessage = async (event: MessageEvent<PdfTableWorkerRequest>) => {
  const post = (message: PdfTableWorkerResponse) => self.postMessage(message)
  const task = pdfjs.getDocument({ data: new Uint8Array(event.data.data) })

  try {
    const pdf = await task.promise
    const pages: PdfRawPage[] = []

    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const items: PdfTextItem[] = []

      for (const contentItem of content.items) {
        if (!('str' in contentItem)) continue

        const text = contentItem.str.replace(/\s+/g, ' ').trim()
        if (text === '') continue

        // [scaleX, skewX, skewY, scaleY, x, y]. The hypotenuse handles a
        // rotated text run; the fallbacks keep malformed matrices usable.
        const [scaleX, , skewY, scaleY, x, y] = contentItem.transform
        const height =
          Math.hypot(skewY, scaleY) ||
          Math.abs(scaleY) ||
          Math.abs(scaleX) ||
          10
        const width =
          contentItem.width > 0 ? contentItem.width : text.length * height * 0.45

        items.push({
          text,
          x,
          y,
          width,
          height,
        })
      }

      pages.push({
        page: number,
        width: viewport.width,
        height: viewport.height,
        items,
      })
      post({ type: 'progress', page: number, total: pdf.numPages })
    }

    post({ type: 'done', pages })
  } catch (problem) {
    post({
      type: 'error',
      message:
        problem instanceof Error
          ? problem.message
          : 'The PDF text layer could not be read.',
    })
  } finally {
    void task.destroy()
  }
}
