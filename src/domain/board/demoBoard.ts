import { freezeDeadlines, meetsLead } from '../bookings/bookingRules'
import { serviceHours } from '../bookings/coverage'
import type { Action, BoardData, BoardOffer, BoardPost, Booking, State, User } from '../types'

// Solo el simulador local guarda los propietarios de los avisos y las ofertas.
// Board recibe la misma vista por perfil que en el piloto.
type Post = Omit<BoardPost, 'providerName' | 'slots'> & { providerId: string }
type Offer = BoardOffer & { clientId: string }
type Ledger = { basePrice: number; posts: Post[]; offers: Offer[]; samplesVersion?: number }
type DemoState = State & { demoBoard?: Ledger }
type BoardAction = Extract<Action, { type: `board${string}` }>
type Notify = (b: Booking, userId: string, subject: string, body: string) => void

const day = 86400000
const privateInfo = /[<>@\x00-\x1f]|https?:|www\.|[a-z0-9]\.[a-z]{2,}|[0-9](?:[ .()+-]{0,3}[0-9]){6}/i
const open = (o: BoardOffer) => o.status === 'pending' || o.status === 'accepted'
const clean = (value: string) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const money = (n: number) => Number.isInteger(n) && n >= 1 && n <= 9999999
function check(ok: unknown, message = 'Este perfil no tiene permiso para realizar esta acción.'): asserts ok {
  if (!ok) throw new Error(message)
}

function nextPostId(posts: Post[]) {
  let n = posts.length + 1
  while (posts.some(p => p.id === 'post-' + n)) n++
  return 'post-' + n
}

const samplesVersion = 2
function ledger(s: DemoState): Ledger {
  const previous = s.demoBoard
  if (previous && (previous.samplesVersion ?? 0) >= samplesVersion) return previous
  const posts = previous ? [...previous.posts] : []
  function sample(providerId: string, area: string, title: string, description: string) {
    const worker = s.users.find(u => u.id === providerId)
    const areaId = s.areas.find(a => eq(clean(a.name), area))?.id
    if (!worker || !areaId || !qualified(s, worker, areaId)) return
    const own = posts.filter(p => p.providerId === providerId)
    // Incluso un aviso cerrado conserva su identidad. No se vuelve a publicar al actualizar.
    if (own.some(p => p.areaId === areaId && eq(clean(p.title), title)) ||
      own.filter(p => p.active).length >= 5 || s.services.some(v => v.active && eq(clean(v.name), title))) return
    posts.push({ id: nextPostId(posts), providerId, areaId, title, description,
      active: true, createdAt: worker.createdAt })
  }
  sample('p1', 'Providencia', 'Paseo de perros', 'Paseo individual de una hora por el barrio, con pausas para tomar agua.')
  sample('p2', 'Ñuñoa', 'Cuidado de plantas', 'Durante una hora riego y limpio tus plantas de interior y de terraza.')
  sample('p1', 'Vitacura', 'Ayuda con el celular', 'En una hora practicamos llamadas, mensajes y ajustes de letra. No necesito tus claves.')
  sample('p2', 'Vitacura', 'Lectura en voz alta', 'Durante una hora te leo el libro, la revista o el diario que elijas.')
  sample('p1', 'San Miguel', 'Organización de fotografías', 'En una hora ordenamos tus fotos impresas por fechas o personas para armar un álbum.')
  sample('p2', 'Vitacura', 'Compras en el barrio', 'En una hora simulamos una salida de compras con tu lista. No usamos dinero real.')
  return { samplesVersion, basePrice: previous?.basePrice ?? 10000, posts, offers: previous?.offers ?? [] }
}

// Se guarda una sola vez, incluso si no había cupo para todos los ejemplos.
export function initializeDemoBoard(s: DemoState) {
  const data = ledger(s)
  if (data === s.demoBoard) return false
  s.demoBoard = data
  return true
}

function qualified(s: State, u: User, areaId: string) {
  // Las agendas antiguas pueden contener fichas sin fecha de nacimiento.
  if (typeof u.birth !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(u.birth)) return false
  return u.role === 'provider' && u.verified &&
    Number(s.today.slice(0, 4)) - Number(u.birth.slice(0, 4)) - Number(s.today.slice(5) < u.birth.slice(5)) >= 18 &&
    s.areas.some(a => a.id === areaId && a.active) && (!u.professional || u.professional.areaIds.includes(areaId))
}

function future(s: State, date: string, time: string) {
  const ms = Date.parse(date)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date &&
    serviceHours.includes(time) && date + time > s.today + s.now && ms <= Date.parse(s.today) + 90 * day
}

