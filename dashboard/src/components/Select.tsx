import { useEffect, useRef, useState } from 'react'
import { IconCheck, IconChevron } from './Icons'

export interface Option {
  value: string
  label: string
}

/** Styled select. A native <select> renders as an OS dialog (a dark slab on
 *  Android) that ignores the app's design entirely, so this draws its own
 *  sheet — bottom sheet on mobile, anchored popover on desktop. */
export default function Select({
  value,
  options,
  onChange,
  label,
}: {
  value: string
  options: Option[]
  onChange: (v: string) => void
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const pick = (v: string) => {
    onChange(v)
    setOpen(false)
  }

  return (
    <div className="sel-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`sel-trigger ${open ? 'open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span>{current?.label ?? 'Select…'}</span>
        <IconChevron s={17} className="sel-chev" />
      </button>

      {open && (
        <>
          <div className="sel-scrim" onClick={() => setOpen(false)} />
          <div className="sel-menu" role="listbox" aria-label={label}>
            {label && <div className="sel-menu-title">{label}</div>}
            {options.map((o) => (
              <button
                type="button"
                key={o.value}
                role="option"
                aria-selected={o.value === value}
                className={`sel-opt ${o.value === value ? 'on' : ''}`}
                onClick={() => pick(o.value)}
              >
                <span>{o.label}</span>
                {o.value === value && <IconCheck s={17} />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
