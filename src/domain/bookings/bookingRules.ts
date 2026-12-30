import type { Booking, Role, State } from '../types'

export const exampleRules = { lead: 60, client: 120, provider: 240 }
// Fechas y horas civiles de Santiago, independientes de la zona del navegador.
function minute(stamp: string) {
  return Date.parse(stamp + ':00Z') / 60000
}
const current = (s: State) => s.today + 'T' + s.now
export function meetsLead(s: State, date: string, time: string) {
  const stamp = date + 'T' + time
  return stamp > current(s) && (!s.rules?.lead || minute(stamp) - minute(current(s)) >= s.rules.lead)
}
export function freezeDeadlines(s: State, date: string, time: string) {
  const start = minute(date + 'T' + time)
  const cap = Math.max(0, Math.floor((start - minute(current(s))) * (s.noticeCap ?? 50) / 100))
  const until = (notice: number) => new Date((start - Math.min(notice, cap)) * 60000).toISOString().slice(0, 16)
  return { clientUntil: until(s.rules?.client ?? 0), providerUntil: until(s.rules?.provider ?? 0) }
}
export function cancellationDeadline(b: Booking, role: Role) {
  if (role === 'provider') return b.providerUntil
  if (b.status === 'pending') return null
  return b.clientUntil
}
export function canCancel(s: State, b: Booking, role: Role) {
  const cutoff = cancellationDeadline(b, role)
  return !cutoff || current(s) < cutoff
}
export function localDeadline(stamp: string) {
  return stamp.slice(0,10).split('-').reverse().join('/') + ' a las ' + stamp.slice(11,16)
}
export function duration(minutes: number) {
  return [Math.floor(minutes/60) && Math.floor(minutes/60) + ' h', minutes%60 && (minutes%60) + ' min'].filter(Boolean).join(' ') || '0 min'
}
