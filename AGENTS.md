# Project notes

This file records what we decided and why. It is for whoever works on this
project next, human or AI. Keep it current.

## What we are building

A website that handles everyday document chores: converting between formats,
renaming files in bulk, merging, splitting, compressing, cropping, numbering, and
watermarking PDFs, making PDFs from photos, and reading Word documents.

**The product rule: process in the browser whenever possible.** A server is the
exception, used only where the browser genuinely cannot do the job.

### File first, then options

The Home tab is the entry point. You drop a file and its extension decides which
operations appear: an image offers converting, photo editing, and a PDF; several
images also offer one PDF from the set. A lone PDF offers page editing, splitting,
compressing, cropping, page numbers, a watermark, page images, and converting;
several PDFs offer merge. A `.docx` offers converting, text offers find and
replace and converting, a zip or `.gz` offers unpacking. Rename, zip, and
compress always take the whole drop. Nothing is silently ignored: operations
that work on one file are offered only when that kind appears once, and a note
says what is missing and why.

`src/tools/fileKind.ts` makes that decision in one table, and each button hands
its files to an existing tool through `initialFiles` and `initialMode`. The tabs
stay as direct shortcuts; they are derived from the same tool object, so a tab
can never point at a tool that is not there.

### Other file sources

`FileDrop` keeps the drop zone minimal: a file input with an **Import from**
control beside it, which opens Google Drive, Dropbox, and URL choices. All three
are read in the browser and handed to the tool as ordinary `File` objects, so the
privacy promise still holds: no copy passes through our server. URL import is a
plain `fetch` and needs the remote site to allow cross-origin reads; when it
cannot, the error says so instead of pretending to upload. The Drive and Dropbox
buttons need public app credentials — see `.env.example` for the three Vite
variables. Without them the buttons stay visible but explain what a deployment
must set, which is more useful than a fake “Premium” gate.

### Rename semantics

Renaming means *setting the target name*: `abc.pdf` becomes `xyz.pdf` because the
user typed it. One name applies to the whole batch, numbered automatically
(`report-1.pdf`, `report-2.pdf`). A second, optional box replaces the extension
for every file; empty keeps each file's own. There are no find-and-replace rules
and no prefix or suffix options; rewording text inside a file is the find and
replace tool's job.

**Changing the extension converts the contents when the browser can.** An image
asked to be `.jpg` is redrawn as a JPEG, not just relabelled; a PDF asked to be
`.docx` gets its words copied into a Word file. The browser can only write what
the converter table below lists for that kind of file, so anything else is
refused with a reason and the file keeps its real extension. Shipping a PNG
named `.docx` would be a lie, and worse than a refusal.

### Converting

One table in `src/tools/convert.ts` decides what a file can become, and both the
Convert tab and the rename tool read it, so the two can never disagree:

| From | To |
| --- | --- |
| Image | PNG, JPG, WebP, PDF (one A4 page) |
| PDF | Word, HTML, Markdown, text |
| Word | PDF, HTML, Markdown, text |
| Text | PDF, Word |

Plain text is deliberately short: relabelling a `.txt` as `.md` or `.html` is a
rename, not a conversion. A refusal names the formats that kind of file *can*
become, which is more useful than saying what the one file cannot do.

The Convert tab offers the formats **every** file in the drop can reach
(`commonTargets`), so a mixed batch cannot start a job that fails on its second
file. A file already in the chosen format is saved as it is rather than refused.
Word and PDF conversions move the words only: headings, paragraphs, and lists
survive, images, tables, and fonts do not. `docxToPdf`, `pdfToDocx`, and the
DOCX writers are shared with the Word tab, so there is one implementation of
each direction. Making one PDF from several photos is a separate job with page
size, orientation, and margin choices, so it lives in the PDF tab's Images mode
instead of producing one PDF per dropped photo here.

### Downloads

Every download button saves the real file under its own name and type. There is
no "download all as zip" wrapper: a batch saves one file at a time, spaced out
so browsers accept them. Zipping is a separate tool the user chooses on purpose.

The main save control lives in `DownloadBar` at the bottom of the tool, not in a
header: `sticky bottom-0` keeps it on screen while a long list of results is
scrolled, and it returns to its place in the flow when the tool ends. Per-file
download links stay in the rows; the bar holds the single result or "Download
all".

