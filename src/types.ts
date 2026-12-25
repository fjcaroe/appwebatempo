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
  replacement?: boolean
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
  card: 'credit' | 'debit'
  status: Status
  createdAt: string
  completedAt: string | null
  cancelledBy: string | null
  paid: boolean
  rating: number | null
  comment: string
}
export interface Notice {
  id: string
  userId: string
  bookingId: string
  subject: string
  body: string
  createdAt: string
  read: boolean
}
export interface State {
  documents?: ReviewDocument[]
  availability?: {serviceId:string; areaId:string; slots:string[]}[]
  coverage?: {userId:string; serviceIds:string[]; areaIds:string[]; days:number[]; start:string; end:string}[]
  /** Presente únicamente cuando el servidor asigna la identidad de la sesión. */
  actorId?: string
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
  | {
      type: 'register'
      name: string
      email: string
      phone: string
      birth: string
      role: 'client' | 'provider'
    }
  | { type: 'document'; image: string; sample: true }
  | { type: 'documentView'; id: string }
  | { type: 'documentReview'; id: string; decision: 'approved' | 'rejected'; reason: string }
  | { type: 'professional'; profile: ProfessionalProfile }
  | { type: 'verify'; userId: string }
  | {
      type: 'book'
      date: string
      time: string
      serviceId: string
      areaId: string
      card: Booking['card']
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
export interface ScreenProps {
  state: State
  actor: User
  run: (action: Action, message?: string) => Promise<ResponseData | null>
  busy: boolean
  go: (page: string) => void
}
