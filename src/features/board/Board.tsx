import { useState, type FormEvent } from 'react'
import { ArrowRight, CalendarDays, Check, MapPin, Plus, Store } from 'lucide-react'
import type { Action, Area, BoardData, BoardOffer, BoardPost } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'
import { dateLabel, Modal, money } from '../../shared/ui/ui'
import { useServices } from '../../shared/services'
import PaymentDemo from '../payments/PaymentDemo'
import { freezeDeadlines, localDeadline, meetsLead } from '../../domain/bookings/bookingRules'
import './board.css'

type Props = ScreenProps & { viewBooking?: (id: string) => void }
type Dialog =
  | { type: 'publish' | 'price' }
  | { type: 'offer' | 'close'; postId: string }
  | { type: 'accept' | 'reject' | 'withdraw' | 'pay'; offer: BoardOffer }
type BoardAction = Extract<Action, { type: `board${string}` }>
type Save = (action: BoardAction) => void

const maxPrice = 9999999
const clean = (text: string) => text.trim().replace(/\s+/g, ' ')
const privateInfo = /[<>@]|https?:|www\.|[a-z0-9]\.[a-z]{2,}|[0-9](?:[ .()+-]{0,3}[0-9]){6}/i
const open = (o: BoardOffer) => o.status === 'pending' || o.status === 'accepted'
const key = (date: string, time: string) => date + 'T' + time
const slot = (o: BoardOffer) => key(o.date, o.time)
const labels = {
  pending: 'Por responder', accepted: 'Aceptada · Falta el pago', rejected: 'Rechazada',
  booked: 'Reserva creada', withdrawn: 'Retirada',
}

function ProviderAmounts({ amount, fee, commission }: { amount: number; fee: number; commission?: number }) {
  const charge = commission ?? Math.round(amount * fee / 100)
  return <dl className="board-costs" aria-label="Desglose de la oferta">
    <div><dt>Oferta del cliente</dt><dd>{money(amount)}</dd></div>
    <div>
      <dt>Comisión de uso de Sengo{commission === undefined && ' (' + fee + ' %)'}</dt>
      <dd>{charge > 0 && '−'}{money(charge)}</dd>
    </div>
    <div><dt>{commission === undefined ? 'Neto estimado a recibir' : 'Neto del servicio'}</dt><dd>{money(amount - charge)}</dd></div>
  </dl>
}

function Publish({ areas, busy, save, catalog }: {
  areas: Area[]; busy: boolean; save: Save; catalog: string[]
}) {
  const [error, setError] = useState('')
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const values = new FormData(e.currentTarget)
    const title = clean(String(values.get('title') ?? ''))
    const description = clean(String(values.get('description') ?? ''))
    const areaId = String(values.get('areaId') ?? '')
    if (title.length < 4 || title.length > 60) return setError('El nombre debe tener entre 4 y 60 caracteres.')
    if (description.length < 8 || description.length > 350)
      return setError('Explica el servicio en 8 a 350 caracteres.')
    if (!/\p{L}/u.test(title) || !/\p{L}/u.test(description))
      return setError('Incluye palabras en el nombre y la descripción.')
    if (catalog.some(name => clean(name).toLowerCase() === title.toLowerCase()))
      return setError('Este servicio ya se ofrece en el catálogo. Elige otro para el mural.')
    if (privateInfo.test(title) || privateInfo.test(description))
      return setError('Quita teléfonos, correos, enlaces y los signos < o >.')
    if (!areas.some(a => a.id === areaId)) return setError('Elige una comuna disponible.')
    save({ type: 'boardPost', title, description, areaId })
  }
  return <form className="board-form" onSubmit={submit} onChange={() => setError('')} noValidate>
    <label className="field">Nombre del servicio
      <input className="input" name="title" placeholder="Ej. Paseo de perros" required maxLength={60} />
    </label>
    <label className="field">¿Qué incluye?
      <textarea className="input" name="description" rows={3} required maxLength={350}
        placeholder="Ej. Paseo de una hora por el barrio." />
    </label>
    <p>Evita datos personales y enlaces. El cliente verá tu nombre y tus horarios disponibles.</p>
    <label className="field">Comuna
      <select className="input" name="areaId" required>
        {areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="btn primary" disabled={busy}>Publicar en el mural</button>
  </form>
}

function pesos(value: string) {
  const amount = value.trim()
  if (!/^(?:\d{1,7}|\d{1,3}(?:\.\d{3}){1,2})$/.test(amount)) return 0
  return Number(amount.replaceAll('.', ''))
}

