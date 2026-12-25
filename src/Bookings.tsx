import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ExternalLink,
  Inbox,
  Info,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  Star,
  Wallet,
} from 'lucide-react'
import type { Booking, ScreenProps, State, Status, User } from './types'
import { Avatar, dateLabel, Modal, money } from './ui'
import { Portrait, ProfessionalSummary } from './Professional'
import './bookings.css'

type Props = ScreenProps & { page: string; focusId?: string }
type View = 'detail' | 'request' | 'cancel' | 'complete' | 'rate' | 'contact' | 'profile'
type Dialog = { view: View; id: string }
type Open = (view: View, id: string) => void
type WithOpen = Props & { open: Open }
type ItemProps = ScreenProps & { booking: Booking; open: Open }

const labels: Record<Status, string> = {
  pending: 'Pendiente',
  accepted: 'Confirmada',
  completed: 'Completada',
  cancelled: 'Cancelada',
}
const filters: [Status | 'all', string][] = [
  ['all', 'Todas'],
  ['pending', 'Pendientes'],
  ['accepted', 'Confirmadas'],
  ['completed', 'Completadas'],
  ['cancelled', 'Canceladas'],
]
const chileDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago' })
const shortDate = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const shortMonth = new Intl.DateTimeFormat('es-CL', { month: 'short', timeZone: 'UTC' })
const day = 86400000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const when = (b: Booking) => b.date + b.time
const expired = (b: Booking, s: State) => b.status === 'pending' && when(b) <= s.today + s.now
const needsReplacement = (b: Booking) => b.status === 'pending' && b.replacement === true
const canWithdraw = (b: Booking, actor: User, state: State) =>
  !!state.actorId && actor.role === 'provider' && b.status === 'accepted' && when(b) > state.today + state.now
const active = (b: Booking) => b.status === 'pending' || b.status === 'accepted'
const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
const net = (b: Booking) => b.price - b.commission
const service = (b: Booking, state: State) => state.services.find((s) => s.id === b.serviceId)?.name
const area = (b: Booking, state: State) => state.areas.find((a) => a.id === b.areaId)?.name
const counterpart = (b: Booking, state: State, actor: User) =>
  state.users.find((u) => u.id === (actor.role === 'client' ? b.providerId : b.clientId))
const mine = (b: Booking, actor: User) =>
  actor.role === 'client' ? b.clientId === actor.id : b.providerId === actor.id
// Las reservas del piloto son privadas. Las reseñas se reciben por separado sin datos del cliente.
type Review = Pick<Booking, 'id' | 'rating' | 'comment' | 'completedAt'>
function reviews(state: State, id: string): Review[] {
  const entries = state.reviews
    ? state.reviews.filter((r) => r.providerId === id)
    : state.bookings.filter((b) => b.providerId === id && b.status === 'completed' && b.rating !== null)
  return entries.sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''))
}
// Los bloques duran una hora entre 08:00 y 20:00. Ambos campos del reloj vienen de Santiago.
const endsAt = (b: Booking) => String(Number(b.time.slice(0, 2)) + 1).padStart(2, '0') + ':00'
const readyToFinish = (b: Booking, state: State) =>
  b.status === 'accepted' && (!state.actorId || state.today + state.now >= b.date + endsAt(b))

const mean = (items: Review[]) =>
  (items.reduce((sum, b) => sum + (b.rating || 0), 0) / items.length).toLocaleString('es-CL', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })

function StatusBadge({ b, state }: { b: Booking; state: State }) {
  return (
    <span className={'bk-badge bk-' + b.status}>
      {expired(b, state) ? 'Sin asignar' : needsReplacement(b) ? 'En reemplazo' : labels[b.status]}
    </span>
  )
}

function Stars({ rating }: { rating: number }) {
  return (
    <span className="bk-stars" aria-label={rating + ' de 5 estrellas'} role="img">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={16} fill="currentColor" className={i <= rating ? 'bk-gold' : ''} />
      ))}
    </span>
  )
}

