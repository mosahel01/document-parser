import { useCallback, useEffect, useRef, useState } from 'react'
import { DownloadBar } from './DownloadBar'
import { FileDrop } from './FileDrop'
import { FilePreview } from './FilePreview'
import { PdfPreview } from './PdfPreview'
import { downloadBlob } from '../tools/download'
import { countPages, pdfBaseName } from '../tools/pdf'
import { redactPdf, type RedactionBox } from '../tools/pdfRedact'
import { pdfjs } from '../lib/pdfjs'
import { formatSize } from '../lib/format'

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

export function PdfRedactTool({ initialFiles }: { initialFiles?: File[] }) {
  const handedPdf =
    initialFiles?.find((f) => /\.pdf$/i.test(f.name)) ?? null

  const [file, setFile] = useState<File | null>(handedPdf)
  const [pageCount, setPageCount] = useState<number | null>(null)
  const [pageIndex, setPageIndex] = useState(0)
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)
  const [thumbSize, setThumbSize] = useState({ w: 0, h: 0 })

  const [boxes, setBoxes] = useState<RedactionBox[]>([])
  const [color, setColor] = useState<'#000000' | '#ffffff'>('#000000')
  const [dpi, setDpi] = useState(200)

  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ page: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ blob: Blob; name: string } | null>(null)

  // Drawing state
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [drawing, setDrawing] = useState<{
    startX: number
    startY: number
    curX: number
    curY: number
  } | null>(null)

  const openFile = useCallback(async (next: File | null) => {
    setFile(next)
    setPageCount(null)
    setPageIndex(0)
    setThumbUrl(null)
    setBoxes([])
    setPreview(null)
    setError(null)
    if (!next) return

    try {
      const count = await countPages(next)
      setPageCount(count)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open PDF.')
    }
  }, [])

  useEffect(() => {
    if (handedPdf) {
      void openFile(handedPdf)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Render current page thumbnail
  useEffect(() => {
    if (!file || pageCount === null) return
    let cancelled = false

    async function renderPage() {
      if (!file) return
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const doc = await pdfjs.getDocument({ data: bytes }).promise
        try {
          const pg = await doc.getPage(pageIndex + 1)
          const baseVp = pg.getViewport({ scale: 1 })
          const targetW = Math.min(640, baseVp.width * 1.5)
          const scale = targetW / baseVp.width
          const vp = pg.getViewport({ scale })

          const canvas = document.createElement('canvas')
          canvas.width = Math.round(vp.width)
          canvas.height = Math.round(vp.height)
          const ctx = canvas.getContext('2d')
          if (!ctx) return

          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          await pg.render({ canvas, canvasContext: ctx, viewport: vp }).promise

          if (!cancelled) {
            setThumbUrl(canvas.toDataURL('image/png'))
            setThumbSize({ w: canvas.width, h: canvas.height })
          }
        } finally {
          await doc.cleanup()
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to render page.')
        }
      }
    }

    void renderPage()
    return () => {
      cancelled = true
    }
  }, [file, pageCount, pageIndex])

  function getNormCoords(e: React.PointerEvent<HTMLDivElement>) {
    const el = containerRef.current
    if (!el) return { x: 0, y: 0 }
    const rect = el.getBoundingClientRect()
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
    }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const { x, y } = getNormCoords(e)
    setDrawing({ startX: x, startY: y, curX: x, curY: y })
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!drawing) return
    const { x, y } = getNormCoords(e)
    setDrawing((prev) => (prev ? { ...prev, curX: x, curY: y } : null))
  }

  function handlePointerUp() {
    if (!drawing) return
    const x = Math.min(drawing.startX, drawing.curX)
    const y = Math.min(drawing.startY, drawing.curY)
    const width = Math.abs(drawing.curX - drawing.startX)
    const height = Math.abs(drawing.curY - drawing.startY)
    setDrawing(null)

    if (width < 0.01 || height < 0.01) return

    setBoxes((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        page: pageIndex,
        x,
        y,
        width,
        height,
      },
    ])
    setPreview(null)
  }

  async function applyRedaction() {
    if (!file || boxes.length === 0) return
    setBusy(true)
    setError(null)
    setPreview(null)
    setProgress(null)

    try {
      const blob = await redactPdf(file, boxes, {
        dpi,
        color,
        onPage: (page, total) => setProgress({ page, total }),
      })
      setPreview({
        blob,
        name: `${pdfBaseName(file.name)}-redacted.pdf`,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Redaction failed.')
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  const pageBoxes = boxes.filter((b) => b.page === pageIndex)

  return (
    <div className="space-y-6">
      <FileDrop
        accept=".pdf,application/pdf"
        multiple={false}
        onFiles={(files) => void openFile(files[0] ?? null)}
        label={file ? file.name : 'Drop a PDF to redact'}
        hint="Draw boxes over sensitive text or graphics. Redacted pages are permanently flattened."
      />

      {file && pageCount !== null && (
        <section className="border border-line bg-surface p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div className="flex min-w-0 items-center gap-3">
              <FilePreview name={file.name} blob={file} />
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-ink">{file.name}</p>
                <p className="font-mono text-xs text-faint">
                  {formatSize(file.size)} &bull; {pageCount} {pageCount === 1 ? 'page' : 'pages'} &bull;{' '}
                  {boxes.length} {boxes.length === 1 ? 'redaction' : 'redactions'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void openFile(null)}
              className="border border-line bg-sunk px-2.5 py-1 text-xs text-muted hover:border-edge hover:text-ink cursor-pointer"
            >
              Choose another
            </button>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs text-muted">
                Page
                <select
                  value={pageIndex}
                  onChange={(e) => setPageIndex(Number(e.target.value))}
                  className="border border-line bg-sunk px-2 py-1 text-xs text-ink outline-none focus:border-accent"
                >
                  {Array.from({ length: pageCount }, (_, i) => {
                    const countOnPage = boxes.filter((b) => b.page === i).length
                    return (
                      <option key={i} value={i}>
                        {i + 1}
                        {countOnPage > 0 ? ` (${countOnPage})` : ''}
                      </option>
                    )
                  })}
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-xs text-muted">
                Fill
                <select
                  value={color}
                  onChange={(e) => {
                    setColor(e.target.value as '#000000' | '#ffffff')
                    setPreview(null)
                  }}
                  className="border border-line bg-sunk px-2 py-1 text-xs text-ink outline-none focus:border-accent"
                >
                  <option value="#000000">Black</option>
                  <option value="#ffffff">White</option>
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-xs text-muted">
                Quality
                <select
                  value={dpi}
                  onChange={(e) => {
                    setDpi(Number(e.target.value))
                    setPreview(null)
                  }}
                  className="border border-line bg-sunk px-2 py-1 text-xs text-ink outline-none focus:border-accent"
                >
                  <option value={150}>150 DPI</option>
                  <option value={200}>200 DPI</option>
                  <option value={300}>300 DPI</option>
                </select>
              </label>
            </div>

            <div className="flex items-center gap-2">
              {pageBoxes.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setBoxes((prev) => prev.filter((b) => b.page !== pageIndex))
                    setPreview(null)
                  }}
                  className="border border-line bg-sunk px-2.5 py-1 text-xs text-muted hover:border-edge hover:text-ink cursor-pointer"
                >
                  Clear page ({pageBoxes.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => void applyRedaction()}
                disabled={busy || boxes.length === 0}
                className="bg-accent px-3.5 py-1.5 text-xs font-medium text-accent-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
              >
                {busy
                  ? progress
                    ? `Redacting ${progress.page}/${progress.total}…`
                    : 'Redacting…'
                  : 'Apply redactions'}
              </button>
            </div>
          </div>

          {/* Interactive page canvas */}
          <div className="flex justify-center overflow-auto border border-line bg-sunk p-4">
            {thumbUrl ? (
              <div
                ref={containerRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                style={{
                  width: thumbSize.w,
                  maxWidth: '100%',
                  aspectRatio: `${thumbSize.w} / ${thumbSize.h}`,
                }}
                className="relative select-none touch-none cursor-crosshair shadow-sm"
              >
                <img
                  src={thumbUrl}
                  alt={`Page ${pageIndex + 1}`}
                  draggable={false}
                  className="block h-full w-full pointer-events-none"
                />

                {pageBoxes.map((box) => (
                  <div
                    key={box.id}
                    style={{
                      left: `${box.x * 100}%`,
                      top: `${box.y * 100}%`,
                      width: `${box.width * 100}%`,
                      height: `${box.height * 100}%`,
                      backgroundColor: color,
                    }}
                    className="group absolute border border-accent/80"
                  >
                    <button
                      type="button"
                      title="Remove redaction box"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation()
                        setBoxes((prev) => prev.filter((b) => b.id !== box.id))
                        setPreview(null)
                      }}
                      className="absolute -right-2 -top-2 hidden h-4 w-4 items-center justify-center rounded-full bg-bad text-[10px] font-bold text-white group-hover:flex cursor-pointer"
                    >
                      &times;
                    </button>
                  </div>
                ))}

                {drawing && (
                  <div
                    style={{
                      left: `${Math.min(drawing.startX, drawing.curX) * 100}%`,
                      top: `${Math.min(drawing.startY, drawing.curY) * 100}%`,
                      width: `${Math.abs(drawing.curX - drawing.startX) * 100}%`,
                      height: `${Math.abs(drawing.curY - drawing.startY) * 100}%`,
                      backgroundColor: color === '#000000' ? 'rgba(0,0,0,0.75)' : 'rgba(255,255,255,0.85)',
                    }}
                    className="pointer-events-none absolute border border-dashed border-accent"
                  />
                )}
              </div>
            ) : (
              <p className="py-12 text-xs text-muted">Rendering page…</p>
            )}
          </div>

          <p className="text-xs text-muted">
            Click and drag on the page to mark areas to redact. Pages with redactions are
            permanently rasterised so underlying text and graphics cannot be selected or recovered.
          </p>
        </section>
      )}

      {error && (
        <p className="border border-bad/30 bg-bad/5 px-3.5 py-2.5 text-xs text-bad">
          {error}
        </p>
      )}

      {preview && (
        <>
          <section className="border border-line bg-surface">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
              <div>
                <h2 className="text-xs font-medium text-ink">{preview.name}</h2>
                <p className="font-mono text-xs text-faint">{formatSize(preview.blob.size)}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="border border-line bg-sunk px-2 py-0.5 text-xs text-muted hover:border-edge hover:text-ink cursor-pointer"
              >
                Close preview
              </button>
            </header>
            <div className="p-4">
              <PdfPreview blob={preview.blob} title={preview.name} />
            </div>
          </section>

          <DownloadBar>
            <button
              type="button"
              onClick={() => downloadBlob(preview.blob, preview.name)}
              className="bg-accent px-4 py-2 text-xs font-medium text-accent-ink hover:bg-accent-hover cursor-pointer"
            >
              Download {preview.name}
            </button>
          </DownloadBar>
        </>
      )}
    </div>
  )
}
