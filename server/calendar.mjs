const local = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Santiago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function clock(date) {
  const [today, now] = local.format(date).split(' ')
  return { today, now }
}

export function addDays(date, days) {
  const day = new Date(date + 'T12:00:00Z')
  day.setUTCDate(day.getUTCDate() + days)
  return day.toISOString().slice(0, 10)
}

export function validDate(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    value === addDays(value, 0)
  )
}

// Los ejemplos se programan en horas diurnas de Chile, incluso si cambió el huso.
export function daytimeIso(day, time) {
  const utc = Date.parse(day + 'T' + time + ':00Z')
  const shifted = clock(utc)
  const offset = Date.parse(shifted.today + 'T' + shifted.now + ':00Z') - utc
  return new Date(utc - offset).toISOString()
}
