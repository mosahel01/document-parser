import { useState, type ReactElement } from 'react'
import { FileDrop } from './FileDrop'
import { FileList } from './FileList'
import { ToolCard } from './ToolCard'
import { BrandMark } from './Brand'
import {
  batchOperationsFor,
  groupFiles,
  missingActionNote,
  operationsFor,
  type HomeOperation,
} from '../tools/fileKind'

type HomeToolProps = {
  onStart: (operation: HomeOperation) => void
  onSelectTool: (toolId: string) => void
  onOpenSearch?: () => void
  initialFilter?: string
}

type ToolTag =
  | 'pdf'
  | 'images'
  | 'documents'
  | 'archive'
  | 'extract'
  | 'developer'

type HomeToolItem = {
  id: string
  title: string
  category: string
  tags: ToolTag[]
  icon: ReactElement
  popular?: boolean
  soon?: boolean
  badge?: string
}

const filters = [
  { id: 'all', label: 'All tools' },
  { id: 'popular', label: 'Popular' },
  { id: 'pdf', label: 'PDF' },
  { id: 'images', label: 'Images' },
  { id: 'documents', label: 'Documents' },
  { id: 'archive', label: 'Archive' },
  { id: 'extract', label: 'Extract' },
  { id: 'developer', label: 'Developer' },
  { id: 'soon', label: 'Coming soon' },
] as const

type FilterId = (typeof filters)[number]['id']

/**
 * One card per tool. Cross-listed tools carry several tags so the filter row
 * can offer the same grouping the old category sections did without repeating
 * the same card in the default view.
 */
