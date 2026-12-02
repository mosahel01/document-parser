import { describe, expect, it } from 'vitest'
import { htmlBlocks, htmlPdfName } from './htmlToPdf'

describe('htmlBlocks', () => {
  it('keeps headings, paragraphs, and lists in order', () => {
    const blocks = htmlBlocks(`
      <html>
        <head><title>Ignored</title><style>p { color: red }</style></head>
        <body>
          <h1>Report</h1>
          <p>Hello <strong>world</strong> &amp; friends.</p>
          <ul><li>One</li><li>Two</li></ul>
        </body>
      </html>
    `)

    expect(blocks).toEqual([
      { text: 'Report', level: 1, list: false },
      { text: 'Hello world & friends.', level: 0, list: false },
      { text: 'One', level: 0, list: true },
      { text: 'Two', level: 0, list: true },
    ])
  })

  it('ignores script and style contents', () => {
    const blocks = htmlBlocks(
      '<p>Before</p><script>const bad = "<p>no</p>"</script><style>.x{}</style><p>After</p>',
    )

    expect(blocks.map((block) => block.text)).toEqual(['Before', 'After'])
  })

  it('keeps preformatted line breaks', () => {
    const blocks = htmlBlocks('<pre>first\nsecond</pre>')
    expect(blocks).toEqual([{ text: 'first\nsecond', level: 0, list: false }])
  })

  it('puts table cells on one line', () => {
    const blocks = htmlBlocks(
      '<table><tr><td>Name</td><td>Score</td></tr></table>',
    )
    expect(blocks[0].text).toBe('Name | Score')
  })

  it('returns nothing for a document with no readable text', () => {
    expect(htmlBlocks('<script>const x = 1</script>')).toEqual([])
  })
})

describe('htmlPdfName', () => {
  it('uses the document stem with a .pdf suffix', () => {
    expect(htmlPdfName('page.html')).toBe('page.pdf')
    expect(htmlPdfName('no-extension')).toBe('no-extension.pdf')
  })
})
