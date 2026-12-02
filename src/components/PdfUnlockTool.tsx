import { useState } from 'react'
import { DownloadBar } from './DownloadBar'
import { FileDrop } from './FileDrop'
import { FilePreview } from './FilePreview'
import { PdfPreview } from './PdfPreview'
import { downloadBlob } from '../tools/download'
import { unlockPdfInBrowser, type UnlockResult } from '../tools/pdfUnlock'
import { runServerPdfTool } from '../tools/serverPdf'
import { pdfBaseName } from '../tools/pdf'
import { formatSize } from '../lib/format'

type Phase =
  | { tag: 'idle' }
  | { tag: 'busy' }
  | { tag: 'done'; result: UnlockResult }
  | { tag: 'needs-password' }
  | { tag: 'error'; message: string }

export function PdfUnlockTool({ initialFiles }: { initialFiles?: File[] }) {
  const handedPdf =
    initialFiles?.find((file) => /\.pdf$/i.test(file.name)) ?? null

  const [file, setFile] = useState<File | null>(handedPdf)
  const [password, setPassword] = useState('')
  const [phase, setPhase] = useState<Phase>({ tag: 'idle' })

  function choose(next: File | null) {
    setFile(next)
    setPassword('')
    setPhase({ tag: 'idle' })
  }

  async function runBrowser() {
    if (!file) return
    setPhase({ tag: 'busy' })

    try {
      const result = await unlockPdfInBrowser(file)
      setPhase({ tag: 'done', result })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unlock failed.'
      // Detect the user-password case and ask for the password.
      if (msg.includes('user-password protected')) {
        setPhase({ tag: 'needs-password' })
      } else {
        setPhase({ tag: 'error', message: msg })
      }
    }
  }

  async function runServer() {
    if (!file) return
    setPhase({ tag: 'busy' })

    try {
      const fields: Record<string, string> = {}
      if (password) fields.password = password

      const blob = await runServerPdfTool('unlockPdf', file, fields)
      const name = `${pdfBaseName(file.name)}-unlocked.pdf`
      const result: UnlockResult = { kind: 'unlocked', blob, name }
      setPhase({ tag: 'done', result })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unlock failed.'
      setPhase({ tag: 'error', message })
    }
  }

  const busy = phase.tag === 'busy'
  const done = phase.tag === 'done' ? phase.result : null
  const needsPassword = phase.tag === 'needs-password'
  const errorMsg = phase.tag === 'error' ? phase.message : null

  return (
    <div className="space-y-6">
      <FileDrop
        accept=".pdf,application/pdf"
        multiple={false}
        onFiles={(files) => choose(files[0] ?? null)}
        label={file ? file.name : 'Drop a PDF here'}
        hint="Owner-locked PDFs are unlocked instantly in the browser. User-password PDFs need the server."
      />

      {file && (
        <section className="border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div className="flex min-w-0 items-center gap-3">
              <FilePreview name={file.name} blob={file} />
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-ink">{file.name}</p>
                <p className="font-mono text-xs text-faint">{formatSize(file.size)}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => choose(null)}
              className="border border-line bg-sunk px-2.5 py-1 text-xs text-muted hover:border-edge hover:text-ink cursor-pointer"
            >
              Choose another
            </button>
          </div>

          {/* Password field — shown when user-password is required, or always optionally */}
          <div className="mt-4 space-y-3">
            <div>
              <label htmlFor="pdf-password" className="mb-1.5 block text-xs font-medium text-ink">
                Password <span className="font-normal text-muted">(required only if the PDF is user-password protected)</span>
              </label>
              <input
                id="pdf-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Leave blank for owner-locked PDFs"
                className="w-full max-w-xs border border-line bg-sunk px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent focus:ring-1 focus:ring-accent"
              />
            </div>

            {needsPassword && (
              <p className="rounded border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn">
                This PDF is user-password protected. Enter the password above, then click&nbsp;
                <strong>Unlock on server</strong>.
              </p>
            )}

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void runBrowser()}
                disabled={busy}
                className="border border-line bg-sunk px-3 py-1.5 text-xs font-medium text-ink hover:border-edge disabled:opacity-50 cursor-pointer"
              >
                {busy && !needsPassword ? 'Unlocking…' : 'Unlock in browser'}
              </button>
              <button
                type="button"
                onClick={() => void runServer()}
                disabled={busy}
                className="bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
              >
                {busy && needsPassword ? 'Unlocking…' : 'Unlock on server'}
              </button>
            </div>
          </div>

          {/* Info note about what unlock does */}
          <p className="mt-4 text-xs text-muted">
            Unlocking removes passwords and permission restrictions (printing, copying, editing).
            The file's content — text, images, and pages — is unchanged.
          </p>
        </section>
      )}

      {errorMsg && (
        <p className="border border-bad/30 bg-bad/5 px-3.5 py-2.5 text-xs text-bad">
          {errorMsg}
        </p>
      )}

      {done && (
        <>
          {done.kind === 'not-encrypted' && (
            <p className="border border-good/30 bg-good/5 px-3.5 py-2.5 text-xs text-good">
              This PDF was not password protected. A clean copy is ready to download.
            </p>
          )}

          <section className="border border-line bg-surface">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
              <div>
                <h2 className="text-xs font-medium text-ink">{done.name}</h2>
                <p className="font-mono text-xs text-faint">{formatSize(done.blob.size)}</p>
              </div>
              <button
                type="button"
                onClick={() => setPhase({ tag: 'idle' })}
                className="border border-line bg-sunk px-2 py-0.5 text-xs text-muted hover:border-edge hover:text-ink cursor-pointer"
              >
                Clear result
              </button>
            </header>
            <div className="p-4">
              <PdfPreview blob={done.blob} title={done.name} />
              <p className="mt-2 text-xs text-faint">
                If the frame stays blank, your browser will not show PDFs inline. Download to check.
              </p>
            </div>
          </section>

          <DownloadBar>
            <button
              type="button"
              onClick={() => downloadBlob(done.blob, done.name)}
              className="bg-accent px-4 py-2 text-xs font-medium text-accent-ink hover:bg-accent-hover cursor-pointer"
            >
              Download {done.name}
            </button>
          </DownloadBar>
        </>
      )}
    </div>
  )
}
