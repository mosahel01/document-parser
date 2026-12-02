/**
 * PdfSignTool — interactive PDF signing component.
 *
 * Workflow:
 *  1. Drop the PDF to sign.
 *  2. Drop (or pick) the signature image.
 *  3. Adjust background-removal threshold, colour, contrast, and saturation.
 *     The processed signature is shown in a live preview.
 *  4. Choose the target page and drag the signature into position on a scaled
 *     page thumbnail.  Resize handles on the corners let the user adjust width
 *     and height.
 *  5. Click "Apply signature" → pdf-lib embeds the PNG; the signed PDF is
 *     previewed before it is downloaded.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { DownloadBar } from './DownloadBar'
import { FileDrop } from './FileDrop'
import { FilePreview } from './FilePreview'
import { PdfPreview } from './PdfPreview'
import { downloadBlob } from '../tools/download'
import { pdfBaseName, countPages } from '../tools/pdf'
import {
  SIGNATURE_STYLES,
  applySignatureStyle,
  loadImage,
  loadImageAsDataUrl,
  removeBackground,
  renderTypedSignature,
  signPdf,
  type PencilStroke,
  type SignaturePlacement,
  type SignatureStyle,
} from '../tools/pdfSign'
import { formatSize } from '../lib/format'

/* ---------------------------------------------------------------- helpers */

const field =
  'border border-line bg-sunk px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent focus:ring-1 focus:ring-accent'

/** Clamp to [min, max]. */
function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

/* ============================================================== component */

