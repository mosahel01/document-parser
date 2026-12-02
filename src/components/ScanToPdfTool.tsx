import { useEffect, useRef, useState } from 'react'
import { DownloadBar } from './DownloadBar'
import { FileDrop } from './FileDrop'
import {
  assemblePdfInWorker,
  canvasToJpegBytes,
  FULL_CROP,
  renderScanPageToCanvas,
  type ScanPage,
  type ScanPreset,
} from '../tools/scanToPdf'

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not load image.'))
    img.crossOrigin = 'anonymous'
    img.src = url
  })
}

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

const PRESETS: { id: ScanPreset; label: string }[] = [
  { id: 'original', label: 'Original' },
  { id: 'grayscale', label: 'Grayscale' },
  { id: 'bw', label: 'B&W Scan' },
]

export function ScanToPdfTool() {
  const [pages, setPages] = useState<ScanPage[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)

  // Camera state
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  // Canvas preview
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const captureInputRef = useRef<HTMLInputElement>(null)

  const selectedPage = pages.find((p) => p.id === selectedId) ?? pages[0] ?? null

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      pages.forEach((p) => URL.revokeObjectURL(p.url))
      if (pdfUrl) URL.revokeObjectURL(pdfUrl)
      streamRef.current?.getTracks().forEach((t) => t.stop())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Re-render canvas whenever selected page properties change
  useEffect(() => {
    if (!selectedPage || !previewCanvasRef.current) return
    let cancelled = false
    loadImage(selectedPage.url)
      .then((img) => {
        if (!cancelled && previewCanvasRef.current) {
          renderScanPageToCanvas(img, selectedPage, previewCanvasRef.current, 900)
        }
      })
      .catch(() => {/* preview failures are silent */})
    return () => { cancelled = true }
  }, [selectedPage])

  // ── File ingestion ──────────────────────────────────────────────────────────

  function addFiles(files: File[]) {
    const accepted = files.filter((f) =>
      ['image/jpeg', 'image/png', 'image/webp'].includes(f.type) ||
      /\.(jpe?g|png|webp)$/i.test(f.name),
    )
    if (!accepted.length) {
      setError('Only JPG, PNG, and WebP images are accepted.')
      return
    }
    setError(null)
    clearPdf()

    const added: ScanPage[] = accepted.map((file) => ({
      id: uid(),
      name: file.name,
      url: URL.createObjectURL(file),
      rotation: 0,
      crop: { ...FULL_CROP },
      preset: 'original',
    }))

    setPages((prev) => {
      const next = [...prev, ...added]
      if (!selectedId && next.length > 0) setSelectedId(next[0].id)
      return next
    })
    if (!selectedId && added.length > 0) setSelectedId(added[0].id)
  }

  function clearPdf() {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl)
    setPdfUrl(null)
    setPdfBlob(null)
  }

  // ── Page mutations ──────────────────────────────────────────────────────────

  function patchSelected(patch: Partial<ScanPage>) {
    if (!selectedPage) return
    clearPdf()
    setPages((prev) => prev.map((p) => (p.id === selectedPage.id ? { ...p, ...patch } : p)))
  }

  function rotatePage(delta: 90 | -90) {
    if (!selectedPage) return
    const next = ((selectedPage.rotation + delta + 360) % 360) as 0 | 90 | 180 | 270
    patchSelected({ rotation: next })
  }

  function movePage(idx: number, delta: 1 | -1) {
    const target = idx + delta
    if (target < 0 || target >= pages.length) return
    clearPdf()
    setPages((prev) => {
      const next = [...prev]
      const [item] = next.splice(idx, 1)
      next.splice(target, 0, item)
      return next
    })
  }

  function removePage(id: string) {
    clearPdf()
    setPages((prev) => {
      const page = prev.find((p) => p.id === id)
      if (page) URL.revokeObjectURL(page.url)
      const next = prev.filter((p) => p.id !== id)
      if (selectedId === id) setSelectedId(next[0]?.id ?? null)
      return next
    })
  }

  // Crop: each side is a % (0–45) margin trimmed from that edge
  const cropLeft = selectedPage ? Math.round(selectedPage.crop.x * 100) : 0
  const cropTop = selectedPage ? Math.round(selectedPage.crop.y * 100) : 0
  const cropRight = selectedPage
    ? Math.round((1 - selectedPage.crop.x - selectedPage.crop.w) * 100)
    : 0
  const cropBottom = selectedPage
    ? Math.round((1 - selectedPage.crop.y - selectedPage.crop.h) * 100)
    : 0

  function setCropSide(side: 'left' | 'top' | 'right' | 'bottom', pct: number) {
    if (!selectedPage) return
    const v = Math.max(0, Math.min(45, pct)) / 100
    const c = { ...selectedPage.crop }
    if (side === 'left') {
      const right = c.x + c.w
      c.x = Math.min(v, right - 0.1)
      c.w = right - c.x
    } else if (side === 'top') {
      const bottom = c.y + c.h
      c.y = Math.min(v, bottom - 0.1)
      c.h = bottom - c.y
    } else if (side === 'right') {
      c.w = Math.max(0.1, 1 - c.x - v)
    } else {
      c.h = Math.max(0.1, 1 - c.y - v)
    }
    patchSelected({ crop: c })
  }

  // ── Camera ──────────────────────────────────────────────────────────────────

  async function openCamera() {
    setCameraError(null)
    setCameraOpen(true)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) videoRef.current.srcObject = stream
    } catch {
      setCameraError('Camera access denied or unavailable. Use the mobile capture button or upload files instead.')
    }
  }

  function closeCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setCameraOpen(false)
    setCameraError(null)
  }

  function captureFrame() {
    const video = videoRef.current
    if (!video || video.videoWidth === 0) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(video, 0, 0)
    canvas.toBlob(
      (blob) => {
        if (!blob) return
        const file = new File([blob], `capture-${Date.now()}.jpg`, { type: 'image/jpeg' })
        addFiles([file])
        closeCamera()
      },
      'image/jpeg',
      0.93,
    )
  }

  // ── PDF export ──────────────────────────────────────────────────────────────

  async function exportPdf() {
    if (pages.length === 0) return
    setBusy(true)
    setError(null)
    clearPdf()
    setProgress({ current: 0, total: pages.length })

    try {
      // Render each page on an offscreen canvas and encode as JPEG
      const offscreen = document.createElement('canvas')
      const workerInputs = []

      for (const page of pages) {
        const img = await loadImage(page.url)
        renderScanPageToCanvas(img, page, offscreen, 1800)
        const bytes = await canvasToJpegBytes(offscreen, 0.9)
        workerInputs.push({ bytes, mimeType: 'image/jpeg' as const })
      }

      // Hand off to the Web Worker — UI stays responsive
      const blob = await assemblePdfInWorker(workerInputs, (current, total) => {
        setProgress({ current, total })
      })

      const url = URL.createObjectURL(blob)
      setPdfBlob(blob)
      setPdfUrl(url)

      // Instant client-side download
      const a = document.createElement('a')
      a.href = url
      a.download = 'scanned-document.pdf'
      a.click()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to assemble PDF.')
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-6">
      {/* Upload / Camera row */}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={openCamera}
          className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-paper px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
            <circle cx="12" cy="13" r="4" />
          </svg>
          Webcam
        </button>

        <button
          type="button"
          onClick={() => captureInputRef.current?.click()}
          className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-paper px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
          </svg>
          Mobile Camera
        </button>
        {/* Hidden native camera input for mobile */}
        <input
          ref={captureInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) addFiles(Array.from(e.target.files))
            e.target.value = ''
          }}
        />
      </div>

      <FileDrop
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        multiple
        onFiles={addFiles}
        label="Drop images here — JPG, PNG, or WebP"
        hint="All processing runs locally in your browser"
      />

      {error && (
        <p role="alert" className="rounded-lg border border-bad/30 bg-bad-soft px-3.5 py-2.5 text-xs font-medium text-bad">
          {error}
        </p>
      )}

      {/* Main editor */}
      {pages.length > 0 && (
        <div className="grid gap-5 lg:grid-cols-[260px_1fr]">

          {/* ─── Page list ───────────────────────────────────── */}
          <div className="rounded-xl border border-line bg-paper p-3">
            <div className="mb-2 px-1 text-xs font-bold uppercase tracking-wider text-muted">
              Pages ({pages.length})
            </div>
            <ul className="space-y-1">
              {pages.map((page, idx) => {
                const active = page.id === (selectedPage?.id ?? null)
                return (
                  <li key={page.id}>
                    <div
                      className={`flex items-center gap-1 rounded-lg border px-2.5 py-2 ${
                        active
                          ? 'border-accent bg-accent-soft'
                          : 'border-transparent hover:border-line hover:bg-sunk'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedId(page.id)}
                        className="min-w-0 flex-1 cursor-pointer truncate text-left text-xs font-medium text-ink"
                        title={page.name}
                      >
                        <span className="mr-1.5 text-muted">{idx + 1}.</span>
                        {page.name.length > 22 ? page.name.slice(0, 20) + '…' : page.name}
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => movePage(idx, -1)}
                          className="cursor-pointer rounded px-1 py-0.5 text-xs text-muted hover:bg-hover hover:text-ink disabled:opacity-30"
                          title="Move up"
                        >↑</button>
                        <button
                          type="button"
                          disabled={idx === pages.length - 1}
                          onClick={() => movePage(idx, 1)}
                          className="cursor-pointer rounded px-1 py-0.5 text-xs text-muted hover:bg-hover hover:text-ink disabled:opacity-30"
                          title="Move down"
                        >↓</button>
                        <button
                          type="button"
                          onClick={() => removePage(page.id)}
                          className="cursor-pointer rounded px-1 py-0.5 text-xs text-bad hover:bg-bad-soft"
                          title="Delete page"
                        >×</button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>

          {/* ─── Editor panel ────────────────────────────────── */}
          {selectedPage && (
            <div className="space-y-4 rounded-xl border border-line bg-paper p-5">

              {/* Controls row */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
                {/* Rotation */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => rotatePage(-90)}
                    className="cursor-pointer rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                    title="Rotate 90° counter-clockwise"
                  >↺ 90°</button>
                  <button
                    type="button"
                    onClick={() => rotatePage(90)}
                    className="cursor-pointer rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                    title="Rotate 90° clockwise"
                  >↻ 90°</button>
                  {selectedPage.rotation !== 0 && (
                    <span className="text-xs text-muted">{selectedPage.rotation}°</span>
                  )}
                </div>

                {/* Scan presets */}
                <div className="flex items-center gap-1.5">
                  {PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => patchSelected({ preset: p.id })}
                      className={`cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                        selectedPage.preset === p.id
                          ? 'bg-accent text-accent-ink'
                          : 'bg-surface text-muted hover:bg-hover hover:text-ink'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Crop controls */}
              <div>
                <div className="mb-2 text-xs font-semibold text-muted">
                  Crop margins (% from each edge)
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {(
                    [
                      { key: 'left', label: 'Left', val: cropLeft },
                      { key: 'top', label: 'Top', val: cropTop },
                      { key: 'right', label: 'Right', val: cropRight },
                      { key: 'bottom', label: 'Bottom', val: cropBottom },
                    ] as const
                  ).map(({ key, label, val }) => (
                    <label key={key} className="block space-y-1">
                      <span className="text-xs font-medium text-muted">{label} %</span>
                      <input
                        type="number"
                        min={0}
                        max={45}
                        value={val}
                        onChange={(e) => setCropSide(key, Number(e.target.value) || 0)}
                        className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
                      />
                    </label>
                  ))}
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => patchSelected({ crop: { ...FULL_CROP } })}
                      className="w-full cursor-pointer rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-muted hover:border-edge hover:text-ink"
                    >
                      Reset
                    </button>
                  </div>
                </div>
              </div>

              {/* Canvas preview */}
              <div className="flex min-h-[200px] items-center justify-center overflow-hidden rounded-xl border border-line bg-sunk p-4">
                <canvas
                  ref={previewCanvasRef}
                  className="max-h-[460px] max-w-full rounded shadow-sm"
                  aria-label="Page preview"
                />
              </div>

              {/* Export button */}
              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={busy || pages.length === 0}
                  onClick={exportPdf}
                  className="cursor-pointer rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busy && progress
                    ? `Building PDF… ${progress.current}/${progress.total}`
                    : `Export PDF (${pages.length} page${pages.length !== 1 ? 's' : ''})`}
                </button>
                {busy && progress && (
                  <div className="h-1.5 w-32 overflow-hidden rounded-full bg-sunk">
                    <div
                      className="h-full rounded-full bg-accent transition-all"
                      style={{ width: `${(progress.current / progress.total) * 100}%` }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Download bar */}
      {pdfBlob && pdfUrl && (
        <DownloadBar note={`${pages.length} page${pages.length !== 1 ? 's' : ''} assembled in Web Worker`}>
          <a
            href={pdfUrl}
            download="scanned-document.pdf"
            className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Download scanned-document.pdf
          </a>
        </DownloadBar>
      )}

      {/* Camera modal */}
      {cameraOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Capture document"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => { if (e.target === e.currentTarget) closeCamera() }}
        >
          <div className="w-full max-w-lg space-y-4 rounded-2xl border border-line bg-paper p-5 shadow-lg">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-ink">Capture Document</h2>
              <button
                type="button"
                onClick={closeCamera}
                className="cursor-pointer rounded-md px-2 py-1 text-xs text-muted hover:bg-hover hover:text-ink"
              >
                Close
              </button>
            </div>
            {cameraError ? (
              <p className="rounded-lg border border-bad/30 bg-bad-soft px-3 py-2.5 text-xs text-bad">
                {cameraError}
              </p>
            ) : (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full rounded-xl bg-black"
                aria-label="Camera feed"
              />
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={closeCamera}
                className="cursor-pointer rounded-lg border border-line px-4 py-2 text-sm font-medium text-muted hover:border-edge hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(cameraError)}
                onClick={captureFrame}
                className="cursor-pointer rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
              >
                Capture Photo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
