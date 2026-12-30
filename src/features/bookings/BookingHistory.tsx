import { useState } from 'react'
import { ArrowRight, CalendarCheck, ChevronRight, Inbox, Plus, Search, Star } from 'lucide-react'
import type { Status } from '../../domain/types'
import { Avatar, money } from '../../shared/ui/ui'
import { DateTile, Empty, StatusBadge } from './BookingParts'
import {
  active, area, counterpart, expired, mine, needsReplacement, net, readyToFinish, service, when,
} from './bookingSelectors'
import type { WithOpen } from './bookingViews'

const filters: [Status | 'all', string][] = [
  ['all', 'Todas'],
  ['pending', 'Pendientes'],
  ['accepted', 'Confirmadas'],
  ['completed', 'Completadas'],
  ['cancelled', 'Canceladas'],
]
const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

export function History({ state, actor, go, open }: WithOpen) {
  const [filter, setFilter] = useState<'all' | Status>('all')
  const [search, setSearch] = useState('')
  const provider = actor.role === 'provider'
  const bookings = state.bookings.filter((b) => mine(b, actor))
  const items = bookings
    .filter((b) => {
      if (filter !== 'all' && b.status !== filter) return false
      const text = [
        area(b, state),
        service(b, state),
        b.id,
        counterpart(b, state, actor)?.name,
        b.date,
        b.time,
        needsReplacement(b) ? 'reemplazo' : '',
      ].join(' ')
      return normalize(text).includes(normalize(search.trim()))
    })
    .sort((a, b) => {
      if (active(a) !== active(b)) return active(a) ? -1 : 1
      return active(a) ? when(a).localeCompare(when(b)) : when(b).localeCompare(when(a))
    })
  const cta = (
    <button className="btn primary" onClick={() => go(provider ? 'bandeja' : 'reservar')}>
      {provider ? (
        <>
          <Inbox size={18} />
          Ver solicitudes
        </>
      ) : (
        <>
          <Plus size={18} />
          Nueva reserva
        </>
      )}
    </button>
  )
  return (
    <>
      <div className="bk-page-title">
        <div>
          <h1>{provider ? 'Mi agenda' : 'Mis reservas'}</h1>
          {provider && (
            <button className="bk-link" onClick={() => open('profile', '')}>
              Ver mi perfil público <ArrowRight size={15} />
            </button>
          )}
        </div>
        {cta}
      </div>
      {!!bookings.length && (
        <div className="bk-tools">
          <div className="bk-tabs" role="group" aria-label="Filtrar por estado">
            {filters
              .filter(([key]) => !provider || key !== 'pending')
              .map(([key, label]) => (
                <button key={key} onClick={() => setFilter(key)} aria-pressed={filter === key}>
                  {label}
                </button>
              ))}
          </div>
          <label className="bk-search">
            <Search size={17} />
            <input
              type="search"
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar reserva"
              aria-label="Buscar reserva"
            />
          </label>
        </div>
      )}
      {items.length ? (
        <section className="bk-list panel" aria-label={provider ? 'Servicios asignados' : 'Reservas'}>
          {items.map((b) => {
            const other = counterpart(b, state, actor)
            const rate = !provider && b.status === 'completed' && b.rating === null
            const complete = provider && readyToFinish(b, state)
            return (
              <article className="bk-row" key={b.id}>
                <button className="bk-row-main" onClick={() => open('detail', b.id)}>
                  <DateTile date={b.date} />
                  <span className="bk-summary">
                    <b>{service(b, state)}</b>
                    <small>
                      {area(b, state)} · {b.time} h · {b.id}
                    </small>
                  </span>
                  <span className="bk-party">
                    {other ? (
                      <>
                        <Avatar size={32} name={other.name} />
                        {other.name}
                      </>
                    ) : b.providerId ? (
                      provider ? 'Cliente' : 'Prestador'
                    ) : b.status === 'cancelled' || expired(b, state) ? (
                      'Sin asignar'
                    ) : (
                      needsReplacement(b) ? 'Buscando reemplazo' : 'Buscando prestador'
                    )}
                  </span>
                  <StatusBadge b={b} state={state} />
                  <span className={'bk-price' + (b.status === 'cancelled' ? ' bk-refunded' : '')}>
                    {money(provider ? net(b) : b.price)}
                  </span>
                  <ChevronRight size={18} />
                </button>
                {(rate || complete) && (
                  <button
                    className="bk-link bk-action"
                    onClick={() => open(rate ? 'rate' : 'complete', b.id)}
                  >
                    {rate ? (
                      <>
                        <Star size={16} />
                        Calificar servicio
                      </>
                    ) : (
                      <>
                        <CalendarCheck size={16} />
                        Marcar como completada
                      </>
                    )}
                  </button>
                )}
              </article>
            )
          })}
        </section>
      ) : (
        <Empty
          title={
            !bookings.length
              ? provider
                ? 'Tu agenda está libre'
                : 'Aún no tienes reservas'
              : 'No hay coincidencias'
          }
        >
          {bookings.length ? (
            <button
              className="bk-link"
              onClick={() => {
                setFilter('all')
                setSearch('')
              }}
            >
              Limpiar filtros
            </button>
          ) : (
            <p>
              {provider
                ? 'Acepta una solicitud para agregarla a tu agenda.'
                : 'Elige un servicio y un horario para empezar.'}
            </p>
          )}
        </Empty>
      )}
    </>
  )
}
