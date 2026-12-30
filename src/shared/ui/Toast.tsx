import { useEffect, useRef } from 'react'
import { CircleAlert, CheckCircle2, X } from 'lucide-react'

export function Toast({ text, error, close }: { text: string; error: boolean; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.showPopover?.()
    const t = window.setTimeout(close, error ? 6500 : 3400)
    return () => clearTimeout(t)
  }, [close, error])
  return (
    <div
      className={'toast' + (error ? ' error' : '')}
      ref={ref}
      role="status"
      aria-live="polite"
      popover="manual"
    >
      {error ? <CircleAlert /> : <CheckCircle2 />}
      {text}
      <button onClick={close} aria-label="Descartar">
        <X size={17} />
      </button>
    </div>
  )
}
