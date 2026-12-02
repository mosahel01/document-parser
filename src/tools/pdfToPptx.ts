import { zipSync, strToU8 } from 'fflate'
import { pdfjs } from '../lib/pdfjs'
import { pdfBaseName } from './pdf'

export type PptxMode = 'text' | 'images'

export type SlidePreview = {
  page: number
  imageUrl?: string
  lines?: string[]
}

export type PdfToPptxOptions = {
  mode?: PptxMode
  /** DPI for 'images' mode (default 150). */
  dpi?: number
  onPage?: (page: number, total: number) => void
}

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * Convert a PDF into a PowerPoint (.pptx) presentation in the browser.
 *
 * - `text` mode: extracts text lines from each PDF page into editable PowerPoint text boxes.
 * - `images` mode: renders each PDF page as a high-DPI JPEG and embeds it full-bleed on a slide,
 *   preserving exact visual layout, charts, and formatting.
 */
export async function pdfToPptx(
  file: File,
  options: PdfToPptxOptions = {},
): Promise<{ blob: Blob; name: string; slideCount: number; slides: SlidePreview[] }> {
  const mode = options.mode ?? 'text'
  const dpi = options.dpi ?? 150

  const bytes = new Uint8Array(await file.arrayBuffer())
  const doc = await pdfjs.getDocument({ data: bytes }).promise

  try {
    const total = doc.numPages
    const files: Record<string, Uint8Array> = {}

    const slideRels: string[] = []
    const slideIds: string[] = []
    const slideOverrides: string[] = []
    const slides: SlidePreview[] = []

    // Standard 16:9 widescreen slide in EMUs (914400 EMU = 1 inch)
    const slideW = 12192000 // 13.333 in
    const slideH = 6858000  // 7.5 in

    for (let i = 1; i <= total; i++) {
      options.onPage?.(i, total)
      const page = await doc.getPage(i)

      slideRels.push(
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i}.xml"/>`,
      )
      slideIds.push(`<p:sldId id="${255 + i}" r:id="rId${i + 1}"/>`)
      slideOverrides.push(
        `<Override PartName="/ppt/slides/slide${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
      )

      if (mode === 'images') {
        const baseVp = page.getViewport({ scale: 1 })
        const scale = dpi / 72
        const vp = page.getViewport({ scale })

        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(vp.width))
        canvas.height = Math.max(1, Math.round(vp.height))
        const ctx = canvas.getContext('2d')!
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)

        await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise

        const jpgBytes = await new Promise<Uint8Array>((resolve, reject) => {
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(new Error(`Failed to render slide ${i}.`))
                return
              }
              blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject)
            },
            'image/jpeg',
            0.88,
          )
        })

        files[`ppt/media/slide${i}.jpg`] = jpgBytes
        slides.push({
          page: i,
          imageUrl: URL.createObjectURL(new Blob([jpgBytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })),
        })
        files[`ppt/slides/_rels/slide${i}.xml.rels`] = strToU8(
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/slide${i}.jpg"/>
</Relationships>`,
        )

        // Fit image centered inside 16:9 slide
        const pageAspect = baseVp.width / Math.max(1, baseVp.height)
        const slideAspect = slideW / slideH
        let imgW = slideW
        let imgH = slideH
        let offX = 0
        let offY = 0
        if (pageAspect > slideAspect) {
          imgH = Math.round(slideW / pageAspect)
          offY = Math.round((slideH - imgH) / 2)
        } else {
          imgW = Math.round(slideH * pageAspect)
          offX = Math.round((slideW - imgW) / 2)
        }

        files[`ppt/slides/slide${i}.xml`] = strToU8(
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:pic>
        <p:nvPicPr><p:cNvPr id="2" name="Slide ${i}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
        <p:spPr><a:xfrm><a:off x="${offX}" y="${offY}"/><a:ext cx="${imgW}" cy="${imgH}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      </p:pic>
    </p:spTree>
  </p:cSld>
</p:sld>`,
        )
      } else {
        const content = await page.getTextContent()
        const lines: string[] = []
        let currentLine = ''
        let lastY: number | null = null

        for (const item of content.items as Array<{ str?: string; transform?: number[] }>) {
          if (!item.str) continue
          const y = item.transform ? Math.round(item.transform[5]!) : null
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
            if (currentLine.trim()) lines.push(currentLine.trim())
            currentLine = item.str
          } else {
            currentLine +=
              (currentLine && !currentLine.endsWith(' ') && !item.str.startsWith(' ') ? ' ' : '') +
              item.str
          }
          if (y !== null) lastY = y
        }
        if (currentLine.trim()) lines.push(currentLine.trim())

        const slideLines = lines.length > 0 ? lines : ['(Empty page)']
        slides.push({ page: i, lines: slideLines })

        const paragraphs = slideLines
          .map(
            (line) =>
              `<a:p><a:r><a:rPr lang="en-US" sz="1400"/><a:t>${xmlEscape(line)}</a:t></a:r></a:p>`,
          )
          .join('')

        files[`ppt/slides/slide${i}.xml`] = strToU8(
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Content"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="${slideW - 914400}" cy="${slideH - 914400}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        <p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${paragraphs}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`,
        )
      }
    }

    const mediaContentType =
      mode === 'images' ? '<Default Extension="jpg" ContentType="image/jpeg"/>' : ''

    files['[Content_Types].xml'] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${mediaContentType}
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  ${slideOverrides.join('')}
</Types>`,
    )

    files['_rels/.rels'] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`,
    )

    files['ppt/_rels/presentation.xml.rels'] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${slideRels.join('')}
</Relationships>`,
    )

    files['ppt/presentation.xml'] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>${slideIds.join('')}</p:sldIdLst>
  <p:sldSz cx="${slideW}" cy="${slideH}"/>
  <p:notesSz cx="${slideH}" cy="${slideW}"/>
</p:presentation>`,
    )

    const zipped = zipSync(files)
    const blob = new Blob([zipped as Uint8Array<ArrayBuffer>], {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    })

    return {
      blob,
      name: `${pdfBaseName(file.name)}.pptx`,
      slideCount: total,
      slides,
    }
  } finally {
    await doc.cleanup()
  }
}