const catalog: HomeToolItem[] = [
  {
    id: 'merge',
    title: 'Merge PDF',
    category: 'PDF',
    tags: ['pdf'],
    popular: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9M9 3v6h12M9 3l6 6" />
      </svg>
    ),
  },
  {
    id: 'extract',
    title: 'Split PDF',
    category: 'PDF',
    tags: ['pdf', 'extract'],
    popular: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M12 2v20M2 12h20" />
      </svg>
    ),
  },
  {
    id: 'organize',
    title: 'Organize PDF',
    category: 'PDF',
    tags: ['pdf'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="2" y="3" width="6" height="4" rx="1" />
        <rect x="2" y="10" width="6" height="4" rx="1" />
        <rect x="2" y="17" width="6" height="4" rx="1" />
        <path d="M10 5h12M10 12h12M10 19h12" />
      </svg>
    ),
  },
  {
    id: 'compressPdf',
    title: 'Compress PDF',
    category: 'PDF',
    tags: ['pdf'],
    popular: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
        <path d="M17 21v-8H7v8M7 3v5h8" />
      </svg>
    ),
  },
  {
    id: 'crop',
    title: 'Crop PDF',
    category: 'PDF',
    tags: ['pdf'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2" />
      </svg>
    ),
  },
  {
    id: 'number',
    title: 'Add Page Numbers',
    category: 'PDF',
    tags: ['pdf'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M9 10h.01M15 10h.01M12 10h.01M12 14h.01M6 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h.01M15 14h.01" />
        <rect x="3" y="4" width="18" height="16" rx="2" />
      </svg>
    ),
  },
  {
    id: 'watermark',
    title: 'Watermark PDF',
    category: 'PDF',
    tags: ['pdf'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      </svg>
    ),
  },
  {
    id: 'toImages',
    title: 'PDF to JPG',
    category: 'PDF',
    tags: ['pdf', 'extract'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="M21 15l-5-5L5 21" />
      </svg>
    ),
  },
  {
    id: 'imagesToPdf',
    title: 'JPG to PDF',
    category: 'Images',
    tags: ['pdf', 'images'],
    popular: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="M21 15l-5-5L5 21" />
      </svg>
    ),
  },
  {
    id: 'image',
    title: 'Crop Image',
    category: 'Images',
    tags: ['images'],
    popular: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2" />
      </svg>
    ),
  },
  {
    id: 'convert',
    title: 'Convert Files',
    category: 'Documents',
    tags: ['images', 'documents'],
    popular: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M20 7h-9m0 0 3-3m-3 3 3 3M4 17h9m0 0-3-3m3 3-3 3" />
      </svg>
    ),
  },
  {
    id: 'word',
    title: 'Word to PDF',
    category: 'Documents',
    tags: ['documents'],
    popular: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" />
      </svg>
    ),
  },
  {
    id: 'extractText',
    title: 'Extract Text',
    category: 'Documents',
    tags: ['documents', 'extract'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M4 6h16M4 12h10M4 18h14" />
      </svg>
    ),
  },
  {
    id: 'replace',
    title: 'Find & Replace',
    category: 'Documents',
    tags: ['documents', 'developer'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="m21 21-4.3-4.3M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm-2-8h4" />
      </svg>
    ),
  },
  {
    id: 'zip',
    title: 'Zip / Unzip',
    category: 'Archive',
    tags: ['archive', 'extract'],
    popular: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M21 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v3" />
        <path d="M21 16v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3" />
        <rect x="3" y="8" width="18" height="8" rx="1" />
        <path d="M10 12h4" />
      </svg>
    ),
  },
  {
    id: 'gzip',
    title: 'Gzip',
    category: 'Archive',
    tags: ['archive', 'developer'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
      </svg>
    ),
  },
  {
    id: 'rename',
    title: 'Batch Rename',
    category: 'Archive',
    tags: ['archive', 'developer'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      </svg>
    ),
  },
  {
    id: 'jsonFormatter',
    title: 'JSON Formatter',
    category: 'Developer',
    tags: ['developer'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M8 3H7a2 2 0 0 0-2 2v3a2 2 0 0 1-2 2 2 2 0 0 1 2 2v3a2 2 0 0 0 2 2h1M16 3h1a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3a2 2 0 0 1-2 2h-1" />
      </svg>
    ),
  },
  {
    id: 'unlockPdf',
    title: 'Unlock PDF',
    category: 'PDF',
    tags: ['pdf'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="11" width="18" height="11" rx="2" />
        <path d="M7 11V7a5 5 0 0 1 9.9-1" />
      </svg>
    ),
  },
  {
    id: 'protectPdf',
    title: 'Protect PDF',
    category: 'PDF',
    tags: ['pdf'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="11" width="18" height="11" rx="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    ),
  },
  {
    id: 'ocrPdf',
    title: 'OCR PDF',
    category: 'PDF',
    tags: ['pdf', 'extract'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8h10M7 12h6M7 16h8" />
      </svg>
    ),
  },
  {
    id: 'signPdf',
    title: 'Sign PDF',
    category: 'PDF',
    tags: ['pdf'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
    ),
  },
  {
    id: 'repairPdf',
    title: 'Repair PDF',
    category: 'PDF',
    tags: ['pdf'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-2.5 2.5-2.5Z" />
      </svg>
    ),
  },
  {
    id: 'redactPdf',
    title: 'Redact PDF',
    category: 'PDF',
    tags: ['pdf'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A10.4 10.4 0 0 1 12 5c7 0 10 7 10 7a17.8 17.8 0 0 1-3.1 4.1M6.6 6.6C3.7 8.4 2 12 2 12s3 7 10 7a10.4 10.4 0 0 0 4.2-.9" />
      </svg>
    ),
  },
  {
    id: 'pdfToPowerPoint',
    title: 'PDF to PowerPoint',
    category: 'Documents',
    tags: ['pdf', 'documents'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <path d="M8 21h8M12 17v4" />
      </svg>
    ),
  },
  {
    id: 'pdfToExcel',
    title: 'PDF to Excel',
    category: 'Documents',
    tags: ['pdf', 'documents'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5.586a1 1 0 0 1 .707.293l5.414 5.414a1 1 0 0 1 .293.707V19a2 2 0 0 1-2 2z" />
      </svg>
    ),
  },
  {
    id: 'scanToPdf',
    title: 'Scan to PDF',
    category: 'PDF',
    tags: ['pdf', 'images'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
        <circle cx="12" cy="13" r="4" />
      </svg>
    ),
  },
  {
    id: 'htmlToPdf',
    title: 'HTML to PDF',
    category: 'Documents',
    tags: ['documents'],
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
    ),
  },
]

function ActionButton({
  operation,
  onStart,
}: {
  operation: HomeOperation
  onStart: (operation: HomeOperation) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onStart(operation)}
      className="group flex cursor-pointer flex-col rounded-xl border border-line bg-paper px-4 py-3 text-left transition-colors hover:border-accent hover:bg-accent-soft"
    >
      <span className="flex items-center justify-between gap-3 text-sm font-semibold text-ink">
        {operation.label}
        <svg
          viewBox="0 0 24 24"
          className="size-3.5 shrink-0 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </span>
      <span className="mt-1 text-xs leading-snug text-muted">
        {operation.hint}
      </span>
    </button>
  )
}

