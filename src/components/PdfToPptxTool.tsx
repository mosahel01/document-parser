import { useState } from 'react'
import { DownloadBar } from './DownloadBar'
import { FileDrop } from './FileDrop'
import { FilePreview } from './FilePreview'
import { downloadBlob } from '../tools/download'
import { pdfToPptx, type PptxMode, type SlidePreview } from '../tools/pdfToPptx'
import { formatSize } from '../lib/format'

export function PdfToPptxTool({ initialFiles }: { initialFiles?: File[] }) {
  const handedPdf =
    initialFiles?.find((file) => /\.pdf$/i.test(file.name)) ?? null

  const [file, setFile] = useState<File | null>(handedPdf)
  const [mode, setMode] = useState<PptxMode>('images')
  const [dpi, setDpi] = useState(150)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ page: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{
    blob: Blob
    name: string
    slideCount: number
    slides: SlidePreview[]
  } | null>(null)
  const [showPreview, setShowPreview] = useState(false)
  const [activeSlide, setActiveSlide] = useState(0)

  function choose(next: File | null) {
    setFile(next)
    setResult(null)
    setError(null)
    setProgress(null)
  }

  async function convert() {
    if (!file) return
    setBusy(true)
    setError(null)
    setResult(null)
    setProgress(null)

    try {
      const made = await pdfToPptx(file, {
        mode,
        dpi,
        onPage: (page, total) => setProgress({ page, total }),
      })
      setResult(made)
      setShowPreview(false)
      setActiveSlide(0)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Conversion to PowerPoint failed.')
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  return (
    <div className="space-y-6">
      <FileDrop
        accept=".pdf,application/pdf"
        multiple={false}
        onFiles={(files) => choose(files[0] ?? null)}
        label={file ? file.name : 'Drop a PDF to convert to PowerPoint'}
        hint="Converts every page into a 16:9 PowerPoint (.pptx) slide in your browser."
      />

      {file && (
        <section className="border border-line bg-surface p-4 space-y-4">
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

          <div className="flex flex-wrap items-end gap-4">
            <label className="flex flex-col gap-1 text-xs text-muted">
              Slide format
              <select
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value as PptxMode)
                  setResult(null)
                }}
                className="border border-line bg-sunk px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
              >
                <option value="images">Visual slides (exact layout)</option>
                <option value="text">Editable text slides</option>
              </select>
            </label>

            {mode === 'images' && (
              <label className="flex flex-col gap-1 text-xs text-muted">
                Resolution
                <select
                  value={dpi}
                  onChange={(e) => {
                    setDpi(Number(e.target.value))
                    setResult(null)
                  }}
                  className="border border-line bg-sunk px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
                >
                  <option value={150}>150 DPI (fast)</option>
                  <option value={200}>200 DPI (sharp)</option>
                </select>
              </label>
            )}

            <button
              type="button"
              onClick={() => void convert()}
              disabled={busy}
              className="bg-accent px-4 py-1.5 text-xs font-medium text-accent-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              {busy
                ? progress
                  ? `Converting ${progress.page}/${progress.total}…`
                  : 'Converting…'
                : 'Convert to PowerPoint'}
            </button>
          </div>
        </section>
      )}

      {error && (
        <p className="border border-bad/30 bg-bad/5 px-3.5 py-2.5 text-xs text-bad">
          {error}
        </p>
      )}

      {result && (
        <>
          {showPreview && result.slides[activeSlide] && (
            <section className="border border-line bg-surface">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
                <div className="flex items-center gap-3">
                  <h2 className="text-xs font-medium text-ink">
                    Slide {activeSlide + 1} of {result.slideCount}
                  </h2>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={activeSlide === 0}
                      onClick={() => setActiveSlide((i) => Math.max(0, i - 1))}
                      className="border border-line bg-sunk px-2 py-0.5 text-xs text-ink disabled:opacity-40 cursor-pointer"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={activeSlide >= result.slides.length - 1}
                      onClick={() =>
                        setActiveSlide((i) => Math.min(result.slides.length - 1, i + 1))
                      }
                      className="border border-line bg-sunk px-2 py-0.5 text-xs text-ink disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPreview(false)}
                  className="border border-line bg-sunk px-2 py-0.5 text-xs text-muted hover:text-ink cursor-pointer"
                >
                  Close preview
                </button>
              </header>
              <div className="p-4">
                <div className="mx-auto aspect-video w-full max-w-4xl overflow-auto border border-line bg-white shadow-sm">
                  {result.slides[activeSlide]!.imageUrl ? (
                    <img
                      src={result.slides[activeSlide]!.imageUrl}
                      alt={`Slide ${activeSlide + 1}`}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="space-y-2 p-8 text-sm leading-relaxed text-black">
                      {result.slides[activeSlide]!.lines?.map((line, idx) => (
                        <p key={idx}>{line}</p>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          <DownloadBar>
            <span className="text-xs text-muted">
              {result.slideCount} {result.slideCount === 1 ? 'slide' : 'slides'} &bull;{' '}
              {formatSize(result.blob.size)}
            </span>
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className="border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-hover cursor-pointer"
            >
              {showPreview ? 'Hide preview' : 'Preview'}
            </button>
            <button
              type="button"
              onClick={() => downloadBlob(result.blob, result.name)}
              className="bg-accent px-4 py-2 text-xs font-medium text-accent-ink hover:bg-accent-hover cursor-pointer"
            >
              Download {result.name}
            </button>
          </DownloadBar>
        </>
      )}
    </div>
  )
}
