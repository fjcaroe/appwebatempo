import type { ReactNode } from 'react'
import { CalendarDays, Clock3, Inbox, Info, MapPin, Star } from 'lucide-react'
import type { Booking, Card, State, Status } from '../../domain/types'
import { dateLabel, money } from '../../shared/ui/ui'
import { area, expired, needsReplacement, net } from './bookingSelectors'

const labels: Record<Status, string> = {
  pending: 'Pendiente',
  accepted: 'Confirmada',
  completed: 'Completada',
  cancelled: 'Cancelada',
}
const shortMonth = new Intl.DateTimeFormat('es-CL', { month: 'short', timeZone: 'UTC' })
const cardNames: Record<Card, string> = { credit: 'crédito', debit: 'débito' }

export function StatusBadge({ b, state }: { b: Booking; state: State }) {
  return (
    <span className={'bk-badge bk-' + b.status}>
      {expired(b, state) ? 'Sin asignar' : needsReplacement(b) ? 'En reemplazo' : labels[b.status]}
    </span>
  )
}

export function Stars({ rating }: { rating: number }) {
  return (
    <span className="bk-stars" aria-label={rating + ' de 5 estrellas'} role="img">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={16} fill="currentColor" className={i <= rating ? 'bk-gold' : ''} />
      ))}
    </span>
  )
}

export function Hint({ children }: { children: ReactNode }) {
  return (
    <div className="bk-hint">
      <Info size={17} />
      <div>{children}</div>
    </div>
  )
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="bk-empty panel">
      <span>
        <Inbox size={26} />
      </span>
      <h2>{title}</h2>
      {children}
    </div>
  )
}

export function DateTile({ date }: { date: string }) {
  return (
    <time className="bk-date" dateTime={date}>
      <b>{date.slice(8)}</b>
      {shortMonth.format(new Date(date)).replace('.', '')}
    </time>
  )
}

export function Schedule({ b, state }: { b: Booking; state: State }) {
  return (
    <div className="bk-schedule">
      <span>
        <CalendarDays />
        {dateLabel(b.date)}
      </span>
      <span>
        <Clock3 />
        {b.time} h
      </span>
      <span>
        <MapPin />
        {area(b, state)}
      </span>
    </div>
  )
}

export function Amounts({ b, provider, pilot }: { b: Booking; provider: boolean; pilot: boolean }) {
  return (
    <div className="bk-amounts">
      {provider ? (
        <>
          <div>
            <span>{pilot ? 'Bruto simulado del servicio' : 'Bruto del servicio'}</span>
            {money(b.price)}
          </div>
          <div>
            <span>Comisión por usar Sengo</span>
            {money(b.status === 'cancelled' ? 0 : -b.commission || 0)}
          </div>
          <div>
            <b>{b.status === 'cancelled' ? 'Pago anulado' : 'Tu ingreso líquido'}</b>
            <b>{money(b.status === 'cancelled' ? 0 : net(b))}</b>
          </div>
        </>
      ) : (
        <>
          <div>
            <span>{b.card ? 'Tarjeta de ' + cardNames[b.card] + ' · Simulación' : 'Pago simulado'}</span>
            {money(b.price)}
          </div>
          <div>
            <b>{b.status === 'cancelled' ? 'Total reembolsado' : 'Total pagado'}</b>
            <b>{money(b.price)}</b>
          </div>
        </>
      )}
    </div>
  )
}
