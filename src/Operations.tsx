import { useRef, useState } from 'react'
import { ArrowRight, CalendarClock, ChevronDown, Download, Search, ShieldCheck } from 'lucide-react'
import type { Booking, ScreenProps, State } from './types'
import { dateFromKey, dateLabel, shift } from './ui'
import './operations.css'

const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
const labels = {
  pending: 'Por asignar', accepted: 'Confirmada', completed: 'Completada', cancelled: 'Cancelada',
  expired: 'Sin asignar a tiempo', replacement: 'En reemplazo', uncovered: 'Sin cobertura',
}
const slot = (b: Booking) => b.date + 'T' + b.time
function active(b: Booking, state: State) {
  return b.status === 'pending' && slot(b) > state.today + 'T' + state.now
}
function matches(b: Booking, key: string, state: State) {
  if (!key) return true
  if (key === 'expired') return b.status === 'pending' && !active(b, state)
  if (key === 'uncovered') return active(b, state) && b.eligibleCount === 0
  if (key === 'replacement') return active(b, state) && !!b.replacement
  if (key === 'pending') return active(b, state)
  return b.status === key
}
function description(b: Booking, state: State) {
  if (b.status !== 'pending') return labels[b.status]
  if (!active(b, state)) return labels.expired
  return b.replacement ? labels.replacement : labels.pending
}
function candidateLabel(b: Booking) {
  if (b.eligibleCount === undefined) return 'Sin información de cobertura'
  if (b.eligibleCount === 0) return labels.uncovered
  return b.eligibleCount === 1 ? '1 disponible' : b.eligibleCount + ' disponibles'
}