export function PdfSignTool({ initialFiles }: { initialFiles?: File[] }) {
  /* ---------------------------------------------------------------- state */

  const handedPdf =
    initialFiles?.find((f) => /\.pdf$/i.test(f.name)) ?? null

  // --- PDF ---
  const [pdfFile, setPdfFile] = useState<File | null>(handedPdf)
  const [pageCount, setPageCount] = useState<number | null>(null)
  const [pageIndex, setPageIndex] = useState(0) // 0-based

  // --- Signature source mode (iLovePDF-style tabs) ---
  const [sigMode, setSigMode] = useState<'type' | 'upload' | 'stamp'>('type')
  const [typedName, setTypedName] = useState('John Doe')
  const [selectedStyleId, setSelectedStyleId] = useState(SIGNATURE_STYLES[0]!.id)
  const [underlineMode, setUnderlineMode] = useState<'none' | 'straight' | 'pencil'>('none')
  const [pencilStrokes, setPencilStrokes] = useState<PencilStroke[]>([])
  const [activeStroke, setActiveStroke] = useState<PencilStroke | null>(null)

  // --- Signature image ---
  const [sigFile, setSigFile] = useState<File | null>(null)
  const [rawDataUrl, setRawDataUrl] = useState<string | null>(null) // as loaded
  const [, setBgRemovedUrl] = useState<string | null>(null) // after bg removal
  const [styledUrl, setStyledUrl] = useState<string | null>(null) // after bg removal + style

  // --- Style controls ---
  const [bgThreshold, setBgThreshold] = useState(220) // 0-255
  const [style, setStyle] = useState<SignatureStyle>({
    color: '#000000', // black ink default
    contrast: 1.5,
    saturation: 1.0,
    opacity: 0.95,
  })

  // --- Placement drag state ---
  // Box is stored as fractions of the page thumbnail's display area (0-1)
  const [placement, setPlacement] = useState<Omit<SignaturePlacement, 'page'>>({
    x: 0.05,
    y: 0.75,
    width: 0.4,
    height: 0.12,
    rotation: 0,
  })

  // --- Page thumbnail rendered by pdf.js (canvas data URL) ---
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)
  const [thumbSize, setThumbSize] = useState({ w: 0, h: 0 }) // display pixels

  // --- Interaction ---
  const [busy, setBusy] = useState(false)
  const [applyBusy, setApplyBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ blob: Blob; name: string } | null>(null)
  const [showPreview, setShowPreview] = useState(false)

  /* ---------------------------------------------------------------- refs */

  const pageRef = useRef<HTMLDivElement>(null) // the page thumbnail container
  const dragMode = useRef<
    | { kind: 'move'; ox: number; oy: number; px0: number; py0: number }
    | { kind: 'resize'; corner: 'tl' | 'tr' | 'bl' | 'br'; ox: number; oy: number; px0: number; py0: number; w0: number; h0: number }
    | { kind: 'rotate'; cx: number; cy: number }
    | null
  >(null)

  /* ------------------------------------------------ load PDF page count */

  useEffect(() => {
    if (!pdfFile) {
      setPageCount(null)
      setPageIndex(0)
      setThumbUrl(null)
      return
    }
    countPages(pdfFile)
      .then((n) => setPageCount(n))
      .catch(() => setPageCount(null))
  }, [pdfFile])

  /* -------------------------------------------------- render page thumb */

  useEffect(() => {
    if (!pdfFile || pageCount === null) return

    let cancelled = false
    void (async () => {
      try {
        const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist')
        const pdfjsWorker = await import('pdfjs-dist/build/pdf.worker.mjs?url')
        GlobalWorkerOptions.workerSrc = pdfjsWorker.default as string

        const bytes = await pdfFile.arrayBuffer()
        const doc = await getDocument({ data: bytes }).promise
        const pg = await doc.getPage(pageIndex + 1)

        // Target display width: fit to container (max 500px wide)
        const viewport = pg.getViewport({ scale: 1 })
        const scale = Math.min(500, 650) / viewport.width
        const vp = pg.getViewport({ scale })

        const canvas = document.createElement('canvas')
        canvas.width = Math.round(vp.width)
        canvas.height = Math.round(vp.height)
        const ctx = canvas.getContext('2d')!
        await pg.render({ canvasContext: ctx, viewport: vp, canvas }).promise
        if (!cancelled) {
          setThumbUrl(canvas.toDataURL('image/png'))
          setThumbSize({ w: canvas.width, h: canvas.height })
        }
        doc.cleanup()
      } catch {
        // Silently ignore — PdfPreview will still show the PDF
      }
    })()
    return () => { cancelled = true }
  }, [pdfFile, pageCount, pageIndex])

  /* ------------------------------------------- load & process signature */

  const processSignature = useCallback(
    async (file: File) => {
      setBusy(true)
      setError(null)
      setStyledUrl(null)
      setBgRemovedUrl(null)
      setRawDataUrl(null)
      try {
        const dataUrl = await loadImageAsDataUrl(file)
        setRawDataUrl(dataUrl)
        const img = await loadImage(dataUrl)
        const noBackground = removeBackground(img, bgThreshold)
        setBgRemovedUrl(noBackground)
        const styled = await applySignatureStyle(noBackground, style)
        setStyledUrl(styled)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not process the signature image.')
      } finally {
        setBusy(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bgThreshold, style.color, style.contrast, style.saturation],
  )

  /** Re-process whenever threshold or style changes (but only if we have an image). */
  useEffect(() => {
    if (!rawDataUrl) return
    setBusy(true)
    setError(null)
    loadImage(rawDataUrl)
      .then((img) => {
        const noBackground = removeBackground(img, bgThreshold)
        setBgRemovedUrl(noBackground)
        return applySignatureStyle(noBackground, style)
      })
      .then((styled) => setStyledUrl(styled))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Processing failed.'),
      )
      .finally(() => setBusy(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bgThreshold, style.color, style.contrast, style.saturation])

  /** Re-render typed signature whenever name, style, color, or underline changes. */
  useEffect(() => {
    if (sigMode !== 'type') return
    const strokes = activeStroke ? [...pencilStrokes, activeStroke] : pencilStrokes
    const url = renderTypedSignature({
      name: typedName,
      styleId: selectedStyleId,
      color: style.color,
      underlineMode,
      pencilStrokes: strokes,
    })
    setStyledUrl(url)
  }, [sigMode, typedName, selectedStyleId, style.color, underlineMode, pencilStrokes, activeStroke])

  /* ------------------------------------------------- drag placement logic */

  function pointerFraction(e: { clientX: number; clientY: number }) {
    if (!pageRef.current) return { fx: 0, fy: 0 }
    const rect = pageRef.current.getBoundingClientRect()
    return {
      fx: (e.clientX - rect.left) / rect.width,
      fy: (e.clientY - rect.top) / rect.height,
    }
  }

  function onBoxPointerDown(e: ReactPointerEvent) {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const { fx, fy } = pointerFraction(e)
    dragMode.current = {
      kind: 'move',
      ox: fx - placement.x,
      oy: fy - placement.y,
      px0: placement.x,
      py0: placement.y,
    }
  }

  function onResizePointerDown(corner: 'tl' | 'tr' | 'bl' | 'br', e: ReactPointerEvent) {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const { fx, fy } = pointerFraction(e)
    dragMode.current = {
      kind: 'resize',
      corner,
      ox: fx,
      oy: fy,
      px0: placement.x,
      py0: placement.y,
      w0: placement.width,
      h0: placement.height,
    }
  }

  function onRotatePointerDown(e: ReactPointerEvent) {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragMode.current = {
      kind: 'rotate',
      cx: placement.x + placement.width / 2,
      cy: placement.y + placement.height / 2,
    }
  }

  function onPagePointerMove(e: ReactPointerEvent) {
    if (!dragMode.current) return
    const { fx, fy } = pointerFraction(e)
    const dm = dragMode.current

    if (dm.kind === 'rotate') {
      const pageEl = pageRef.current
      const aspect = pageEl ? pageEl.clientHeight / Math.max(1, pageEl.clientWidth) : 1
      const dx = fx - dm.cx
      const dy = (fy - dm.cy) * aspect
      const deg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI + 90)
      const norm = ((deg + 180) % 360 + 360) % 360 - 180
      setPlacement((prev) => ({ ...prev, rotation: norm }))
      setPreview(null)
    } else if (dm.kind === 'move') {
      const nx = clamp(fx - dm.ox, 0, 1 - placement.width)
      const ny = clamp(fy - dm.oy, 0, 1 - placement.height)
      setPlacement((prev) => ({ ...prev, x: nx, y: ny }))
    } else {
      const dx = fx - dm.ox
      const dy = fy - dm.oy
      const MIN = 0.05
      let { x, y, width, height } = { x: dm.px0, y: dm.py0, width: dm.w0, height: dm.h0 }

      switch (dm.corner) {
        case 'br':
          width = clamp(dm.w0 + dx, MIN, 1 - x)
          height = clamp(dm.h0 + dy, MIN, 1 - y)
          break
        case 'bl':
          width = clamp(dm.w0 - dx, MIN, 1 - dm.px0 + dm.w0)
          x = clamp(dm.px0 + dx, 0, dm.px0 + dm.w0 - MIN)
          height = clamp(dm.h0 + dy, MIN, 1 - y)
          break
        case 'tr':
          width = clamp(dm.w0 + dx, MIN, 1 - x)
          height = clamp(dm.h0 - dy, MIN, 1 - dm.py0 + dm.h0)
          y = clamp(dm.py0 + dy, 0, dm.py0 + dm.h0 - MIN)
          break
        case 'tl':
          width = clamp(dm.w0 - dx, MIN, 1 - dm.px0 + dm.w0)
          x = clamp(dm.px0 + dx, 0, dm.px0 + dm.w0 - MIN)
          height = clamp(dm.h0 - dy, MIN, 1 - dm.py0 + dm.h0)
          y = clamp(dm.py0 + dy, 0, dm.py0 + dm.h0 - MIN)
          break
      }

      setPlacement((prev) => ({ ...prev, x, y, width, height }))
    }
  }

  function onPagePointerUp() {
    dragMode.current = null
  }

  /* ---------------------------------------------------- apply signature */

  async function apply() {
    if (!pdfFile || !styledUrl) return
    setApplyBusy(true)
    setError(null)
    try {
      const full: SignaturePlacement = { page: pageIndex, ...placement }
      const blob = await signPdf(pdfFile, styledUrl, full, style.opacity)
      setPreview({
        blob,
        name: `${pdfBaseName(pdfFile.name)}-signed.pdf`,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign the PDF.')
    } finally {
      setApplyBusy(false)
    }
  }

  /* ---------------------------------------------------------------- JSX */

  const canApply = !!pdfFile && !!styledUrl && !applyBusy

  return (
    <div className="space-y-6">
      {/* -------- Step 1: Drop PDF -------- */}
      {!pdfFile ? (
        <FileDrop
          onFiles={(incoming) => {
            const pdf = incoming.find((f) => /\.pdf$/i.test(f.name))
            if (pdf) {
              setPdfFile(pdf)
              setPreview(null)
              setError(null)
            }
          }}
          accept=".pdf,application/pdf"
          multiple={false}
          label="Drop the PDF to sign"
          hint="Choose the document you want to stamp a signature onto."
        />
      ) : (
        <section className="border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div className="flex min-w-0 items-center gap-3">
              <FilePreview name={pdfFile.name} blob={pdfFile} />
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-ink">{pdfFile.name}</p>
                <p className="font-mono text-xs text-faint">{formatSize(pdfFile.size)}</p>
                {pageCount !== null && (
                  <p className="text-xs text-muted">{pageCount} page{pageCount !== 1 ? 's' : ''}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setPdfFile(null)
                setPageCount(null)
                setPageIndex(0)
                setThumbUrl(null)
                setPreview(null)
              }}
              className="border border-line bg-sunk px-2.5 py-1 text-xs text-muted hover:border-edge hover:text-ink cursor-pointer"
            >
              Choose another
            </button>
          </div>

          {/* Page selector */}
          {pageCount !== null && pageCount > 1 && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <span className="text-xs text-muted">Page to sign:</span>
              {Array.from({ length: Math.min(pageCount, 20) }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => { setPageIndex(i); setPreview(null) }}
                  className={`min-w-[2rem] border px-2 py-0.5 text-xs cursor-pointer ${
                    pageIndex === i
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-line bg-sunk text-muted hover:border-edge hover:text-ink'
                  }`}
                >
                  {i + 1}
                </button>
              ))}
              {pageCount > 20 && (
                <label className="flex items-center gap-2 text-xs text-muted">
                  or type:
                  <input
                    type="number"
                    min={1}
                    max={pageCount}
                    value={pageIndex + 1}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (v >= 1 && v <= pageCount) setPageIndex(v - 1)
                    }}
                    className={`w-16 ${field}`}
                  />
                </label>
              )}
            </div>
          )}
        </section>
      )}

      {/* -------- Step 2: Signature / Stamp source -------- */}
      {pdfFile && (
        <section className="border border-line bg-surface p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <h2 className="text-xs font-semibold text-ink">Create or upload signature</h2>
            <div className="flex border border-line bg-sunk p-0.5 text-xs">
              {(
                [
                  { id: 'type', label: 'Type signature' },
                  { id: 'upload', label: 'Upload image' },
                  { id: 'stamp', label: 'Upload stamp' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setSigMode(tab.id)
                    setPreview(null)
                    if (tab.id !== 'type' && !rawDataUrl) {
                      setStyledUrl(null)
                    }
                  }}
                  className={`px-3 py-1 font-medium cursor-pointer transition-colors ${
                    sigMode === tab.id
                      ? 'bg-accent text-accent-ink'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {sigMode === 'type' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-4">
                <label className="flex-1 min-w-[200px] text-xs text-muted">
                  Your full name
                  <input
                    type="text"
                    value={typedName}
                    onChange={(e) => {
                      setTypedName(e.target.value)
                      setPreview(null)
                    }}
                    placeholder="Type your name"
                    className={`mt-1 w-full ${field}`}
                  />
                </label>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted">Ink colour</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={style.color}
                      onChange={(e) => {
                        setStyle((prev) => ({ ...prev, color: e.target.value }))
                        setPreview(null)
                      }}
                      className="h-7 w-9 cursor-pointer border border-line bg-sunk p-0.5"
                    />
                    {['#000000', '#000080', '#1d4ed8', '#991b1b', '#065f46'].map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setStyle((prev) => ({ ...prev, color: c }))
                          setPreview(null)
                        }}
                        style={{ backgroundColor: c }}
                        className={`h-5 w-5 border cursor-pointer ${
                          style.color === c ? 'border-accent ring-1 ring-accent' : 'border-line'
                        }`}
                        title={c}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* 22 Pre-made signature styles grid */}
              <div>
                <span className="mb-2 block text-xs text-muted">
                  Choose a style ({SIGNATURE_STYLES.length} styles)
                </span>
                <div className="grid max-h-60 grid-cols-2 gap-2 overflow-y-auto border border-line bg-sunk p-2 sm:grid-cols-3 md:grid-cols-4">
                  {SIGNATURE_STYLES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setSelectedStyleId(s.id)
                        setPreview(null)
                      }}
                      className={`flex flex-col items-center justify-center border p-2.5 text-center cursor-pointer transition-colors ${
                        selectedStyleId === s.id
                          ? 'border-accent bg-accent/10 ring-1 ring-accent'
                          : 'border-line bg-surface hover:border-edge'
                      }`}
                    >
                      <span
                        className="truncate max-w-full text-base leading-tight"
                        style={{
                          fontFamily: s.fontFamily,
                          fontStyle: s.fontStyle,
                          fontWeight: s.fontWeight,
                          color: style.color,
                        }}
                      >
                        {(typedName.trim() || 'Your Name').split(/(\s+)/).map((part, wi) =>
                          /^\s+$/.test(part) || !s.letterScales?.length ? (
                            <span key={wi}>{part}</span>
                          ) : (
                            <span key={wi}>
                              {part.split('').map((ch, ci) => (
                                <span
                                  key={ci}
                                  style={{
                                    fontSize: `${Math.round(s.letterScales![ci % s.letterScales!.length]! * 100)}%`,
                                  }}
                                >
                                  {ch}
                                </span>
                              ))}
                            </span>
                          ),
                        )}
                      </span>
                      <span className="mt-1 text-[10px] text-faint">{s.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Underline / Sketch line under signature */}
              <div className="space-y-2 border-t border-line pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink">
                    Line under signature
                  </span>
                  <div className="flex gap-1.5 text-xs">
                    {(
                      [
                        { id: 'none', label: 'None' },
                        { id: 'straight', label: 'Straight line' },
                        { id: 'pencil', label: 'Pencil sketch' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setUnderlineMode(opt.id)
                          setPreview(null)
                        }}
                        className={`border px-2.5 py-1 cursor-pointer ${
                          underlineMode === opt.id
                            ? 'border-accent bg-accent text-accent-ink'
                            : 'border-line bg-sunk text-muted hover:text-ink'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                    {underlineMode === 'pencil' && pencilStrokes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPencilStrokes([])
                          setPreview(null)
                        }}
                        className="border border-line bg-sunk px-2 py-1 text-muted hover:text-ink cursor-pointer"
                      >
                        Clear sketch
                      </button>
                    )}
                  </div>
                </div>

                {underlineMode === 'pencil' && (
                  <div className="space-y-1">
                    <p className="text-[11px] text-muted">
                      Sketch a line below your signature in the pad:
                    </p>
                    <div
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId)
                        const rect = e.currentTarget.getBoundingClientRect()
                        const x = clamp((e.clientX - rect.left) / rect.width, 0, 1)
                        const y = clamp((e.clientY - rect.top) / rect.height, 0, 1)
                        setActiveStroke([{ x, y }])
                      }}
                      onPointerMove={(e) => {
                        if (!activeStroke) return
                        const rect = e.currentTarget.getBoundingClientRect()
                        const x = clamp((e.clientX - rect.left) / rect.width, 0, 1)
                        const y = clamp((e.clientY - rect.top) / rect.height, 0, 1)
                        setActiveStroke((prev) => (prev ? [...prev, { x, y }] : null))
                      }}
                      onPointerUp={() => {
                        if (activeStroke && activeStroke.length > 1) {
                          setPencilStrokes((prev) => [...prev, activeStroke])
                          setPreview(null)
                        }
                        setActiveStroke(null)
                      }}
                      className="relative h-28 w-full max-w-md border border-line bg-white cursor-crosshair touch-none select-none"
                    >
                      {styledUrl && (
                        <img
                          src={styledUrl}
                          alt="Signature sketch pad"
                          className="h-full w-full object-contain pointer-events-none"
                          draggable={false}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <p className="text-xs text-muted">
                {sigMode === 'stamp'
                  ? 'Upload a company or official stamp image (PNG, JPG, WebP). White background is removed automatically.'
                  : 'Drop a photo of your signature (JPG, PNG, WebP). The white background is removed automatically — you can fine-tune the threshold below.'}
              </p>

              {!sigFile ? (
                <FileDrop
                  onFiles={(incoming) => {
                    const img = incoming.find((f) => /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i.test(f.name))
                    if (img) {
                      setSigFile(img)
                      setPreview(null)
                      void processSignature(img)
                    }
                  }}
                  accept="image/*"
                  multiple={false}
                  label={sigMode === 'stamp' ? 'Drop the stamp image' : 'Drop the signature image'}
                  hint={sigMode === 'stamp' ? 'An official or company stamp.' : 'A photo of your handwritten signature.'}
                />
              ) : (
                <div className="flex flex-wrap items-start gap-6">
                  {/* Processed signature preview */}
                  <div className="flex flex-col gap-2">
                    <span className="text-xs text-muted">
                      {sigMode === 'stamp' ? 'Processed stamp' : 'Processed signature'}
                    </span>
                    <div
                      className="border border-line bg-[length:12px_12px]"
                      style={{
                        background:
                          'repeating-conic-gradient(#aaa 0% 25%, transparent 0% 50%) 0 0 / 12px 12px',
                      }}
                    >
                      {styledUrl ? (
                        <img
                          src={styledUrl}
                          alt="Processed signature"
                          className="block max-h-32 max-w-xs object-contain"
                          style={{ background: 'transparent' }}
                        />
                      ) : (
                        <div className="flex h-20 w-48 items-center justify-center text-xs text-muted">
                          {busy ? 'Processing…' : 'No preview'}
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSigFile(null)
                      setRawDataUrl(null)
                      setBgRemovedUrl(null)
                      setStyledUrl(null)
                      setPreview(null)
                    }}
                    className="self-end border border-line bg-sunk px-2.5 py-1 text-xs text-muted hover:border-edge hover:text-ink cursor-pointer"
                  >
                    {sigMode === 'stamp' ? 'Choose another stamp' : 'Choose another image'}
                  </button>
                </div>
              )}
            </>
          )}

          {/* Background removal threshold */}
          <div className="flex flex-wrap gap-6 pt-1">
            <label className="flex flex-col gap-1 text-xs text-muted">
              Background removal
              <span className="text-[10px] text-faint">
                Higher = remove more (inc. light ink). Lower = keep more background.
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={100}
                  max={254}
                  step={1}
                  value={bgThreshold}
                  onChange={(e) => {
                    setBgThreshold(Number(e.target.value))
                    setPreview(null)
                  }}
                  className="w-36"
                />
                <span className="font-mono text-xs text-ink">{bgThreshold}</span>
              </div>
            </label>
          </div>
        </section>
      )}

      {/* -------- Step 3: Style controls -------- */}
      {pdfFile && sigFile && (
        <section className="border border-line bg-surface p-4 space-y-4">
          <h2 className="text-xs font-semibold text-ink">Signature style</h2>

          <div className="flex flex-wrap items-end gap-6">
            {/* Colour */}
            <label className="flex flex-col gap-1 text-xs text-muted">
              Ink colour
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={style.color}
                  onChange={(e) => {
                    setStyle((prev) => ({ ...prev, color: e.target.value }))
                    setPreview(null)
                  }}
                  className="h-8 w-10 cursor-pointer border border-line bg-sunk p-0.5"
                />
                <input
                  type="text"
                  value={style.color}
                  onChange={(e) => {
                    if (/^#[0-9a-fA-F]{0,6}$/.test(e.target.value)) {
                      setStyle((prev) => ({ ...prev, color: e.target.value }))
                      setPreview(null)
                    }
                  }}
                  className={`w-20 ${field}`}
                  maxLength={7}
                />
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                {['#000080', '#000000', '#1a3a6b', '#8b0000', '#006400'].map((c) => (
                  <button
                    key={c}
                    type="button"
                    title={c}
                    onClick={() => { setStyle((prev) => ({ ...prev, color: c })); setPreview(null) }}
                    style={{ background: c }}
                    className="h-5 w-5 border border-line cursor-pointer hover:scale-110 transition-transform"
                  />
                ))}
              </div>
            </label>

            {/* Contrast */}
            <label className="flex flex-col gap-1 text-xs text-muted">
              Contrast ×{style.contrast.toFixed(1)}
              <input
                type="range"
                min={0.5}
                max={3.0}
                step={0.1}
                value={style.contrast}
                onChange={(e) => {
                  setStyle((prev) => ({ ...prev, contrast: Number(e.target.value) }))
                  setPreview(null)
                }}
                className="mt-1 w-32"
              />
            </label>

            {/* Saturation */}
            <label className="flex flex-col gap-1 text-xs text-muted">
              Saturation ×{style.saturation.toFixed(1)}
              <input
                type="range"
                min={0}
                max={2.0}
                step={0.1}
                value={style.saturation}
                onChange={(e) => {
                  setStyle((prev) => ({ ...prev, saturation: Number(e.target.value) }))
                  setPreview(null)
                }}
                className="mt-1 w-32"
              />
            </label>

            {/* Opacity */}
            <label className="flex flex-col gap-1 text-xs text-muted">
              Opacity {Math.round(style.opacity * 100)}%
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={Math.round(style.opacity * 100)}
                onChange={(e) => {
                  setStyle((prev) => ({ ...prev, opacity: Number(e.target.value) / 100 }))
                  setPreview(null)
                }}
                className="mt-1 w-32"
              />
            </label>
          </div>
        </section>
      )}

      {/* -------- Step 4: Placement on page -------- */}
      {pdfFile && styledUrl && thumbUrl && (
        <section className="border border-line bg-surface p-4 space-y-3">
          <h2 className="text-xs font-semibold text-ink">
            Placement — page {pageIndex + 1}
          </h2>
          <p className="text-xs text-muted">
            Drag the signature to position it. Drag the corner handles to resize.
          </p>

          {/* Page thumbnail with draggable signature overlay */}
          <div
            ref={pageRef}
            className="relative mx-auto select-none border border-line bg-white shadow-sm cursor-crosshair"
            style={{ width: thumbSize.w, height: thumbSize.h, maxWidth: '100%' }}
            onPointerMove={onPagePointerMove}
            onPointerUp={onPagePointerUp}
            onPointerLeave={onPagePointerUp}
          >
            {/* Page thumbnail */}
            <img
              src={thumbUrl}
              alt={`Page ${pageIndex + 1}`}
              className="block h-full w-full object-contain"
              draggable={false}
            />

            {/* Signature overlay box */}
            <div
              className="absolute border-2 border-accent/70 bg-transparent cursor-move"
              style={{
                left: `${placement.x * 100}%`,
                top: `${placement.y * 100}%`,
                width: `${placement.width * 100}%`,
                height: `${placement.height * 100}%`,
                transform: `rotate(${placement.rotation ?? 0}deg)`,
                transformOrigin: 'center center',
              }}
              onPointerDown={onBoxPointerDown}
            >
              {/* Signature image inside box */}
              <img
                src={styledUrl}
                alt="Signature"
                className="block h-full w-full object-contain"
                style={{ opacity: style.opacity, pointerEvents: 'none' }}
                draggable={false}
              />

              {/* Rotate handle above top-center of box */}
              <div
                title="Drag to rotate"
                onPointerDown={onRotatePointerDown}
                className="absolute left-1/2 -top-7 flex -translate-x-1/2 flex-col items-center cursor-grab active:cursor-grabbing"
              >
                <div className="flex h-4 w-4 items-center justify-center rounded-full border-2 border-accent bg-white text-[9px] font-bold text-accent shadow-sm">
                  &#8635;
                </div>
                <div className="h-3 w-0.5 bg-accent/70" />
              </div>

              {/* Resize handles */}
              {(['tl', 'tr', 'bl', 'br'] as const).map((corner) => (
                <div
                  key={corner}
                  className="absolute h-3 w-3 border-2 border-accent bg-white"
                  style={{
                    top: corner.startsWith('t') ? -6 : undefined,
                    bottom: corner.startsWith('b') ? -6 : undefined,
                    left: corner.endsWith('l') ? -6 : undefined,
                    right: corner.endsWith('r') ? -6 : undefined,
                    cursor:
                      corner === 'tl' || corner === 'br'
                        ? 'nwse-resize'
                        : 'nesw-resize',
                  }}
                  onPointerDown={(e) => onResizePointerDown(corner, e)}
                />
              ))}
            </div>
          </div>

          {/* Numeric fine-tune controls */}
          <div className="flex flex-wrap gap-4 pt-2">
            {(['x', 'y', 'width', 'height'] as const).map((key) => (
              <label key={key} className="flex flex-col gap-0.5 text-xs text-muted">
                {key === 'x' ? 'Left' : key === 'y' ? 'Top' : key === 'width' ? 'Width' : 'Height'} %
                <input
                  type="number"
                  min={0}
                  max={key === 'x' ? 95 : key === 'y' ? 95 : 100}
                  step={1}
                  value={Math.round(placement[key] * 100)}
                  onChange={(e) => {
                    const val = clamp(Number(e.target.value) / 100, 0, 1)
                    setPlacement((prev) => ({ ...prev, [key]: val }))
                    setPreview(null)
                  }}
                  className={`w-16 ${field}`}
                />
              </label>
            ))}
            <label className="flex flex-col gap-0.5 text-xs text-muted">
              Rotate ({placement.rotation ?? 0}&deg;)
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  value={placement.rotation ?? 0}
                  onChange={(e) => {
                    setPlacement((prev) => ({ ...prev, rotation: Number(e.target.value) }))
                    setPreview(null)
                  }}
                  className="w-28 accent-accent"
                />
                {(placement.rotation ?? 0) !== 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlacement((prev) => ({ ...prev, rotation: 0 }))
                      setPreview(null)
                    }}
                    className="border border-line bg-sunk px-1.5 py-0.5 text-[11px] text-muted hover:text-ink cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
            </label>
          </div>

          <button
            type="button"
            onClick={() => void apply()}
            disabled={!canApply}
            className="mt-2 bg-accent px-4 py-2 text-xs font-medium text-accent-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
          >
            {applyBusy ? 'Signing…' : 'Apply signature'}
          </button>
        </section>
      )}

      {/* Show apply button even if thumb rendering failed */}
      {pdfFile && styledUrl && !thumbUrl && (
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => void apply()}
            disabled={!canApply}
            className="bg-accent px-4 py-2 text-xs font-medium text-accent-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
          >
            {applyBusy ? 'Signing…' : 'Apply signature (default placement)'}
          </button>
        </div>
      )}

      {/* -------- Error -------- */}
      {error && (
        <p className="border border-bad/30 bg-bad-soft px-4 py-3 text-xs text-bad">
          {error}
        </p>
      )}

      {/* -------- Preview & download -------- */}
      {preview && (
        <>
          {showPreview && (
            <section className="border border-line bg-surface">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
                <div>
                  <h2 className="text-xs font-medium text-ink">{preview.name}</h2>
                  <p className="font-mono text-xs text-faint">{formatSize(preview.blob.size)}</p>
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
                <PdfPreview blob={preview.blob} title={preview.name} />
              </div>
            </section>
          )}

          <DownloadBar>
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className="border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-hover cursor-pointer"
            >
              {showPreview ? 'Hide preview' : 'Preview'}
            </button>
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
