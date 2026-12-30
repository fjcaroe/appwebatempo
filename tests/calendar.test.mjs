import assert from 'node:assert/strict'
import test from 'node:test'
import { bookingCalendar, canAddToCalendar } from '../src/domain/bookings/calendar.ts'

const booking = {
  id: 'AT-1234', date: '2026-01-09', time: '10:00', status: 'accepted',
  clientId: 'client-1', providerId: 'provider-2', price: 24990, comment: 'Comentario privado',
}
const client = { role: 'client', id: booking.clientId }
const provider = { role: 'provider', id: booking.providerId }

test('Solo los dos participantes pueden descargar reservas confirmadas antes de la hora de inicio', () => {
  const clock = { today: booking.date, now: '09:59' }
  for (const actor of [client, provider]) {
    assert.equal(canAddToCalendar(booking, actor, clock), true)
    for (const status of ['cancelled', 'completed', 'pending']) {
      assert.equal(canAddToCalendar({ ...booking, status }, actor, clock), false)
    }
    for (const now of ['10:00', '10:30', '11:00']) {
      assert.equal(canAddToCalendar(booking, actor, { ...clock, now }), false)
    }
    assert.equal(canAddToCalendar(booking, actor, { today: '2026-01-08', now: '23:59' }), true)
    assert.equal(canAddToCalendar(booking, actor, { today: '2026-01-10', now: '00:01' }), false)
    assert.equal(canAddToCalendar(booking, { ...actor, id: 'otro' }, clock), false)
  }
  assert.equal(canAddToCalendar(booking, { ...provider, role: 'admin' }, clock), false)
})

test('La hora de Santiago se convierte a UTC según la fecha, con una hora de duración', () => {
  for (const [date, time, start, end] of [
    ['2026-01-09', '10:00', '20260109T130000Z', '20260109T140000Z'],
    ['2026-07-10', '19:00', '20260710T230000Z', '20260711T000000Z'],
    ['2025-04-06', '08:00', '20250406T120000Z', '20250406T130000Z'],
    ['2025-09-07', '08:00', '20250907T110000Z', '20250907T120000Z'],
  ]) {
    const result = bookingCalendar({ ...booking, date, time }, 'Acompañamiento', 'Providencia')
    assert.ok(result.includes('DTSTART:' + start + '\r\nDTEND:' + end + '\r\n'))
  }
})

test('El evento es privado, usa un UID estable y omite datos de las personas y del cobro', () => {
  const result = bookingCalendar(booking, 'Asistencia personal', 'Vitacura')
  const uid = value => value.match(/^UID:(.+)$/m)[1]
  assert.match(result, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/)
  assert.match(result, /END:VEVENT\r\nEND:VCALENDAR\r\n$/)
  assert.match(result, /^DTSTAMP:\d{8}T\d{6}Z$/m)
  assert.match(result, /^CLASS:PRIVATE$/m)
  assert.match(result, /^SUMMARY:Sengo · Asistencia personal$/m)
  assert.match(result, /^LOCATION:Vitacura$/m)
  assert.match(result, /^DESCRIPTION:Reserva AT-1234/m)
  assert.doesNotMatch(result, /client-1|provider-2|24990|Comentario privado|ATTENDEE|ORGANIZER|mailto:|tel:/i)
  assert.equal(uid(result), uid(bookingCalendar(booking, 'Otro título', 'Vitacura')))
  assert.notEqual(uid(result), uid(bookingCalendar({ ...booking, id: 'AT-1235' }, 'Asistencia personal', 'Vitacura')))
})

test('El .ics escapa el texto y pliega a 75 bytes sin cortar caracteres UTF-8', () => {
  const title = 'Gestión, trámites; apoyo\\visitas\r\nEND:VEVENT\n' + '📆Ñ'.repeat(30)
  const result = bookingCalendar(booking, title, 'Ñuñoa\rATTENDEE:otro')
  assert.doesNotMatch(result, /(?<!\r)\n|\r(?!\n)/)
  assert.equal(result.split('\r\n').filter(line => line === 'END:VEVENT').length, 1)
  assert.doesNotMatch(result, /^ATTENDEE:/m)
  for (const line of result.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75)
  const unfolded = Buffer.from(result).toString('utf8').replaceAll('\r\n ', '')
  assert.ok(unfolded.includes('Gestión\\, trámites\\; apoyo\\\\visitas\\nEND:VEVENT\\n' + '📆Ñ'.repeat(30)))
  assert.ok(unfolded.includes('LOCATION:Ñuñoa\\nATTENDEE:otro'))
})
