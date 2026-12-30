import { useState } from 'react'
import { CalendarClock } from 'lucide-react'
import type { ScreenProps } from '../../shared/ScreenProps'
import { dateLabel, Modal, shift } from '../../shared/ui/ui'
import { weekDays } from './WeeklyPayout'
import { nextPayout, weeklyHour } from '../../domain/finance/weekly'

export default function WeeklySettings({ state, run, busy }: ScreenProps) {
  const [draft, setDraft] = useState<{ day: number; hour: number } | null>(null)
  const settings = state.weekly
  if (!settings) return null
  const { day, hour } = draft ?? settings
  const { nextDate:preview } = nextPayout(state.today, state.now, { day, hour })
  return (
    <>
      <section className="panel adm-section adm-fee">
        <CalendarClock size={20} aria-hidden="true" />
        <div className="adm-grow">
          <h2>Liquidación semanal simulada</h2>
          <p>{weekDays[settings.day - 1]} a las {weeklyHour(settings.hour)} h de Santiago · Servicios completados hasta el domingo anterior.</p>
        </div>
        <button className="btn adm-small" aria-haspopup="dialog" onClick={() => setDraft(settings)}>
          Editar horario
        </button>
      </section>
      {draft && (
        <Modal title="Horario de liquidación" onClose={() => !busy && setDraft(null)}>
          <form className="admin adm-stack" onSubmit={async e => {
            e.preventDefault()
            if (busy || (day === settings.day && hour === settings.hour)) return
            if (await run({ type:'weeklySettings', day, hour }, 'Horario de liquidación actualizado')) setDraft(null)
          }}>
            <label className="field">
              Día de la semana
              <select className="input" value={day} onChange={e => setDraft({ day:Number(e.target.value), hour })}>
                {weekDays.map((name,i) => <option key={name} value={i+1}>{name}</option>)}
              </select>
            </label>
            <label className="field">
              Hora de Santiago
              <select className="input" value={hour} onChange={e => setDraft({ day, hour:Number(e.target.value) })}>
                {Array.from({length:24}, (_,h) => <option key={h} value={h}>{weeklyHour(h)}</option>)}
              </select>
            </label>
            <p aria-live="polite">
              Próximo corte · <b>{dateLabel(preview)}, {weeklyHour(hour)} h</b>.
              Incluye los servicios completados hasta el {dateLabel(shift(preview, -day))}.
            </p>
            <p>{state.actorId
              ? 'El servidor reprograma solo los cierres pendientes. No se mueve dinero real.'
              : 'Solo en este navegador. La demo simula el cierre al abrirla o actualizarla.'}</p>
            <button type="submit" className="btn primary" disabled={busy || (day === settings.day && hour === settings.hour)}>
              Guardar horario
            </button>
          </form>
        </Modal>
      )}
    </>
  )
}
