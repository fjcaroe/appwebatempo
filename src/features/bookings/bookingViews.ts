import type { Booking } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'

export type Props = ScreenProps & { page: string; focusId?: string }
export type View = 'detail' | 'request' | 'cancel' | 'complete' | 'rate' | 'contact' | 'profile'
export type Dialog = { view: View; id: string }
export type Open = (view: View, id: string) => void
export type WithOpen = Props & { open: Open }
export type ItemProps = ScreenProps & { booking: Booking; open: Open }
