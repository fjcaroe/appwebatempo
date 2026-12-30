import { useState } from 'react'
import { Bell, ChevronDown, ChevronRight, Download, Mail, Search } from 'lucide-react'
import type { Notice, State, User } from '../../domain/types'
import { useServices } from '../../shared/services'
import { noticeSender, recipientFor } from '../../domain/notifications/noticeMail'
import './notice-inbox.css'

const clock = new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Santiago',
})
const normalize = (text: string) => text.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

function Preview({ notice, to, date }: { notice: Notice; to: string; date: string }) {
  const { downloadNotice } = useServices()
  const [error, setError] = useState(false)
  return (
    <details className="ni-preview">
      <summary>Vista previa del correo <ChevronDown size={16} aria-hidden="true" /></summary>
      <div>
        <dl>
          <dt>De</dt><dd>{noticeSender}</dd>
          <dt>Para</dt><dd>{to}</dd>
          <dt>Fecha</dt><dd>{date} · Santiago</dd>
          <dt>Asunto</dt><dd>{notice.subject}</dd>
        </dl>
        <p>{notice.body}</p>
        <button type="button" className="btn" onClick={() => {
          setError(false)
          try { downloadNotice(notice, to) } catch { setError(true) }
        }}>
          <Download size={16} aria-hidden="true" />Descargar correo (.eml)
        </button>
        {error && <p role="alert">No pudimos crear el archivo. Puedes consultar el mensaje aquí.</p>}
      </div>
    </details>
  )
}

type Props = { actor: User; state: State; viewBooking: (id: string) => void }

export default function NoticeInbox({ actor, state, viewBooking }: Props) {
  const [query, setQuery] = useState('')
  const [channel, setChannel] = useState('all')
  const ownBookings = new Set(state.bookings.filter(b =>
    actor.role === 'client' ? b.clientId === actor.id : actor.role === 'provider' && b.providerId === actor.id
  ).map(b => b.id))
  const notices = state.notices.filter(n => n.userId === actor.id)
    .map(n => ({ notice: n, to: recipientFor(n, actor, !!state.actorId) }))
    .sort((a, b) => Date.parse(b.notice.createdAt) - Date.parse(a.notice.createdAt))
  const mixed = notices.some(n => n.to) && notices.some(n => !n.to)
  const term = normalize(query)
  const rows = notices.filter(({ notice, to }) =>
    (!mixed || channel === 'all' || (channel === 'email') === !!to) &&
    normalize(notice.subject + ' ' + notice.bookingId).includes(term)
  )
  return (
    <div className="notice-inbox">
      <p className="ni-info">En este entorno de prueba no se envían correos reales. Los avisos internos solo aparecen en Sengo.</p>
      {!notices.length ? (
        <div className="empty-mails">
          <Mail size={30} aria-hidden="true" />
          <b>Sin mensajes por ahora</b>
          <p>Aquí verás las novedades de tus reservas.</p>
        </div>
      ) : <>
        <div className="ni-filters">
          <label>
            <Search size={16} aria-hidden="true" />
            <input type="search" className="input" aria-label="Buscar por asunto o código de reserva"
              placeholder="Asunto o código de reserva" value={query} onChange={e => setQuery(e.target.value)} />
          </label>
          {mixed && (
            <select className="input" aria-label="Tipo de aviso" value={channel} onChange={e => setChannel(e.target.value)}>
              <option value="all">Todos</option>
              <option value="email">Correos de prueba</option>
              <option value="internal">Avisos internos</option>
            </select>
          )}
        </div>
        <div className="ni-count">
          <span role="status">{rows.length === 1 ? '1 aviso' : rows.length + ' avisos'} · Hora de Santiago</span>
          {(query || (mixed && channel !== 'all')) && (
            <button type="button" onClick={() => { setQuery(''); setChannel('all') }}>Limpiar filtros</button>
          )}
        </div>
        {!rows.length && <p>Sin resultados. Prueba con otra búsqueda o limpia los filtros.</p>}
        {rows.map(({notice, to}) => {
          const date = clock.format(new Date(notice.createdAt))
          const Icon = to ? Mail : Bell
          const message = <>
            <strong>{notice.subject}</strong>
            <span className="ni-body">{notice.body}</span>
          </>
          return (
            <article key={notice.id}>
              <header>
                <span className={to ? 'ni-email' : 'ni-internal'}>
                  <Icon size={14} aria-hidden="true" />{to ? 'Correo de prueba' : 'Aviso interno'}
                </span>
                <time dateTime={notice.createdAt}>{date}</time>
              </header>
              {ownBookings.has(notice.bookingId) ? (
                <button type="button" className="ni-open" onClick={() => viewBooking(notice.bookingId)}>
                  {message}
                  <span className="ni-link">Ver reserva <ChevronRight size={15} aria-hidden="true" /></span>
                </button>
              ) : message}
              {to && <Preview notice={notice} to={to} date={date} />}
            </article>
          )
        })}
      </>}
    </div>
  )
}
