import { useEffect, useRef, useState } from 'react'
import type { Settings } from '../../domain/forecast/forecast'
import type { ScreenProps } from '../../shared/ScreenProps'
import { mountForecast } from './forecastView'
import './forecast.css'
import './growth.css'

declare const PILOT: boolean

export default function PrivateForecast({ state, actor }: Pick<ScreenProps,'state'|'actor'>) {
  // Evitar que el módulo pueda abrirse en la demo incluso con datos de prueba alterados.
  if (typeof PILOT === 'undefined' || !PILOT) return null
  if (!state.privateForecast || !state.actorId || state.actorId !== actor.id || actor.role !== 'admin') return null
  return <ForecastPanel assumptions={state.privateForecast} />
}

function ForecastPanel({ assumptions }: { assumptions: Settings }) {
  const [open, setOpen] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const initial = JSON.stringify(assumptions)
  useEffect(() => {
    if (!open || !panel.current) return
    const root = panel.current
    mountForecast(root, JSON.parse(initial) as Settings)
    return () => root.replaceChildren()
  }, [open, initial])
  return (
    <details className="sf-private" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Simulador de ingresos <span>Privado</span></summary>
      {open && <div className="sf-root" ref={panel} />}
    </details>
  )
}
