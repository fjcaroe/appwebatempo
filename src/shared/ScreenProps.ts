import type { Action, Booking, ResponseData, State, User } from '../domain/types'

export interface ScreenProps {
  state: State
  actor: User
  run: (action: Action, message?: string) => Promise<ResponseData | null>
  busy: boolean
  go: (page: string) => void
  repeatBooking?: (booking: Booking) => void
  viewActivity?: (reference: string) => void
}
