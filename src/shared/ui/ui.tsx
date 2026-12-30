import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

const clp = new Intl.NumberFormat('es-CL', {
  style: 'currency',
  currency: 'CLP',
  maximumFractionDigits: 0,
})
export const money = (n: number) => clp.format(n)
export const dateFromKey = (key: string) => new Date(key + 'T12:00:00Z')
export const shift = (key: string, days: number) =>
  new Date(+dateFromKey(key) + days * 86400000).toISOString().slice(0, 10)
export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const shortDay = new Intl.DateTimeFormat('es-CL', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})
export const dateLabel = (date: string) =>
  capitalize(shortDay.format(dateFromKey(date)).replaceAll('.', ''))

export function Avatar({ name, size = 38 }: { name: string; size?: 32 | 34 | 38 | 40 | 42 | 58 }) {
  const parts = name.trim().split(/\s+/)
  const initials = (parts[0].charAt(0) + (parts.length > 1 ? parts.at(-1)!.charAt(0) : '')).toUpperCase()
  return (
    <span aria-hidden="true" className={'avatar avatar-' + size}>
      {initials}
    </span>
  )
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    const original = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      el.close()
      document.body.style.overflow = original
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="dialog-body">
        <div className="dialog-head">
          <h2 id={id}>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar" type="button">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
