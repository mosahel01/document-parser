/**
 * PDF Signing tool.
 *
 * Loads a signature image, removes its background (white/near-white pixels
 * become transparent), applies colour, contrast, and saturation adjustments
 * chosen by the visitor, then stamps it onto one page of a PDF at the x/y
 * position and size they dragged.
 *
 * Everything runs in the browser with pdf-lib + a canvas.
 */

import { RotationTypes, degrees, type PDFPage } from 'pdf-lib'
import { openPdf, savePdf } from './pdf'

/* ------------------------------------------------------------------ types */

export type SignaturePlacement = {
  /** 0-based page index */
  page: number
  /** Left edge of the signature box as a fraction of the visible page width (0–1). */
  x: number
  /** Top edge of the signature box as a fraction of the visible page height (0–1). */
  y: number
  /** Width of the signature box as a fraction of the visible page width (0–1). */
  width: number
  /** Height of the signature box as a fraction of the visible page height (0–1). */
  height: number
  /** Optional clockwise rotation in degrees (-180 to 180). */
  rotation?: number
}

export type SignatureStyle = {
  /**
   * Signature ink colour as #rrggbb.  The hue / saturation of non-transparent
   * pixels is replaced with this colour while keeping their luminance, so a
   * dark ink stroke stays dark and a lighter stroke stays lighter.
   */
  color: string
  /** Extra contrast multiplier applied before colour replacement (1 = none). */
  contrast: number
  /** Saturation multiplier (0 = greyscale, 1 = original, >1 = vivid). */
  saturation: number
  /** Overall opacity of the stamped signature (0–1). */
  opacity: number
}

/* ------------------------------------------------------- background removal */

/**
 * Remove near-white/near-transparent background from a signature image.
 *
 * Strategy:
 *  1. Draw the image onto an off-screen canvas.
 *  2. For every pixel, compute "lightness" = how close it is to white.
 *  3. Pixels above the threshold (nearly white) become fully transparent.
 *  4. A thin gradient band is kept between the two zones so the edge is not
 *     jagged.
 *
 * @param imgEl        The source <img> element (must already be loaded).
 * @param threshold    0–255. Pixels with perceived lightness above this are
 *                     erased. Default 220 (removes white/light grey backgrounds
 *                     while keeping most ink).
 * @returns A data URL (PNG) with the background removed.
 */
export function removeBackground(
  imgEl: HTMLImageElement,
  threshold = 220,
): string {
  const w = imgEl.naturalWidth
  const h = imgEl.naturalHeight

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(imgEl, 0, 0)

  const data = ctx.getImageData(0, 0, w, h)
  const px = data.data

  for (let i = 0; i < px.length; i += 4) {
    const r = px[i]!
    const g = px[i + 1]!
    const b = px[i + 2]!

    // Perceived lightness (0–255)
    const lightness = 0.299 * r + 0.587 * g + 0.114 * b

    // Soft-erase: fade out pixels inside a band just below the threshold.
    const band = 30
    if (lightness >= threshold - band) {
      const alpha =
        lightness <= threshold - band
          ? 255
          : lightness >= threshold
            ? 0
            : Math.round(((threshold - lightness) / band) * 255)
      px[i + 3] = Math.min(px[i + 3]!, Math.max(0, alpha))
    }
  }

  ctx.putImageData(data, 0, 0)
  return canvas.toDataURL('image/png')
}

/* ------------------------------------------------ colour / tone adjustments */

/**
 * Apply colour, contrast, and saturation to a signature image (already
 * background-removed) and return a data-URL for the adjusted PNG.
 */
