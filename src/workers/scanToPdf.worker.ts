import { PDFDocument } from 'pdf-lib'

export type WorkerPageInput = {
  bytes: ArrayBuffer
  mimeType: 'image/jpeg' | 'image/png'
}

export type WorkerRequest = {
  pages: WorkerPageInput[]
}

export type WorkerResponse =
  | { type: 'progress'; current: number; total: number }
  | { type: 'done'; pdfBytes: ArrayBuffer }
  | { type: 'error'; message: string }

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  try {
    const { pages } = event.data
    const doc = await PDFDocument.create()
    const total = pages.length

    for (let i = 0; i < total; i++) {
      const item = pages[i]
      const image =
        item.mimeType === 'image/png'
          ? await doc.embedPng(item.bytes)
          : await doc.embedJpg(item.bytes)

      const page = doc.addPage([image.width, image.height])
      page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height })

      const progressMsg: WorkerResponse = { type: 'progress', current: i + 1, total }
      self.postMessage(progressMsg)
    }

    const saved = await doc.save()
    // Ensure we have a plain transferable ArrayBuffer
    const buffer = saved.buffer.slice(
      saved.byteOffset,
      saved.byteOffset + saved.byteLength,
    ) as ArrayBuffer

    const doneMsg: WorkerResponse = { type: 'done', pdfBytes: buffer }
    self.postMessage(doneMsg, { transfer: [buffer] })
  } catch (err) {
    const errorMsg: WorkerResponse = {
      type: 'error',
      message: err instanceof Error ? err.message : 'PDF assembly failed in worker.',
    }
    self.postMessage(errorMsg)
  }
}