Outputs made from several sources take a name that says where they came from
(`january-and-february.pdf`, `a-and-4-more.zip`); outputs from one source keep
its base name (`report-01.pdf`, `report.pdf.gz`). See `joinedBaseName`.

### Previews

Show what a file is before it is processed: `FilePreview` renders an image
thumbnail, the first lines of text, or a type badge. It never reads more than a
slice of the file, and refuses to treat an untyped SVG as a raster image.
`PdfPreview` shows a finished PDF in a frame, so merge, extract, crop, numbering,
watermarking, compression, images to PDF, and Word to PDF can be checked before
anything is saved. Find and replace shows the first match in context twice, "now"
and "after", instead of only counting matches.

### Editing pages

The PDF tab's Pages mode lists one card per output page: turn it, delete it,
copy it, crop it, drag it, or drop another PDF in to pull pages from it. Saving
rebuilds a fresh document from that list (`pagesToPdf`), so the original file is
never rewritten and the same page can appear twice with a different rotation or
crop. A turn is added to the rotation the page already had, so a sideways scan
comes out upright instead of upside down. Thumbnails come from
`renderPageThumbs`, shared with the split view; the page editor keeps its state
while you switch modes.

Pages are picked three ways: click one at a time, select all, or type a range
(`1-3, 7`). Every operation — rotate, crop, copy, delete — acts on the picked
set, and the large preview on the right follows the page last touched, turning
with it and shading everything a crop would remove. A turn is a CSS rotation on
the preview, so the picture updates instantly and no page is redrawn until it is
saved. A page can carry its own crop margins (`PageSlot.crop`), applied by
`pagesToPdf`; the same geometry lives in `src/lib/pageGeometry.ts`, shared with
the separate crop tool rather than copied.

### Finishing PDFs

The same tab carries the chores that come after the pages are right. Each one
takes one PDF, shows a finished preview, and saves a copy under a new name
(`report-cropped.pdf`, `report-numbered.pdf`), so the original is never touched.
The two that redraw every page, compression and PDF to images, report progress
and can be stopped part way.

- **Compress** redraws every page as a JPEG at a chosen resolution and quality,
  then builds a fresh PDF from those images (`compressPdf`). This is what makes a
  scanned file smaller. It is also honest about the cost: text stops being
  selectable and links, forms, and bookmarks are lost. When the rebuilt copy is
  no smaller than the original, the original is returned and the UI says so
  instead of shipping a larger file under a new name.
- **Crop** changes each page's crop box rather than rebuilding it. Margins are
  percentages of the page as it is *seen*, so 5% off the top of a sideways scan
  takes the visible top (`cropBoxFor`). The hidden area stays in the file; every
  PDF viewer honours the smaller box.
- **Page numbers** draw Helvetica digits in a chosen corner or centre, in one of
  three formats, with a starting number and an option to skip the first page.
  Positions are measured on the visible page, and the text is turned against the
  page's own rotation, so a number on a sideways page still reads upright.
- **Watermark** draws one line of text across the middle. Long text is shrunk to
  fit the short side. It compensates for page rotation the same way, and refuses
  characters the built-in font cannot encode rather than writing a broken glyph.
- **PDF to images** renders each page with pdf.js at 150, 200, or 300 dpi as JPG
  or PNG (`renderPdfPages`). Rotated and cropped pages look as they do in a
  viewer. This is not in the Convert table because it makes one file per page,
  not one output per input.
- **Images to PDF** puts several photos into one document, one page each, with a
  choice of A4, Letter, or a page that follows the photo's shape, plus a margin
  (`imagesToPdf`). It sits in the same Images mode as PDF to images.

`src/tools/pdfEnhance.ts` holds crop, numbering, and watermark work; it uses the
same `openPdf` and `savePdf` as the rest of the PDF tools, so every failure still
names the file. `src/lib/pdfRaster.ts` holds the canvas work, because rendering
needs pdf.js and a DOM.

### PDF to Excel

