import { BadgeCheck, CalendarCheck, CalendarPlus, MessageCircle, RotateCcw, Star } from 'lucide-react'
import type { State, User } from '../../domain/types'
import { canAddToCalendar } from '../../domain/bookings/calendar'
import { cancellationDeadline, canCancel, localDeadline } from '../../domain/bookings/bookingRules'
import { useServices } from '../../shared/services'
import { dateLabel } from '../../shared/ui/ui'
import { payoutLabel } from '../finance/WeeklyPayout'
import { Portrait, ProfessionalSummary } from '../providers/Professional'
import { Amounts, Hint, Schedule, Stars, StatusBadge } from './BookingParts'
import {
  active, area, canWithdraw, chileDate, counterpart, endsAt, expired, mean, needsReplacement,
  readyToFinish, reviews, service,
} from './bookingSelectors'
import type { ItemProps } from './bookingViews'

export function Profile({ user, state }: { user: User; state: State }) {
  const items = reviews(state, user.id)
  return (
    <div className="bk-profile">
      <div className="bk-person">
        <Portrait name={user.name} photo={user.professional?.photo} size={58} />
        <div>
          <h3>{user.name}</h3>
          {user.verified && (
            <small>
              <BadgeCheck size={16} />
              {state.actorId ? 'Prestador habilitado en Sengo' : 'Identidad verificada en la demo'}
            </small>
          )}
        </div>
      </div>
      {state.actorId && user.professional && (
        <ProfessionalSummary profile={user.professional} state={state} />
      )}
      {items.length ? (
        <>
          <div className="bk-score">
            <strong>{mean(items)}</strong>
            <Star size={21} className="bk-gold" fill="currentColor" />
            <span>{items.length === 1 ? '1 valoración' : items.length + ' valoraciones'}</span>
          </div>
          {items.map((b) => (
            <article key={b.id} className="bk-review">
              <div>
                <Stars rating={b.rating!} />
                <span>
                  {b.completedAt && dateLabel(chileDate.format(new Date(b.completedAt)))}
                </span>
              </div>
              {b.comment && <p>{b.comment}</p>}
            </article>
          ))}
        </>
      ) : (
        <p>Aún no hay valoraciones.</p>
      )}
    </div>
  )
}

