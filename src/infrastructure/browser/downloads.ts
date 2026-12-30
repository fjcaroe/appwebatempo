import type { Notice } from '../../domain/types'
import { noticeMessage } from '../../domain/notifications/noticeMail'
import { bookingCalendar, type Appointment } from '../../domain/bookings/calendar'

export function downloadCalendar(booking: Appointment, service: string, area: string) {
  const filename = 'Sengo-' + booking.id.replace(/[^A-Za-z0-9_-]/g, '_') + '.ics'
  saveFile(new Blob([bookingCalendar(booking, service, area)], { type: 'text/calendar;charset=utf-8' }), filename)
}

export function downloadNotice(notice: Notice, to: string) {
  const code = /^AT-[0-9]{1,18}$/.test(notice.bookingId) ? notice.bookingId : 'aviso'
  const filename = 'Sengo-QA-' + code + '-' + Date.parse(notice.createdAt) + '.eml'
  saveFile(new Blob([noticeMessage(notice, to)], { type: 'message/rfc822' }), filename)
}

export function downloadCsv(data: string, filename: string) {
  saveFile(new Blob([data], { type: 'text/csv;charset=utf-8' }), filename)
}

function saveFile(file: Blob, filename: string) {
  const link = document.createElement('a')
  link.download = filename
  link.href = URL.createObjectURL(file)
  try {
    document.body.append(link)
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
  }
}
