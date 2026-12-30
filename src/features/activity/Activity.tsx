import { useEffect, useState } from 'react'
import { Activity as Pulse, ArrowRight, CheckCircle2, ChevronDown, Clock3, Eye, MousePointerClick, RefreshCw, Search, UsersRound } from 'lucide-react'
import type { Role } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'
import { useServices } from '../../shared/services'
import { PilotOverload } from '../../application/errors'
import './activity.css'

type Entry = {
  id: number
  at: string
  source: 'demo' | 'pilot'
  alias: string | null
  visit: string
  role: Role | null
  kind: 'view' | 'interaction' | 'action'
  event: string
  page: string | null
  reference: string | null
}
type Filters = {
  days: 1 | 7 | 30 | 90
  source: 'all' | Entry['source']
  kind: 'all' | Entry['kind']
  query: string
}
type Report = {
  summary: { visits: number; demoVisits: number; accounts: number; actions: number }
  rows: Entry[]
  next: number | null
}
const defaults: Filters = { days: 7, source: 'all', kind: 'all', query: '' }
const roles = { client: 'Cliente', provider: 'Prestador', admin: 'Administración' }
const pages: Record<string, string> = {
  reservar: 'Nueva reserva', reservas: 'Mis reservas', bandeja: 'Bandeja', agenda: 'Mi agenda',
  ingresos: 'Ingresos', perfil: 'Perfil', documentos: 'Documentos', resumen: 'Resumen',
  mural: 'Mural',
  operacion: 'Operación', revision: 'Revisión', personas: 'Personas', configuracion: 'Configuración',
  actividad: 'Actividad', acceso: 'Acceso', registro: 'Registro', recuperar: 'Recuperar contraseña',
}
const events: Record<string, string> = {
  help: 'Consultó la ayuda', notices: 'Abrió las notificaciones', checkout: 'Abrió el pago de prueba',
  paymentPending: 'Simuló un pago pendiente', paymentRejected: 'Simuló un pago rechazado',
  paymentRetry: 'Reintentó el pago simulado',
  receipt: 'Vio el comprobante', detail: 'Vio el detalle de una reserva', request: 'Revisó una solicitud',
  contact: 'Abrió las opciones de contacto', calendar: 'Solicitó el archivo de calendario',
  exportWeek: 'Solicitó el cierre semanal', exportOperations: 'Solicitó el informe de reservas',
  example: 'Usó la ficha de ejemplo', switch: 'Cambió de perfil', login: 'Inició sesión',
  logout: 'Cerró sesión', profile: 'Consultó un perfil', reset: 'Restauró la demo',
  professional: 'Guardó la ficha de prestador', register: 'Registró un perfil',
  book: 'Solicitó una reserva', cancel: 'Canceló una reserva', replace: 'Solicitó un reemplazo',
  complete: 'Finalizó un servicio', rate: 'Calificó el servicio', read: 'Marcó avisos como leídos',
  fee: 'Actualizó la comisión', service: 'Guardó un servicio', area: 'Guardó una comuna',
  payout: 'Registró una transferencia simulada', document: 'Envió una muestra',
  autoPayout: 'Liquidación semanal automática simulada', weeklySettings: 'Cambió el horario de liquidación',
  bookingRules: 'Cambió los plazos de reserva', boardPost: 'Publicó un aviso', boardClose: 'Cerró un aviso',
  boardOffer: 'Envió una oferta', boardDecide: 'Respondió a una oferta', boardWithdraw: 'Retiró una oferta',
  boardBook: 'Reservó desde el mural', boardPrice: 'Cambió el mínimo del mural',
  documentView: 'Abrió una muestra', documentReview: 'Resolvió una revisión',
  accept: 'Aceptó una solicitud', verify: 'Habilitó a un prestador',
  notificationEmail: 'Actualizó su correo de contacto',
}
const localDate = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago', day: '2-digit', month: 'short', year: 'numeric',
})
const localTime = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
const metrics = [
  ['visits', 'Sesiones', Clock3], ['demoVisits', 'Sesiones sin cuenta', Eye],
  ['accounts', 'Cuentas con actividad', UsersRound], ['actions', 'Acciones', CheckCircle2],
] as const