function AmountForm({ base, busy, save, post, slots = [] }: {
  base: number; busy: boolean; save: Save; post?: BoardPost; slots?: string[]
}) {
  const [value, setValue] = useState(String(base))
  const [day, setDay] = useState(slots[0]?.slice(0, 10) || '')
  const [hour, setHour] = useState('')
  const [error, setError] = useState('')
  const dates = [...new Set(slots.map(s => s.slice(0, 10)))]
  const times = slots.filter(s => s.startsWith(day + 'T')).map(s => s.slice(11))
  const minimum = post ? base : 1
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const amount = pesos(value)
    if (post && !slots.includes(key(day, hour))) return setError('Elige un horario disponible.')
    if (amount < minimum || amount > maxPrice)
      return setError('Ingresa un monto entre ' + money(minimum) + ' y ' + money(maxPrice) + ' sin decimales.')
    if (post) save({ type: 'boardOffer', postId: post.id, date: day, time: hour, amount })
    else save({ type: 'boardPrice', price: amount })
  }
  return <form className="board-form" onSubmit={submit} onChange={() => setError('')} noValidate>
    {post ? <>
      <label className="field">Próximos días disponibles
        <select className="input" value={dates.includes(day) ? day : ''} onChange={e => {
          setDay(e.target.value)
          setHour('')
        }}>
          {!dates.includes(day) && <option value="" disabled>Elige otro día</option>}
          {dates.map(d => <option key={d} value={d}>{dateLabel(d)}</option>)}
        </select>
      </label>
      <fieldset className="board-hours">
        <legend>Hora de inicio en Santiago</legend>
        <div>{times.map(t => <button key={t} type="button" className="btn" aria-pressed={hour === t}
          onClick={() => { setHour(t); setError('') }}>{t}</button>)}</div>
        {!!hour && !times.includes(hour) && <p role="alert">Esta hora ya no está disponible.</p>}
      </fieldset>
    </> : <p>El mínimo actual es {money(base)}. El cambio solo se aplicará a ofertas nuevas del mural.</p>}
    <label className="field">{post ? 'Tu oferta en pesos' : 'Nuevo mínimo en pesos'}
      <input name="amount" className="input" inputMode="numeric" value={value} maxLength={12}
        onFocus={e => e.currentTarget.select()} onChange={e => setValue(e.target.value)} required />
    </label>
    {post && <p>Mínimo {money(base)}. El pago de prueba se hace después de que acepten tu oferta.</p>}
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="btn primary" disabled={busy || (!post && pesos(value) === base)}>
      {post ? 'Enviar oferta' : 'Guardar mínimo'}
      {pesos(value) >= minimum && pesos(value) <= maxPrice && ' de ' + money(pesos(value))}
    </button>
  </form>
}

const prompts = {
  publish: 'Publicar un servicio', price: 'Tarifa base del mural', close: '¿Cerrar este aviso?',
  offer: 'Hacer una oferta', pay: 'Confirmar reserva', withdraw: '¿Retirar esta oferta?',
  accept: '¿Aceptar esta oferta?', reject: '¿Rechazar esta oferta?',
}