The PDF to Excel tool rebuilds a table from the text layer and saves an `.xlsx`
workbook, with no server in the path. `src/workers/pdfTable.worker.ts` runs
pdf.js off the main thread and returns only positioned runs of text; parsing a
long document therefore never freezes the preview. `src/tools/pdfTable.ts` turns
those runs into rows and columns: nearby baselines share a row, close runs share
a cell, and column anchors come from the starts of every cell, so a short row
does not shift the rest of the table. The heuristics are pure functions with
unit tests.

The preview follows the chosen page and shows the rebuilt grid before anything
is saved. A page with no text layer is marked scanned and offers **Run OCR**;
only those pages are rendered and read, capped at 20, because recognition is far
slower than extraction. OCR uses `tesseract.js` in its own worker, with the
engine, worker, and English language data served from this app rather than a
CDN. The bounding boxes are scaled back onto the page and fed through the same
row and column code, so an OCR page looks like any other page in the workbook.

Export offers one sheet per page or one merged sheet with a Page column.
`exceljs` is imported only when the visitor downloads, so its size stays out of
the tool's first paint. The workbook keeps every row; the preview stops at 200
rows only to stay responsive.

### HTML to PDF

HTML to PDF makes a text-faithful PDF from an HTML file: headings, paragraphs,
lists, tables as tab-separated lines, and preformatted text. It reuses
`blocksToPdf` from the Word path, so the two share one renderer and one set of
limits. CSS, fonts, background images, and columns are not reproduced, because
the browser has no API for exporting its own layout. For an exact copy the tool
opens the file in a new tab and calls the browser's print dialog, where **Save as
PDF** uses the real layout engine. The file is never uploaded either way.

### OCR PDF

`src/tools/ocrPdf.ts` turns a scanned PDF into a searchable one. It first reads
the existing text layer with the same worker as PDF to Excel, so pages that are
already digital are left alone. Only pages without text are rendered and read
with `tesseract.js` in English, capped at the same 20 pages as the spreadsheet
tool. The recognised words are then drawn invisibly over the original pages with
`pdf-lib`, compensating for each page's rotation, so the scan looks identical
but can be searched, selected, and copied. Recognition never leaves the tab; the
engine and English language data are served from this app.

### Editing photos

The Photos tab handles one picture at a time, since a crop box and a tilt grip
are dragged by hand. `src/tools/image.ts` holds the work and `ImageTool.tsx`
only draws it: the picture is rotated onto a canvas at full size, a box is
dragged over the part to keep, and the result is drawn at the requested width
and height in one `drawImage` pass. Geometry that can be reasoned about
separately lives in pure functions (`rotatedBounds`, `clampRect`,
`matchingSide`) and is unit tested in Node; the canvas calls themselves are
only checked in a browser.

Rotation is free, not just quarter turns: the round grip above the photo follows
the pointer, so a crooked scan can be straightened, and the Angle box types the
same value. While the grip moves, the canvas is turned with a CSS transform, and
the full-resolution redraw happens once on release; that keeps a drag smooth on
a large photo. The canvas grows to hold the tilted picture (`rotatedBounds`), so
the corners come out empty and stay transparent in PNG and WebP, white in JPG.

A rotation clears the crop and the output size, because a rectangle measured on
a tilted picture no longer covers the same pixels. The output is saved as
`<base>-edited.<format>` so a download cannot overwrite the original. Width and
height keep the picture's shape unless the lock is turned off. Like the
converter, the JPEG path fills white first, because JPEG has no transparency.

### Look

The product name is **MergePDF** (mergepdf.com). The look follows the supplied
`generated.html` reference: a blue brand (`#0051f2`), white cards on pale grey,
rounded corners, a hero, a filterable tool grid, and roomy marketing sections.
The header carries a dismissible privacy banner, blue wordmark, category
dropdowns, search, theme switch, and a single blue action. The footer is dark and
keeps only real destinations.

The theme is a class on `<html>`, flipped by `ThemeToggle` and remembered in
`localStorage` under `mergepdf-theme`; the inline script in `index.html` sets it
before the first paint, so a dark-mode visitor never sees a flash of white. Every
colour comes from a token in `index.css` (`paper`, `surface`, `sunk`, `hover`,
`line`, `edge`, `ink`, `muted`, `faint`, `accent`, `accent-soft`, `pink`, `good`,
`bad`, `warn`). Components therefore carry no `dark:` variants: swapping the
token values under `.dark` restyles the whole app.

