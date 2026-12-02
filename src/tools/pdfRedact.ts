import { PDFDocument } from 'pdf-lib'
import { pdfjs } from '../lib/pdfjs'
import { openPdf, savePdf } from './pdf'

export type RedactionBox = {
  id: string
  /** Zero-based page index. */
  page: number
  /** Normalized [0..1] from left edge of visible page. */
  x: number
  /** Normalized [0..1] from top edge of visible page. */
  y: number
  /** Normalized [0..1] width. */
  width: number
  /** Normalized [0..1] height. */
  height: number
}

export type RedactOptions = {
  /** Rasterisation DPI for pages that contain redactions (default 200). */
  dpi?: number
  /** Fill colour for redaction boxes (default '#000000'). */
  color?: string
  /** Progress callback per page. */
  onPage?: (page: number, total: number) => void
}

const MAX_PIXELS = 40_000_000

/**
 * Permanently redact sensitive text and graphics from a PDF.
 *
 * Pages without redaction boxes are copied verbatim so vector text and links
 * stay intact. Pages with one or more redaction boxes are rasterised onto a
 * canvas, painted over with solid rectangles, and embedded back as images —
 * permanently destroying the underlying text and vector graphics so they cannot
 * be selected, searched, or recovered.
 */
export async function redactPdf(
  file: File,
  boxes: RedactionBox[],
  options: RedactOptions = {},
): Promise<Blob> {
  if (boxes.length === 0) {
    throw new Error('Draw at least one redaction box before applying.')
  }

  const dpi = options.dpi ?? 200
  const color = options.color ?? '#000000'

  const byPage = new Map<number, RedactionBox[]>()
  for (const box of boxes) {
    const list = byPage.get(box.page) ?? []
    list.push(box)
    byPage.set(box.page, list)
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const pdfjsDoc = await pdfjs.getDocument({ data: bytes }).promise

  try {
    return await openPdf(file, async (source) => {
      const total = source.getPageCount()
      const output = await PDFDocument.create()

      for (let i = 0; i < total; i++) {
        options.onPage?.(i + 1, total)
        const pageBoxes = byPage.get(i)

        if (!pageBoxes || pageBoxes.length === 0) {
          const [copied] = await output.copyPages(source, [i])
          output.addPage(copied)
          continue
        }

        const pdfjsPage = await pdfjsDoc.getPage(i + 1)
        const baseViewport = pdfjsPage.getViewport({ scale: 1 })
        let scale = dpi / 72

        const estPixels =
          baseViewport.width * scale * (baseViewport.height * scale)
        if (estPixels > MAX_PIXELS) {
          scale *= Math.sqrt(MAX_PIXELS / estPixels)
        }

        const viewport = pdfjsPage.getViewport({ scale })
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(viewport.width))
        canvas.height = Math.max(1, Math.round(viewport.height))

        const ctx = canvas.getContext('2d')
        if (!ctx) {
          throw new Error('Could not create a 2D canvas context for redaction.')
        }

        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)

        await pdfjsPage.render({
          canvas,
          canvasContext: ctx,
          viewport,
        }).promise

        // Paint solid redaction boxes over the rendered page
        ctx.fillStyle = color
        for (const box of pageBoxes) {
          const rx = box.x * canvas.width
          const ry = box.y * canvas.height
          const rw = box.width * canvas.width
          const rh = box.height * canvas.height
          ctx.fillRect(rx, ry, rw, rh)
        }

        const pngBytes = await new Promise<Uint8Array>((resolve, reject) => {
          canvas.toBlob((blob) => {
            if (!blob) {
              reject(new Error('Failed to encode redacted page image.'))
              return
            }
            blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject)
          }, 'image/png')
        })

        const embedded = await output.embedPng(pngBytes)
        const newPage = output.addPage([baseViewport.width, baseViewport.height])
        newPage.drawImage(embedded, {
          x: 0,
          y: 0,
          width: baseViewport.width,
          height: baseViewport.height,
        })
      }

      return savePdf(output)
    })
  } finally {
    await pdfjsDoc.cleanup()
  }
}
