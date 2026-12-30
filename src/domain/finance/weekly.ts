import type { Booking, State } from '../types'

const santiago = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago' })
export const dayOf = (iso: string) => santiago.format(new Date(iso))
export const weeklyHour = (hour: number) => String(hour).padStart(2, '0') + ':00'
const weekDay = (date: string) => new Date(date + 'T12:00:00Z').getUTCDay() || 7
const plusDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)

// Días civiles de Santiago. Sumar días sobre la fecha evita desajustes al cambiar de hora.
export function nextPayout(today: string, now: string, settings: NonNullable<State['weekly']>) {
  const offset = settings.day - weekDay(today)
  const hour = weeklyHour(settings.hour)
  const passed = offset < 0 || (offset === 0 && hour <= now)
  return { nextDate: plusDays(today, offset + (passed ? 7 : 0)), hour }
}

export function scheduledDay(completedAt: string, day: number) {
  const finished = dayOf(completedAt)
  return plusDays(finished, 7 - weekDay(finished) + day)
}

export const total = (items: Booking[], field: 'price' | 'commission' = 'price') =>
  items.reduce((sum, item) => sum + item[field], 0)
export const net = (items: Booking[]) => total(items) - total(items, 'commission')

function amounts(charges: Booking[], completed: Booking[]) {
  const refunded = charges.filter(b => b.status === 'cancelled')
  const gross = total(charges)
  const refunds = total(refunded)
  const services = total(completed)
  const commission = total(completed, 'commission')
  const providerNet = services - commission
  const transferred = net(completed.filter(b => b.paid))
  return {
    transactions: charges.length, gross, refundCount: refunded.length, refunds, collected: gross - refunds,
    finished: completed.length, services, commission, providerNet, transferred, due: providerNet - transferred,
  }
}

// La recaudación se agrupa por cobro original, incluso si el reembolso ocurre después.
// Solo al finalizar el servicio se reconoce la comisión y el líquido del prestador.
export function weeklyClose(bookings: Booking[], dates: string[]) {
  const days = new Map(dates.map(day => [day, { charges: [] as Booking[], completed: [] as Booking[] }]))
  const charges: Booking[] = []
  const completed: Booking[] = []
  for (const booking of bookings) {
    const billed = days.get(dayOf(booking.createdAt))
    if (billed) {
      charges.push(booking)
      billed.charges.push(booking)
    }
    if (booking.status === 'completed' && booking.completedAt) {
      const done = days.get(dayOf(booking.completedAt))
      if (done) {
        completed.push(booking)
        done.completed.push(booking)
      }
    }
  }
  return {
    charges, completed, totals: amounts(charges, completed),
    daily: Array.from(days, ([date, items]) => ({ date, ...amounts(items.charges, items.completed) })),
  }
}

export function closingCsv(report: ReturnType<typeof weeklyClose>) {
  // Solo fechas ISO, encabezados fijos y enteros de CLP. Sin texto aportado por usuarios.
  const row = (label: string, a: ReturnType<typeof amounts>) => {
    const numbers = [a.transactions, a.gross, a.refundCount, a.refunds, a.collected,
      a.finished, a.services, a.commission, a.transferred, a.due, a.providerNet]
    if (!numbers.every(Number.isSafeInteger)) throw Error('Montos inválidos en el cierre.')
    return [label, ...numbers].join(';')
  }
  const lines = [
    ['Día en Santiago (simulación)', 'Cobros', 'Cobros brutos por cuenta de prestadores CLP', 'Reembolsos',
      'Reembolsado por fecha de cobro CLP', 'Recaudación tras reembolsos CLP', 'Servicios finalizados',
      'Bruto de servicios finalizados CLP', 'Ingreso de Sengo por comisión CLP',
      'Ya transferido por fecha de finalización CLP', 'Por transferir CLP', 'Líquido de prestadores CLP'].join(';'),
    ...report.daily.map(d => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) throw Error('Fecha inválida en el cierre.')
      return row(d.date, d)
    }),
    row('Total del período', report.totals),
  ]
  return '\uFEFF' + lines.join('\r\n')
}