function BoardContent({ state, actor, board, run, busy, go, viewBooking, viewActivity }: Props & { board: BoardData }) {
  const { interaction } = useServices()
  const { basePrice, posts, offers } = board
  const client = actor.role === 'client'
  const provider = actor.role === 'provider'
  const live = (offer: BoardOffer) => open(offer) && meetsLead(state, offer.date, offer.time)
  const inProgress = offers.filter(live)
  const needsAction = (offer: BoardOffer) => live(offer) &&
    (client ? offer.status === 'accepted' : provider && offer.status === 'pending')
  const waiting = inProgress.filter(needsAction).length
  const [showOffers, setShowOffers] = useState(waiting > 0)
  const [firstOffer, setFirstOffer] = useState('')
  const [areaId, setArea] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [limit, setLimit] = useState(10)
  const areas = new Map(state.areas.map(a => [a.id, a.name]))
  const availableAreas = state.areas.filter(a => a.active &&
    (!state.actorId || actor.professional?.areaIds.includes(a.id)))
  const active = posts.filter(p => p.active)
  const canPublish = provider && actor.verified && availableAreas.length > 0 && active.length < 5
  const byId = new Map(posts.map(p => [p.id, p]))
  const booked = new Set(state.bookings.filter(b => b.clientId === actor.id && b.status !== 'cancelled')
    .map(b => key(b.date, b.time)))
  const available = (p: BoardPost) => p.slots.filter(s => meetsLead(state,s.slice(0,10),s.slice(11)) && !booked.has(s)).sort((a, b) => a.localeCompare(b, 'en'))
  const visiblePosts = (client ? active : posts).filter(p => !areaId || p.areaId === areaId)
    .sort((a, b) => Number(b.active) - Number(a.active) || b.createdAt.localeCompare(a.createdAt))
  const priority = (o: BoardOffer) => o.id === firstOffer && live(o) ? 3 : needsAction(o) ? 2 : live(o) ? 1 : 0
  const visibleOffers = [...offers].sort((a,b) => priority(b) - priority(a) || b.createdAt.localeCompare(a.createdAt))
  const offer = dialog && 'offer' in dialog ? offers.find(o => o.id === dialog.offer.id) : undefined
  const post = dialog && 'postId' in dialog ? byId.get(dialog.postId) : offer && byId.get(offer.postId)
  const slots = post && client ? available(post) : []
  const stale = dialog && 'offer' in dialog && (!offer || dialog.offer.status !== offer.status ||
    dialog.offer.amount !== offer.amount || slot(dialog.offer) !== slot(offer) || offer.postId !== dialog.offer.postId)
  const canPay = (o: BoardOffer, p?: BoardPost) => client && o.status === 'accepted' && p?.active &&
    available(p).includes(slot(o))
  const visit = (id: string) => {
    if (actor.role === 'admin') viewActivity?.(id)
    else if (viewBooking) viewBooking(id)
    else go(client ? 'reservas' : 'agenda')
  }
  function choose(offers: boolean, first = '') {
    setShowOffers(offers)
    setFirstOffer(first)
    setLimit(10)
  }
  async function save(action: BoardAction) {
    if (busy) return
    const result = await run(action, {
      boardPost: 'Servicio publicado.', boardOffer: 'Oferta enviada. Revisa aquí la respuesta.',
      boardPrice: 'Tarifa base actualizada.', boardClose: 'Aviso cerrado.', boardWithdraw: 'Oferta retirada.',
      boardDecide: 'Respuesta guardada.', boardBook: 'Reserva confirmada.',
    }[action.type])
    if (!result) return
    setDialog(null)
    if (action.type === 'boardPost') { setArea(''); choose(false) }
    if (action.type === 'boardOffer') choose(true, result.id)
    if (action.type === 'boardBook' && result.id) { interaction('receipt'); visit(result.id) }
  }

  const summary = (p: BoardPost) => <div className="board-info">
    <h3>{p.title}</h3>
    <span><MapPin size={17} aria-hidden="true" />{areas.get(p.areaId)}{!provider && ' · ' + p.providerName}</span>
  </div>
  const schedule = (o: BoardOffer) => <span className="board-date"><CalendarDays size={18} aria-hidden="true" />
    {dateLabel(o.date)} · {o.time} h</span>
  const changed = <p role="alert">La información cambió. Cierra esta ventana y revisa el mural.</p>
  function form(d: Dialog) {
    if (d.type === 'publish') return canPublish
      ? <Publish areas={availableAreas} busy={busy} save={save}
          catalog={state.services.filter(s => s.active).map(s => s.name)} /> : changed
    if (d.type === 'price') return <AmountForm base={basePrice} busy={busy} save={save} />
    if (!post || !post.active || stale) return changed
    if (d.type === 'offer') return slots.length && inProgress.length < 10 && !inProgress.some(o => o.postId === post.id)
      ? <AmountForm base={basePrice} busy={busy} save={save} post={post} slots={slots} /> : changed
    if (d.type === 'close') return <>
      <p>Se retirarán las ofertas sin pago. Las reservas ya confirmadas se mantienen.</p>
      <button className="btn danger" disabled={busy} onClick={() => save({ type: 'boardClose', id: post.id })}>Sí, cerrar aviso</button>
    </>
    if (!offer || !open(offer) || (d.type !== 'withdraw' && !live(offer))) return changed
    const { id, amount } = offer
    if (d.type === 'pay') return canPay(offer, post)
      ? <>{state.rules && <p>Si confirmas ahora, podrás cancelar antes del {localDeadline(freezeDeadlines(state,offer.date,offer.time).clientUntil)} (Santiago).</p>}
        <PaymentDemo amount={amount} busy={busy} disabled={false} blocked={false} hosted={false}
          onHosted={() => {}} onApproved={card => save({ type: 'boardBook', id, amount, card })} /></>
      : changed
    if (d.type === 'withdraw') return <>
      <p>La oferta quedará sin efecto. No se realizará ningún cobro.</p>
      <button className="btn danger" disabled={busy} onClick={() => save({ type: 'boardWithdraw', id })}>Sí, retirar oferta</button>
    </>
    const accept = d.type === 'accept'
    return <>
      <p>{accept ? 'La hora se reserva y la comisión se calcula cuando el cliente paga.' : 'El cliente verá tu rechazo en el mural.'}</p>
      <button className={'btn ' + (accept ? 'primary' : 'danger')} disabled={busy}
        onClick={() => save({ type: 'boardDecide', id, accept })}>
        {accept ? 'Sí, aceptar oferta' : 'Sí, rechazar oferta'}
      </button>
    </>
  }

  return <section className="board">
    <header className="board-top">
      <div>
        <h1>Mural de servicios</h1>
        <p>{client ? 'Elige un servicio y ofrece desde ' + money(basePrice) + '.' :
          provider ? 'Publica un servicio que no esté en el catálogo. Recibe ofertas desde ' + money(basePrice) + '.'
            : 'Revisa los avisos y las ofertas. Tarifa base de ' + money(basePrice) + '.'}</p>
      </div>
      {canPublish && <button className="btn primary" onClick={() => setDialog({ type: 'publish' })}>
        <Plus size={19} aria-hidden="true" /> Publicar un servicio</button>}
      {actor.role === 'admin' && <button className="btn" onClick={() => setDialog({ type: 'price' })}>Cambiar tarifa base</button>}
    </header>
    {provider && !canPublish && <div className="board-note">
      {!actor.verified ? <>
        <p>Necesitas verificar tu identidad para publicar.</p>
        {state.actorId && <button className="btn" onClick={() => go('documentos')}>Ver documentos</button>}
      </> : !availableAreas.length ? <>
        <p>Agrega una comuna y tu horario de atención antes de publicar.</p>
        {state.actorId && <button className="btn" onClick={() => go('perfil')}>Completar perfil</button>}
      </> : <p>Ya tienes 5 avisos activos. Cierra uno para publicar otro.</p>}
    </div>}
    <div className="board-tools">
      <div className="board-switch" role="group" aria-label="Contenido del mural">
        <button aria-pressed={!showOffers} onClick={() => choose(false)}>
          {client ? 'Servicios' : provider ? 'Mis avisos' : 'Avisos'}
        </button>
        <button aria-pressed={showOffers} onClick={() => choose(true)}>
          {client ? 'Mis ofertas' : provider ? 'Ofertas recibidas' : 'Ofertas'}
          {waiting > 0 && <span aria-label={waiting + ' por atender'}>{waiting}</span>}
        </button>
      </div>
      {!showOffers && <select aria-label="Filtrar por comuna" className="input" value={areaId} onChange={e => {
        setArea(e.target.value); setLimit(10)
      }}>
        <option value="">Todas las comunas</option>
        {state.areas.filter(a => a.active || posts.some(p => p.areaId === a.id))
          .map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>}
    </div>
    {!showOffers && client && inProgress.length >= 10 &&
      <p className="board-note">Ya tienes 10 ofertas en curso. Revisa tus ofertas antes de enviar otra.</p>}
    {!(showOffers ? offers : visiblePosts).length ? <div className="board-empty panel">
      <Store size={32} aria-hidden="true" />
      <h2>{showOffers ? 'Aún no hay ofertas' : areaId ? 'Sin avisos en esta comuna' : 'Aún no hay avisos'}</h2>
      {client && <button className="btn" onClick={() => showOffers ? choose(false) : areaId ? setArea('') : go('reservar')}>
        {showOffers ? 'Ver servicios' : areaId ? 'Ver todas las comunas' : 'Ir al catálogo'}
      </button>}
    </div> : <div className="board-grid">
      {!showOffers && visiblePosts.slice(0, limit).map(p => {
        const current = client && inProgress.find(o => o.postId === p.id)
        const hasHours = client && available(p).length > 0
        const count = inProgress.filter(o => o.postId === p.id).length
        return <article className="board-card panel" key={p.id} aria-label={p.title}>
          {summary(p)}
          <p>{p.description}</p>
          <div className="board-bottom">
            {client ? current ? <button className="btn" onClick={() => choose(true, current.id)}>
              Ver mi oferta <ArrowRight size={17} aria-hidden="true" />
            </button> : <>
              <strong>{hasHours ? 'Desde ' + money(basePrice) : 'Sin horarios disponibles'}</strong>
              {hasHours && <button className="btn primary" disabled={busy || inProgress.length >= 10}
                onClick={() => setDialog({ type: 'offer', postId: p.id })}>Hacer una oferta</button>}
            </> : p.active ? <>
              <strong>{count ? count === 1 ? '1 oferta en curso' : count + ' ofertas en curso' : 'Aviso activo'}</strong>
              <button className="btn" disabled={busy} onClick={() => setDialog({ type: 'close', postId: p.id })}>Cerrar aviso</button>
            </> : <strong>Aviso cerrado</strong>}
          </div>
        </article>
      })}
      {showOffers && visibleOffers.slice(0, limit).map(o => {
        const p = byId.get(o.postId)
        const active = p?.active && live(o)
        const expired = open(o) && !live(o)
        const booking = o.bookingId ? state.bookings.find(b => b.id === o.bookingId) : undefined
        const status = booking?.status === 'cancelled' ? 'Reserva cancelada' : expired ? 'Vencida' : labels[o.status]
        const showAmounts = provider && (active || (booking && booking.status !== 'cancelled'))
        return <article className="board-card panel" key={o.id} aria-label={p?.title}>
          <div className="board-status">
            <span className={needsAction(o) ? 'board-waiting' : ''}>{status}</span>
            {!showAmounts && <strong>{money(o.amount)}</strong>}
          </div>
          {p ? summary(p) : <h3>Servicio del mural</h3>}
          {schedule(o)}
          {showAmounts && <ProviderAmounts amount={booking?.price ?? o.amount} fee={state.fee} commission={booking?.commission} />}
          {client && active && o.status === 'accepted' && !canPay(o, p) && <p>La hora ya no está disponible.</p>}
          {provider && active && o.status === 'pending' && actor.verified && <div className="board-actions">
            <button className="btn primary" disabled={busy} onClick={() => setDialog({ type: 'accept', offer: o })}>
              <Check size={17} aria-hidden="true" /> Aceptar</button>
            <button className="btn" disabled={busy} onClick={() => setDialog({ type: 'reject', offer: o })}>Rechazar</button>
          </div>}
          {client && open(o) && p?.active && <div className="board-actions">
            {canPay(o, p) && <button className="btn primary" disabled={busy} onClick={() => {
              interaction('checkout')
              setDialog({ type: 'pay', offer: o })
            }}>Confirmar y pagar</button>}
            <button className="btn" disabled={busy} onClick={() => setDialog({ type: 'withdraw', offer: o })}>Retirar oferta</button>
          </div>}
          {o.bookingId && (actor.role !== 'admin' || viewActivity) &&
            <button className="btn" onClick={() => visit(o.bookingId!)}>
              {actor.role === 'admin' ? 'Ver historial' : 'Ver reserva'} {o.bookingId}
            </button>}
        </article>
      })}
    </div>}
    {(showOffers ? offers : visiblePosts).length > limit &&
      <button className="btn board-more" onClick={() => setLimit(limit + 10)}>Ver más</button>}
    {dialog && <Modal title={prompts[dialog.type]} onClose={() => !busy && setDialog(null)}>
      <div className="board-form checkout">
        {post && <div className="board-summary">
          {summary(post)}
          {offer && <>{schedule(offer)}
            {provider ? <ProviderAmounts amount={offer.amount} fee={state.fee} /> : <strong>{money(offer.amount)}</strong>}
          </>}
        </div>}
        {form(dialog)}
      </div>
    </Modal>}
  </section>
}

export function BoardPrice({ state, run, busy }: ScreenProps) {
  const [show, setShow] = useState(false)
  if (!state.board) return null
  return <section className="panel adm-section adm-fee">
    <Store size={20} aria-hidden="true" />
    <div className="adm-grow"><h2>Mínimo del mural · {money(state.board.basePrice)}</h2>
      <p>Se aplica a todas las ofertas nuevas del mural.</p></div>
    <button className="btn adm-small" onClick={() => setShow(true)}>Editar mínimo</button>
    {show && <Modal title={prompts.price} onClose={() => !busy && setShow(false)}>
      <AmountForm base={state.board.basePrice} busy={busy} save={async action => {
        if (await run(action, 'Tarifa base actualizada.')) setShow(false)
      }} />
    </Modal>}
  </section>
}

export default function Board(props: Props) {
  return props.state.board
    ? <BoardContent {...props} board={props.state.board} key={props.actor.id} />
    : <p className="board-note" role="status">El mural no está disponible en este momento. Actualiza la página.</p>
}
