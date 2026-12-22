import type { Action, Booking, ResponseData, State } from './types'

declare global {
  interface Window {
    __ATEMPO_SEED__?: State
  }
}

// Solo para la copia HTML portátil de una pestaña. La aplicación web usa SQLite.
const storageKey = 'atempo.portable.v1'
const day = 86_400_000
const local = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Santiago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
let memory: string | undefined

function check(
  ok: unknown,
  message = 'Este perfil no tiene permiso para realizar esta acción.',
): asserts ok {
  if (!ok) throw new Error(message)
}

function initial(today: string): State {
  check(window.__ATEMPO_SEED__, 'Faltan los datos de la demostración.')
  const s: State = JSON.parse(JSON.stringify(window.__ATEMPO_SEED__))
  const delta = Date.parse(today) - Date.parse(s.today)
  const shift = (iso: string) => new Date(Date.parse(iso) + delta).toISOString()
  if (delta) {
    for (const u of s.users) u.createdAt = shift(u.createdAt)
    for (const b of s.bookings) {
      b.date = shift(b.date).slice(0, 10)
      b.createdAt = shift(b.createdAt)
      if (b.completedAt) b.completedAt = shift(b.completedAt)
    }
    for (const n of s.notices) {
      n.createdAt = shift(n.createdAt)
      n.body = n.body.replace(/\d{2}\/\d{2}\/\d{4}/g, (d) =>
        shift(d.split('/').reverse().join('-')).slice(0, 10).split('-').reverse().join('/'),
      )
    }
  }
  s.today = today
  return s
}

function save(s: State) {
  memory = JSON.stringify(s)
  try {
    window.localStorage.setItem(storageKey, memory)
  } catch {
    /* Almacenamiento restringido. */
  }
}

function snapshot(reset = false): State {
  const [today, now] = local.format(new Date()).split(' ')
  if (!memory && !reset) {
    try {
      const saved = window.localStorage.getItem(storageKey)
      if (saved && Array.isArray(JSON.parse(saved)?.users)) memory = saved
    } catch {
      /* El archivo puede abrirse sin almacenamiento local. */
    }
  }
  const s: State = memory && !reset ? JSON.parse(memory) : initial(today)
  s.today = today
  s.now = now
  if (!memory) save(s)
  return s
}

export async function offlineState(): Promise<State> {
  return snapshot()
}

