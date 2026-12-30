import { useState } from 'react'
import { ExternalLink, Star } from 'lucide-react'
import { Avatar, dateLabel, money } from '../../shared/ui/ui'
import { Hint, Schedule } from './BookingParts'
import { canWithdraw, counterpart, net, service } from './bookingSelectors'
import type { ItemProps } from './bookingViews'

export function Contact({ state, actor, booking: b }: ItemProps) {
  const other = counterpart(b, state, actor)
  if (!other?.phone) return <Hint>El contacto de esta reserva ya no está disponible.</Hint>
  const message = `Hola, ${other.name}. Soy ${actor.name}. Te escribo por la reserva ${b.id} en Sengo, para el ${dateLabel(b.date)} a las ${b.time} h.`
  const href = `https://wa.me/${other.phone.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`
  return (
    <div className="bk-stack">
      <div className="bk-person">
        <Avatar size={42} name={other.name} />
        <div>
          <b>{other.name}</b>
          <small>{other.phone}</small>
        </div>
      </div>
      <p className="bk-preview">{message}</p>
      <Hint>
        {state.actorId
          ? 'WhatsApp abrirá un borrador. Usa solo números de prueba autorizados y evita enviar mensajes reales.'
          : 'Esta demo usa números ficticios. El enlace abre WhatsApp con un borrador. Evita enviar el mensaje.'}
      </Hint>
      <a className="btn primary" target="_blank" rel="noopener noreferrer" href={href}>
        Abrir WhatsApp
        <ExternalLink size={16} />
      </a>
    </div>
  )
}

export function Rating({ booking: b, run, busy, close }: ItemProps & { close: () => void }) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  return (
    <form
      className="bk-stack"
      onSubmit={async (e) => {
        e.preventDefault()
        if (
          rating &&
          !busy &&
          (await run(
            { type: 'rate', id: b.id, rating, comment: comment.trim() },
            'Gracias por compartir tu experiencia.',
          ))
        )
          close()
      }}
    >
      <div className="bk-rate">
        {[1, 2, 3, 4, 5].map((i) => (
          <button
            key={i}
            type="button"
            onClick={() => setRating(i)}
            aria-label={i === 1 ? '1 estrella' : i + ' estrellas'}
            aria-pressed={i === rating}
          >
            <Star
              size={34}
              strokeWidth={1.5}
              fill="currentColor"
              className={rating >= i ? 'bk-gold' : ''}
            />
          </button>
        ))}
      </div>
      <label className="field">
        Comentario público (opcional)
        <textarea
          className="input"
          placeholder="¿Cómo fue tu experiencia?"
          rows={4}
          maxLength={500}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </label>
      <small>
        La valoración se mostrará en el perfil del prestador. Evita incluir datos personales.
      </small>
      <button type="submit" className="btn primary" disabled={!rating || busy}>
        Publicar valoración
      </button>
    </form>
  )
}

export function Confirm({ booking: b, actor, state, busy, run, open, cancel, close }: ItemProps & {
  cancel: boolean
  close: () => void
}) {
  const withdraw = cancel && canWithdraw(b, actor, state)
  async function confirm() {
    const result = await run(
      { type: cancel ? 'cancel' : 'complete', id: b.id },
      withdraw
        ? 'Te retiraste del servicio. La solicitud volvió a la bandeja de otros prestadores disponibles.'
      : cancel
        ? 'Reserva cancelada. Se simuló el reembolso.'
        : 'Servicio completado. El cliente ya puede calificarlo.',
    )
    if (result) {
      if (withdraw) close()
      else open('detail', b.id)
    }
  }
  return (
    <div className="bk-stack">
      <h3>{service(b, state)}</h3>
      <Schedule b={b} state={state} />
      {withdraw ? (
        <p>
          El servicio saldrá de tu agenda y no podrás volver a tomarlo. Avisaremos al cliente y buscaremos
          a otro prestador para la misma hora. La reserva seguirá pendiente, sin reembolso inmediato.
        </p>
      ) : cancel ? (
        <p>
          Se simulará el reembolso de {money(b.price)} al cliente.
          {b.providerId && ' La otra parte recibirá un aviso en sus notificaciones.'} Esta acción es
          definitiva.
        </p>
      ) : (
        <p>
          Se registrará el servicio como realizado y se sumarán {money(net(b))} a tus ingresos simulados
          de esta semana.{!state.actorId && ' En la demo puedes anticipar la finalización.'}
        </p>
      )}
      <button className={'btn ' + (cancel ? 'danger' : 'primary')} disabled={busy} onClick={confirm}>
        {withdraw ? 'Retirarme y buscar reemplazo' : cancel ? 'Sí, cancelar reserva' : 'Confirmar finalización'}
      </button>
      <button className="bk-link" onClick={() => open('detail', b.id)} disabled={busy}>
        {cancel ? 'Mantener reserva' : 'Volver al detalle'}
      </button>
    </div>
  )
}