function available(s: State, worker: User, clientId: string, date: string, time: string, replacing = false) {
  if (!future(s, date, time) || (!replacing && !meetsLead(s, date, time))) return false
  // Las fichas de ejemplo, a diferencia del piloto, no exigen configurar una agenda.
  const profile = worker.professional
  if (profile && (!profile.days.includes(new Date(date).getUTCDay() || 7) ||
    time < profile.start || time >= profile.end)) return false
  return !s.bookings.some(b => b.date === date && b.time === time && b.status !== 'cancelled' &&
    (b.providerId === worker.id || (!replacing && b.clientId === clientId)))
}

export function canReassignDemo(s: State, b: Booking, user: User): boolean {
  if (!b.serviceId.startsWith('mural-')) return true
  if (b.status !== 'pending' || b.withdrawnIds?.includes(user.id) || !qualified(s, user, b.areaId)) return false
  const { posts } = ledger(s)
  const original = posts.find(p => 'mural-' + p.id === b.serviceId)
  return !!original && original.areaId === b.areaId && posts.some(p => p.active && p.providerId === user.id &&
    p.areaId === b.areaId && eq(p.title, original.title)) && available(s, user, b.clientId, b.date, b.time, true)
}

function nextSlots(s: State, worker: User, clientId: string, own: Offer[]) {
  const slots = new Set<string>()
  // No ocultar la hora elegida si se liberaron otras horas anteriores.
  for (const o of own) {
    if (open(o) && available(s, worker, clientId, o.date, o.time)) slots.add(o.date + 'T' + o.time)
  }
  for (let i = 0; i <= 90 && slots.size < 60; i++) {
    const date = new Date(Date.parse(s.today) + i * day).toISOString().slice(0, 10)
    for (const time of serviceHours) {
      if (available(s, worker, clientId, date, time)) slots.add(date + 'T' + time)
      if (slots.size === 60) break
    }
  }
  return [...slots].sort((a, b) => a.localeCompare(b, 'en'))
}

export function demoProjection(s: State, actor: User, includeSlots = true): BoardData {
  const { posts, offers, basePrice } = ledger(s)
  const view: BoardData = { basePrice, posts: [], offers: [] }
  for (const { providerId, ...post } of posts) {
    const worker = s.users.find(u => u.id === providerId)
    const all = actor.role === 'admin' || providerId === actor.id
    const own = offers.filter(o => o.postId === post.id && (all || o.clientId === actor.id))
    const visible = actor.role === 'client' && post.active && worker && qualified(s, worker, post.areaId)
    if (!all && !own.length && !visible) continue
    const providerName = worker && !privateInfo.test(worker.name) ? worker.name : 'Prestador'
    const slots = includeSlots && visible && worker ? nextSlots(s, worker, actor.id, own) : []
    view.posts.push({ ...post, providerName, slots })
    for (const { clientId: _clientId, ...offer } of own) view.offers.push(offer)
  }
  return view
}

export function isBoardAction(a: Action): a is BoardAction {
  return ['boardPost', 'boardClose', 'boardOffer', 'boardWithdraw', 'boardDecide', 'boardBook', 'boardPrice'].includes(a.type)
}