export function applySignatureStyle(
  dataUrl: string,
  style: SignatureStyle,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')!

      // Parse target colour (normalised 0–1)
      const tr = parseInt(style.color.slice(1, 3), 16) / 255
      const tg = parseInt(style.color.slice(3, 5), 16) / 255
      const tb = parseInt(style.color.slice(5, 7), 16) / 255

      ctx.drawImage(img, 0, 0)
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const px = imageData.data

      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3]! === 0) continue // skip fully transparent

        let r = px[i]! / 255
        let g = px[i + 1]! / 255
        let b = px[i + 2]! / 255

        // --- Contrast (pivot at 0.5) ---
        const c = style.contrast
        r = Math.min(1, Math.max(0, (r - 0.5) * c + 0.5))
        g = Math.min(1, Math.max(0, (g - 0.5) * c + 0.5))
        b = Math.min(1, Math.max(0, (b - 0.5) * c + 0.5))

        // --- Saturation ---
        const lum = 0.299 * r + 0.587 * g + 0.114 * b
        const s = style.saturation
        r = Math.min(1, Math.max(0, lum + (r - lum) * s))
        g = Math.min(1, Math.max(0, lum + (g - lum) * s))
        b = Math.min(1, Math.max(0, lum + (b - lum) * s))

        // --- Colour tinting ---
        // Replace hue/sat with the target colour but keep the pixel's
        // luminance so dark ink stays dark and light strokes stay lighter.
        const pixLum = 0.299 * r + 0.587 * g + 0.114 * b
        const tLum = 0.299 * tr + 0.587 * tg + 0.114 * tb
        const scale = tLum > 0.001 ? pixLum / tLum : pixLum

        px[i] = Math.round(Math.min(1, tr * scale) * 255)
        px[i + 1] = Math.round(Math.min(1, tg * scale) * 255)
        px[i + 2] = Math.round(Math.min(1, tb * scale) * 255)
      }

      ctx.putImageData(imageData, 0, 0)
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = () =>
      reject(new Error('Could not load the signature image for processing.'))
    img.src = dataUrl
  })
}

/* ------------------------------------------------------------ stamp on PDF */

/** Quarter-turn normalised to 0 / 90 / 180 / 270. */
function rotOf(page: PDFPage): number {
  const r = page.getRotation()
  const angle =
    r.type === RotationTypes.Radians ? (r.angle * 180) / Math.PI : r.angle
  return ((Math.round(angle / 90) * 90) % 360 + 360) % 360
}

/**
 * Stamp a signature image onto a single page of a PDF.
 *
 * The placement coordinates are fractions of the visible page so they work
 * correctly regardless of the page's own rotation.
 *
 * @param pdfFile     The PDF to sign.
 * @param sigDataUrl  PNG data URL (transparent background expected).
 * @param placement   Where and how large to draw the signature.
 * @param opacity     Overall opacity for the stamped image (0–1).
 * @returns A new Blob containing the signed PDF.
 */
export async function signPdf(
  pdfFile: File,
  sigDataUrl: string,
  placement: SignaturePlacement,
  opacity: number,
): Promise<Blob> {
  const result = await openPdf(pdfFile, async (pdf) => {
    const pages = pdf.getPages()
    if (placement.page < 0 || placement.page >= pages.length) {
      throw new Error(`Page ${placement.page + 1} does not exist in this PDF.`)
    }

    const page = pages[placement.page]!
    const cropBox = page.getCropBox()
    const rot = rotOf(page)
    const sideways = rot === 90 || rot === 270

    // Visible dimensions (after page rotation)
    const vw = sideways ? cropBox.height : cropBox.width
    const vh = sideways ? cropBox.width : cropBox.height

    // Signature box in points (visible-space coordinates)
    const sigVx = placement.x * vw
    const sigVy = placement.y * vh
    const sigVW = placement.width * vw
    const sigVH = placement.height * vh

    // Convert PNG data URL → Uint8Array
    const base64 = sigDataUrl.split(',')[1]
    if (!base64) throw new Error('Invalid signature image data.')
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)

    const pngImage = await pdf.embedPng(bytes)

    // Map placement from visible-space to page (unrotated PDF) coordinates.
    // pdf-lib measures from the bottom-left of the unrotated crop box.
    let pdfX: number, pdfY: number, pdfW: number, pdfH: number

    switch (rot) {
      case 90:
        pdfX = cropBox.x + sigVy
        pdfY = cropBox.y + cropBox.height - sigVx - sigVW
        pdfW = sigVH
        pdfH = sigVW
        break
      case 180:
        pdfX = cropBox.x + cropBox.width - sigVx - sigVW
        pdfY = cropBox.y + sigVy
        pdfW = sigVW
        pdfH = sigVH
        break
      case 270:
        pdfX = cropBox.x + cropBox.width - sigVy - sigVH
        pdfY = cropBox.y + sigVx
        pdfW = sigVH
        pdfH = sigVW
        break
      default: // 0
        pdfX = cropBox.x + sigVx
        pdfY = cropBox.y + (vh - sigVy - sigVH)
        pdfW = sigVW
        pdfH = sigVH
    }

    const userRot = placement.rotation ?? 0
    const drawRot = -(rot + userRot)

    // Rotate around the center of the placed box so visual CSS rotate() matches PDF output
    const cx = pdfX + pdfW / 2
    const cy = pdfY + pdfH / 2
    const rad = (drawRot * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const rx = cx - (pdfW / 2) * cos + (pdfH / 2) * sin
    const ry = cy - (pdfW / 2) * sin - (pdfH / 2) * cos

    page.drawImage(pngImage, {
      x: rx,
      y: ry,
      width: pdfW,
      height: pdfH,
      opacity,
      rotate: degrees(drawRot),
    })

    return pdf
  })

  return savePdf(result)
}

