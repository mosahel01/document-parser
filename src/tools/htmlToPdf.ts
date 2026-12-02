import type { DocxBlock } from './docx'
import { blocksToPdf } from './docxToPdf'
import { readTextFile } from './replace'

/**
 * HTML to PDF is text-faithful, like Word to PDF. The browser has a layout
 * engine but no way to export its layout, so this keeps the words and their
 * structure (headings, paragraphs, lists) and leaves CSS, images, tables, and
 * columns to the browser's own "Print → Save as PDF" path.
 */

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'dd',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'header',
  'hgroup',
  'hr',
  'main',
  'menu',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'tfoot',
  'thead',
  'tr',
  'ul',
])

/** Blocks whose contents are code or metadata, not document prose. */
const SKIP_TAGS = new Set(['head', 'noscript', 'script', 'style', 'svg', 'template'])

const HEADING = /^h([1-6])$/

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  hellip: '...',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  bull: '-',
  middot: '-',
  copy: '(c)',
  reg: '(R)',
  trade: '(TM)',
  euro: 'EUR ',
  pound: 'GBP ',
  yen: 'JPY ',
  cent: 'c',
  deg: ' deg',
  times: 'x',
  divide: '/',
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[body.toLowerCase()] ?? whole
  })
}

function cleanText(value: string, preserveWhitespace: boolean): string {
  if (preserveWhitespace) {
    return value
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/, ''))
      .join('\n')
      .replace(/^\n+|\n+$/g, '')
  }

  return value.replace(/\s+/g, ' ').trim()
}

/**
 * Read the readable blocks out of an HTML document. A small tolerant scanner is
 * enough here: block tags end a paragraph, heading tags carry their level, list
 * items stay marked, and everything inside `<script>` or `<style>` is ignored.
 */
export function htmlBlocks(html: string): DocxBlock[] {
  const blocks: DocxBlock[] = []
  let text = ''
  let level = 0
  let list = false
  let preformatted = false
  let skipTag: string | null = null

  function flush() {
    const clean = cleanText(text, preformatted)
    if (clean !== '') blocks.push({ text: clean, level, list })
    text = ''
  }

  const tokens = /<!--[\s\S]*?-->|<![^>]*>|<\/?([a-zA-Z][\w:-]*)(?:\s[^>]*)?>|([^<]+)/g

  for (const match of html.matchAll(tokens)) {
    if (match[1] === undefined) {
      if (!skipTag && match[2] !== undefined) text += decodeEntities(match[2])
      continue
    }

    const tag = match[1].toLowerCase()
    const closing = match[0].startsWith('</')

    if (skipTag) {
      if (closing && tag === skipTag) skipTag = null
      continue
    }

    if (!closing && SKIP_TAGS.has(tag)) {
      skipTag = tag
      continue
    }

    if (closing) {
      if (BLOCK_TAGS.has(tag) || HEADING.test(tag) || tag === 'li') flush()
      if (HEADING.test(tag)) level = 0
      if (tag === 'li') list = false
      if (tag === 'pre') preformatted = false
      continue
    }

    if (tag === 'br') {
      text += '\n'
      continue
    }

    const heading = HEADING.exec(tag)
    if (heading) {
      flush()
      level = Number(heading[1])
      continue
    }

    if (tag === 'li') {
      flush()
      list = true
      continue
    }

    if (tag === 'pre') {
      flush()
      preformatted = true
      continue
    }

    if (BLOCK_TAGS.has(tag)) flush()

    // Table cells stay on one line with a visible separator.
    if (tag === 'td' || tag === 'th') {
      if (text.trim() !== '') text += ' | '
    }
  }

  flush()
  return blocks
}

/** Make a printable PDF from the words and structure of an HTML file. */
export async function htmlToPdf(file: File): Promise<Blob> {
  const html = await readTextFile(file)
  const blocks = htmlBlocks(html)

  if (blocks.length === 0) {
    throw new Error(
      `"${file.name}" has no readable text. It may be a script, a page frame, or an empty document.`,
    )
  }

  return blocksToPdf(blocks)
}

export function htmlPdfName(fileName: string): string {
  const stem = fileName.replace(/\.[^.]+$/, '') || 'document'
  return `${stem}.pdf`
}
