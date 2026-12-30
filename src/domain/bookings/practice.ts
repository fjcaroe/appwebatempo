import type { ProfessionalProfile, State, User } from '../types'

// Solo para el salto explícito de un perfil QA a otro en la misma sesión.
// No se comparte la ficha, el contacto, la foto ni el detalle de las reservas.
export type Schedule = Pick<ProfessionalProfile, 'serviceIds' | 'areaIds' | 'days' | 'start' | 'end'> & {
  occupied: Set<string>
}
export type Practice = { schedule: Schedule } | { requestId: string }

export function hasCoverage(state: State, profile: ProfessionalProfile) {
  return state.services.some(s => s.active && profile.serviceIds.includes(s.id)) &&
    state.areas.some(a => a.active && profile.areaIds.includes(a.id))
}

export function practiceSchedule(state: State, actor: User): Schedule | undefined {
  if (!state.accountId || state.actorId !== actor.id || actor.role !== 'provider' ||
      !actor.verified || !actor.professional || !state.qaRoles?.includes('client') ||
      !state.qaRoles.includes('provider') || !hasCoverage(state, actor.professional)) return
  const { serviceIds, areaIds, days, start, end } = actor.professional
  const occupied = new Set(state.bookings.filter(b => b.providerId === actor.id &&
    (b.status === 'accepted' || b.status === 'completed')).map(b => b.date + 'T' + b.time))
  return { serviceIds, areaIds, days, start, end, occupied }
}

export function fitsSchedule(schedule: Schedule, slot: string) {
  const time = slot.slice(11)
  return schedule.start <= time && time < schedule.end && !schedule.occupied.has(slot) &&
    schedule.days.includes(new Date(slot.slice(0, 10) + 'T12:00:00Z').getUTCDay() || 7)
}