function Hint({ children }: { children: ReactNode }) {
  return (
    <div className="bk-hint">
      <Info size={17} />
      <div>{children}</div>
    </div>
  )
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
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

function DateTile({ date }: { date: string }) {
  return (
    <time className="bk-date" dateTime={date}>
      <b>{date.slice(8)}</b>
      {shortMonth.format(new Date(date)).replace('.', '')}
    </time>
  )
}

function Schedule({ b, state }: { b: Booking; state: State }) {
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

function Amounts({ b, provider, pilot }: { b: Booking; provider: boolean; pilot: boolean }) {
  return (
    <div className="bk-amounts">
      {provider ? (
        <>
          <div>
            <span>{pilot ? 'Valor simulado del servicio' : 'Valor del servicio'}</span>
            {money(b.price)}
          </div>
          <div>
            <span>Comisión</span>
            {money(-b.commission || 0)}
          </div>
          <div>
            <b>{b.status === 'cancelled' ? 'Pago anulado' : 'Tu ingreso'}</b>
            <b>{money(b.status === 'cancelled' ? 0 : net(b))}</b>
          </div>
        </>
      ) : (
        <>
          <div>
            <span>Tarjeta de {b.card === 'credit' ? 'crédito' : 'débito'} · Simulación</span>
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

function Profile({ user, state }: { user: User; state: State }) {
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

function Details({ state, actor, booking: b, open }: ItemProps) {
  const provider = actor.role === 'provider'
  const other = counterpart(b, state, actor)
  const items = other && !provider ? reviews(state, other.id) : []
  const canReview = !provider && b.status === 'completed' && b.rating === null
  const canComplete = provider && readyToFinish(b, state)
  return (
    <div className="bk-stack">
      <div className="bk-heading">
        <small>{b.id}</small>
        <StatusBadge b={b} state={state} />
      </div>
      <h3>{service(b, state)}</h3>
      <Schedule b={b} state={state} />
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
      {active(b) && (
        <button className="bk-link bk-destructive" onClick={() => open('cancel', b.id)}>
          {canWithdraw(b, actor, state) ? 'Solicitar reemplazo' : 'Cancelar reserva'}
        </button>
      )}
    </div>
  )
}

function Contact({ state, actor, booking: b }: ItemProps) {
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

function Rating({ booking: b, run, busy, close }: ItemProps & { close: () => void }) {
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
      <button className="btn primary" disabled={!rating || busy}>
        Publicar valoración
      </button>
    </form>
  )
}

function Confirm({ booking: b, actor, state, busy, run, open, cancel, close }: ItemProps & {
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

function Request({ state, actor, booking: b, busy, run, open }: ItemProps) {
  const conflict = state.bookings.some(
    (o) => o.providerId === actor.id && o.status !== 'cancelled' && when(o) === when(b),
  )
  async function accept() {
    if (
      await run(
        { type: 'accept', id: b.id },
        state.actorId
          ? 'Reserva confirmada. El cliente recibió un aviso en Sengo.'
          : 'Reserva confirmada. Se generó el correo para el cliente.',
      )
    )
      open('detail', b.id)
  }
  return (
    <div className="bk-stack">
      <div className="bk-heading">
        <small>Solicitud {b.id}</small>
        <span className={'bk-badge ' + (conflict ? 'bk-pending' : 'bk-completed')}>
          {conflict ? 'Horario ocupado' : needsReplacement(b) ? 'Reemplazo' : 'Disponible'}
        </span>
      </div>
      <h3>{service(b, state)}</h3>
      <Schedule b={b} state={state} />
      <Amounts b={b} provider pilot={!!state.actorId} />
      <Hint>
        {!actor.verified
          ? 'Tu identidad debe ser verificada antes de aceptar solicitudes.'
          : conflict
            ? 'Ya tienes un servicio confirmado en este horario.'
            : needsReplacement(b)
              ? 'El cliente necesita un reemplazo. Si aceptas, asumirás el servicio en la hora y comuna indicadas.'
            : state.actorId
              ? 'La reserva se asignará a quien acepte primero. Solo entonces podrás ver el contacto del cliente.'
              : 'El primer prestador en aceptar se queda con la reserva. El cliente recibirá una confirmación por correo en la demo.'}
      </Hint>
      <button className="btn primary" onClick={accept} disabled={busy || conflict || !actor.verified}>
        <Check size={18} />
        Aceptar solicitud
      </button>
    </div>
  )
}

function Mailbox(props: WithOpen) {
  const { actor, state, open, go } = props
  const [chosenArea, setArea] = useState('')
  const all = state.bookings
    .filter((b) => b.status === 'pending' && !expired(b, state))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const [selectedId, select] = useState(all[0]?.id || '')
  const items = all.filter((b) => !chosenArea || b.areaId === chosenArea)
  const selected = items.find((b) => b.id === selectedId) || items[0]
  function choose(id: string) {
    select(id)
    if (window.matchMedia('(max-width: 760px)').matches) open('request', id)
  }
  const document = state.documents?.find(item => item.userId === actor.id)
  if (!actor.verified)
    return (
      <>
        <div className="bk-page-title">
          <h1>Bandeja de solicitudes</h1>
        </div>
        <section className="bk-verify panel">
          <span>
            <BadgeCheck size={32} />
          </span>
          {state.actorId ? (
            <>
              <h2>{document?.status === 'pending' ? 'Tu cuenta está en revisión'
                : document?.status === 'rejected' ? 'Revisa las observaciones del equipo' : 'Completa la verificación de tu cuenta'}</h2>
              <p>Para recibir solicitudes necesitas una ficha con horarios y la aprobación de tu documento de prueba.</p>
              <button className="btn primary" onClick={() => go('documentos')}>
                {document ? 'Revisar documentos' : 'Ir a documentos'} <ArrowRight size={16} />
              </button>
              <button className="bk-link" onClick={() => go('perfil')}>
                {actor.professional ? 'Editar mi disponibilidad' : 'Completar mi perfil'}
              </button>
            </>
          ) : (
            <>
              <h2>Verificación de identidad pendiente</h2>
              <p>Tu cuenta de prestador ya está creada. Al aprobarse tu identidad podrás ver y aceptar solicitudes.</p>
              <Hint>
                Para simular la verificación, cambia a <strong>Administración</strong>, abre{' '}
                <strong>Personas</strong> y verifica la cuenta de <strong>{actor.name}</strong>.
              </Hint>
            </>
          )}
        </section>
      </>
    )
  return (
    <>
      <div className="bk-page-title">
        <div>
          <h1>Bandeja de solicitudes</h1>
          <p>
            {all.length === 1 ? '1 solicitud disponible' : all.length + ' solicitudes disponibles'} · Más
            recientes primero
          </p>
        </div>
        <label className="bk-location">
          <MapPin size={17} />
          <select
            className="input"
            aria-label="Filtrar por comuna"
            value={chosenArea}
            onChange={(e) => setArea(e.target.value)}
          >
            <option value="">Todas las comunas</option>
            {state.areas
              .filter((a) => a.active || all.some((b) => a.id === b.areaId) || chosenArea === a.id)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>
      </div>
      {selected ? (
        <div className="bk-inbox">
          <section className="bk-mail-list panel" aria-label="Solicitudes disponibles">
            {items.map((b) => (
              <button
                key={b.id}
                className="bk-mail"
                aria-pressed={selected.id === b.id}
                onClick={() => choose(b.id)}
              >
                <DateTile date={b.date} />
                <span className="bk-mail-info">
                  <b>{service(b, state)}</b>
                  <span>
                    <MapPin size={14} />
                    {area(b, state)}
                    <i />
                    <Clock3 size={14} />
                    {b.time} h
                  </span>
                  <small>
                    {needsReplacement(b) && 'Reemplazo · '}{b.id} · Ingreso de {money(net(b))}
                  </small>
                </span>
                <ChevronRight size={18} />
              </button>
            ))}
          </section>
          <section className="bk-reading panel" aria-label="Detalle de la solicitud">
            <Request {...props} booking={selected} />
          </section>
        </div>
      ) : (
        <Empty title={chosenArea ? 'Sin solicitudes en esta comuna'
          : state.actorId && !actor.professional ? 'Define tu disponibilidad' : 'Estás al día'}>
          {chosenArea ? (
            <button className="bk-link" onClick={() => setArea('')}>
              Ver todas las comunas
            </button>
          ) : (
            <>
              {state.actorId ? (
                <>
                  <p>{actor.professional
                    ? 'Aquí verás servicios de tus comunas que coincidan con tus horarios libres.'
                    : 'Guarda tus servicios, comunas y horario de atención para empezar a recibir solicitudes.'}</p>
                  <button className="bk-link" onClick={() => go('perfil')}>
                    {actor.professional ? 'Revisar mi disponibilidad' : 'Completar mi perfil'} <ArrowRight size={16} />
                  </button>
                </>
              ) : <p>Las nuevas solicitudes aparecerán aquí.</p>}
              <button className="bk-link" onClick={() => go('agenda')}>
                Ir a mi agenda <ArrowRight size={16} />
              </button>
            </>
          )}
        </Empty>
      )}
    </>
  )
}

function History({ state, actor, go, open }: WithOpen) {
  const [filter, setFilter] = useState<'all' | Status>('all')
  const [search, setSearch] = useState('')
  const provider = actor.role === 'provider'
  const bookings = state.bookings.filter((b) => mine(b, actor))
  const items = bookings
    .filter((b) => {
      if (filter !== 'all' && b.status !== filter) return false
      const text = [
        area(b, state),
        service(b, state),
        b.id,
        counterpart(b, state, actor)?.name,
        b.date,
        b.time,
        needsReplacement(b) ? 'reemplazo' : '',
      ].join(' ')
      return normalize(text).includes(normalize(search.trim()))
    })
    .sort((a, b) => {
      if (active(a) !== active(b)) return active(a) ? -1 : 1
      return active(a) ? when(a).localeCompare(when(b)) : when(b).localeCompare(when(a))
    })
  const cta = (
    <button className="btn primary" onClick={() => go(provider ? 'bandeja' : 'reservar')}>
      {provider ? (
        <>
          <Inbox size={18} />
          Ver solicitudes
        </>
      ) : (
        <>
          <Plus size={18} />
          Nueva reserva
        </>
      )}
    </button>
  )
  return (
    <>
      <div className="bk-page-title">
        <div>
          <h1>{provider ? 'Mi agenda' : 'Mis reservas'}</h1>
          {provider && (
            <button className="bk-link" onClick={() => open('profile', '')}>
              Ver mi perfil público <ArrowRight size={15} />
            </button>
          )}
        </div>
        {cta}
      </div>
      {!!bookings.length && (
        <div className="bk-tools">
          <div className="bk-tabs" role="group" aria-label="Filtrar por estado">
            {filters
              .filter(([key]) => !provider || key !== 'pending')
              .map(([key, label]) => (
                <button key={key} onClick={() => setFilter(key)} aria-pressed={filter === key}>
                  {label}
                </button>
              ))}
          </div>
          <label className="bk-search">
            <Search size={17} />
            <input
              type="search"
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar reserva"
              aria-label="Buscar reserva"
            />
          </label>
        </div>
      )}
      {items.length ? (
        <section className="bk-list panel" aria-label={provider ? 'Servicios asignados' : 'Reservas'}>
          {items.map((b) => {
            const other = counterpart(b, state, actor)
            const rate = !provider && b.status === 'completed' && b.rating === null
            const complete = provider && readyToFinish(b, state)
            return (
              <article className="bk-row" key={b.id}>
                <button className="bk-row-main" onClick={() => open('detail', b.id)}>
                  <DateTile date={b.date} />
                  <span className="bk-summary">
                    <b>{service(b, state)}</b>
                    <small>
                      {area(b, state)} · {b.time} h · {b.id}
                    </small>
                  </span>
                  <span className="bk-party">
                    {other ? (
                      <>
                        <Avatar size={32} name={other.name} />
                        {other.name}
                      </>
                    ) : b.providerId ? (
                      provider ? 'Cliente' : 'Prestador'
                    ) : b.status === 'cancelled' || expired(b, state) ? (
                      'Sin asignar'
                    ) : (
                      needsReplacement(b) ? 'Buscando reemplazo' : 'Buscando prestador'
                    )}
                  </span>
                  <StatusBadge b={b} state={state} />
                  <span className={'bk-price' + (b.status === 'cancelled' ? ' bk-refunded' : '')}>
                    {money(provider ? net(b) : b.price)}
                  </span>
                  <ChevronRight size={18} />
                </button>
                {(rate || complete) && (
                  <button
                    className="bk-link bk-action"
                    onClick={() => open(rate ? 'rate' : 'complete', b.id)}
                  >
                    {rate ? (
                      <>
                        <Star size={16} />
                        Calificar servicio
                      </>
                    ) : (
                      <>
                        <CalendarCheck size={16} />
                        Marcar como completada
                      </>
                    )}
                  </button>
                )}
              </article>
            )
          })}
        </section>
      ) : (
        <Empty
          title={
            !bookings.length
              ? provider
                ? 'Tu agenda está libre'
                : 'Aún no tienes reservas'
              : 'No hay coincidencias'
          }
        >
          {bookings.length ? (
            <button
              className="bk-link"
              onClick={() => {
                setFilter('all')
                setSearch('')
              }}
            >
              Limpiar filtros
            </button>
          ) : (
            <p>
              {provider
                ? 'Acepta una solicitud para agregarla a tu agenda.'
                : 'Elige un servicio y un horario para empezar.'}
            </p>
          )}
        </Empty>
      )}
    </>
  )
}

function Earnings({ state, actor, open }: WithOpen) {
  const [offset, setOffset] = useState(0)
  const today = Date.parse(state.today)
  const start = today - (((new Date(today).getUTCDay() + 6) % 7) + offset * 7) * day
  const end = start + 6 * day
  const all = state.bookings
    .filter((b) => mine(b, actor) && b.status === 'completed' && b.completedAt)
    .map((b) => ({ b, date: chileDate.format(new Date(b.completedAt!)) }))
  const items = all
    .filter((x) => x.date >= isoDay(start) && x.date <= isoDay(end))
    .sort((a, b) => b.b.completedAt!.localeCompare(a.b.completedAt!))
  const total = items.reduce((sum, { b }) => sum + net(b), 0)
  const paid = items.reduce((sum, { b }) => sum + (b.paid ? net(b) : 0), 0)
  const fees = items.reduce((sum, { b }) => sum + b.commission, 0)
  return (
    <>
      <div className="bk-page-title">
        <div>
          <h1>Mis ingresos</h1>
          <p>Por semana de finalización · Transferencias simuladas</p>
        </div>
        <div className="bk-week">
          <button
            className="btn"
            aria-label="Semana anterior"
            disabled={!all.some((x) => x.date < isoDay(start))}
            onClick={() => setOffset(offset + 1)}
          >
            <ChevronLeft size={18} />
          </button>
          <button className="btn" title="Volver a la semana actual" onClick={() => setOffset(0)}>
            <CalendarDays size={16} />
            {shortDate.format(start)} – {shortDate.format(end)} {isoDay(end).slice(0, 4)}
          </button>
          <button
            className="btn"
            aria-label="Semana siguiente"
            disabled={!offset}
            onClick={() => setOffset(offset - 1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <section className="bk-totals panel" aria-label="Resumen semanal">
        <div>
          <span>
            <Wallet size={18} />
            Ingreso neto
          </span>
          <b>{money(total)}</b>
        </div>
        <div>
          <span>Por transferir</span>
          <b>{money(total - paid)}</b>
        </div>
        <div>
          <span>Transferido</span>
          <b>{money(paid)}</b>
        </div>
        <div>
          <span>Comisión descontada</span>
          <b>{money(fees)}</b>
        </div>
      </section>
      <h2 className="bk-section-title">Servicios completados ({items.length})</h2>
      {items.length ? (
        <section className="bk-list panel" aria-label="Desglose de ingresos">
          {items.map(({ b, date }) => (
            <button className="bk-row-main bk-earning" key={b.id} onClick={() => open('detail', b.id)}>
              <DateTile date={date} />
              <span className="bk-summary">
                <b>{service(b, state)}</b>
                <small>
                  {area(b, state)} · {b.id}
                </small>
              </span>
              <span className="bk-party">{counterpart(b, state, actor)?.name}</span>
              <span className={'bk-badge ' + (b.paid ? 'bk-completed' : 'bk-pending')}>
                {b.paid ? 'Transferido' : 'Por transferir'}
              </span>
              <b className="bk-price">{money(net(b))}</b>
              <ChevronRight size={18} />
            </button>
          ))}
        </section>
      ) : (
        <Empty title="Sin ingresos esta semana">
          <p>Aquí aparecerá el detalle de cada servicio completado.</p>
        </Empty>
      )}
    </>
  )
}

const dialogTitles: Record<View, string> = {
  detail: 'Detalle de la reserva',
  request: 'Solicitud disponible',
  cancel: '¿Cancelar la reserva?',
  complete: '¿Finalizar el servicio?',
  rate: 'Calificar servicio',
  contact: 'Contactar por WhatsApp',
  profile: 'Perfil público',
}

function BookingDialog({ dialog, close, ...props }: WithOpen & { dialog: Dialog; close: () => void }) {
  const { state, actor, open } = props
  const b = state.bookings.find((item) => item.id === dialog.id)
  const view = dialog.view
  const ownProfile = view === 'profile' && actor.role === 'provider'
  const profile = ownProfile ? actor : b && mine(b, actor) ? counterpart(b, state, actor) : undefined
  const allowed = b && mine(b, actor)
  let content: ReactNode
  if (view === 'profile' && profile) content = <Profile user={profile} state={state} />
  else if (
    view === 'request' &&
    b?.status === 'pending' &&
    !expired(b, state) &&
    actor.role === 'provider' &&
    actor.verified
  ) {
    content = <Request {...props} booking={b} />
  } else if (b && allowed) {
    const item = { ...props, booking: b }
    if (view === 'detail') content = <Details {...item} />
    if (view === 'rate' && b.status === 'completed' && b.rating === null && actor.role === 'client')
      content = <Rating {...item} close={close} />
    if (view === 'contact' && b.status === 'accepted') content = <Contact {...item} />
    if (view === 'cancel' && active(b)) content = <Confirm {...item} cancel close={close} />
    if (view === 'complete' && readyToFinish(b, state) && actor.role === 'provider')
      content = <Confirm {...item} cancel={false} close={close} />
  }
  const title = view === 'cancel' && b && canWithdraw(b, actor, state) ? '¿Solicitar un reemplazo?' : dialogTitles[view]
  return (
    <Modal title={content ? title : 'Solicitud actualizada'} onClose={close}>
      {content || <Hint>La solicitud cambió de estado y esta acción ya no está disponible.</Hint>}
      {(view === 'contact' || view === 'rate' || (view === 'profile' && !ownProfile)) && allowed && (
        <button className="bk-link bk-return" onClick={() => open('detail', dialog.id)}>
          <ArrowLeft size={15} /> Volver al detalle
        </button>
      )}
    </Modal>
  )
}

function Workspace(props: Props) {
  const { page, focusId } = props
  const [dialog, setDialog] = useState<Dialog | null>(
    focusId ? { view: page === 'bandeja' ? 'request' : 'detail', id: focusId } : null,
  )
  const open: Open = (view, id) => setDialog({ view, id })
  return (
    <div className="bookings">
      {page === 'bandeja' ? (
        <Mailbox {...props} open={open} />
      ) : page === 'ingresos' ? (
        <Earnings {...props} open={open} />
      ) : (
        <History {...props} open={open} />
      )}
      {dialog && (
        <BookingDialog
          {...props}
          key={dialog.view + dialog.id}
          dialog={dialog}
          open={open}
          close={() => setDialog(null)}
        />
      )}
    </div>
  )
}

export default function Bookings(props: Props) {
  return <Workspace key={[props.actor.id, props.page, props.focusId].join('-')} {...props} />
}
