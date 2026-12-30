import type { Booking, State, User } from '../types'

export type Appointment = Pick<Booking, 'id' | 'date' | 'time'>

export function canAddToCalendar(
  booking: Pick<Booking, 'date' | 'time' | 'status' | 'clientId' | 'providerId'>,
  actor: Pick<User, 'role' | 'id'>,
  clock: Pick<State, 'today' | 'now'>,
) {
  const participant = (actor.role === 'client' && actor.id === booking.clientId) ||
    (actor.role === 'provider' && actor.id === booking.providerId)
  return participant && booking.status === 'accepted' && booking.date + booking.time > clock.today + clock.now
}

const santiago = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Santiago', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

// Los bloques de 08:00 a 19:00 quedan fuera de la transición nocturna del huso.
// Consulta el desfase de la fecha reservada, aunque el dispositivo esté en otro país.
function startUtc({ date, time }: Appointment) {
  const nominal = Date.parse(date + 'T' + time + ':00Z')
  const local = Object.fromEntries(santiago.formatToParts(nominal).map(p => [p.type, Number(p.value)]))
  const offset = Date.UTC(local['year'], local['month'] - 1, local['day'], local['hour'], local['minute']) - nominal
  return nominal - offset
}

const timestamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '')
const escapeText = (text: string) => text
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  .replace(/[\\,;]/g, '\\$&')
  .replace(/\r\n?|\n/g, '\\n')

// RFC 5545 limita cada línea física a 75 octetos, incluido el espacio de continuación.
function fold(line: string) {
  const encoder = new TextEncoder()
  let result = ''
  let size = 0
  for (const char of line) {
    const bytes = encoder.encode(char).length
    if (size + bytes > 75) {
      result += '\r\n '
      size = 1
    }
    result += char
    size += bytes
  }
  return result
}

export function bookingCalendar(booking: Appointment, service: string, area: string) {
  const start = startUtc(booking)
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Sengo//Reservas//ES',
    'BEGIN:VEVENT',
    'UID:sengo-' + escapeText(booking.id) + '@stepsapp.cl',
    'DTSTAMP:' + timestamp(Date.now()),
    'DTSTART:' + timestamp(start),
    'DTEND:' + timestamp(start + 3_600_000),
    'SUMMARY:Sengo · ' + escapeText(service),
    'LOCATION:' + escapeText(area),
    'DESCRIPTION:Reserva ' + escapeText(booking.id) + ' · Consulta los cambios en Sengo.',
    'STATUS:CONFIRMED',
    'CLASS:PRIVATE',
    'END:VEVENT',
    'END:VCALENDAR',
  ].map(fold).join('\r\n') + '\r\n'
}