/* ---------------------------------------------------------------- helpers */

/** Load an image file and return its data URL. */
export function loadImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('Could not read the image file.'))
    reader.readAsDataURL(file)
  })
}

/** Load a data URL into an HTMLImageElement (waits for natural size). */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not decode the image.'))
    img.src = src
  })
}

/** PDF filename without extension. */
export function sigPdfBaseName(name: string): string {
  return name.replace(/\.pdf$/i, '')
}

/* ========================================================================== */
/*  Pre-made / Typed Signature Styles (22 styles)                              */
/* ========================================================================== */

export type SignatureFontStyle = {
  id: string
  label: string
  fontFamily: string
  fontStyle: 'normal' | 'italic'
  fontWeight: string
  /** Extra horizontal slant in radians (0 = none, negative = forward slant). */
  slant?: number
  /** Optional decorative flourish under the name. */
  flourish?: 'none' | 'swoosh' | 'double'
  /** Per-character scale multipliers cycled across each word for natural handwriting. */
  letterScales?: number[]
}

export const SIGNATURE_STYLES: SignatureFontStyle[] = [
  { id: 'caveat', label: 'Caveat', fontFamily: '"Caveat", cursive', fontStyle: 'normal', fontWeight: '600', letterScales: [1.32, 0.94, 1.06, 0.92, 1.1] },
  { id: 'dancing-script', label: 'Dancing Script', fontFamily: '"Dancing Script", cursive', fontStyle: 'normal', fontWeight: '700', letterScales: [1.38, 0.9, 1.04, 0.95, 1.12] },
  { id: 'satisfy', label: 'Satisfy', fontFamily: '"Satisfy", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.35, 0.92, 1.05, 0.94, 1.1] },
  { id: 'great-vibes', label: 'Great Vibes', fontFamily: '"Great Vibes", cursive', fontStyle: 'normal', fontWeight: '400', flourish: 'swoosh', letterScales: [1.45, 0.88, 1.04, 0.95, 1.12] },
  { id: 'pacifico', label: 'Pacifico', fontFamily: '"Pacifico", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.28, 0.95, 1.06, 0.92, 1.08] },
  { id: 'sacramento', label: 'Sacramento', fontFamily: '"Sacramento", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.42, 0.9, 1.05, 0.92, 1.14] },
  { id: 'indie-flower', label: 'Indie Flower', fontFamily: '"Indie Flower", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.3, 0.94, 1.08, 0.92, 1.06] },
  { id: 'shadows-light', label: 'Shadows Light', fontFamily: '"Shadows Into Light", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.36, 0.9, 1.06, 0.94, 1.1] },
  { id: 'kalam', label: 'Kalam', fontFamily: '"Kalam", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.32, 0.94, 1.05, 0.92, 1.08] },
  { id: 'patrick-hand', label: 'Patrick Hand', fontFamily: '"Patrick Hand", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.3, 0.95, 1.04, 0.93, 1.08] },
  { id: 'homemade-apple', label: 'Homemade Apple', fontFamily: '"Homemade Apple", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.38, 0.88, 1.08, 0.92, 1.12] },
  { id: 'yellowtail', label: 'Yellowtail', fontFamily: '"Yellowtail", cursive', fontStyle: 'normal', fontWeight: '400', flourish: 'swoosh', letterScales: [1.36, 0.92, 1.04, 0.94, 1.1] },
  { id: 'alex-brush', label: 'Alex Brush', fontFamily: '"Alex Brush", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.44, 0.88, 1.06, 0.92, 1.14] },
  { id: 'allura', label: 'Allura', fontFamily: '"Allura", cursive', fontStyle: 'normal', fontWeight: '400', flourish: 'swoosh', letterScales: [1.42, 0.9, 1.04, 0.94, 1.12] },
  { id: 'cookie', label: 'Cookie', fontFamily: '"Cookie", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.34, 0.92, 1.06, 0.94, 1.1] },
  { id: 'courgette', label: 'Courgette', fontFamily: '"Courgette", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.32, 0.94, 1.05, 0.92, 1.08] },
  { id: 'kaushan-script', label: 'Kaushan Script', fontFamily: '"Kaushan Script", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.36, 0.92, 1.06, 0.94, 1.12] },
  { id: 'marck-script', label: 'Marck Script', fontFamily: '"Marck Script", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.38, 0.9, 1.05, 0.92, 1.1] },
  { id: 'reenie-beanie', label: 'Reenie Beanie', fontFamily: '"Reenie Beanie", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.4, 0.88, 1.08, 0.92, 1.14] },
  { id: 'zeyada', label: 'Zeyada', fontFamily: '"Zeyada", cursive', fontStyle: 'normal', fontWeight: '400', letterScales: [1.4, 0.9, 1.06, 0.92, 1.12] },
  // 2 non-cursive clean options (~10%)
  { id: 'executive-serif', label: 'Executive Serif', fontFamily: 'Georgia, "Times New Roman", serif', fontStyle: 'italic', fontWeight: '600' },
  { id: 'clean-sans', label: 'Clean Sans', fontFamily: 'Inter, Helvetica, Arial, sans-serif', fontStyle: 'normal', fontWeight: '500' },
]

export type PencilStroke = Array<{ x: number; y: number }>

export type TypedSignatureOptions = {
  name: string
  styleId: string
  color: string
  /** Optional custom font family override. */
  fontFamilyOverride?: string
  /** 'none' | 'straight' | 'pencil' */
  underlineMode?: 'none' | 'straight' | 'pencil'
  /** Normalized [0..1] pencil strokes drawn in the underline pad. */
  pencilStrokes?: PencilStroke[]
}

/**
 * Render a typed signature (plus optional straight or freehand pencil underline)
 * onto a transparent canvas and return a PNG data URL.
 */
export function renderTypedSignature(options: TypedSignatureOptions): string {
  const width = 640
  const height = 220
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!

  ctx.clearRect(0, 0, width, height)

  const style =
    SIGNATURE_STYLES.find((s) => s.id === options.styleId) ?? SIGNATURE_STYLES[0]!
  const family = options.fontFamilyOverride?.trim() || style.fontFamily
  const text = options.name.trim() || 'Your Name'

  let fontSize = 76
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${fontSize}px ${family}`
  while (ctx.measureText(text).width > width - 80 && fontSize > 24) {
    fontSize -= 4
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${fontSize}px ${family}`
  }

  ctx.save()
  ctx.fillStyle = options.color
  ctx.strokeStyle = options.color
  ctx.textBaseline = 'alphabetic'

  const textY = options.underlineMode && options.underlineMode !== 'none' ? height * 0.48 : height * 0.56
  const scales = style.letterScales

  if (scales && scales.length > 0) {
    // Measure total width with per-character scales
    const words = text.split(/(\s+)/)
    const charInfos: Array<{ ch: string; size: number; w: number }> = []
    let totalW = 0
    for (const word of words) {
      if (/^\s+$/.test(word)) {
        ctx.font = `${style.fontStyle} ${style.fontWeight} ${fontSize}px ${family}`
        const w = ctx.measureText(word).width
        charInfos.push({ ch: word, size: fontSize, w })
        totalW += w
      } else {
        for (let ci = 0; ci < word.length; ci++) {
          const mult = scales[ci % scales.length]!
          const sz = Math.round(fontSize * mult)
          ctx.font = `${style.fontStyle} ${style.fontWeight} ${sz}px ${family}`
          const w = ctx.measureText(word[ci]!).width
          charInfos.push({ ch: word[ci]!, size: sz, w })
          totalW += w
        }
      }
    }

    // Shrink if totalW exceeds canvas width
    const fitScale = totalW > width - 60 ? (width - 60) / totalW : 1
    let curX = -(totalW * fitScale) / 2

    ctx.translate(width / 2, textY)
    if (style.slant) {
      ctx.transform(1, 0, style.slant, 1, 0, 0)
    }
    ctx.textAlign = 'left'
    for (const info of charInfos) {
      const sz = Math.max(14, Math.round(info.size * fitScale))
      ctx.font = `${style.fontStyle} ${style.fontWeight} ${sz}px ${family}`
      ctx.fillText(info.ch, curX, 0)
      curX += info.w * fitScale
    }
  } else {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const midY = options.underlineMode && options.underlineMode !== 'none' ? height * 0.42 : height * 0.5
    if (style.slant) {
      ctx.translate(width / 2, midY)
      ctx.transform(1, 0, style.slant, 1, 0, 0)
      ctx.fillText(text, 0, 0)
    } else {
      ctx.fillText(text, width / 2, midY)
    }
  }
  ctx.restore()

  const textWidth = Math.min(width - 60, ctx.measureText(text).width + 32)
  const lineY = textY + fontSize * 0.48

  if (style.flourish === 'swoosh' && (!options.underlineMode || options.underlineMode === 'none')) {
    ctx.strokeStyle = options.color
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(width / 2 - textWidth * 0.45, lineY + 6)
    ctx.quadraticCurveTo(width / 2, lineY - 4, width / 2 + textWidth * 0.5, lineY + 4)
    ctx.stroke()
  } else if (style.flourish === 'double' && (!options.underlineMode || options.underlineMode === 'none')) {
    ctx.strokeStyle = options.color
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.moveTo(width / 2 - textWidth * 0.45, lineY + 2)
    ctx.lineTo(width / 2 + textWidth * 0.45, lineY + 2)
    ctx.moveTo(width / 2 - textWidth * 0.35, lineY + 9)
    ctx.lineTo(width / 2 + textWidth * 0.35, lineY + 9)
    ctx.stroke()
  }

  if (options.underlineMode === 'straight') {
    ctx.strokeStyle = options.color
    ctx.lineWidth = 3.5
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(width / 2 - textWidth * 0.5, lineY + 8)
    ctx.lineTo(width / 2 + textWidth * 0.5, lineY + 8)
    ctx.stroke()
  } else if (options.underlineMode === 'pencil' && options.pencilStrokes?.length) {
    ctx.strokeStyle = options.color
    ctx.lineWidth = 3.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const stroke of options.pencilStrokes) {
      if (stroke.length < 2) continue
      ctx.beginPath()
      ctx.moveTo(stroke[0]!.x * width, stroke[0]!.y * height)
      for (let i = 1; i < stroke.length; i++) {
        ctx.lineTo(stroke[i]!.x * width, stroke[i]!.y * height)
      }
      ctx.stroke()
    }
  }

  return canvas.toDataURL('image/png')
}
