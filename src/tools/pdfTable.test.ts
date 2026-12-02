import { describe, expect, it } from 'vitest'
import {
  groupIntoRows,
  mergePageTables,
  reconstructPageTable,
  rowToCells,
  type PdfRawPage,
  type PdfTextItem,
} from './pdfTable'

function item(text: string, x: number, y: number, width = 24): PdfTextItem {
  return { text, x, y, width, height: 10 }
}

function page(items: PdfTextItem[], pageNumber = 1): PdfRawPage {
  return { page: pageNumber, width: 600, height: 800, items }
}

describe('pdf table reconstruction', () => {
  it('groups items on the same baseline into one row', () => {
    const rows = groupIntoRows([
      item('Name', 10, 100),
      item('Age', 100, 100.5),
      item('Alice', 10, 80),
    ])

    expect(rows).toHaveLength(2)
    expect(rows[0].map((entry) => entry.text)).toEqual(['Name', 'Age'])
    expect(rows[1].map((entry) => entry.text)).toEqual(['Alice'])
  })

  it('joins close words but starts a new cell at a column gap', () => {
    const cells = rowToCells([
      item('First', 10, 100, 28),
      item('Name', 40, 100, 28),
      item('Alice', 120, 100, 30),
    ])

    expect(cells.map((cell) => cell.text)).toEqual(['First Name', 'Alice'])
  })

  it('aligns ragged rows into a rectangular table', () => {
    const result = reconstructPageTable(
      page([
        item('Name', 10, 100),
        item('Age', 100, 100),
        item('Alice', 10, 85),
        item('30', 105, 85),
        item('Bob', 10, 70),
        item('Extra', 200, 70),
      ]),
    )

    expect(result.hasText).toBe(true)
    expect(result.rows).toEqual([
      ['Name', 'Age', ''],
      ['Alice', '30', ''],
      ['Bob', '', 'Extra'],
    ])
  })

  it('marks a page with no text items as scanned', () => {
    const result = reconstructPageTable(page([]))
    expect(result.hasText).toBe(false)
    expect(result.rows).toEqual([])
  })

  it('can merge pages with a page column', () => {
    const first = reconstructPageTable(page([item('A', 10, 100)]))
    const second = reconstructPageTable(page([item('B', 10, 100), item('40', 100, 100)], 2))

    expect(mergePageTables([first, second], true)).toEqual([
      ['1', 'A', ''],
      ['2', 'B', '40'],
    ])
  })
})
