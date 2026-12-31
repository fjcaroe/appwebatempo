import { randomUUID } from 'node:crypto'
import { addDays, clock, validDate } from './calendar.mjs'
import { RequestError } from './http.mjs'
import { seed } from './seed.mjs'

// Solo los formularios del simulador SQLite. La sesión del piloto se
// resuelve por separado y nunca recibe el actorId del selector local.
const fields = new Map([
  ['register', ['name', 'role', 'birth', 'email', 'phone']],
  ['book', ['serviceId', 'areaId', 'date', 'time', 'card', 'price']],
  ['accept', ['id']],
  ['cancel', ['id']],
  ['complete', ['id']],
  ['rate', ['id', 'rating', 'comment']],
  ['read', []],
  ['verify', ['userId']],
  ['payout', ['ids']],
  ['fee', ['fee']],
  ['service', ['id', 'name', 'active', 'price']],
  ['area', ['id', 'name', 'active']],
  ['reset', []],
])

function check(condition, message, status = 400) {
  if (!condition) throw new RequestError(message, status)
}
function allow(condition) {
  check(condition, 'Este perfil no tiene permiso para realizar esta acción.', 403)
}
function conflict(condition, message) {
  check(!condition, message, 409)
}
function key(id) {
  check(typeof id === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(id), 'Identificador no válido.')
  return id
}
function label(value) {
  check(typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value), 'Revisa el nombre.')
  const name = value.trim().normalize('NFC').replace(/\s+/g, ' ')
  check(
    name.length >= 2 && name.length <= 80 && /[\p{L}\p{N}]/u.test(name) && !/[<>]/.test(name),
    'Ingresa un nombre válido de 2 a 80 caracteres.',
  )
  return name
}
function adult(birth, today) {
  return (
    Number(today.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(today.slice(5) < birth.slice(5)) >= 18
  )
}

function register(db, action, today, stamp) {
  const { role, birth } = action
  check(['client', 'provider'].includes(role), 'Elige cliente o prestador.')
  const name = label(action.name)
  check(/\p{L}/u.test(name), 'Escribe tu nombre.')
  check(validDate(birth) && birth < today && birth >= '1900-01-01', 'Revisa tu fecha de nacimiento.')
  if (role === 'provider') check(adult(birth, today), 'Debes tener al menos 18 años para ser prestador.')
  check(typeof action.email === 'string' && !/[\x00-\x1f\x7f]/.test(action.email), 'Revisa tu correo electrónico.')
  const email = action.email.trim().toLowerCase()
  check(
    email.length <= 254 && /^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/.test(email),
    'Revisa tu correo electrónico.',
  )
  check(typeof action.phone === 'string' && action.phone.length <= 20, 'Revisa tu teléfono.')
  const number = action.phone.replace(/[ ()-]/g, '')
  const match = /^(?:\+?56)?([2-9]\d{8})$/.exec(number)
  check(match, 'Ingresa un teléfono chileno de 9 dígitos.')
  conflict(
    db.prepare('SELECT 1 FROM users WHERE email = ?').get(email),
    'Ya hay una cuenta con este correo.',
  )
  const id = randomUUID()
  db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?,?,?)').run(
    id,
    role,
    name,
    email,
    '+56' + match[1],
    birth,
    Number(role === 'client'),
    stamp,
  )
  return id
}

function book(db, client, action, today, now, stamp) {
  allow(client.role === 'client')
  const { date, time, card } = action
  check(
    validDate(date) && date >= today && date <= addDays(today, 90),
    'Elige una fecha dentro de los próximos 90 días.',
  )
  check(
    typeof time === 'string' && /^(0[89]|1\d):00$/.test(time),
    'Elige una hora entre las 08:00 y las 19:00.',
  )
  check(date + time > today + now, 'La hora seleccionada ya pasó. Elige otra.')
  check(['credit', 'debit'].includes(card), 'Elige una tarjeta de crédito o débito de prueba.')
  const service = db
    .prepare('SELECT * FROM services WHERE id = ? AND active = 1')
    .get(key(action.serviceId))
  const area = db.prepare('SELECT * FROM areas WHERE id = ? AND active = 1').get(key(action.areaId))
  conflict(!service || !area, 'El servicio o la comuna ya no está disponible.')
  conflict(service.price !== action.price, 'El precio cambió. Vuelve a revisar el total.')
  conflict(
    db
      .prepare(
        "SELECT 1 FROM bookings WHERE clientId = ? AND date = ? AND time = ? AND status <> 'cancelled'",
      )
      .get(client.id, date, time),
    'Ya tienes una reserva a esa hora.',
  )
  const { fee } = db.prepare('SELECT fee FROM settings').get()
  const commission = Math.round((service.price * fee) / 100)
  const id = 'AT-' + db.prepare('SELECT 1001 + COUNT(*) AS n FROM bookings').get().n
  db.prepare(
    `INSERT INTO bookings
      (id, clientId, serviceId, areaId, date, time, price, commission, card, status, createdAt)
      VALUES (?,?,?,?,?,?,?,?,?,'pending',?)`,
  ).run(id, client.id, service.id, area.id, date, time, service.price, commission, card, stamp)
  return id
}