Inter is bundled through `@fontsource` for the interface and Ubuntu Mono remains
for technical labels, so the page looks the same on a machine that has never
installed either. The old global square-corner rule is gone; form controls take a
small radius and `@layer components` rounds bordered panels, while explicit
`rounded-full`/`rounded-none` utilities still win. Home uses the full width with
its own `max-w-[1200px]` sections; tool pages stay in a `max-w-6xl` column.

## Who it is for

More than a handful of people, but not a large public product. Designed for many
concurrent visitors without accounts to start. Usage limits, storage, and
billing are deliberately deferred.

## Decisions

| Decision | Choice | Reason |
| --- | --- | --- |
| Language | TypeScript everywhere | One language; the owner is most comfortable in TS |
| Framework | React + Vite | Explicit and inspectable; no hidden conventions |
| Styling | Tailwind CSS v4 | Fast to write, readable in markup, nothing to architect yet |
| Colour and fonts | CSS tokens, Inter + Ubuntu Mono bundled | One token set drives both themes; a bundled font looks the same everywhere |
| Reference design | `generated.html`, adapted honestly | Keeps the familiar PDF-tool layout without fake pricing, reviews, or uploads |
| Backend later | Node + Fastify | Small, well documented, TypeScript friendly |
| Heavy jobs later | CLI tools in a container | Do not reimplement LibreOffice or non-English OCR |
| Database | None for now | Add when there is real data worth keeping |
| Queue (Redis) | None for now | Add when in-process jobs actually hurt |
| File handling | Process, return, delete | No accounts and no storage means no privacy liability |
| Zip creation | `fflate` | Tiny, zero-dependency, browser-friendly. Needed for "download all" and reused by the zip tool |
| Tests | `vitest` | Reuses `vite.config.ts`, so imports and TypeScript resolve the same way as the app |
| PDF work | `pdf-lib` | Merge, split, copy, crop, and stamp pages in plain JavaScript, no server |
| PDF preview | `pdfjs-dist` | Renders real page thumbnails and page images; loaded only when the PDF tab opens |
| PDF page images and compression | pdf.js render to canvas, `pdf-lib` rebuild | Reuses the two PDF dependencies already present. Compression is rasterisation, which is the only honest way to shrink a scan in the browser |
| Image conversion | Canvas, no library | `drawImage` plus `toBlob` covers PNG, JPG, and WebP. A library would add weight for nothing |
| gzip | `CompressionStream`, no library | Built into every current browser; also works in Node, so the round trip is unit tested |
| DOCX reading | `fflate` plus string matching on `word/document.xml` | No new dependency and no DOM, so the parser is unit tested in Node. Styles beyond headings and lists are not needed for text output |
| DOCX writing | `fflate`, three-part package | Content types, one relationship, one body part. Small enough to be obviously correct, and Word, LibreOffice, and Google Docs open it |
| PDF table extraction | pdf.js text items in a Web Worker, pure row/column heuristics | Keeps parsing off the main thread and lets the table be tested without a PDF |
| Excel export | `exceljs`, imported on demand | Writes a real `.xlsx` with column widths and wrapped text; the dynamic import keeps it out of the first paint |
| PDF OCR | `tesseract.js` in its own worker, assets bundled | Reads scanned pages for PDF to Excel without uploading the file; optional and capped so a scan cannot stall the tab |

## Known constraints

- **DOCX to HTML/Markdown is fine in the browser.** A DOCX is a zip of XML
  files, so it can be read with a zip library and an HTML parser.
- **Word to PDF and PDF to Word work in the browser, as text only.** Both
  directions move the words: headings, paragraphs, and lists, rendered in
  Helvetica on A4. Images, tables, columns, and the original fonts are dropped,
  and the UI says so instead of pretending the result is a facsimile. Plain text
  takes the same path to a PDF or a Word file.
- **HTML to PDF is text-faithful.** It keeps headings, paragraphs, lists, and
  tables as words, but not CSS, images, or columns. The browser can lay the page
  out for printing, yet cannot save that layout as a file on its own, so the
  exact path goes through the print dialog and says so.
