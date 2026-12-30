import type { Booking, State } from '../types'

export const serviceHours = Array.from({ length: 12 }, (_, i) => String(8 + i).padStart(2, '0') + ':00')
type Probe = Pick<Booking, 'serviceId' | 'areaId' | 'date' | 'time'>
type Schedule = NonNullable<State['coverage']>[number]
type Option = { date: string; time: string; count: number }

// Las fechas del servidor ya corresponden a Santiago. Avanzamos días de
// calendario en UTC para que los cambios de hora no omitan ni repitan fechas.
const asDay = (key: string) => new Date(key + 'T12:00:00Z')
const dayKey = (date: Date) => date.toISOString().slice(0, 10)
const slot = (b: Pick<Booking, 'date' | 'time'>) => b.date + 'T' + b.time

export function coverageAt(state: State, probe: Probe, request?: Booking) {
  const { serviceId, areaId, date, time } = probe
  const last = asDay(state.today)
  last.setUTCDate(last.getUTCDate() + 90)
  const day = asDay(date)
  if (!state.services.some(s => s.active && s.id === serviceId) ||
      !state.areas.some(a => a.active && a.id === areaId)) return { error: 'catalog' } as const
  if (!Number.isFinite(+day) || dayKey(day) !== date || day > last || !serviceHours.includes(time) ||
      slot(probe) <= state.today + 'T' + state.now) return { error: 'date' } as const

  const providers = new Set(state.users.filter(u => u.role === 'provider' && u.verified).map(u => u.id))
  const schedules = (state.coverage ?? []).filter(p =>
    providers.has(p.userId) && p.serviceIds.includes(serviceId) && p.areaIds.includes(areaId) &&
    serviceHours.includes(p.start) && (serviceHours.includes(p.end) || p.end === '20:00') && p.start < p.end)
  const occupied = new Map<string, Set<string>>()
  const clientBusy = new Set<string>()
  for (const b of state.bookings) {
    if (b.status === 'cancelled') continue
    if (request && b.clientId === request.clientId && b.id !== request.id) clientBusy.add(slot(b))
    if (b.providerId && (b.status === 'accepted' || b.status === 'completed')) {
      const busy = occupied.get(slot(b)) ?? new Set<string>()
      busy.add(b.providerId)
      occupied.set(slot(b), busy)
    }
  }

  // Cada combinación de día de semana y hora necesita un solo cruce de fichas.
  const week = new Map<string, Schedule[]>()
  function roster(hour: string) {
    const weekday = day.getUTCDay() || 7
    const key = weekday + '/' + hour
    const saved = week.get(key)
    if (saved) return saved
    const unique = new Map<string, Schedule>()
    for (const p of schedules) {
      if (p.days.includes(weekday) && p.start <= hour && hour < p.end) unique.set(p.userId, p)
    }
    const rows = [...unique.values()]
    week.set(key, rows)
    return rows
  }

  const original = !!request && slot(request) === slot(probe)
  const taken = occupied.get(slot(probe)) ?? new Set<string>()
  const scheduled = roster(time)
  const free = scheduled.filter(p => !taken.has(p.userId)).length
  // El listado de renuncias es privado. En un reemplazo el único dato de
  // elegibilidad es el total que el servidor calcula para la solicitud original.
  const count = original ? request.eligibleCount : free
  const showNames = !request?.replacement && (!original || count === free)
  const alternatives: Option[] = []
  for (; schedules.length && day <= last && alternatives.length < 3; day.setUTCDate(day.getUTCDate() + 1)) {
    const key = dayKey(day)
    for (const hour of serviceHours) {
      const next = key + 'T' + hour
      if (next <= slot(probe) || clientBusy.has(next) || (request && next === slot(request))) continue
      const busy = occupied.get(next)
      const count = roster(hour).filter(p => !busy?.has(p.userId)).length
      if (count) alternatives.push({ date: key, time: hour, count })
      if (alternatives.length === 3) break
    }
  }
  return {
    original, count, clientBusy: clientBusy.has(slot(probe)), alternatives,
    roster: showNames ? scheduled.map(p => ({ ...p, taken: taken.has(p.userId) })) : undefined,
  }
}