// La exportación no incluye perfiles, nombres, documentos, teléfonos ni notas de clientes.
function exportCsv(rows: Booking[], state: State, services: Map<string, string>, areas: Map<string, string>) {
  function quoted(value: string) {
    const plain = value.replace(/[\u0000-\u001f\u007f\uFEFF]/g, ' ').trim()
    const safe = /^[=+\-@＝＋－＠]/.test(plain) ? "'" + plain : plain
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const lines = [
    ['Reserva', 'Fecha de servicio', 'Hora Santiago', 'Servicio', 'Comuna', 'Estado', 'Prestadores disponibles'],
    ...rows.map(b => [b.id, b.date, b.time, services.get(b.serviceId) ?? '', areas.get(b.areaId) ?? '',
      description(b, state), active(b, state) ? String(b.eligibleCount ?? '') : '']),
  ].map(line => line.map(quoted).join(';'))
  const blob = new Blob(['\ufeff', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = 'Sengo-reservas-' + state.today + '.csv'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

const lenses = [
  { key: 'pending', caption: 'Por asignar' },
  { key: 'replacement', caption: 'En reemplazo' },
  { key: 'uncovered', caption: 'Sin cobertura' },
  { key: 'expired', caption: 'Sin asignar a tiempo' },
]
const serviceHours = Array.from({ length: 12 }, (_, i) => String(8 + i).padStart(2, '0') + ':00')

export default function Operations({ state, go }: ScreenProps) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const [limit, setLimit] = useState(10)
  const coverageRef = useRef<HTMLElement>(null)
  const tomorrow = shift(state.today, 1)
  const lastDay = shift(state.today, 90)
  const [probe, setProbe] = useState({
    date: tomorrow, time: '10:00', serviceId: '', areaId: '', requestId: '',
  })
  const services = new Map(state.services.map(s => [s.id, s.name]))
  const areas = new Map(state.areas.map(a => [a.id, a.name]))
  const people = new Map(state.users.map(u => [u.id, u]))
  const badRange = !!from && !!until && from > until
  const search = normalize(query)
  const period = state.bookings.filter(b => !badRange && (!from || b.date >= from) && (!until || b.date <= until) &&
    (!search || normalize([b.id, services.get(b.serviceId), areas.get(b.areaId),
      people.get(b.clientId)?.name, people.get(b.providerId ?? '')?.name].join(' ')).includes(search)))
  // Primero los bloques abiertos en orden de atención. Al final, el historial más reciente.
  const rows = period.filter(b => matches(b, filter, state)).sort((a, b) => {
    const tier = (item: Booking) => active(item, state) ? 0 :
      item.status === 'accepted' && slot(item) > state.today + 'T' + state.now ? 1 : 2
    return tier(a) - tier(b) || (tier(a) === 2 ? -1 : 1) * slot(a).localeCompare(slot(b)) ||
      a.id.localeCompare(b.id)
  })
  const reset = () => {
    setQuery('')
    setFilter('')
    setFrom('')
    setUntil('')
    setLimit(10)
  }
  const reviews = (state.documents ?? []).filter(d => d.status === 'pending').length
  const serviceId = probe.serviceId || state.services.find(s => s.active)?.id || ''
  const areaId = probe.areaId || state.areas.find(a => a.active)?.id || ''
  const dateOK = probe.date >= state.today && probe.date <= lastDay &&
    probe.date + 'T' + probe.time > state.today + 'T' + state.now
  const catalogOK = !!state.services.find(s => s.active && s.id === serviceId) &&
    !!state.areas.find(a => a.active && a.id === areaId)
  const day = probe.date ? dateFromKey(probe.date).getUTCDay() || 7 : 0
  const scheduled = (state.coverage ?? []).filter(p => {
    const user = people.get(p.userId)
    return user?.role === 'provider' && user.verified && p.areaIds.includes(areaId) &&
      p.serviceIds.includes(serviceId) && p.days.includes(day) && p.start <= probe.time && probe.time < p.end
  })
  const taken = new Set(state.bookings.filter(b => b.date === probe.date && b.time === probe.time &&
    (b.status === 'accepted' || b.status === 'completed')).map(b => b.providerId))
  const free = scheduled.filter(p => !taken.has(p.userId)).length
  const focus = state.bookings.find(b => b.id === probe.requestId && active(b, state))
  const patch = (changes: Partial<typeof probe>) => setProbe(p => ({ ...p, ...changes, requestId: '' }))
  const inspect = (b: Booking) => {
    setProbe({ serviceId: b.serviceId, areaId: b.areaId, date: b.date, time: b.time, requestId: b.id })
    coverageRef.current?.focus({ preventScroll: true })
    coverageRef.current?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <div className="ops">
      <div className="adm-heading">
        <div>
          <h1>Operación de reservas</h1>
          <p>Fechas de servicio y horarios de Santiago</p>
        </div>
        <button className="btn" disabled={!rows.length} onClick={() => exportCsv(rows, state, services, areas)}
          title="Descargar las reservas filtradas sin datos personales">
          <Download size={16} /> Exportar CSV
        </button>
      </div>
      <div className="ops-layout">
        <section className="panel ops-agenda" aria-label="Agenda de reservas">
          <div className="ops-filters">
            <div className="ops-filter-row">
              <label className="ops-search">
                <Search aria-hidden="true" size={17} />
                <input type="search" className="input" aria-label="Buscar reservas" value={query}
                  placeholder="Código, comuna, servicio o nombre"
                  onChange={e => { setQuery(e.target.value); setLimit(10) }} />
              </label>
              <select className="input" value={filter} aria-label="Estado de reserva"
                onChange={e => { setFilter(e.target.value); setLimit(10) }}>
                <option value="">Todos los estados</option>
                {Object.entries(labels).map(([k, caption]) => <option key={k} value={k}>{caption}</option>)}
              </select>
            </div>
            <div className="ops-dates">
              <label>Desde<input type="date" className="input" value={from} aria-invalid={badRange}
                onChange={e => { setFrom(e.target.value); setLimit(10) }} /></label>
              <label>Hasta<input type="date" className="input" value={until} aria-invalid={badRange}
                onChange={e => { setUntil(e.target.value); setLimit(10) }} /></label>
              <div>
                <button className="adm-link" onClick={() => {
                  setFrom(state.today); setUntil(state.today); setLimit(10)
                }}>Hoy</button>
                <button className="adm-link" onClick={reset} disabled={!query && !filter && !from && !until}>
                  Limpiar
                </button>
              </div>
            </div>
            {badRange && <p className="adm-error" role="alert">La fecha final debe ser igual o posterior al inicio.</p>}
          </div>
          <div className="ops-lenses" role="group" aria-label="Filtrar alertas de la selección">
            {lenses.map(({ key, caption }) => {
              const n = period.filter(b => matches(b, key, state)).length
              return <button key={key} aria-pressed={filter === key}
                className={n > 0 && key !== 'pending' ? 'ops-warning' : ''}
                onClick={() => { setFilter(filter === key ? '' : key); setLimit(10) }}>
                <b>{n}</b>{caption}
              </button>
            })}
          </div>
          <p className="ops-legend">Los reemplazos y los bloques sin cobertura están incluidos en «Por asignar».</p>
          <div className="ops-list">
            <div className="ops-result">
              <h2 aria-live="polite">{rows.length} {rows.length === 1 ? 'reserva' : 'reservas'}</h2>
              <small>CSV sin nombres ni contactos</small>
            </div>
            {!rows.length && !badRange && (
              <div className="ops-empty">
                <CalendarClock size={26} aria-hidden="true" />
                <strong>{state.bookings.length ? 'Ninguna reserva coincide con los filtros' : 'Aún no hay reservas'}</strong>
                <p>{state.bookings.length ? 'Prueba otra fecha o limpia los filtros.' :
                  'Cuando llegue la primera solicitud verás aquí su horario y cobertura.'}</p>
              </div>
            )}
            {rows.slice(0, limit).map(b => (
              <details key={b.id}>
                <summary className="ops-booking">
                  <span><strong>{b.time} h</strong><small>{dateLabel(b.date)}</small></span>
                  <span><strong>{services.get(b.serviceId)}</strong><small>{areas.get(b.areaId)} · {b.id}</small></span>
                  <span>
                    <span className={'adm-tag ' + b.status}>{description(b, state)}</span>
                    {active(b, state) && <small className={b.eligibleCount === 0 ? 'ops-flag' : ''}>{candidateLabel(b)}</small>}
                  </span>
                  <ChevronDown size={16} />
                </summary>
                <div className="ops-detail">
                  <dl className="adm-breakdown adm-info">
                    <dt>Cliente</dt><dd>{people.get(b.clientId)?.name ?? 'Sin información'}</dd>
                    <dt>Prestador</dt><dd>{people.get(b.providerId ?? '')?.name ?? 'Sin asignar'}</dd>
                    <dt>Solicitud</dt><dd>{new Date(b.createdAt).toLocaleString('es-CL', {
                      timeZone: 'America/Santiago', dateStyle: 'short', timeStyle: 'short',
                    })}</dd>
                  </dl>
                  {active(b, state) && <>
                    {b.replacement && <p>El prestador canceló. La reserva sigue abierta para un reemplazo.</p>}
                    {b.eligibleCount === 0 && <p className="ops-flag">Ningún prestador habilitado puede aceptar este bloque ahora.</p>}
                    <button className="adm-link" onClick={() => inspect(b)}>Consultar cobertura <ArrowRight size={14} /></button>
                  </>}
                </div>
              </details>
            ))}
            {limit < rows.length && <button className="adm-link" onClick={() => setLimit(limit + 10)}>Ver más reservas</button>}
          </div>
        </section>
        <div className="adm-stack">
          <section className="panel adm-section ops-coverage" ref={coverageRef} tabIndex={-1} aria-label="Cobertura de prestadores">
            <h2>Cobertura de prestadores</h2>
            <p>Consulta los horarios de los prestadores habilitados para un servicio y una comuna.</p>
            <div className="ops-fields">
              <label>Servicio<select className="input" value={serviceId} onChange={e => patch({ serviceId: e.target.value })}>
                {!serviceId && <option value="">Sin servicios activos</option>}
                {state.services.filter(s => s.active || s.id === serviceId).map(s =>
                  <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></label>
              <label>Comuna<select className="input" value={areaId} onChange={e => patch({ areaId: e.target.value })}>
                {!areaId && <option value="">Sin comunas activas</option>}
                {state.areas.filter(a => a.active || a.id === areaId).map(a =>
                  <option key={a.id} value={a.id}>{a.name}</option>)}
              </select></label>
              <div className="ops-pair">
                <label>Fecha<input type="date" className="input" value={probe.date} min={state.today} max={lastDay}
                  onChange={e => patch({ date: e.target.value })} /></label>
                <label>Hora<select className="input" value={probe.time} onChange={e => patch({ time: e.target.value })}>
                  {serviceHours.map(hour => <option key={hour}>{hour}</option>)}
                </select></label>
              </div>
            </div>
            <div aria-live="polite">
              {!catalogOK ? <p>Revisa las comunas y servicios activos en Configuración.</p>
                : !dateOK ? <p>Elige un horario futuro dentro de los próximos 90 días.</p>
                  : <>
                    <div className={'ops-count' + (free ? '' : ' ops-none')}>
                      <strong>{free}</strong>
                      <span>{free === 1 ? 'prestador libre' : 'prestadores libres'}<small>
                        {scheduled.length} con horario · {scheduled.length - free} con reserva
                      </small></span>
                    </div>
                    {focus && <p className="ops-focus">
                      <b>{focus.id} · {candidateLabel(focus)}</b>
                      {focus.replacement && ' Para reemplazos se excluye a quienes renunciaron a esta reserva.'}
                    </p>}
                    {scheduled.map(p => (
                      <div key={p.userId} className="adm-item">
                        <div className="adm-grow">
                          <strong>{people.get(p.userId)?.name}</strong><small>{p.start} a {p.end} h</small>
                        </div>
                        <span className={'adm-tag ' + (taken.has(p.userId) ? 'cancelled' : 'good')}>
                          {taken.has(p.userId) ? 'Con reserva' : 'Libre'}
                        </span>
                      </div>
                    ))}
                    {!scheduled.length && <p>Sin cobertura en este bloque. Revisa las fichas o prueba otro horario.</p>}
                  </>}
            </div>
          </section>
          <button className="panel adm-review" onClick={() => go('revision')}>
            <ShieldCheck size={22} />
            <span className="adm-grow">
              <strong>Revisión documental</strong>
              <small>{reviews ? reviews + (reviews === 1 ? ' documento pendiente' : ' documentos pendientes') : 'Sin documentos pendientes'}</small>
            </span>
            <ArrowRight size={16} />
          </button>
        </div>
      </div>
    </div>
  )
}
