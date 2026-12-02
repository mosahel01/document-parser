import { useEffect, useRef, useState } from 'react'
import { DownloadBar } from './DownloadBar'
import { FileDrop } from './FileDrop'
import { PdfPreview } from './PdfPreview'
import { downloadBlob } from '../tools/download'
import { formatSize } from '../lib/format'
import { htmlPdfName, htmlToPdf } from '../tools/htmlToPdf'

export function HtmlToPdfTool({ initialFiles }: { initialFiles?: File[] }) {
  const [file, setFile] = useState<File | null>(initialFiles?.[0] ?? null)
  const [pdf, setPdf] = useState<Blob | null>(null)
  const [busy, setBusy] = useState(Boolean(initialFiles?.[0]))
  const [error, setError] = useState<string | null>(null)

  const initial = useRef(initialFiles?.[0] ?? null)

  async function open(target: File) {
    setFile(target)
    setPdf(null)
    setError(null)
    setBusy(true)

    try {
      setPdf(await htmlToPdf(target))
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : 'The HTML could not be turned into a PDF.',
      )
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    const target = initial.current
    if (!target) return
    initial.current = null
    void open(target)
    // The handed-over file is opened once, when this tab first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * The browser can lay out the original page properly, but only the print
   * dialog can write that layout into a PDF. Opening it gives a second, exact
   * path for pages where CSS and images matter.
   */
  function printOriginal() {
    if (!file) return
    const url = URL.createObjectURL(file)
    const view = window.open(url, '_blank')

    if (!view) {
      URL.revokeObjectURL(url)
      setError('The print view was blocked. Allow pop-ups, then try again.')
      return
    }

    view.opener = null
    view.addEventListener(
      'load',
      () => {
        view.focus()
        view.print()
      },
      { once: true },
    )
    view.addEventListener('afterprint', () => URL.revokeObjectURL(url), {
      once: true,
    })
  }

  return (
    <div className="space-y-6">
      <FileDrop
        accept=".html,.htm,text/html"
        multiple={false}
        onFiles={(files) => {
          const target = files[0]
          if (target) void open(target)
        }}
        label={file ? file.name : 'Drop an HTML file to turn into a PDF'}
        hint="Headings, paragraphs, and lists are kept. CSS layout, images, and columns stay behind."
      />

      {file && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-line bg-surface px-4 py-3">
          <div>
            <p className="text-sm font-medium text-ink">{file.name}</p>
            <p className="text-sm text-faint">{formatSize(file.size)}</p>
          </div>
          {pdf && (
            <p className="text-sm text-muted">
              {htmlPdfName(file.name)} · {formatSize(pdf.size)}
            </p>
          )}
        </div>
      )}

      {busy && (
        <p className="border border-line bg-surface px-4 py-3 text-sm text-muted">
          Building the PDF from the HTML…
        </p>
      )}

      {error && (
        <p className="border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad">
          {error}
        </p>
      )}

      {pdf && file && (
        <section className="grid gap-6 lg:grid-cols-[minmax(0,440px)_1fr] lg:items-start">
          <PdfPreview blob={pdf} title={`${htmlPdfName(file.name)} preview`} />

          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-ink">Text and structure</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                This copy keeps the headings, paragraphs, lists, and plain text of
                the page. Fonts, colours, background images, tables, and columns
                are not reproduced, because the browser cannot export its own
                layout.
              </p>
            </div>

            <div className="border border-line bg-surface px-4 py-3">
              <p className="text-sm font-medium text-ink">Need the exact design?</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Open the original HTML in this browser's print dialog and choose
                “Save as PDF”. The browser lays out the real page, including CSS
                and images.
              </p>
              <button
                type="button"
                onClick={printOriginal}
                className="mt-3 cursor-pointer rounded-lg border border-line bg-paper px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:border-accent hover:text-accent"
              >
                Open print view
              </button>
            </div>
          </div>
        </section>
      )}

      {pdf && file && (
        <DownloadBar
          note={`${formatSize(pdf.size)} · text-faithful PDF`}
        >
          <button
            type="button"
            onClick={() => downloadBlob(pdf, htmlPdfName(file.name))}
            className="cursor-pointer rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover"
          >
            Download {htmlPdfName(file.name)}
          </button>
        </DownloadBar>
      )}
    </div>
  )
}
