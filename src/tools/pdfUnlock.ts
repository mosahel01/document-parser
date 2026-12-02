import { PDFDocument } from 'pdf-lib'
import { formatSize } from '../lib/format'

export const MAX_UNLOCK_BYTES = 100 * 1024 * 1024

export type UnlockResult =
  | { kind: 'unlocked'; blob: Blob; name: string }
  | { kind: 'not-encrypted'; blob: Blob; name: string }

/**
 * Attempt to remove PDF encryption in the browser using pdf-lib.
 *
 * pdf-lib can strip **owner-only** protection (permissions restrictions with no
 * user password) by loading with `ignoreEncryption: true` and re-saving.  For
 * files that require a user password to open, pdf-lib cannot decrypt the
 * content stream, so we detect that case and throw a clear error asking the
 * visitor to use the server-side route.
 *
 * The heuristic: load with ignoreEncryption. If `isEncrypted` is true AND the
 * resulting document has pages whose content streams are empty / unreadable
 * (checked by trying to get page count after a copy), the file needs a real
 * password. Otherwise the encryption was owner-only and we can strip it.
 */
export async function unlockPdfInBrowser(file: File): Promise<UnlockResult> {
  if (file.size > MAX_UNLOCK_BYTES) {
    throw new Error(
      `${file.name} is ${formatSize(file.size)}. Files over ${formatSize(MAX_UNLOCK_BYTES)} are not processed in the browser.`,
    )
  }

  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    throw new Error(
      `${file.name} could not be read from disk. If it was moved or deleted, add it again.`,
    )
  }

  const head = String.fromCharCode(...bytes.subarray(0, 1024))
  if (!head.includes('%PDF-')) {
    throw new Error(
      `${file.name} does not look like a PDF. It may be a different file type.`,
    )
  }

  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true })
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    throw new Error(`${file.name} could not be opened. ${reason}`)
  }

  if (!doc.isEncrypted) {
    // File was never protected. Return it as-is so the visitor still gets a copy.
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
    const name = outputName(file.name)
    return { kind: 'not-encrypted', blob, name }
  }

  // The file is encrypted. Try to copy all pages into a fresh unencrypted
  // document. Owner-only PDFs succeed; user-password PDFs have undecipherable
  // content streams and throw when pages are accessed.
  let output: PDFDocument
  try {
    output = await PDFDocument.create()
    const indices = doc.getPageIndices()
    if (indices.length === 0) {
      throw new Error('The PDF has no pages.')
    }
    const copied = await output.copyPages(doc, indices)
    for (const page of copied) output.addPage(page)
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    // If copying fails, the content is genuinely user-password protected and
    // the browser cannot decrypt it without the key.
    throw new Error(
      `${file.name} is user-password protected and cannot be unlocked in the browser. ` +
        `Enter the password in the field below and use "Unlock on server" instead. (${reason})`,
    )
  }

  output.setProducer('MergePDF')
  const outBytes = await output.save()
  const blob = new Blob([outBytes as Uint8Array<ArrayBuffer>], {
    type: 'application/pdf',
  })
  return { kind: 'unlocked', blob, name: outputName(file.name) }
}

function outputName(fileName: string): string {
  const base = fileName.replace(/\.pdf$/i, '') || 'document'
  return `${base}-unlocked.pdf`
}
