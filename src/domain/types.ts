export type Role = 'client' | 'provider' | 'admin'
export interface ProfessionalProfile {
  title: string
  bio: string
  years: number
  serviceIds: string[]
  areaIds: string[]
  days: number[]
  start: string
  end: string
  photo: string
}
export interface User {
  professional?: ProfessionalProfile | null
  id: string
  role: Role
  name: string
  email: string
  phone: string
  birth: string
  verified: boolean
  createdAt: string
}
export interface Service {
  id: string
  name: string
  price: number
  active: boolean
}
export interface Area {
  id: string
  name: string
  active: boolean
}
export type Status = 'pending' | 'accepted' | 'completed' | 'cancelled'
export type Card = 'credit' | 'debit'
export interface ReviewDocument {
  id: string
  userId: string
  status: 'pending' | 'approved' | 'rejected'
  submittedAt: string
  reviewedAt: string | null
  reviewerId?: string | null
  reason: string
}
export interface Booking {
  payoutDue?: string | null
  payoutMode?: 'manual' | 'weekly' | null
  paidAt?: string | null
  clientUntil?: string | null
  providerUntil?: string | null
  replacement?: boolean
  /** Solo en el simulador local. El piloto filtra en la base los turnos que dejó cada prestador. */
  withdrawnIds?: string[]
  eligibleCount?: number
  id: string
  clientId: string
  providerId: string | null
  serviceId: string
  areaId: string
  date: string
  time: string
  price: number
  commission: number
  /** Una solicitud pendiente oculta el medio de pago al prestador. */
  card?: Card
  status: Status
  createdAt: string
  completedAt: string | null
  cancelledBy: string | null
  paid: boolean
  rating: number | null
  comment: string
}
export interface Notice {
  mailTo?: string | null
  id: string
  userId: string
  bookingId: string
  subject: string
  body: string
  createdAt: string
  read: boolean
}
export interface BoardPost {
  id: string
  title: string
  description: string
  areaId: string
  providerName: string
  active: boolean
  createdAt: string
  slots: string[]
}
export interface BoardOffer {
  id: string
  postId: string
  date: string
  time: string
  amount: number
  status: 'pending' | 'accepted' | 'rejected' | 'booked' | 'withdrawn'
  createdAt: string
  bookingId: string | null
}
export type BoardData = {basePrice: number; posts: BoardPost[]; offers: BoardOffer[]}
export interface State {
  weeklyPayout?: { nextDate: string; hour: string; local?: true } | null
  privateForecast?: import('./forecast/forecast').Settings
  rules?: {lead: number; client: number; provider: number}
  noticeCap?: number
  weekly?: {day: number; hour: number}
  board?: BoardData
  contactEmail?: string | null
  documents?: ReviewDocument[]
  availability?: {serviceId:string; areaId:string; slots:string[]}[]
  coverage?: {userId:string; serviceIds:string[]; areaIds:string[]; days:number[]; start:string; end:string}[]
  /** Presente únicamente cuando el servidor asigna la identidad de la sesión. */
  actorId?: string
  /** En QA, el titular de la sesión se mantiene al alternar el perfil activo. */
  accountId?: string
  qaRoles?: Role[]
  reviews?: { id: string; providerId: string; rating: number; comment: string; completedAt: string }[]
  users: User[]
  services: Service[]
  areas: Area[]
  bookings: Booking[]
  notices: Notice[]
  fee: number
  today: string
  now: string
}
export type Action =
  | { type: 'bookingRules'; lead: number; client: number; provider: number; noticeCap?: number }
  | { type: 'weeklySettings'; day: number; hour: number }
  | { type: 'boardPost'; title: string; description: string; areaId: string }
  | { type: 'boardClose'; id: string }
  | { type: 'boardOffer'; postId: string; date: string; time: string; amount: number }
  | { type: 'boardDecide'; id: string; accept: boolean }
  | { type: 'boardWithdraw'; id: string }
  | { type: 'boardBook'; id: string; card: Card; amount: number }
  | { type: 'boardPrice'; price: number }
  | {
      type: 'register'
      contactEmail?: string
      name: string
      email: string
      phone: string
      birth: string
      role: 'client' | 'provider'
    }
  | { type: 'document'; image: string; sample: true }
  | { type: 'notificationEmail'; contactEmail: string }
  | { type: 'documentView'; id: string }
  | { type: 'documentReview'; id: string; decision: 'approved' | 'rejected'; reason: string }
  | { type: 'professional'; profile: ProfessionalProfile }
  | { type: 'verify'; userId: string }
  | {
      type: 'book'
      requestId?: string
      date: string
      time: string
      serviceId: string
      areaId: string
      card: Card
      price: number
    }
  | { type: 'accept' | 'complete' | 'cancel'; id: string }
  | { type: 'rate'; id: string; rating: number; comment: string }
  | { type: 'read' }
  | { type: 'payout'; ids: string[] }
  | { type: 'service'; id?: string; name: string; price: number; active: boolean }
  | { type: 'area'; id?: string; name: string; active: boolean }
  | { type: 'fee'; fee: number }
  | { type: 'reset' }
export interface ResponseData {
  image?: string
  state: State
  id?: string
}