export function HomeTool({ onStart, onSelectTool, initialFilter }: HomeToolProps) {
  const [files, setFiles] = useState<File[]>([])
  const [filter, setFilter] = useState<FilterId>(() => {
    const valid = filters.find((f) => f.id === initialFilter)
    return valid ? valid.id : 'all'
  })

  const groups = groupFiles(files)
  const batch = batchOperationsFor(files)

  const visibleTools = catalog.filter((tool) => {
    if (filter === 'all') return true
    if (filter === 'popular') return tool.popular === true
    if (filter === 'soon') return tool.soon === true
    return tool.tags.includes(filter)
  })

  /**
   * The main call to action should behave like the reference upload modal:
   * scroll the drop zone into view and open the file picker in the same click.
   */
  function openPicker() {
    const section = document.getElementById('drop-files')
    section?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    window.setTimeout(() => {
      section?.querySelector<HTMLInputElement>('input[type="file"]')?.click()
    }, 250)
  }

  return (
    <div>
      {/* Hero */}
      <section className="hero-wash border-b border-line/60">
        <div className="mx-auto max-w-[900px] px-3 py-2.5 text-center sm:px-5 sm:py-6">
          <h1 className="text-xl font-extrabold leading-[1.15] tracking-[-0.03em] text-ink sm:text-3xl lg:text-[42px]">
            <span className="inline">Every PDF tool you will </span>
            <span className="text-accent">ever need.</span>
          </h1>
        </div>
      </section>

      {/* File-first drop zone */}
      <section
        id="drop-files"
        className="scroll-mt-24 border-b border-line bg-surface py-6 sm:py-10"
      >
        <div className="mx-auto max-w-[1000px] px-3 sm:px-5">
          <div className="rounded-2xl border border-line bg-paper p-2 shadow-[0_1px_2px_rgba(16,24,40,0.05),0_20px_45px_-28px_rgba(16,24,40,0.35)] sm:p-3">
            <FileDrop
              onFiles={(incoming) => setFiles([...files, ...incoming])}
              label="Drop a file to see what it can become"
              hint="PDFs, photos, Word, text, archives."
              noWrapHint
            />

            {files.length > 0 && (
              <div className="mt-4 space-y-5 border-t border-line/70 px-1 pt-4 sm:mt-5 sm:px-2 sm:pt-5">
                <FileList
                  files={files}
                  onRemove={(index) =>
                    setFiles(files.filter((_, position) => position !== index))
                  }
                  onClear={() => setFiles([])}
                />

                {groups.map((group) => {
                  const operations = operationsFor(group)
                  const note = missingActionNote(group)

                  return (
                    <section key={group.kind} className="space-y-3">
                      <div className="flex items-center justify-between border-b border-line pb-2">
                        <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.08em] text-ink">
                          <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
                          Actions for {group.label}
                        </span>
                      </div>

                      {operations.length > 0 && (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {operations.map((operation) => (
                            <ActionButton
                              key={`${operation.tool}-${'mode' in operation ? operation.mode : 'only'}`}
                              operation={operation}
                              onStart={onStart}
                            />
                          ))}
                        </div>
                      )}

                      {note && <p className="text-xs text-muted">{note}</p>}
                    </section>
                  )
                })}

                {groups.length > 1 && (
                  <p className="text-xs text-muted">
                    Mixed types are handled one kind at a time. The actions below
                    take the whole batch.
                  </p>
                )}

                {batch.length > 0 && (
                  <section className="space-y-3 border-t border-line pt-5">
                    <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.08em] text-ink">
                      <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
                      Actions for the whole batch
                    </span>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {batch.map((operation) => (
                        <ActionButton
                          key={operation.tool}
                          operation={operation}
                          onStart={onStart}
                        />
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Tool directory */}
      <section id="tools" className="scroll-mt-24 pb-20 pt-8">
        <div className="mx-auto max-w-[1200px] px-4 sm:px-5">

          <div className="mb-4 flex flex-wrap justify-center gap-2 sm:mb-6">
            {filters.map((item) => {
              const selected = item.id === filter
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  aria-pressed={selected}
                  className={`cursor-pointer rounded-full border-[1.5px] px-3 py-1 text-xs font-semibold transition-colors sm:px-[18px] sm:py-[8px] sm:text-[14px] ${
                    selected
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-line bg-paper text-muted hover:border-accent hover:text-accent'
                  }`}
                >
                  {item.label}
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-3 gap-2 min-[480px]:grid-cols-4 sm:gap-3 lg:grid-cols-6">
            {visibleTools.map((tool) => (
              <ToolCard
                key={tool.id}
                id={tool.id}
                title={tool.title}
                icon={tool.icon}
                category={tool.category}
                badge={tool.soon ? 'Soon' : undefined}
                comingSoon={tool.soon}
                onClick={tool.soon ? undefined : () => onSelectTool(tool.id)}
              />
            ))}
          </div>

          {visibleTools.some((tool) => tool.soon) && (
            <p className="mt-8 text-center text-xs leading-relaxed text-muted">
              <span className="font-semibold text-ink">Coming soon</span> means the
              browser cannot do it alone yet. These tools need a server or a
              heavier engine, and they are planned rather than available now.
            </p>
          )}
        </div>
      </section>

      {/* Pricing */}
      <section className="bg-surface py-8 sm:py-14">
        <div className="mx-auto max-w-[1100px] px-2.5 sm:px-5">
          <div className="text-center">
            <h2 className="text-lg font-extrabold tracking-[-0.03em] text-ink sm:text-3xl">
              Simple, transparent pricing
            </h2>
            <p className="mx-auto mt-2 hidden max-w-lg text-sm leading-relaxed text-muted sm:block">
              Get started. There is no paid tier today, and the roadmap below
              is clearly marked as planned.
            </p>
          </div>

          <div className="mt-5 grid grid-cols-3 gap-2 sm:mt-10 sm:gap-5">
            <div className="relative rounded-xl border-[1.5px] border-accent bg-paper px-2.5 py-3.5 shadow-[0_0_0_2px_rgba(0,81,242,0.10)] sm:rounded-2xl sm:px-6 sm:py-7">
              <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-accent px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.04em] text-white sm:-top-3 sm:px-3.5 sm:py-1 sm:text-[12px]">
                Browser tools
              </span>
              <div className="text-[10px] font-bold uppercase tracking-[0.06em] text-muted sm:text-xs">
                Standard
              </div>
              <div className="mt-1 flex items-start gap-0.5 sm:mt-2">
                <span className="mt-1 text-xs font-bold text-ink sm:mt-2 sm:text-xl">$</span>
                <span className="text-xl font-extrabold tracking-[-0.03em] text-ink sm:text-4xl">0</span>
                <span className="mt-1.5 text-[10px] text-muted sm:mt-3 sm:text-sm">/mo</span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Every browser tool, every file. No credit card and no account.
              </p>
              <ul className="mt-5 space-y-2.5">
                {[
                  'All available PDF tools',
                  'Files up to 100 MB',
                  'Unlimited use',
                  'No uploads or accounts',
                  'Local processing',
                ].map((feature) => (
                  <li key={feature} className="flex items-center gap-2.5 text-xs text-ink">
                    <span className="text-accent">
                      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                    </span>
                    {feature}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={openPicker}
                className="mt-7 w-full cursor-pointer rounded-lg bg-accent px-4 py-3 text-sm font-bold text-accent-ink transition-colors hover:bg-accent-hover"
              >
                Start now
              </button>
            </div>

            <div className="rounded-2xl border-[1.5px] border-line bg-paper px-7 py-8 opacity-90">
              <div className="text-xs font-bold uppercase tracking-[0.08em] text-muted">
                Planned
              </div>
              <div className="mt-2 text-3xl font-extrabold tracking-[-0.03em] text-ink">
                Not yet
              </div>
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Server-backed extras that a browser cannot honestly do alone.
              </p>
              <ul className="mt-5 space-y-2.5">
                {[
                  'Faithful Word to PDF',
                  'OCR for scans',
                  'Unlock and protect',
                  'Repair and redact',
                ].map((feature) => (
                  <li key={feature} className="flex items-center gap-2.5 text-xs text-faint">
                    <span className="text-faint">
                      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                    </span>
                    {feature}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled
                className="mt-7 w-full cursor-not-allowed rounded-lg border-2 border-line px-4 py-3 text-sm font-bold text-faint"
              >
                On the roadmap
              </button>
            </div>

            <div className="rounded-2xl border-[1.5px] border-line bg-paper px-7 py-8 opacity-90">
              <div className="text-xs font-bold uppercase tracking-[0.08em] text-muted">
                Planned
              </div>
              <div className="mt-2 text-3xl font-extrabold tracking-[-0.03em] text-ink">
                Not yet
              </div>
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Shared workspaces, history, and team settings, if they are ever
                worth the complexity.
              </p>
              <ul className="mt-5 space-y-2.5">
                {[
                  'Shared presets',
                  'Job history',
                  'Team limits',
                  'Usage reporting',
                ].map((feature) => (
                  <li key={feature} className="flex items-center gap-2.5 text-xs text-faint">
                    <span className="text-faint">
                      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                    </span>
                    {feature}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled
                className="mt-7 w-full cursor-not-allowed rounded-lg border-2 border-line px-4 py-3 text-sm font-bold text-faint"
              >
                Not available
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Use cases / Reviews slider */}
      <section className="py-8 sm:py-14">
        <div className="mx-auto max-w-[1100px] px-2.5 sm:px-5">
          <div className="text-center">
            <h2 className="text-lg font-extrabold tracking-[-0.03em] text-ink sm:text-3xl">
              Made for the way you work
            </h2>
            <p className="mx-auto mt-2 hidden max-w-lg text-sm leading-relaxed text-muted sm:block">
              No invented reviews, just the jobs MergePDF is built to handle
              well.
            </p>
          </div>
          <div className="mt-5 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2 md:mt-10 md:grid md:grid-cols-3 md:gap-6 md:overflow-visible md:pb-0">
            {[
              {
                initials: 'ST',
                name: 'Students & researchers',
                role: 'Reading, citing, and sharing papers',
                body: 'Merge readings, split a chapter out of a book, and pull the words into notes without sending anything to a server.',
                color: '#0051f2',
              },
              {
                initials: 'SM',
                name: 'Small teams',
                role: 'Reports, invoices, and handovers',
                body: 'Compress a scan, number the pages, and watermark a draft before it goes out — all from the same tab.',
                color: '#0051f2',
              },
              {
                initials: 'PV',
                name: 'Privacy-first work',
                role: 'Confidential and personal files',
                body: 'Contracts, medical letters, and identity documents stay on the device that opened them. There is no upload to trust.',
                color: '#0051f2',
              },
            ].map((item) => (
              <div
                key={item.name}
                className="min-w-[85%] snap-center rounded-xl border-[1.5px] border-line bg-paper px-4 py-5 transition-shadow hover:shadow-[0_4px_16px_rgba(0,0,0,0.12)] sm:rounded-2xl sm:px-6 sm:py-7 md:min-w-0"
              >
                <div
                  className="mb-4 flex size-10 items-center justify-center rounded-full text-sm font-bold text-white"
                  style={{ backgroundColor: item.color }}
                >
                  {item.initials}
                </div>
                <p className="text-sm italic leading-relaxed text-ink">
                  “{item.body}”
                </p>
                <div className="mt-5">
                  <div className="text-sm font-bold text-ink">{item.name}</div>
                  <div className="text-xs text-muted">{item.role}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Browser CTA */}
      <section className="border-t border-line bg-surface py-16">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center gap-12 px-5 lg:flex-row">
          <div className="min-w-0 flex-1">
            <h2 className="text-2xl font-extrabold tracking-[-0.03em] text-ink sm:text-4xl">
              MergePDF works wherever your browser does
            </h2>
            <p className="mt-4 max-w-lg text-sm leading-relaxed text-muted">
              There is no app to install and no account to remember. Open the
              page on a laptop, tablet, or phone, and the toolbox is ready.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={openPicker}
                className="cursor-pointer rounded-lg bg-[#111827] px-6 py-3 text-sm font-bold text-white transition-colors hover:bg-[#374151]"
              >
                Open the toolbox
              </button>
            </div>
          </div>

          <div className="flex min-w-0 flex-1 justify-center">
            <div className="w-full max-w-[360px] rounded-2xl border-4 border-[#374151] bg-[#111827] p-2 shadow-[0_8px_32px_rgba(0,0,0,0.2)]">
              <div className="flex gap-1.5 px-2 py-2">
                <span className="size-2 rounded-full bg-[#ff5f57]" />
                <span className="size-2 rounded-full bg-[#febc2e]" />
                <span className="size-2 rounded-full bg-[#28c840]" />
              </div>
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl bg-gradient-to-br from-accent to-[#4d8bff] px-6 py-12 text-center text-white">
                <BrandMark className="size-12" />
                <span className="text-lg font-bold">MergePDF</span>
                <small className="text-xs text-white/80">
                  Every PDF tool, in your browser
                </small>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
