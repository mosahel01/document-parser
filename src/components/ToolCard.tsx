import type { CSSProperties, ReactElement } from 'react'

export type ToolCardProps = {
  id: string
  title: string
  icon: ReactElement
  category?: string
  badge?: string
  onClick?: () => void
  comingSoon?: boolean
}

export function ToolCard({
  title,
  icon,
  category,
  badge,
  onClick,
  comingSoon = false,
}: ToolCardProps) {
  const style = {
    '--card-color': 'var(--accent)',
    '--card-bg': 'var(--accent-soft)',
  } as CSSProperties

  const body = (
    <>
      <span
        className="absolute inset-x-0 top-0 h-[3px] opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        style={{ backgroundColor: 'var(--card-color)' }}
        aria-hidden="true"
      />

      {badge && (
        <span
          className={`absolute right-1.5 top-1.5 rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.04em] sm:right-2.5 sm:top-2.5 sm:px-2 sm:text-[11px] ${
            comingSoon
              ? 'bg-warn-soft text-warn'
              : 'bg-good-soft text-good'
          }`}
        >
          {badge}
        </span>
      )}

      <span
        className="mx-auto mb-1.5 flex size-9 shrink-0 items-center justify-center rounded-[10px] transition-transform duration-200 group-hover:-translate-y-0.5 [&>svg]:size-5 sm:mb-3 sm:size-12 sm:rounded-[12px] sm:[&>svg]:size-6"
        style={{
          backgroundColor: 'var(--card-bg)',
          color: 'var(--card-color)',
        }}
      >
        {icon}
      </span>

      <h3 className="text-[11px] font-semibold leading-tight text-ink sm:text-sm sm:font-bold">{title}</h3>
      {category && <span className="sr-only">{category}</span>}
    </>
  )

  if (comingSoon) {
    return (
      <div
        aria-disabled="true"
        style={style}
        className="relative flex h-full flex-col overflow-hidden rounded-[10px] border-[1.5px] border-dashed border-line bg-surface/40 px-2 pb-2.5 pt-3 text-center opacity-75 sm:px-4 sm:pb-5 sm:pt-6"
      >
        {body}
      </div>
    )
  }

  return (
    <button
      type="button"
      onClick={onClick}
      style={style}
      className="group relative flex h-full cursor-pointer flex-col overflow-hidden rounded-[10px] border-[1.5px] border-line bg-paper px-2 pb-2.5 pt-3 text-center transition-all duration-200 hover:-translate-y-1 hover:border-transparent hover:shadow-[0_4px_16px_rgba(0,0,0,0.12)] sm:px-4 sm:pb-5 sm:pt-6"
    >
      {body}
    </button>
  )
}
