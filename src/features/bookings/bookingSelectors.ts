import type { Booking, State, User } from '../../domain/types'

export const chileDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago' })
export const when = (b: Booking) => b.date + b.time
export const expired = (b: Booking, s: State) => b.status === 'pending' && when(b) <= s.today + s.now
export const needsReplacement = (b: Booking) => b.status === 'pending' && b.replacement === true
export const canWithdraw = (b: Booking, actor: User, state: State) =>
  actor.role === 'provider' && b.providerId === actor.id && b.status === 'accepted' && when(b) > state.today + state.now
export const active = (b: Booking) => b.status === 'pending' || b.status === 'accepted'
export const net = (b: Booking) => b.price - b.commission
export const service = (b: Booking, state: State) => state.services.find((s) => s.id === b.serviceId)?.name
export const area = (b: Booking, state: State) => state.areas.find((a) => a.id === b.areaId)?.name
export const counterpart = (b: Booking, state: State, actor: User) =>
  state.users.find((u) => u.id === (actor.role === 'client' ? b.providerId : b.clientId))
export const mine = (b: Booking, actor: User) =>
  actor.role === 'client' ? b.clientId === actor.id : b.providerId === actor.id
// Las reservas del piloto son privadas. Las reseñas se reciben por separado sin datos del cliente.
type Review = Pick<Booking, 'id' | 'rating' | 'comment' | 'completedAt'>
export function reviews(state: State, id: string): Review[] {
  const entries = state.reviews
    ? state.reviews.filter((r) => r.providerId === id)
    : state.bookings.filter((b) => b.providerId === id && b.status === 'completed' && b.rating !== null)
  return entries.sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''))
}
// Los bloques duran una hora entre 08:00 y 20:00. Ambos campos del reloj vienen de Santiago.
export const endsAt = (b: Booking) => String(Number(b.time.slice(0, 2)) + 1).padStart(2, '0') + ':00'
export const readyToFinish = (b: Booking, state: State) =>
  b.status === 'accepted' && (!state.actorId || state.today + state.now >= b.date + endsAt(b))

export const mean = (items: Review[]) =>
  (items.reduce((sum, b) => sum + (b.rating || 0), 0) / items.length).toLocaleString('es-CL', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })
