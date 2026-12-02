import type { WorkerPageInput, WorkerResponse } from '../workers/scanToPdf.worker'

export type ScanPreset = 'original' | 'grayscale' | 'bw'

export type ScanCrop = {
  /** Left margin as 0..1 fraction of original image width */
  x: number
  /** Top margin as 0..1 fraction of original image height */
  y: number
  /** Width fraction of remaining area */
  w: number
  /** Height fraction of remaining area */
  h: number
}

export type ScanPage = {
  id: string
  name: string
  /** Object URL for the original image file */
  url: string
  rotation: 0 | 90 | 180 | 270
  crop: ScanCrop
  preset: ScanPreset
}

export const FULL_CROP: ScanCrop = { x: 0, y: 0, w: 1, h: 1 }

/**
 * Renders a ScanPage's image with rotation, crop, and scan preset applied
 * onto the given canvas element. The canvas is sized to match the final output.
 */
export function renderScanPageToCanvas(
  img: HTMLImageElement,
  page: Pick<ScanPage, 'rotation' | 'crop' | 'preset'>,
  canvas: HTMLCanvasElement,
  maxDim = 1800,
): void {
  const srcW = img.naturalWidth || img.width
  const srcH = img.naturalHeight || img.height
  if (srcW === 0 || srcH === 0) return

  const { x: cx, y: cy, w: cw, h: ch } = page.crop
  const sx = Math.max(0, cx) * srcW
  const sy = Math.max(0, cy) * srcH
  const sw = Math.max(1, Math.min(srcW - sx, cw * srcW))
  const sh = Math.max(1, Math.min(srcH - sy, ch * srcH))

  const rotated = page.rotation === 90 || page.rotation === 270
  let outW = rotated ? sh : sw
  let outH = rotated ? sw : sh

  const scale = Math.min(1, maxDim / Math.max(outW, outH))
  outW = Math.max(1, Math.round(outW * scale))
  outH = Math.max(1, Math.round(outH * scale))

  canvas.width = outW
  canvas.height = outH

  const ctx = canvas.getContext('2d', { willReadFrequently: page.preset !== 'original' })
  if (!ctx) return

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, outW, outH)

  ctx.save()
  ctx.translate(outW / 2, outH / 2)
  ctx.rotate((page.rotation * Math.PI) / 180)
  const drawW = rotated ? outH : outW
  const drawH = rotated ? outW : outH
  ctx.drawImage(img, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH)
  ctx.restore()

  if (page.preset === 'original') return

  const imageData = ctx.getImageData(0, 0, outW, outH)
  const data = imageData.data

  if (page.preset === 'grayscale') {
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      data[i] = lum
      data[i + 1] = lum
      data[i + 2] = lum
    }
  } else if (page.preset === 'bw') {
    // High-contrast document scan: convert to grayscale then apply aggressive threshold
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      // Boost contrast before thresholding
      const contrasted = Math.max(0, Math.min(255, (lum - 128) * 1.65 + 128))
      const bw = contrasted > 138 ? 255 : 0
      data[i] = bw
      data[i + 1] = bw
      data[i + 2] = bw
    }
  }

  ctx.putImageData(imageData, 0, 0)
}

/** Encodes a canvas as a JPEG ArrayBuffer. */
export function canvasToJpegBytes(
  canvas: HTMLCanvasElement,
  quality = 0.9,
): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode canvas as JPEG.'))
          return
        }
        blob.arrayBuffer().then(resolve, reject)
      },
      'image/jpeg',
      quality,
    )
  })
}

/**
 * Spins up the scan-to-PDF Web Worker, sends pages, and resolves with a PDF Blob.
 * Pages' ArrayBuffers are transferred (zero-copy) to the worker.
 */
export function assemblePdfInWorker(
  pages: WorkerPageInput[],
  onProgress?: (current: number, total: number) => void,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('../workers/scanToPdf.worker.ts', import.meta.url),
      { type: 'module' },
    )

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data
      if (msg.type === 'progress') {
        onProgress?.(msg.current, msg.total)
      } else if (msg.type === 'done') {
        worker.terminate()
        resolve(new Blob([msg.pdfBytes], { type: 'application/pdf' }))
      } else if (msg.type === 'error') {
        worker.terminate()
        reject(new Error(msg.message))
      }
    }

    worker.onerror = (err) => {
      worker.terminate()
      reject(new Error(err.message ?? 'PDF worker encountered an error.'))
    }

    // Transfer ArrayBuffers to avoid copying
    const transfer = pages.map((p) => p.bytes)
    worker.postMessage({ pages }, { transfer })
  })
}