- **Faithful page layout still needs a server.** LibreOffice is the only honest
  way to reproduce a Word document's pages, so that remains the Phase 2 job.
  Do not promise it client-side.
- **Browser work costs the visitor's CPU, not ours.** Long jobs should still
  report progress and be cancellable.
- **PDF limits are deliberate.** Thumbnails stop at 60 pages, a single-file
  split stops at 200, the page editor stops at 300 pages, page images stop at 60,
  compression stops at 200, and a file over 100 MB is refused outright, because
  all of it runs synchronously on the main thread. A page that would need more
  than 40 megapixels is drawn smaller rather than left to exhaust memory. Raise
  the page limits only with a worker, not by deleting the check.
- **PDF to Excel reads text in a worker and OCR in another.** Text extraction
  and table rebuilding therefore stay off the main thread, but OCR is capped at
  20 scanned pages: recognition is much slower than parsing, and a large scan
  would keep the visitor waiting with no useful way to stop it. OCR is English
  only because that is the language file bundled with the app.
- **Compression rebuilds the pages as pictures.** It makes scanned files smaller
  and makes text stop being selectable. It is not a lossless optimiser, and the
  UI says so before the job starts. If the result is not smaller, the original is
  returned under the new name.
- **A PDF error names the file and the reason.** `npm test` checks that a broken
  file says so by name; the old catch-all hid which file failed and why. Some
  files parse and only break while pages are read, so the guard wraps the whole
  read, not just `PDFDocument.load`.
- **Find and replace only touches UTF-8 text.** Rewriting a Windows-1252 CSV or
  a binary as UTF-8 would corrupt it, so non-UTF-8 files are refused rather than
  guessed at. The cap is 20 MB per file.
- **A photo over 40 megapixels is refused for editing, and so is a tilt that
  needs a bigger canvas than that.** The canvas holds every pixel at once, so a
  larger picture means hundreds of megabytes and a dead tab. Converting has no
  such check because it does not keep a second full-size copy.
- **Decompression is capped at 200 MB of output.** A small `.gz` can expand
  without limit; the reader counts bytes and stops.
- **OCR beyond English, office formats other than DOCX, and faithful DOCX to
  PDF remain server work.** They are refused in the UI with a reason, not
  attempted. The English OCR inside PDF to Excel and the searchable OCR PDF tool
  are the exceptions, and both run in the browser.

## Roadmap

- **Phase 0** — repository, build, one page that runs. *Done.*
- **Phase 1** — browser tools: file-first Home *(done)*, rename *(done, converts
  the contents)*, zip/unzip *(done)*, PDF merge/split *(done)*, PDF page editing
  *(done)*, converting between images, PDF, Word, and text in one table
  *(done)*, photo crop/resize/straighten *(done)*, find and replace *(done)*, gzip
  compress/decompress *(done)*, DOCX to HTML, Markdown, and text *(done)*, Word
  to PDF and PDF to Word as text *(done, basic)*, PDF compression *(done,
  rasterised)*, PDF cropping *(done)*, page numbers and watermark *(done)*,
  PDF to JPG/PNG *(done)*, several photos to one PDF *(done)*, PDF to Excel with
  optional OCR *(done)*, HTML to PDF *(done, text-faithful)*, searchable OCR PDF
  *(done, English, 20 pages)*.
- **Phase 2** — server and container for faithful DOCX to PDF, OCR beyond English, unlocking, protecting, signing, repairing, and redacting PDFs.
- **Phase 3** — accounts, history, limits, expiry and cleanup.
- **Phase 4** — remaining features, decided later.

## Conventions

- TypeScript strict mode is on. Do not weaken it to silence an error.
- One tool per file under `src/tools/`, each exporting a plain function that
  takes a `File` and returns a `Blob` or a result object. Keep them free of
  React so they can be tested on their own.
- UI components go in `src/components/`. `App.tsx` composes, it does not
  implement.
- No new dependency without a short note in this file explaining why it is
  needed and what it replaces.
- Run `npm run build` and `npm run lint` before calling work finished.

## Commands

```sh
npm run dev     # local server (frontend and PDF API together)
npm run build   # type-check + production build
npm run lint    # oxlint
npm test        # unit tests
```
