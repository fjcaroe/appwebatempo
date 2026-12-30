import { useState } from 'react'
import { BadgeCheck, ChevronRight, Search, ShieldCheck } from 'lucide-react'
import type { User } from '../../domain/types'
import { dayOf } from '../../domain/finance/weekly'
import type { ScreenProps } from '../../shared/ScreenProps'
import { Avatar, dateLabel, Modal } from '../../shared/ui/ui'
import { countLabel } from './adminLabels'

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
const needsReview = (u: User) => u.role === 'provider' && !u.verified
const displayAccount = (email: string) =>
  email.endsWith('@piloto.atempo.invalid') ? '@' + email.split('@')[0] : email

export function People({ state, run, busy, go }: ScreenProps) {
  const reviews = new Map((state.documents ?? []).map(doc => [doc.userId, doc]))
  const reviewLabel = (userId: string) => {
    const status = reviews.get(userId)?.status
    if (status === 'pending') return 'En revisión'
    if (status === 'rejected') return 'Observada'
    if (status === 'approved') return 'Por habilitar'
    return 'Sin documento'
  }
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const [id, setId] = useState('')
  const person = state.users.find((u) => u.id === id)
  const age = person?.birth
    ? Number(state.today.slice(0, 4)) -
      Number(person.birth.slice(0, 4)) -
      Number(state.today.slice(5) < person.birth.slice(5))
    : 0
  const people = state.users
    .filter(
      (u) =>
        u.role !== 'admin' &&
        (!filter || u.role === filter || (filter === 'review' && needsReview(u))) &&
        normalize([u.name, displayAccount(u.email), u.phone].join(' ')).includes(normalize(query)),
    )
    .sort(
      (a, b) => Number(needsReview(b)) - Number(needsReview(a)) || a.name.localeCompare(b.name, 'es'),
    )
  return (
    <>
      <div className="adm-heading">
        <h1>Personas</h1>
      </div>
      <section className="panel adm-section">
        <div className="adm-between adm-search">
          <label>
            <Search size={18} />
            <input
              className="input"
              type="search"
              value={query}
              aria-label="Buscar personas"
              placeholder={state.actorId ? 'Nombre, usuario o teléfono' : 'Nombre, correo o teléfono'}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <select
            className="input adm-select"
            value={filter}
            aria-label="Filtrar personas"
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">Todas las personas</option>
            <option value="client">Clientes</option>
            <option value="provider">Prestadores</option>
            <option value="review">{state.actorId ? 'Por aprobar' : 'Por verificar'}</option>
          </select>
        </div>
        {!people.length && (
          <p className="adm-empty">
            {filter === 'review' && !query
              ? 'No hay prestadores pendientes de aprobación.'
              : filter || query
                ? 'No hay personas que coincidan con la búsqueda.'
                : 'Aquí aparecerán los clientes y prestadores cuando completen su registro.'}
          </p>
        )}
        {people.map((u) => (
          <button key={u.id} className="adm-item adm-person" onClick={() => setId(u.id)}>
            <Avatar name={u.name} />
            <div className="adm-grow">
              <strong>{u.name}</strong>
              <small>{displayAccount(u.email)}</small>
            </div>
            {u.role === 'client' ? (
              <span className="adm-tag">Cliente</span>
            ) : needsReview(u) ? (
              <span className="adm-tag pending">{state.actorId ? reviewLabel(u.id) : 'Por verificar'}</span>
            ) : (
              <span className="adm-tag good">
                <BadgeCheck size={14} /> Prestador
              </span>
            )}
            <ChevronRight size={17} />
          </button>
        ))}
      </section>
      {person && (
        <Modal
          title={needsReview(person) ? (state.actorId ? 'Ficha de prestador' : 'Verificar prestador') : 'Ficha de registro'}
          onClose={() => setId('')}
        >
          <div className="admin adm-stack">
            <div className="adm-row">
              <Avatar name={person.name} />
              <div>
                <strong>{person.name}</strong>
                <small>
                  {person.role === 'client'
                    ? 'Cliente'
                    : person.verified
                      ? (state.actorId ? 'Prestador habilitado' : 'Prestador verificado')
                      : (state.actorId ? 'Prestador pendiente de aprobación' : 'Prestador por verificar')}
                </small>
              </div>
            </div>
            <dl className="adm-breakdown adm-info">
              <dt>{person.email.endsWith('@piloto.atempo.invalid') ? 'Usuario' : 'Correo'}</dt>
              <dd>{displayAccount(person.email)}</dd>
              <dt>Teléfono</dt>
              <dd>{person.phone}</dd>
              <dt>Nacimiento</dt>
              <dd>
                {person.birth ? dateLabel(person.birth) + ' · ' + countLabel(age, 'año') : 'Sin registrar'}
              </dd>
              <dt>Registro</dt>
              <dd>{dateLabel(dayOf(person.createdAt))}</dd>
            </dl>
            {state.actorId && person.role === 'provider' && (
              <>
                <p>{person.verified ? 'Prestador habilitado.' : reviewLabel(person.id) + '.'}{' '}
                  {state.coverage?.some(c => c.userId === person.id)
                    ? 'Tiene horario y cobertura definidos en su ficha profesional.'
                    : 'Le falta completar la ficha profesional para ofrecer horarios.'}
                </p>
                <button className="btn primary" onClick={() => go('revision')}>
                  <ShieldCheck size={18} /> Ir a revisión documental
                </button>
              </>
            )}
            {!state.actorId && needsReview(person) && (
              <>
                <p>
                  {age >= 18
                    ? 'Cumple el requisito de edad. Simula la aprobación de identidad para habilitar al prestador. No se consultan documentos reales.'
                    : 'El prestador debe tener al menos 18 años.'}
                </p>
                <button
                  className="btn primary"
                  disabled={busy || age < 18}
                  onClick={async () => {
                    if (
                      await run(
                        { type: 'verify', userId: person.id },
                        'Prestador verificado y habilitado',
                      )
                    )
                      setId('')
                  }}
                >
                  <ShieldCheck size={18} /> Aprobar verificación
                </button>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
