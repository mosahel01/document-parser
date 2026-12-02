import { useEffect, useState } from 'react'

const KEY = 'mergepdf-theme'

type Theme = 'light' | 'dark' | 'system'

/**
 * What the user chose, or 'system' if they never stored a preference. The
 * inline script in `index.html` already applied the first paint, so this only
 * reads that decision back.
 */
function storedPreference(): Theme {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark') return v
  } catch {
    // A blocked localStorage only means the choice is not remembered.
  }
  return 'system'
}

function prefersDark(): boolean {
  return (
    typeof matchMedia === 'function' &&
    matchMedia('(prefers-color-scheme: dark)').matches
  )
}

function applyTheme(choice: Theme) {
  const dark = choice === 'dark' || (choice === 'system' && prefersDark())
  document.documentElement.classList.toggle('dark', dark)
}

/**
 * A three-state theme toggle: light → dark → system → light. Clicking cycles
 * through them and pressing the icon always works. When set to "system" the
 * page follows `prefers-color-scheme` and updates live if the OS changes.
 */
export function ThemeToggle() {
  const [choice, setChoice] = useState<Theme>(storedPreference)
  const [systemDark, setSystemDark] = useState(prefersDark)
  const dark = choice === 'dark' || (choice === 'system' && systemDark)

  // Follow OS changes when the choice is "system".
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    function sync() {
      setSystemDark(mq.matches)
      if (choice === 'system') applyTheme('system')
    }
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [choice])

  function cycle() {
    const order: Theme[] = ['light', 'dark', 'system']
    const next = order[(order.indexOf(choice) + 1) % order.length]
    setChoice(next)
    applyTheme(next)
    try {
      if (next === 'system') localStorage.removeItem(KEY)
      else localStorage.setItem(KEY, next)
    } catch {
      // A blocked localStorage only means the choice is not remembered.
    }
  }

  const labels: Record<Theme, string> = {
    light: 'Light — click for dark',
    dark: 'Dark — click for system',
    system: `System (${dark ? 'dark' : 'light'}) — click for light`,
  }

  return (
    <button
      type="button"
      onClick={cycle}
      aria-label={labels[choice]}
      title={labels[choice]}
      className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-line bg-paper text-muted transition-colors hover:border-edge hover:bg-surface hover:text-ink"
    >
      {choice === 'system' ? (
        /* Auto: half-moon / system contrast icon */
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor" stroke="none" />
        </svg>
      ) : dark ? (
        /* Moon icon */
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z" />
        </svg>
      ) : (
        /* Light bulb icon */
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M9 18h6M10 22h4M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14" />
        </svg>
      )}
    </button>
  )
}