function EventRow({ row, selectVisit }: { row: Entry; selectVisit: () => void }) {
  const demo = row.source === 'demo'
  const date = new Date(row.at)
  const page = row.page && Object.hasOwn(pages, row.page) ? pages[row.page] : ''
  const title = row.kind === 'view' ? (page || 'Abrió una pantalla')
    : Object.hasOwn(events, row.event) ? events[row.event] : 'Actividad registrada'
  const [Icon, label] = row.kind === 'view' ? [Eye, 'Pantalla']
    : row.kind === 'interaction' ? [MousePointerClick, 'Interacción']
    : [CheckCircle2, demo ? 'Simulada' : 'Confirmada']
  return (
    <li className="act-event">
      <time dateTime={row.at}><strong>{localTime.format(date)}</strong><small>{localDate.format(date)}</small></time>
      <div className="act-what">
        <strong>{title}</strong>
        <small>{[row.role && roles[row.role], row.kind !== 'view' && page, row.reference].filter(Boolean).join(' · ')}</small>
      </div>
      <span className={'act-kind act-' + row.kind + (demo ? ' act-demo' : '')}>
        <Icon size={14} aria-hidden="true" />{label}
      </span>
      <div className="act-who">
        <strong>{row.event === 'autoPayout' ? 'Sistema' : demo ? 'Demo sin cuenta' : row.alias ? '@' + row.alias : 'Con cuenta'}</strong>
        <button className="adm-link" onClick={selectVisit} aria-label={'Ver sesión ' + row.visit}>
          {row.event === 'autoPayout' ? 'Ejecución' : 'Sesión'} {row.visit} <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
    </li>
  )
}

export default function Activity({ actor, state, initialReference }: ScreenProps & { initialReference?: string }) {
  const qa = !!state.accountId && !!state.qaRoles?.includes('admin')
  const owner = state.accountId ?? actor.id
  if (actor.role !== 'admin' || actor.id !== state.actorId || (state.accountId && !qa))
    return <p role="alert">Se requiere una sesión de Administración.</p>
  return <ActivityLog key={owner + '/' + actor.id + '/' + (initialReference ?? '')}
    owner={owner} qa={qa} reference={initialReference} />
}

