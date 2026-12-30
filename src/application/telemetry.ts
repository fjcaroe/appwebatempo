import type { Action, Role } from '../domain/types'

export type Interaction = 'help' | 'notices' | 'checkout' | 'receipt' | 'detail' | 'request' | 'contact'
  | 'paymentPending' | 'paymentRejected' | 'paymentRetry'
  | 'calendar' | 'exportWeek' | 'exportOperations' | 'example' | 'switch' | 'login' | 'logout' | 'profile'
export type DemoAction = Action['type'] | 'replace'
export type Screen = { role: Role; page: string; owner?: string }
