/**
 * Table reconstruction from positioned PDF text.
 *
 * A PDF has no rows or columns, only glyphs at coordinates. This module is pure:
 * it takes the text items returned by pdf.js and rebuilds lines, cells, and
 * columns so the result can be shown before anything is exported.
 */

export type PdfTextItem = {
  text: string
  /** Left edge in PDF points. */
  x: number
  /** Baseline in PDF points, measured from the bottom of the page. */
  y: number
  width: number
  height: number
}

export type PdfRawPage = {
  page: number
  width: number
  height: number
  items: PdfTextItem[]
}

export type PdfPageTable = {
  page: number
  width: number
  height: number
  rows: string[][]
  /** False when the page has no selectable text, which means it may be scanned. */
  hasText: boolean
  itemCount: number
}

export type TableOptions = {
  /** Baselines closer than this share a row. Defaults to half the text height. */
  rowTolerance?: number
  /** Cell starts closer than this share a column. */
  columnTolerance?: number
}

type PositionedCell = {
  x: number
  endX: number
  text: string
  height: number
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle]
}

/**
 * Group items whose baselines are within the tolerance into the same row.
 * Sorting first keeps the tolerance from accidentally joining two distant
 * lines that happen to share a y value in a broken PDF.
 */
export function groupIntoRows(
  items: PdfTextItem[],
  tolerance?: number,
): PdfTextItem[][] {
  const usable = items.filter((item) => cleanText(item.text) !== '')
  if (usable.length === 0) return []

  const heights = usable.map((item) => (item.height > 0 ? item.height : 10))
  const rowTolerance = tolerance ?? Math.max(2, median(heights) * 0.55)

  const sorted = [...usable].sort((a, b) => b.y - a.y || a.x - b.x)
  const rows: PdfTextItem[][] = []
  let current: PdfTextItem[] = []
  let currentY = sorted[0].y

  for (const item of sorted) {
    if (current.length === 0 || Math.abs(item.y - currentY) <= rowTolerance) {
      current.push(item)
      currentY = (currentY * (current.length - 1) + item.y) / current.length
    } else {
      // Baselines within the tolerance can still arrive out of x order, so a
      // row is sorted left to right before it leaves this function.
      rows.push([...current].sort((a, b) => a.x - b.x))
      current = [item]
      currentY = item.y
    }
  }

  if (current.length > 0) rows.push([...current].sort((a, b) => a.x - b.x))
  return rows
}

/**
 * A row is still a bag of glyph runs. Runs separated by a normal word space
 * belong in one cell; a wider gap starts the next cell.
 */
export function rowToCells(row: PdfTextItem[]): PositionedCell[] {
  const sorted = [...row].sort((a, b) => a.x - b.x)
  if (sorted.length === 0) return []

  const heights = sorted.map((item) => (item.height > 0 ? item.height : 10))
  const gapLimit = Math.max(4, median(heights) * 1.15)
  const cells: PositionedCell[] = []

  for (const item of sorted) {
    const text = cleanText(item.text)
    if (text === '') continue

    const previous = cells[cells.length - 1]
    const gap = previous ? item.x - previous.endX : 0

    if (previous && gap <= gapLimit) {
      // A positive gap is a word space; overlap is a broken run and needs no
      // extra space between the halves.
      if (gap > Math.max(0.5, previous.height * 0.12)) previous.text += ' '
      previous.text += text
      previous.endX = Math.max(previous.endX, item.x + item.width)
      previous.height = Math.max(previous.height, item.height)
    } else {
      cells.push({
        x: item.x,
        endX: item.x + item.width,
        text,
        height: item.height > 0 ? item.height : 10,
      })
    }
  }

  return cells.map((cell) => ({ ...cell, text: cleanText(cell.text) }))
}

function columnAnchors(rows: PositionedCell[][], tolerance: number): number[] {
  const starts = rows.flatMap((row) => row.map((cell) => cell.x)).sort((a, b) => a - b)
  const clusters: { sum: number; count: number }[] = []

  for (const start of starts) {
    const previous = clusters[clusters.length - 1]
    if (previous && start - previous.sum / previous.count <= tolerance) {
      previous.sum += start
      previous.count += 1
    } else {
      clusters.push({ sum: start, count: 1 })
    }
  }

  return clusters.map((cluster) => cluster.sum / cluster.count)
}

function nearestColumn(x: number, anchors: number[]): number {
  let best = 0
  let distance = Number.POSITIVE_INFINITY

  for (let index = 0; index < anchors.length; index += 1) {
    const candidate = Math.abs(anchors[index] - x)
    if (candidate < distance) {
      distance = candidate
      best = index
    }
  }

  return best
}

function trimColumns(rows: string[][]): string[][] {
  if (rows.length === 0) return []

  let width = Math.max(...rows.map((row) => row.length))
  while (width > 1 && rows.every((row) => (row[width - 1] ?? '').trim() === '')) {
    width -= 1
  }

  return rows
    .map((row) => Array.from({ length: width }, (_, index) => row[index] ?? ''))
    .filter((row) => row.some((cell) => cell.trim() !== ''))
}

/**
 * Rebuild one page into a rectangular table. Column anchors come from the
 * starts of every cell, so a merged or missing cell in one row does not shift
 * the rest of the table.
 */
export function reconstructPageTable(
  page: PdfRawPage,
  options: TableOptions = {},
): PdfPageTable {
  const rows = groupIntoRows(page.items, options.rowTolerance)
  const cells = rows.map(rowToCells)

  if (cells.length === 0) {
    return {
      page: page.page,
      width: page.width,
      height: page.height,
      rows: [],
      hasText: false,
      itemCount: 0,
    }
  }

  const heights = cells.flat().map((cell) => cell.height)
  const columnTolerance = options.columnTolerance ?? Math.max(6, median(heights) * 1.2)
  const anchors = columnAnchors(cells, columnTolerance)

  const matrix = cells.map((row) => {
    const output = Array.from({ length: anchors.length }, () => '')
    for (const cell of row) {
      const column = nearestColumn(cell.x, anchors)
      output[column] = output[column] ? `${output[column]} ${cell.text}` : cell.text
    }
    return output
  })

  return {
    page: page.page,
    width: page.width,
    height: page.height,
    rows: trimColumns(matrix),
    hasText: true,
    itemCount: page.items.length,
  }
}

export function buildPageTables(pages: PdfRawPage[]): PdfPageTable[] {
  return pages.map((page) => reconstructPageTable(page))
}

/**
 * Combine every page into one grid. A page column keeps rows attributable when
 * the workbook has more than one page.
 */
export function mergePageTables(
  pages: PdfPageTable[],
  includePageColumn: boolean,
): string[][] {
  const width = Math.max(0, ...pages.map((page) => Math.max(0, ...page.rows.map((row) => row.length))))
  if (width === 0) return []

  const rows: string[][] = []
  for (const page of pages) {
    for (const row of page.rows) {
      const padded = Array.from({ length: width }, (_, index) => row[index] ?? '')
      rows.push(includePageColumn ? [String(page.page), ...padded] : padded)
    }
  }

  return rows
}