function updateBooking(db, actor, action, today, now, stamp) {
  const { id, type } = action
  const booking = db
    .prepare(
      `SELECT b.*, s.name AS service, a.name AS area FROM bookings b
    JOIN services s ON b.serviceId = s.id JOIN areas a ON b.areaId = a.id WHERE b.id = ?`,
    )
    .get(key(id))
  check(booking, 'No encontramos la reserva.', 404)
  const { clientId, providerId, date, time, status, service, area } = booking
  const summary =
    service + ' en ' + area + ' el ' + date.split('-').reverse().join('/') + ' a las ' + time
  const notice = (userId, subject, body) =>
    db
      .prepare(
        `INSERT INTO notices
    (id,userId,bookingId,subject,body,createdAt) VALUES (?,?,?,?,?,?)`,
      )
      .run(randomUUID(), userId, id, subject + ' · ' + id, body, stamp)

  if (type === 'accept') {
    allow(actor.role === 'provider' && actor.verified && adult(actor.birth, today))
    conflict(status !== 'pending', 'Esta solicitud ya no está disponible.')
    conflict(date + time <= today + now, 'El horario de la solicitud ya pasó.')
    conflict(db.prepare('SELECT 1 FROM withdrawn WHERE bookingId = ? AND providerId = ?').get(id, actor.id),
      'Te retiraste de este servicio y no puedes volver a tomarlo.')
    conflict(
      db
        .prepare(
          "SELECT 1 FROM bookings WHERE providerId = ? AND date = ? AND time = ? AND status <> 'cancelled'",
        )
        .get(actor.id, date, time),
      'Ya tienes otro servicio a esa hora.',
    )
    const { changes } = db
      .prepare(
        `UPDATE bookings SET providerId = ?, status = 'accepted'
      WHERE id = ? AND status = 'pending' AND providerId IS NULL`,
      )
      .run(actor.id, id)
    conflict(changes !== 1, 'Otro prestador ya aceptó esta solicitud.')
    notice(
      clientId,
      'Reserva confirmada',
      actor.name +
        ' aceptó tu solicitud de ' +
        summary +
        '. Puedes contactar al prestador desde Mis reservas.',
    )
  } else if (type === 'cancel') {
    allow(actor.id === clientId || actor.id === providerId)
    conflict(!['pending', 'accepted'].includes(status), 'La reserva ya no se puede cancelar.')
    if (actor.id === providerId && status === 'accepted' && date + time > today + now) {
      db.prepare('INSERT INTO withdrawn (bookingId,providerId) VALUES (?,?)').run(id, actor.id)
      db.prepare("UPDATE bookings SET status = 'pending', providerId = NULL WHERE id = ?").run(id)
      notice(clientId, 'Buscando reemplazo', 'El prestador se retiró de ' + summary +
        '. Conservamos la hora y el precio. Puedes esperar o cancelar desde Mis reservas.')
      return
    }
    db.prepare("UPDATE bookings SET status = 'cancelled', cancelledBy = ? WHERE id = ?").run(
      actor.id,
      id,
    )
    const text = actor.name + ' canceló la reserva de ' + summary + '.'
    notice(clientId, 'Reserva cancelada', text + ' Se simuló el reembolso total a la tarjeta utilizada.')
    if (providerId && actor.id === clientId)
      notice(providerId, 'Reserva cancelada', text + ' Ese horario vuelve a estar disponible.')
  } else if (type === 'complete') {
    allow(actor.role === 'provider' && actor.id === providerId && actor.verified)
    conflict(status !== 'accepted', 'Solo se puede finalizar una reserva confirmada.')
    // La demo permite adelantar la realización del servicio para recorrer el flujo en una reunión.
    db.prepare("UPDATE bookings SET status = 'completed', completedAt = ? WHERE id = ?").run(stamp, id)
    notice(
      clientId,
      'Servicio finalizado',
      actor.name +
        ' finalizó tu servicio de ' +
        summary +
        '. Puedes calificar la atención desde Mis reservas.',
    )
  } else if (type === 'rate') {
    allow(actor.id === clientId)
    conflict(
      status !== 'completed' || booking.rating !== null,
      'Esta reserva no admite otra evaluación.',
    )
    check(
      Number.isInteger(action.rating) && action.rating >= 1 && action.rating <= 5,
      'Selecciona entre 1 y 5 estrellas.',
    )
    check(
      typeof action.comment === 'string' && action.comment.length <= 500,
      'El comentario admite hasta 500 caracteres.',
    )
    check(!/[<>\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(action.comment), 'Revisa los caracteres del comentario.')
    db.prepare('UPDATE bookings SET rating = ?, comment = ? WHERE id = ?').run(
      action.rating,
      action.comment.trim(),
      id,
    )
  }
}

function catalog(db, action) {
  const service = action.type === 'service'
  const table = service ? 'services' : 'areas'
  const id = action.id === undefined ? randomUUID() : key(action.id)
  const name = label(action.name)
  const entries = db.prepare('SELECT id, name FROM ' + table).all()
  check(
    action.id === undefined || entries.some((row) => row.id === id),
    'No encontramos el registro.',
    404,
  )
  conflict(
    entries.some(
      (row) => row.id !== id && row.name.localeCompare(name, 'es-CL', { sensitivity: 'base' }) === 0,
    ),
    'Ya hay un registro con ese nombre.',
  )
  check(typeof action.active === 'boolean', 'Selecciona un estado.')
  const active = Number(action.active)
  if (service) {
    check(
      Number.isInteger(action.price) && action.price > 0 && action.price <= 9999999,
      'Usa un precio entre $1 y $9.999.999.',
    )
    db.prepare(
      `INSERT INTO services VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, price = excluded.price, active = excluded.active`,
    ).run(id, name, action.price, active)
  } else {
    db.prepare(
      `INSERT INTO areas VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, active = excluded.active`,
    ).run(id, name, active)
  }
}

export function perform(db, action, instant) {
  const allowed = fields.get(action.type)
  check(allowed && Object.keys(action).every(name => name === 'type' || name === 'actorId' || allowed.includes(name)),
    'Acción o campos no admitidos.')
  const { today, now } = clock(instant)
  const stamp = instant.toISOString()
  const actor = db.prepare('SELECT * FROM users WHERE id = ?').get(key(action.actorId))
  allow(actor)
  switch (action.type) {
    case 'register':
      return register(db, action, today, stamp)
    case 'book':
      return book(db, actor, action, today, now, stamp)
    case 'accept':
    case 'cancel':
    case 'complete':
    case 'rate':
      return updateBooking(db, actor, action, today, now, stamp)
    case 'read':
      db.prepare('UPDATE notices SET read = 1 WHERE userId = ? AND read = 0').run(actor.id)
      return
  }

  allow(actor.role === 'admin')
  switch (action.type) {
    case 'verify': {
      const target = db
        .prepare("SELECT * FROM users WHERE id = ? AND role = 'provider'")
        .get(key(action.userId))
      check(target && adult(target.birth, today), 'Selecciona un prestador mayor de edad.')
      conflict(target.verified, 'El prestador ya está verificado.')
      db.prepare('UPDATE users SET verified = 1 WHERE id = ?').run(target.id)
      return
    }
    case 'payout': {
      check(Array.isArray(action.ids) && action.ids.length, 'Selecciona servicios por pagar.')
      const update = db.prepare(
        "UPDATE bookings SET paid = 1 WHERE id = ? AND status = 'completed' AND paid = 0",
      )
      for (const id of action.ids) {
        conflict(
          update.run(key(id)).changes !== 1,
          'Se modificó la lista de pagos. Revisa los importes antes de continuar.',
        )
      }
      return
    }
    case 'fee':
      check(
        Number.isInteger(action.fee) && action.fee >= 0 && action.fee <= 100,
        'La comisión debe ser un entero entre 0 y 100.',
      )
      db.prepare('UPDATE settings SET fee = ?').run(action.fee)
      return
    case 'service':
    case 'area':
      return catalog(db, action)
    case 'reset':
      return seed(db, instant)
    default:
      throw new RequestError('Acción no admitida.')
  }
}