export function applyDemoBoard(s: DemoState, actor: User, a: BoardAction, stamp: string, notify: Notify): string | undefined {
  const data = s.demoBoard = ledger(s)
  const { posts, offers } = data
  if (a.type === 'boardPrice') {
    check(actor.role === 'admin')
    check(money(a.price), 'Usa un monto entero entre $1 y $9.999.999.')
    data.basePrice = a.price
    for (const service of s.services) if (service.id.startsWith('mural-')) service.price = a.price
    return
  }
  if (a.type === 'boardPost') {
    check(qualified(s, actor, a.areaId), 'Elige una comuna activa desde un perfil de prestador verificado.')
    const title = clean(a.title)
    const description = clean(a.description)
    check(title.length >= 4 && title.length <= 60 && description.length >= 8 && description.length <= 350 &&
      /\p{L}/u.test(title) && /\p{L}/u.test(description) && !privateInfo.test(title + ' ' + description),
    'Revisa el título y la descripción. Evita incluir teléfonos, correos y enlaces.')
    const live = posts.filter(p => p.active && p.providerId === actor.id)
    check(live.length < 5, 'Cierra uno de tus cinco avisos antes de publicar otro.')
    check(!s.services.some(v => v.active && eq(v.name, title)), 'El servicio ya está disponible en el catálogo.')
    check(!live.some(p => p.areaId === a.areaId && eq(p.title, title)), 'Ya tienes este aviso en la comuna.')
    const id = nextPostId(posts)
    posts.unshift({ id, title, description, areaId: a.areaId, providerId: actor.id, active: true, createdAt: stamp })
    return id
  }

  const id = 'id' in a ? a.id : undefined
  const offer = offers.find(o => o.id === id)
  const postId = a.type === 'boardOffer' ? a.postId : a.type === 'boardClose' ? a.id : offer?.postId
  const post = posts.find(p => p.id === postId)
  check(post, 'El aviso o la oferta no está disponible.')
  if (a.type === 'boardClose') {
    check(actor.role === 'admin' || (actor.role === 'provider' && actor.id === post.providerId))
    check(post.active, 'El aviso está cerrado.')
    post.active = false
    for (const o of offers) if (o.postId === post.id && open(o)) o.status = 'withdrawn'
    return
  }
  if (a.type === 'boardDecide') check(actor.id === post.providerId && actor.role === 'provider' && actor.verified)
  else check(actor.role === 'client' && (a.type === 'boardOffer' || offer?.clientId === actor.id))
  if (a.type === 'boardBook') {
    check(offer && money(a.amount) && offer.amount === a.amount && (a.card === 'debit' || a.card === 'credit'),
      'Revisa la tarjeta y el monto de la oferta.')
    if (offer.status === 'booked') {
      const b = s.bookings.find(b => b.id === offer.bookingId)
      check(b && b.clientId === actor.id && b.card === a.card && b.price === a.amount,
        'Esta oferta ya tiene una reserva. Revisa Mis reservas.')
      return b.id
    }
  }
  check(post.active, 'El aviso está cerrado.')
  if (a.type === 'boardWithdraw') {
    check(offer && open(offer), 'Esta oferta ya está cerrada.')
    offer.status = 'withdrawn'
    return
  }
  const worker = s.users.find(u => u.id === post.providerId)
  const free = (clientId: string, date: string, time: string) => worker && qualified(s, worker, post.areaId) &&
    available(s, worker, clientId, date, time)
  if (a.type === 'boardOffer') {
    const live = offers.filter(o => o.clientId === actor.id && open(o) && meetsLead(s, o.date, o.time))
    check(live.length < 10, 'Ya tienes diez ofertas en curso.')
    check(!live.some(o => o.postId === post.id), 'Ya tienes una oferta en curso para este aviso.')
    check(money(a.amount) && a.amount >= data.basePrice, 'Revisa la tarifa mínima del mural y el monto de tu oferta.')
    check(free(actor.id, a.date, a.time), 'Esta hora ya no está disponible.')
    for (const old of offers) {
      if (old.clientId === actor.id && open(old) && !meetsLead(s,old.date,old.time)) old.status = 'withdrawn'
    }
    const offerId = 'offer-' + (offers.length + 1)
    offers.unshift({ id: offerId, postId: post.id, clientId: actor.id, date: a.date, time: a.time, amount: a.amount,
      status: 'pending', bookingId: null, createdAt: stamp })
    return offerId
  }
  check(offer && worker && future(s, offer.date, offer.time), 'Elige una hora futura dentro de los próximos 90 días.')
  const { date, time, clientId, amount } = offer
  if (a.type === 'boardDecide') {
    check(offer.status === 'pending' && typeof a.accept === 'boolean', 'Esta oferta ya fue respondida o la respuesta no es válida.')
    check(!a.accept || free(clientId, date, time), 'Esta hora ya no está disponible.')
    offer.status = a.accept ? 'accepted' : 'rejected'
    return
  }
  check(offer.status === 'accepted', 'Solo puedes pagar una oferta aceptada.')
  check(free(clientId, date, time), 'Esta hora ya no está disponible.')
  const serviceId = 'mural-' + post.id
  const booking: Booking = {
    id: 'AT-' + (1001 + s.bookings.length), serviceId, clientId, providerId: worker.id, areaId: post.areaId,
    date, time, price: amount, commission: Math.round(amount * s.fee / 100), card: a.card, status: 'accepted',
    createdAt: stamp, paid: false, completedAt: null, cancelledBy: null, rating: null, comment: '',
    ...freezeDeadlines(s, date, time),
  }
  if (!s.services.some(v => v.id === serviceId))
    s.services.push({ id: serviceId, name: post.title, price: data.basePrice, active: false })
  s.bookings.unshift(booking)
  offer.status = 'booked'
  offer.bookingId = booking.id
  const area = s.areas.find(v => v.id === post.areaId)?.name
  const summary = post.title + ' en ' + area + ' el ' + date.split('-').reverse().join('/') + ' a las ' + time + '.'
  notify(booking, clientId, 'Reserva confirmada', worker.name + ' aceptó tu oferta de ' + summary)
  notify(booking, worker.id, 'Reserva confirmada', 'Se confirmó tu servicio de ' + summary)
  return booking.id
}
