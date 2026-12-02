import {
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from 'react'
import {
  importFromDropbox,
  importFromGoogleDrive,
  importFromUrl,
  sourceSettings,
} from '../tools/fileSources'

type FileDropProps = {
  onFiles: (files: File[]) => void
  accept?: string
  multiple?: boolean
  label?: string
  hint?: string
  noWrapHint?: boolean
}

/**
 * A drop zone plus a hidden file input. Both routes end in the same callback,
 * so callers never care how the files arrived.
 */
export function FileDrop({
  onFiles,
  accept,
  multiple = true,
  label = 'Drop files here',
  hint,
  noWrapHint = false,
}: FileDropProps) {
  const id = useId()
  const [isOver, setIsOver] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [urlOpen, setUrlOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [sourceBusy, setSourceBusy] = useState(false)
  const [sourceError, setSourceError] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return

    function closeOnOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuOpen(false)
    }

    document.addEventListener('mousedown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  function deliver(files: File[]) {
    if (files.length === 0) return
    onFiles(multiple ? files : files.slice(0, 1))
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setIsOver(false)
    const dropped = Array.from(event.dataTransfer.files)
    if (dropped.length > 0) {
      deliver(dropped)
    }
  }

  async function runSource(task: () => Promise<File[]>) {
    setSourceBusy(true)
    setSourceError(null)
    try {
      deliver(await task())
    } catch (problem) {
      setSourceError(
        problem instanceof Error ? problem.message : 'That source could not be read.',
      )
    } finally {
      setSourceBusy(false)
    }
  }

  function openDrive() {
    const clientId = sourceSettings.googleClientId
    const apiKey = sourceSettings.googleApiKey
    setMenuOpen(false)
    if (!clientId || !apiKey) {
      setSourceError(
        'Google Drive needs VITE_GOOGLE_DRIVE_CLIENT_ID and VITE_GOOGLE_DRIVE_API_KEY set for this deployment.',
      )
      return
    }
    void runSource(() => importFromGoogleDrive(clientId, apiKey))
  }

  function openDropbox() {
    const appKey = sourceSettings.dropboxAppKey
    setMenuOpen(false)
    if (!appKey) {
      setSourceError('Dropbox needs VITE_DROPBOX_APP_KEY set for this deployment.')
      return
    }
    void runSource(() => importFromDropbox(appKey))
  }

  function addFromUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!url.trim()) return
    setMenuOpen(false)
    void runSource(() => importFromUrl(url))
  }

  return (
    <div className="w-full">
      <div
        onDragOver={(event) => {
          event.preventDefault()
          setIsOver(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setIsOver(false)
          }
        }}
        onDrop={handleDrop}
        className={`group rounded-xl border border-dashed px-4 py-5 text-center transition-colors sm:rounded-2xl sm:px-6 sm:py-7 ${
          isOver
            ? 'border-accent bg-accent-soft'
            : 'border-line bg-paper hover:border-accent/50 hover:bg-accent-soft/30'
        }`}
      >
        <div
          className={`mx-auto mb-3 flex size-10 items-center justify-center rounded-full transition-colors sm:size-12 ${
            isOver
              ? 'bg-accent text-accent-ink'
              : 'bg-accent-soft text-accent group-hover:bg-accent group-hover:text-accent-ink'
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
        </div>

        <p className="text-sm font-semibold tracking-[-0.01em] text-ink sm:text-base">
          {label}
        </p>
        {hint && (
          <p
            className={`mx-auto mt-1.5 hidden max-w-md text-xs leading-relaxed text-muted sm:block sm:text-sm ${
              noWrapHint ? 'overflow-hidden text-ellipsis whitespace-nowrap' : ''
            }`}
          >
            {hint}
          </p>
        )}

        <input
          id={id}
          type="file"
          accept={accept}
          multiple={multiple}
          className="peer sr-only"
          onChange={(event) => {
            const chosen = Array.from(event.target.files ?? [])
            if (chosen.length > 0) deliver(chosen)
            event.target.value = ''
          }}
        />
        <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <span aria-hidden="true" />
          <label
            htmlFor={id}
            className="inline-flex cursor-pointer items-center justify-center gap-2 justify-self-center rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent sm:px-5 sm:py-2.5 sm:text-base"
          >
            Select files
            <svg
              viewBox="0 0 24 24"
              className="size-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </label>

          <div ref={menuRef} className="relative justify-self-start">
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              disabled={sourceBusy}
              aria-expanded={menuOpen}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-transparent px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
              Import
              <svg
                viewBox="0 0 20 20"
                className={`size-3 transition-transform ${menuOpen ? 'rotate-180' : ''}`}
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M5.2 7.2a1 1 0 0 1 1.4.1l3.4 3.9 3.4-3.9a1 1 0 1 1 1.5 1.3L10 13.5 5.3 8.6a1 1 0 0 1-.1-1.4z" />
              </svg>
            </button>

            {menuOpen && (
              <div className="absolute top-full left-0 z-20 mt-1 w-52 rounded-md border border-line bg-paper p-1 shadow-md">
                <button
                  type="button"
                  onClick={openDrive}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-sunk"
                >
                  <svg viewBox="0 0 87.3 78" className="size-4" aria-hidden="true">
                    <path d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3L27.5 53H0c0 1.55.4 3.1 1.2 4.5l5.4 9.35z" fill="#0066DA" />
                    <path d="M43.65 25L29.9 1.2C28.55.4 27 0 25.45 0c-1.55 0-3.1.4-4.5 1.2L4.2 29.5H31.2l12.45-4.5z" fill="#00AC47" />
                    <path d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H60.1l5.95 11.5 7.5 12.3z" fill="#EA4335" />
                    <path d="M43.65 25L57.4 1.2C56 .4 54.45 0 52.9 0H34.4c-1.55 0-3.1.4-4.5 1.2L43.65 25z" fill="#00832D" />
                    <path d="M60.1 53H27.5L13.75 76.8c1.4.8 2.95 1.2 4.5 1.2h50.8c1.55 0 3.1-.4 4.5-1.2L60.1 53z" fill="#2684FC" />
                    <path d="M73.4 29.5L56.65 1.2C55.3.4 53.75 0 52.2 0h-18.3L57.4 25.1 73.4 29.5z" fill="#FFBA00" />
                  </svg>
                  Google Drive
                </button>
                <button
                  type="button"
                  onClick={openDropbox}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-sunk"
                >
                  <svg viewBox="0 0 24 24" className="size-4" fill="#0061FF" aria-hidden="true">
                    <path d="M12 2 6 6l6 4-6 4 6 4 6-4-6-4 6-4-6-4zM6 14l-6 4 6 4 6-4-6-4zm12 0-6 4 6 4 6-4-6-4z" />
                  </svg>
                  Dropbox
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false)
                    setUrlOpen(true)
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-sunk"
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="size-4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
                  </svg>
                  URL
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      {urlOpen && (
        <form onSubmit={addFromUrl} className="mx-auto mt-2 flex w-full max-w-sm gap-2">
          <input
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com/file.pdf"
            aria-label="File URL"
            className="min-w-0 flex-1 rounded-md border border-line bg-paper px-3 py-2 text-sm text-ink outline-none placeholder:text-faint focus:border-accent"
          />
          <button
            type="submit"
            disabled={sourceBusy || !url.trim()}
            className="cursor-pointer rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            Add
          </button>
        </form>
      )}

      {sourceError && (
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-bad">
          {sourceError}
        </p>
      )}
    </div>
  )
}
