import { CalendarClock } from 'lucide-react'
import type { Booking, State } from '../../domain/types'
import { dateFromKey, dateLabel, money, shift } from '../../shared/ui/ui'
import { net } from '../../domain/finance/weekly'
import './weekly-payout.css'

const localStamp = new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago', hourCycle: 'h23',
})
export const weekDays = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']

// En QA la fecha la entrega la base. En demo se calcula al actualizar la agenda.
export function payoutLabel(b: Booking, state: State) {
  if (!state.weeklyPayout || b.status !== 'completed') return ''
  if (b.paid) {
    if (!b.paidAt || !b.payoutMode) return ''
    return (b.payoutMode === 'weekly' ? 'Automática' : 'Manual') + ' · ' + localStamp.format(new Date(b.paidAt))
  }
  if (!b.payoutDue) return 'Pendiente de registro manual'
  const date = dateLabel(b.payoutDue)
  if (b.payoutDue < state.weeklyPayout.nextDate) return 'En espera del cierre del ' + date
  return 'Programada · ' + date + ', ' + state.weeklyPayout.hour + ' h'
}

export default function WeeklyPayout({ state, providerId }: { state: State; providerId?: string }) {
  if (!state.weeklyPayout || (!state.actorId && !state.weeklyPayout.local)) return null
  const { nextDate, hour, local } = state.weeklyPayout
  const day = state.weekly?.day ?? (dateFromKey(nextDate).getUTCDay() || 7)
  const eligible = state.bookings.filter(b => b.status === 'completed' && !b.paid && b.payoutDue &&
    (!providerId || b.providerId === providerId))
  const next = eligible.filter(b => b.payoutDue === nextDate)
  const later = eligible.filter(b => b.payoutDue! > nextDate).sort((a,b) => a.payoutDue!.localeCompare(b.payoutDue!))
  const waiting = eligible.some(b => b.payoutDue! < nextDate)
  return (
    <section className="weekly-payout" aria-label="Próxima liquidación simulada">
      <CalendarClock size={19} aria-hidden="true" />
      <div>
        <strong>Próxima liquidación simulada · {money(net(next))}</strong>
        <p>{dateLabel(nextDate)} a las {hour} h de Santiago</p>
        <small>Cada {weekDays[day-1].toLowerCase()} · Servicios completados hasta el {dateLabel(shift(nextDate,-day))}.</small>
        {later.length > 0 && <small>Los servicios de esta semana se liquidan el {dateLabel(later[0].payoutDue!)}.</small>}
        {local && <small>Solo en este navegador. El cierre se aplica al abrir o actualizar la demo.</small>}
        {waiting && !local && <small>Hay liquidaciones anteriores por procesar. El sistema vuelve a intentarlo cada hora.</small>}
      </div>
    </section>
  )
}