const validDate = (d: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0, 10) === d
const adult = (birth: string, today: string) =>
  Number(today.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(today.slice(5) < birth.slice(5)) >= 18
function label(value: string) {
  const text = value?.trim().normalize('NFC').replace(/\s+/g, ' ')
  check(
    text &&
      text.length >= 2 &&
      text.length <= 80 &&
      /[\p{L}\p{N}]/u.test(text) &&
      !/[<>\x00-\x1f]/.test(text),
    'Ingresa un nombre válido de 2 a 80 caracteres.',
  )
  return text
}

export async function offlineAction(actorId: string, a: Action): Promise<ResponseData> {
  // Trabajar sobre una copia evita cambios parciales si falla una validación.
  let s = snapshot()
  const actor = s.users.find((u) => u.id === actorId)
  check(actor)
  let id: string | undefined
  const stamp = new Date().toISOString()
  const occupied = (slot: { date: string; time: string }) =>
    s.bookings.some(
      (b) =>
        b.status !== 'cancelled' &&
        b.date === slot.date &&
        b.time === slot.time &&
        (b.clientId === actorId || b.providerId === actorId),
    )
  const notify = (b: Booking, userId: string, subject: string, body: string) => {
    s.notices.unshift({
      id: 'mail-' + (s.notices.length + 1),
      userId,
      bookingId: b.id,
      subject: subject + ' · ' + b.id,
      body,
      createdAt: stamp,
      read: false,
    })
  }

  if (a.type === 'register') {
    const { role, birth } = a
    const name = label(a.name)
    const email = a.email.trim().toLowerCase()
    const phone = /^(?:\+?56)?([2-9]\d{8})$/.exec(a.phone.replace(/[\s()-]/g, ''))
    check(role === 'client' || role === 'provider')
    check(/\p{L}/u.test(name), 'Escribe tu nombre.')
    check(validDate(birth) && birth >= '1900-01-01' && birth < s.today, 'Revisa tu fecha de nacimiento.')
    check(role === 'client' || adult(birth, s.today), 'Debes tener al menos 18 años para ser prestador.')
    check(
      email.length <= 254 && /^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/.test(email),
      'Revisa tu correo electrónico.',
    )
    check(phone, 'Ingresa un teléfono chileno de 9 dígitos.')
    check(!s.users.some((u) => u.email === email), 'Ya hay una cuenta con este correo.')
    id = 'user-' + (s.users.length + 1)
    s.users.push({
      id,
      name,
      email,
      phone: '+56' + phone[1],
      role,
      birth,
      verified: role === 'client',
      createdAt: stamp,
    })
  } else if (a.type === 'book') {
    check(actor.role === 'client')
    const { date, time, card, price, areaId, serviceId } = a
    check(
      validDate(date) && date >= s.today && Date.parse(date) <= Date.parse(s.today) + 90 * day,
      'Elige una fecha dentro de los próximos 90 días.',
    )
    check(
      /^(0[89]|1\d):00$/.test(time) && date + time > s.today + s.now,
      'Elige un horario disponible entre las 08:00 y las 19:00.',
    )
    check(card === 'credit' || card === 'debit', 'Elige una tarjeta de prueba.')
    const service = s.services.find((v) => v.id === serviceId && v.active)
    check(
      service && s.areas.some((v) => v.id === areaId && v.active),
      'El servicio o la comuna ya no está disponible.',
    )
    check(service.price === price, 'El precio cambió. Vuelve a revisar el total.')
    check(!occupied(a), 'Ya tienes una reserva a esa hora.')
    id = 'AT-' + (1001 + s.bookings.length)
    s.bookings.unshift({
      id,
      date,
      time,
      card,
      price,
      areaId,
      serviceId,
      status: 'pending',
      providerId: null,
      clientId: actorId,
      commission: Math.round((price * s.fee) / 100),
      paid: false,
      createdAt: stamp,
      completedAt: null,
      cancelledBy: null,
      rating: null,
      comment: '',
    })
  } else if (a.type === 'read') {
    for (const n of s.notices) if (n.userId === actorId) n.read = true
  } else if (a.type === 'accept' || a.type === 'cancel' || a.type === 'complete' || a.type === 'rate') {
    const b = s.bookings.find((item) => item.id === a.id)
    check(b, 'No encontramos la reserva.')
    const summary =
      s.services.find((v) => v.id === b.serviceId)?.name +
      ' en ' +
      s.areas.find((v) => v.id === b.areaId)?.name +
      ' el ' +
      b.date.split('-').reverse().join('/') +
      ' a las ' +
      b.time
    if (a.type === 'accept') {
      check(actor.role === 'provider' && actor.verified && adult(actor.birth, s.today))
      check(
        b.status === 'pending' && b.date + b.time > s.today + s.now,
        'Esta solicitud ya no está disponible.',
      )
      check(!occupied(b), 'Ya tienes otro servicio a esa hora.')
      b.providerId = actorId
      b.status = 'accepted'
      notify(
        b,
        b.clientId,
        'Reserva confirmada',
        actor.name +
          ' aceptó tu solicitud de ' +
          summary +
          '. Puedes contactar al prestador desde Mis reservas.',
      )
    } else if (a.type === 'cancel') {
      check(b.clientId === actorId || b.providerId === actorId)
      check(b.status === 'pending' || b.status === 'accepted', 'La reserva ya no se puede cancelar.')
      b.status = 'cancelled'
      b.cancelledBy = actorId
      const text = actor.name + ' canceló la reserva de ' + summary + '.'
      notify(
        b,
        b.clientId,
        'Reserva cancelada',
        text + ' Se simuló el reembolso total a la tarjeta utilizada.',
      )
      if (b.providerId && actorId === b.clientId)
        notify(b, b.providerId, 'Reserva cancelada', text + ' Ese horario vuelve a estar disponible.')
    } else if (a.type === 'complete') {
      check(actor.role === 'provider' && actor.verified && actorId === b.providerId)
      check(b.status === 'accepted', 'Solo se puede finalizar una reserva confirmada.')
      b.status = 'completed'
      b.completedAt = stamp
      notify(
        b,
        b.clientId,
        'Servicio finalizado',
        actor.name +
          ' finalizó tu servicio de ' +
          summary +
          '. Puedes calificar la atención desde Mis reservas.',
      )
    } else if (a.type === 'rate') {
      check(actorId === b.clientId)
      check(b.status === 'completed' && b.rating === null, 'Esta reserva no admite otra evaluación.')
      check(
        Number.isInteger(a.rating) && a.rating >= 1 && a.rating <= 5,
        'Selecciona entre 1 y 5 estrellas.',
      )
      check(
        typeof a.comment === 'string' && a.comment.length <= 500,
        'El comentario admite hasta 500 caracteres.',
      )
      b.rating = a.rating
      b.comment = a.comment.trim()
    }
  } else {
    check(actor.role === 'admin')
    if (a.type === 'verify') {
      const user = s.users.find((u) => u.id === a.userId)
      check(
        user?.role === 'provider' && !user.verified && adult(user.birth, s.today),
        'Selecciona un prestador mayor de edad pendiente de verificación.',
      )
      user.verified = true
    } else if (a.type === 'payout') {
      check(a.ids?.length, 'Selecciona servicios por pagar.')
      for (const key of a.ids) {
        const b = s.bookings.find((item) => item.id === key)
        check(
          b?.status === 'completed' && !b.paid,
          'Se modificó la lista de pagos. Revisa los importes antes de continuar.',
        )
        b.paid = true
      }
    } else if (a.type === 'fee') {
      check(
        Number.isInteger(a.fee) && a.fee >= 0 && a.fee <= 100,
        'La comisión debe ser un entero entre 0 y 100.',
      )
      s.fee = a.fee
    } else if (a.type === 'service' || a.type === 'area') {
      const items = a.type === 'service' ? s.services : s.areas
      const name = label(a.name)
      const existing = items.find((v) => v.id === a.id)
      check(a.id === undefined || existing, 'No encontramos el registro.')
      check(
        !items.some(
          (v) => v.id !== a.id && !v.name.localeCompare(name, 'es-CL', { sensitivity: 'base' }),
        ),
        'Ya hay un registro con ese nombre.',
      )
      check(typeof a.active === 'boolean', 'Selecciona un estado.')
      const row = { id: a.id ?? a.type + '-' + (items.length + 1), name, active: a.active }
      if (a.type === 'service') {
        check(
          Number.isInteger(a.price) && a.price > 0 && a.price <= 9999999,
          'Usa un precio entre $1 y $9.999.999.',
        )
        if (existing) Object.assign(existing, row, { price: a.price })
        else s.services.push({ ...row, price: a.price })
      } else if (existing) Object.assign(existing, row)
      else s.areas.push(row)
    } else if (a.type === 'reset') {
      s = snapshot(true)
    } else throw new Error('Acción no admitida.')
  }
  save(s)
  return { state: s, ...(id ? { id } : {}) }
}
