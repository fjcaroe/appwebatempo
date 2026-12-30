import type { Interaction } from './telemetry'
import type { Action, Notice, ResponseData, Role, State, User } from '../domain/types'
import type { Appointment } from '../domain/bookings/calendar'

export interface Http {
  pilotFetch(path: string, init: RequestInit): Promise<Response>
  isPaused(path: string): boolean
}

// La agenda del piloto valida el titular. La demo recibe el actor simulado.
export interface Agenda {
  load(current: State | undefined, role: Role): Promise<State>
  execute(state: State, actor: User, action: Action): Promise<ResponseData>
}

export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface Services extends Http {
  readonly checkoutStorage: KeyValueStore
  readonly launchStorage: KeyValueStore
  readonly agenda: Agenda
  interaction(event: Interaction): void
  downloadNotice(notice: Notice, to: string): void
  downloadCsv(data: string, filename: string): void
  downloadCalendar(booking: Appointment, service: string, area: string): void
}