export function Details({ state, actor, booking: b, open, busy, repeatBooking }: ItemProps) {
  const { interaction, downloadCalendar } = useServices()
  const provider = actor.role === 'provider'
  const other = counterpart(b, state, actor)
  const items = other && !provider ? reviews(state, other.id) : []
  const canReview = !provider && b.status === 'completed' && b.rating === null
  const canComplete = provider && readyToFinish(b, state)
  const cutoff = cancellationDeadline(b, actor.role)
  const board = b.serviceId.startsWith('mural-')
  return (
    <div className="bk-stack">
      <div className="bk-heading">
        <small>{b.id}</small>
        <StatusBadge b={b} state={state} />
      </div>
      <h3>{service(b, state)}</h3>
      <Schedule b={b} state={state} />
      {canAddToCalendar(b, actor, state) && (
        <div className="bk-calendar">
          <button type="button" className="btn" aria-describedby="bk-calendar-info"
            onClick={() => {
              downloadCalendar(b, service(b, state) || 'Reserva', area(b, state) || '')
              interaction('calendar')
            }}>
            <CalendarPlus size={18} aria-hidden="true" />Agregar al calendario
          </button>
          <small id="bk-calendar-info">Descarga el archivo .ics y ábrelo en tu calendario. Los cambios y las cancelaciones no se sincronizan.</small>
        </div>
      )}
      {other && (
        <div className="bk-person">
          <Portrait name={other.name} photo={other.professional?.photo} size={40} />
          <div>
            <small>{provider ? 'Cliente' : 'Prestador'}</small>
            <b>{other.name}</b>
          </div>
          {!provider && (
            <button className="bk-link" onClick={() => open('profile', b.id)}>
              {!!items.length && (
                <>
                  <Star className="bk-gold" size={16} fill="currentColor" />
                  {mean(items)} ·{' '}
                </>
              )}
              Ver perfil
            </button>
          )}
        </div>
      )}
      <Amounts b={b} provider={provider} pilot={!!state.actorId} />
      {b.status === 'pending' && (
        <Hint>
          {expired(b, state)
            ? 'Pasó la hora de la solicitud sin que un prestador la aceptara. Cancélala para simular el reembolso.'
            : needsReplacement(b)
              ? 'El prestador se retiró. Buscamos un reemplazo para la misma hora y al mismo precio. Te avisaremos cuando alguien acepte. Si prefieres cancelar, se simulará la devolución total.'
            : state.actorId
              ? 'En cuanto alguien acepte tu solicitud, aparecerá un aviso en la campana y podrás ver su perfil.'
              : 'En cuanto un prestador acepte tu solicitud, verás el correo de confirmación en tus notificaciones.'}
        </Hint>
      )}
      {b.status === 'cancelled' && (
        <Hint>
          {b.cancelledBy === actor.id
            ? 'Cancelaste esta reserva.'
            : 'La otra parte canceló esta reserva.'}{' '}
          Se simuló el reembolso total.
        </Hint>
      )}
      {b.status === 'completed' && provider && (
        <Hint>
          {b.completedAt && (
            <>Finalización del servicio el {dateLabel(chileDate.format(new Date(b.completedAt)))}. </>
          )}
          {b.paid
            ? 'Transferencia semanal simulada.'
            : 'Este ingreso está pendiente de la transferencia semanal simulada.'}
          {payoutLabel(b, state) && <> {payoutLabel(b, state)}.</>}
        </Hint>
      )}
      {b.rating !== null && (
        <div className="bk-review">
          <div>
            <b>{provider ? 'Valoración del cliente' : 'Tu valoración'}</b>
            <Stars rating={b.rating} />
          </div>
          {b.comment && <p>{b.comment}</p>}
        </div>
      )}
      {provider && b.status === 'accepted' && !canComplete && (
        <Hint>
          Podrás finalizar este servicio el {dateLabel(b.date)} a partir de las {endsAt(b)} h de Santiago.
        </Hint>
      )}
      {b.status === 'accepted' && other?.phone && (
        <button
          className={'btn bk-whatsapp' + (provider ? '' : ' primary')}
          onClick={() => open('contact', b.id)}
        >
          <MessageCircle size={18} />
          Contactar por WhatsApp
        </button>
      )}
      {canComplete && (
        <button className="btn primary" onClick={() => open('complete', b.id)}>
          <CalendarCheck size={18} />
          Marcar como completada
        </button>
      )}
      {canReview && (
        <button className="btn primary" onClick={() => open('rate', b.id)}>
          <Star size={18} />
          Calificar servicio
        </button>
      )}
      {actor.role === 'client' && b.clientId === actor.id && repeatBooking &&
        (b.status === 'completed' || b.status === 'cancelled') && (
          <div className="bk-repeat">
            <button type="button" className={'btn' + (canReview ? '' : ' primary')}
              disabled={busy} aria-describedby="bk-repeat-info" onClick={() => repeatBooking(b)}>
              <RotateCcw size={17} aria-hidden="true" />{board ? 'Volver al mural' : 'Volver a reservar'}
            </button>
            <small id="bk-repeat-info">{board ? 'Envía una nueva oferta si el aviso sigue disponible.' : 'Consulta nuevas horas para el mismo servicio y comuna. Podrás revisar el precio antes de confirmar.'}</small>
          </div>
        )}
      {active(b) && cutoff && <Hint>{canCancel(state, b, actor.role)
        ? (provider ? 'Puedes pedir un reemplazo antes del ' : 'Puedes cancelar antes del ') + localDeadline(cutoff) + ' (Santiago).'
        : (provider ? 'El plazo para pedir un reemplazo terminó el ' : 'El plazo para cancelar terminó el ') + localDeadline(cutoff) + ' (Santiago).'}</Hint>}
      {active(b) && canCancel(state, b, actor.role) && (
        <button className="bk-link bk-destructive" onClick={() => open('cancel', b.id)}>
          {canWithdraw(b, actor, state) ? 'Solicitar reemplazo' : 'Cancelar reserva'}
        </button>
      )}
    </div>
  )
}