function ActivityLog({ owner, qa, reference }: { owner: string; qa: boolean; reference?: string }) {
  const { pilotFetch } = useServices()
  const [filters, setFilters] = useState<Filters>(reference
    ? { days: 90, source: 'pilot', kind: 'action', query: reference } : defaults)
  const [query, setQuery] = useState(reference ?? '')
  const [cursor, setCursor] = useState<number | null>(null)
  const [report, setReport] = useState<Report>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const filtered = !!filters.query || filters.source !== 'all' || filters.kind !== 'all' || filters.days !== defaults.days

  useEffect(() => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 20000)
    let active = true
    async function load() {
      setBusy(true)
      setError('')
      const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Atempo-Profile': owner }
      if (qa) headers['X-Atempo-Role'] = 'admin'
      try {
        const res = await pilotFetch('/pilot/activity', {
          method: 'POST', headers, body: JSON.stringify({ ...filters, cursor }), signal: controller.signal,
        })
        if (!active) return
        if ([401, 403, 409].includes(res.status)) {
          setReport(undefined)
          setError('No se pudo verificar tu acceso. Actualiza la página y vuelve a entrar a Administración.')
          return
        }
        if (!res.ok) throw Error()
        const data: Report = await res.json()
        if (!data?.summary || !Array.isArray(data.rows)) throw Error()
        if (active) setReport(previous => cursor === null || !previous ? data
          : { ...data, rows: [...previous.rows, ...data.rows] })
      } catch (err) {
        if (active) setError(err instanceof PilotOverload ? err.message :
          'No pudimos cargar la actividad. Revisa la conexión y vuelve a intentar.')
      } finally {
        window.clearTimeout(timeout)
        if (active) setBusy(false)
      }
    }
    void load()
    return () => {
      active = false
      controller.abort()
      window.clearTimeout(timeout)
    }
  }, [owner, qa, filters, cursor, pilotFetch])

  function apply(change: Partial<Filters> = {}) {
    const next = { ...filters, query: query.trim().replace(/^@/, ''), ...change }
    setQuery(next.query)
    setCursor(null)
    setReport(undefined)
    setFilters(next)
  }

  return (
    <div className="admin activity">
      <div className="adm-heading">
        <div><h1>Actividad</h1><p>Últimos eventos de Sengo · Hora de Santiago</p></div>
        <button className="btn" disabled={busy} onClick={() => apply()}><RefreshCw size={16} />Actualizar</button>
      </div>
      <section className="adm-metrics" aria-label="Resumen de la selección">
        {metrics.map(([key, name, Icon]) => (
          <div key={key} className="panel">
            <span className="adm-row"><Icon size={17} aria-hidden="true"/>{name}</span>
            <strong>{report ? report.summary[key].toLocaleString('es-CL') : '—'}</strong>
          </div>
        ))}
      </section>
      <section className="panel act-log" aria-label="Historial de actividad">
        <form className="act-filters" role="search" onSubmit={e => { e.preventDefault(); apply() }}>
          <label className="field">Período
            <select className="input" value={filters.days} onChange={e => apply({ days: Number(e.target.value) as Filters['days'] })}>
              <option value={1}>Últimas 24 horas</option>
              {[7, 30, 90].map(days => <option key={days} value={days}>Últimos {days} días</option>)}
            </select>
          </label>
          <label className="field">Acceso
            <select className="input" value={filters.source} onChange={e => apply({ source: e.target.value as Filters['source'] })}>
              <option value="all">Todos</option><option value="demo">Demo sin cuenta</option><option value="pilot">Con cuenta</option>
            </select>
          </label>
          <label className="field">Tipo de evento
            <select className="input" value={filters.kind} onChange={e => apply({ kind: e.target.value as Filters['kind'] })}>
              <option value="all">Todos</option><option value="view">Pantallas</option>
              <option value="interaction">Interacciones</option><option value="action">Acciones</option>
            </select>
          </label>
          <label className="field">Buscar
            <input type="search" className="input" maxLength={64} value={query} autoComplete="off"
              placeholder="Usuario, sesión o reserva" onChange={e => setQuery(e.target.value)} />
          </label>
          <button type="submit" className="btn primary"><Search size={16} />Buscar</button>
        </form>
        <div className="adm-between act-notes">
          <p>{reference && filters.query === reference
            ? 'Historial de ' + reference + ' · Solo se registran las acciones posteriores a la activación de la auditoría.'
            : 'Una sesión de demo es anónima. Su código agrupa eventos y no identifica a la persona.'}</p>
          <button className="adm-link" disabled={!filtered && !query} onClick={() => apply(defaults)}>Limpiar filtros</button>
        </div>
        <details className="act-key">
          <summary>Cómo interpretar el registro <ChevronDown size={16} aria-hidden="true" /></summary>
          <p>Consulta los últimos 90 días de actividad registrada. Las pantallas e interacciones son señales del navegador.
            Una persona puede iniciar varias sesiones.
            Las acciones de la demo son simuladas. Con cuenta, las acciones confirmadas se guardaron en la base de datos.
            Selecciona un código de sesión para ver su recorrido en el período elegido.</p>
        </details>
        <div className="act-list">
          <div className="adm-between">
            <h2>Eventos recientes</h2>
            <small role="status">{busy ? 'Cargando actividad…' : report && (report.rows.length === 1
              ? '1 evento visible' : report.rows.length + ' eventos visibles')}</small>
          </div>
          {error && <div className="act-message" role="alert">
            <p className="adm-error">{error}</p>
            <button className="btn" onClick={() => setFilters({ ...filters })}>Reintentar</button>
          </div>}
          {report && !busy && !error && !report.rows.length && <div className="act-message">
            <Pulse size={28} aria-hidden="true" />
            <strong>{filtered ? 'Sin eventos con estos filtros' : 'Aún no hay actividad en este período'}</strong>
            <p>{filtered ? 'Prueba otro período o limpia los filtros.' : 'Pulsa Actualizar para ver los nuevos eventos.'}</p>
          </div>}
          {!!report?.rows.length && <ol aria-label="Eventos del más reciente al más antiguo" aria-busy={busy}>
            {report.rows.map(row => <EventRow key={row.id} row={row}
              selectVisit={() => apply({ query: row.visit, source: row.source, kind: 'all' })} />)}
          </ol>}
          {report && report.next !== null && !error && (
            <button className="btn act-more" disabled={busy} onClick={() => setCursor(report.next)}>Ver más eventos</button>
          )}
        </div>
      </section>
    </div>
  )
}
