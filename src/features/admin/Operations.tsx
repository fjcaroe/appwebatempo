import { useMemo, useRef, useState } from 'react'
import { ArrowRight, CalendarClock, ChevronDown, ChevronRight, CircleAlert, Download, History, Search, ShieldCheck } from 'lucide-react'
import type { Booking, State } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'
import { dateLabel, shift } from '../../shared/ui/ui'
import { coverageAt, serviceHours } from '../../domain/bookings/coverage'
import { useServices } from '../../shared/services'
import './operations.css'

const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
const labels = {
  attention: 'Requieren atención',
  pending: 'Por asignar', accepted: 'Confirmada', completed: 'Completada', cancelled: 'Cancelada',
  expired: 'Sin asignar a tiempo', replacement: 'En reemplazo', uncovered: 'Sin cobertura',
}
const slot = (b: Booking) => b.date + 'T' + b.time
function active(b: Booking, state: State) {
  return b.status === 'pending' && slot(b) > state.today + 'T' + state.now
}
function matches(b: Booking, key: string, state: State) {
  if (!key) return true
  if (key === 'attention') return b.status === 'pending' &&
    (!active(b, state) || b.eligibleCount === 0 || !!b.replacement)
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
function operationsCsv(rows: Booking[], state: State, services: Map<string, string>, areas: Map<string, string>) {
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
  return '\ufeff' + lines.join('\r\n')
}

const lenses = [
  { key: 'pending', caption: 'Por asignar' },
  { key: 'replacement', caption: 'En reemplazo' },
  { key: 'uncovered', caption: 'Sin cobertura' },
  { key: 'expired', caption: 'Sin asignar a tiempo' },
]

export default function Operations({ state, go, viewActivity }: ScreenProps) {
  const { interaction, downloadCsv } = useServices()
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
  const attention = period.filter(b => matches(b, 'attention', state)).length
  const toggle = (key: string) => {
    setFilter(filter === key ? '' : key)
    setLimit(10)
  }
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
  const focus = state.bookings.find(b => b.id === probe.requestId && active(b, state))
  const mural = serviceId.startsWith('mural-')
  const coverage = useMemo(() => coverageAt(state, { ...probe, serviceId, areaId }, focus),
    [state, probe, serviceId, areaId, focus])
  const patch = (changes: Partial<typeof probe>) => setProbe(p => ({ ...p, ...changes }))
  const resultsRef = useRef<HTMLDivElement>(null)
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
        <button className="btn" disabled={!rows.length} onClick={() => {
          downloadCsv(operationsCsv(rows, state, services, areas), 'Sengo-reservas-' + state.today + '.csv')
          interaction('exportOperations')
        }}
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
                onClick={() => toggle(key)}>
                <b>{n}</b>{caption}
              </button>
            })}
          </div>
          <div className="ops-legend">
            <button className="ops-attention" aria-pressed={filter === 'attention'} onClick={() => toggle('attention')}
              disabled={!attention && filter !== 'attention'}>
              <CircleAlert size={16} aria-hidden="true" />
              {attention} {attention === 1 ? 'requiere' : 'requieren'} atención
            </button>
            <p>Reemplazos, solicitudes sin cobertura y vencidas. Cada reserva se cuenta una vez.</p>
          </div>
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
              <details key={b.id} className={focus?.id === b.id ? 'ops-selected' : ''}>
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
                  </>}
                  <div className="ops-actions">
                    {active(b, state) &&
                      <button className="adm-link" onClick={() => inspect(b)}>Consultar cobertura <ArrowRight size={14} /></button>}
                    {viewActivity && <button className="adm-link" onClick={() => viewActivity(b.id)}>
                      <History size={15} aria-hidden="true" /> Ver historial
                    </button>}
                  </div>
                </div>
              </details>
            ))}
            {limit < rows.length && <button className="adm-link" onClick={() => setLimit(limit + 10)}>Ver más reservas</button>}
          </div>
        </section>
        <div className="adm-stack">
          <section className="panel adm-section ops-coverage" ref={coverageRef} tabIndex={-1} aria-label="Cobertura de prestadores">
            <h2>Cobertura de prestadores</h2>
            {mural ? <p>Para este reemplazo del mural se requiere otro aviso activo del mismo servicio en la comuna y disponibilidad a la hora acordada.</p>
              : <p>Consulta un bloque y compara los horarios siguientes en la misma comuna.</p>}
            {probe.requestId && <div className="ops-focus">
              {focus ? <>
                <strong>{focus.id} · {description(focus, state)}</strong>
                <p>{dateLabel(focus.date)} · {focus.time} h</p>
                {(focus.date !== probe.date || focus.time !== probe.time) &&
                  <button className="adm-link" onClick={() => inspect(focus)}>Volver al bloque original</button>}
              </> : <p role="status">{probe.requestId} ya no está pendiente para una hora futura.</p>}
              <button className="adm-link" onClick={() => patch({requestId:'',serviceId:mural ? '' : serviceId})}>Consulta general</button>
            </div>}
            {mural ? focus && <div className="ops-results" aria-live="polite">
              <strong>{services.get(serviceId)} · {areas.get(areaId)}</strong>
              <p>{candidateLabel(focus)} para esta reserva. Se excluye a quienes ya se retiraron.</p>
              <button className="adm-link" onClick={() => go('mural')}>Ver avisos del mural <ArrowRight size={15}/></button>
            </div> : <><div className="ops-fields">
              <label>Servicio<select className="input" value={serviceId} onChange={e => patch({ serviceId: e.target.value, requestId:'' })}>
                {!serviceId && <option value="">Sin servicios activos</option>}
                {state.services.filter(s => s.active || s.id === serviceId).map(s =>
                  <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></label>
              <label>Comuna<select className="input" value={areaId} onChange={e => patch({ areaId: e.target.value, requestId:'' })}>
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
            <div tabIndex={-1} ref={resultsRef} className="ops-results">
              <div aria-live="polite">
                {coverage.error === 'catalog' ? <p>Revisa las comunas y servicios activos en Configuración.</p>
                  : coverage.error === 'date' ? <p>Elige un horario futuro dentro de los próximos 90 días.</p>
                  : coverage.clientBusy ? <p className="ops-flag">El cliente tiene otra reserva en este bloque.</p>
                  : coverage.count === undefined ? <p>Sin información de cobertura para esta solicitud.</p>
                  : <div className={'ops-count' + (coverage.count ? '' : ' ops-none')}>
                    <strong>{coverage.count}</strong>
                    <span>{coverage.count === 1 ? 'prestador disponible' : 'prestadores disponibles'}
                      <small>{dateLabel(probe.date)} · {probe.time} h</small>
                      <small>{coverage.original ? 'Para esta solicitud' : 'Estimación general'}</small>
                    </span>
                  </div>}
              </div>
              {!coverage.error && <>
                {focus?.replacement && <p className="ops-disclaimer">
                  El bloque original excluye a quienes renunciaron. En otros horarios se estima la capacidad general sin aplicar esa exclusión.
                </p>}
                <div className="ops-options">
                  <h3>Próximos horarios</h3>
                  {coverage.alternatives.length ? <>
                    <p>Estimaciones para el mismo servicio y comuna. Consultarlas no modifica la reserva.</p>
                    {coverage.alternatives.map(({date, time, count}) => (
                      <button key={date + time} className="ops-option" onClick={() => {
                        patch({ date, time })
                        resultsRef.current?.focus()
                      }}>
                        <span><strong>{time} h</strong><small>{dateLabel(date)}</small></span>
                        <span>{count} {count === 1 ? 'prestador' : 'prestadores'}</span>
                        <ChevronRight size={16} aria-hidden="true" />
                      </button>
                    ))}
                  </> : <p>Sin otros bloques disponibles después de esta hora hasta el {dateLabel(lastDay)}.</p>}
                </div>
                {!!coverage.roster?.length && !coverage.clientBusy && <details className="ops-roster">
                  <summary>Prestadores con horario ({coverage.roster.length}) <ChevronDown size={16} /></summary>
                  {coverage.roster.map(p => (
                    <div key={p.userId} className="adm-item">
                      <div className="adm-grow">
                        <strong>{people.get(p.userId)?.name}</strong><small>{p.start} a {p.end} h</small>
                      </div>
                      <span className={'adm-tag ' + (p.taken ? 'cancelled' : 'good')}>
                        {p.taken ? 'Con reserva' : 'Libre'}
                      </span>
                    </div>
                  ))}
                </details>}
              </>}
            </div></>}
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
