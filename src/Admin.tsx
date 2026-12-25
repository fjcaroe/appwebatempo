import { useState, type FormEvent } from 'react'
import {
  BadgeCheck,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  CreditCard,
  MapPin,
  Pencil,
  Percent,
  Plus,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react'
import type { Area, Booking, ScreenProps, Service, State, User } from './types'
import { Avatar, dateFromKey, dateLabel, Modal, money, shift } from './ui'
import './admin.css'
import Operations from './Operations'

const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago' })
const dayOf = (iso: string) => localDay.format(new Date(iso))
const shortDate = (date: string) =>
  dateFromKey(date)
    .toLocaleDateString('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    .replace('.', '')
const countLabel = (n: number, singular: string) => n + ' ' + singular + (n === 1 ? '' : 's')
const total = (items: Booking[], field: 'price' | 'commission' = 'price') =>
  items.reduce((sum, item) => sum + item[field], 0)
const net = (items: Booking[]) => total(items) - total(items, 'commission')
const statuses = {
  pending: 'Pendiente',
  accepted: 'Confirmada',
  completed: 'Completada',
  cancelled: 'Reembolsada',
}

export default function Admin(props: ScreenProps & { page: string }) {
  return (
    <div className="admin">
      {props.page === 'operacion' && props.state.actorId ? (
        <Operations {...props} />
      ) : props.page === 'personas' ? (
        <People {...props} />
      ) : props.page === 'configuracion' ? (
        <Settings {...props} />
      ) : (
        <Overview {...props} />
      )}
    </div>
  )
}

function Overview({ state, run, busy, go }: ScreenProps) {
  const [offset, setOffset] = useState(0)
  const [payout, setPayout] = useState<{ provider: User; items: Booking[] } | null>(null)
  const weekday = dateFromKey(state.today).getUTCDay() || 7
  const start = shift(state.today, 1 - weekday + offset * 7)
  const end = shift(start, 6)
  const inWeek = (iso: string) => {
    const day = dayOf(iso)
    return start <= day && day <= end
  }
  const users = state.users.filter((u) => dayOf(u.createdAt) <= end)
  const clients = users.filter((u) => u.role === 'client')
  const providers = users.filter((u) => u.role === 'provider')
  const charges = state.bookings.filter((b) => inWeek(b.createdAt))
  const refunded = charges.filter((b) => b.status === 'cancelled')
  const completed = state.bookings.filter(
    (b) => b.status === 'completed' && b.completedAt && inWeek(b.completedAt),
  )
  const due = completed.filter((b) => !b.paid)
  const payouts = state.users
    .filter((u) => u.role === 'provider')
    .map((provider) => {
      const items = completed.filter((b) => b.providerId === provider.id)
      return { provider, items, pending: items.filter((b) => !b.paid) }
    })
    .filter((entry) => entry.items.length)
    .sort((a, b) => net(b.pending) - net(a.pending))
  const pendingCount = state.actorId
    ? (state.documents ?? []).filter(doc => doc.status === 'pending').length
    : state.users.filter((u) => u.role === 'provider' && !u.verified).length
  const period =
    shortDate(start) +
    (start.slice(0, 4) !== end.slice(0, 4) ? ' ' + start.slice(0, 4) : '') +
    ' – ' +
    shortDate(end) +
    ' ' +
    end.slice(0, 4)
  const metrics = [
    {
      Icon: Users,
      title: 'Clientes',
      value: clients.length,
      detail: '+' + clients.filter((u) => inWeek(u.createdAt)).length + ' esta semana',
    },
    {
      Icon: BadgeCheck,
      title: 'Prestadores',
      value: providers.length,
      detail: '+' + providers.filter((u) => inWeek(u.createdAt)).length + ' esta semana',
    },
    {
      Icon: CreditCard,
      title: 'Transacciones',
      value: charges.length,
      detail: countLabel(refunded.length, 'reembolso'),
    },
    {
      Icon: CircleDollarSign,
      title: 'Recaudación',
      value: money(total(charges) - total(refunded)),
      detail: 'Descontando reembolsos',
    },
  ]
  return (
    <>
      <div className="adm-heading">
        <h1>Resumen semanal</h1>
        <div className="adm-row">
          {!!offset && (
            <button className="adm-link" onClick={() => setOffset(0)}>
              Hoy
            </button>
          )}
          <div className="adm-week">
            <button aria-label="Semana anterior" onClick={() => setOffset(offset - 1)}>
              <ChevronLeft size={17} />
            </button>
            <CalendarDays size={16} />
            <span aria-live="polite">{period}</span>
            <button
              aria-label="Semana siguiente"
              disabled={offset === 0}
              onClick={() => setOffset(offset + 1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      </div>
      {state.actorId && (
        <div className="adm-between">
          <p className="adm-row">
            <CreditCard size={16} />
            Montos simulados en pesos chilenos. Los pagos y las transferencias son de prueba.
          </p>
          <button className="btn adm-small" onClick={() => go('operacion')}>
            Ver operación <ChevronRight size={15} />
          </button>
        </div>
      )}
      <div className="adm-metrics">
        {metrics.map(({ Icon, title, value, detail }) => (
          <div className="panel" key={title}>
            <div className="adm-row">
              <Icon size={18} />
              {title}
            </div>
            <strong>{value}</strong>
            <small>{detail}</small>
          </div>
        ))}
      </div>
      <div className="adm-columns">
        <Transactions key={start} charges={charges} state={state} />
        <div className="adm-stack">
          <section className="panel adm-section">
            <h2>Pagos a prestadores</h2>
            <p>Servicios finalizados durante la semana</p>
            <dl className="adm-breakdown">
              <dt>Valor de los servicios</dt>
              <dd>{money(total(completed))}</dd>
              <dt>Comisión de Sengo</dt>
              <dd>− {money(total(completed, 'commission'))}</dd>
              <dt>Ya transferido</dt>
              <dd>− {money(net(completed) - net(due))}</dd>
              <dt>Por transferir</dt>
              <dd>{money(net(due))}</dd>
            </dl>
            {!payouts.length && <p className="adm-empty">Sin servicios finalizados en este período.</p>}
            {payouts.map(({ provider, items, pending }) => (
              <div key={provider.id} className="adm-item">
                <div className="adm-grow">
                  <strong>{provider.name}</strong>
                  <small>
                    {countLabel(items.length, 'servicio')} · {money(net(items))} netos
                  </small>
                </div>
                {pending.length ? (
                  <button
                    className="btn adm-small"
                    onClick={() => setPayout({ provider, items: pending })}
                  >
                    {state.actorId ? 'Simular ' : 'Pagar '}{money(net(pending))}
                  </button>
                ) : (
                  <span className="adm-tag good">
                    <Check size={13} /> Pagado
                  </span>
                )}
              </div>
            ))}
          </section>
          {pendingCount > 0 && (
            <button className="panel adm-review" onClick={() => go(state.actorId ? 'revision' : 'personas')}>
              <ShieldCheck size={22} />
              <div className="adm-grow">
                <strong>{state.actorId ? 'Revisión documental' : 'Verificación de identidad'}</strong>
                <small>
                  {pendingCount} {state.actorId
                    ? (pendingCount === 1 ? 'solicitud por revisar' : 'solicitudes por revisar')
                    : (pendingCount === 1 ? 'prestador pendiente' : 'prestadores pendientes')}
                </small>
              </div>
              <ChevronRight size={18} />
            </button>
          )}
        </div>
      </div>
      {payout && (
        <Modal title="Registrar transferencia" onClose={() => setPayout(null)}>
          <div className="admin adm-stack">
            <p>
              Pago semanal a <b>{payout.provider.name}</b> del {period}. La transferencia es simulada.
            </p>
            <dl className="adm-breakdown">
              <dt>{countLabel(payout.items.length, 'servicio')} sin pagar</dt>
              <dd>{money(total(payout.items))}</dd>
              <dt>Comisión</dt>
              <dd>− {money(total(payout.items, 'commission'))}</dd>
              <dt>Total a pagar</dt>
              <dd>{money(net(payout.items))}</dd>
            </dl>
            <button
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                if (
                  await run(
                    { type: 'payout', ids: payout.items.map((b) => b.id) },
                    'Transferencia simulada registrada',
                  )
                )
                  setPayout(null)
              }}
            >
              {state.actorId ? 'Simular transferencia de ' : 'Confirmar pago de '}{money(net(payout.items))}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

function Transactions({ charges, state }: { charges: Booking[]; state: State }) {
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(8)
  const bookings = charges.filter((b) => !filter || b.status === filter)
  return (
    <section className="panel adm-section">
      <div className="adm-between">
        <div>
          <h2>Transacciones</h2>
          <p>{state.actorId ? 'Por fecha de cobro simulado' : 'Por fecha de cobro'}</p>
        </div>
        <select
          className="input adm-select"
          aria-label="Filtrar transacciones"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">Todas</option>
          {Object.entries(statuses).map(([k, v]) => (
            <option value={k} key={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {!bookings.length && (
        <p className="adm-empty">
          {filter ? 'No hay transacciones para esta selección.' : 'No se registraron reservas esta semana.'}
        </p>
      )}
      {bookings.slice(0, limit).map((b) => (
        <details key={b.id}>
          <summary className="adm-item">
            <div className="adm-grow">
              <strong>{state.users.find((u) => u.id === b.clientId)?.name}</strong>
              <small>
                {shortDate(dayOf(b.createdAt))} · {b.id}
              </small>
            </div>
            <span className={'adm-tag ' + b.status}>
              {b.status === 'pending' && b.date + b.time <= state.today + state.now
                ? 'Sin asignar'
                : b.replacement && b.status === 'pending' ? 'En reemplazo' : statuses[b.status]}
            </span>
            <strong className="adm-money">{money(b.price)}</strong>
            <ChevronDown size={16} />
          </summary>
          <dl className="adm-breakdown">
            <dt>Servicio</dt>
            <dd>{state.services.find((s) => s.id === b.serviceId)?.name}</dd>
            <dt>Reserva</dt>
            <dd>
              {dateLabel(b.date)} · {b.time}
            </dd>
            <dt>Comuna</dt>
            <dd>{state.areas.find((a) => a.id === b.areaId)?.name}</dd>
            <dt>Prestador</dt>
            <dd>{state.users.find((u) => u.id === b.providerId)?.name || 'Sin asignar'}</dd>
            <dt>Tarjeta</dt>
            <dd>{b.card === 'credit' ? 'Crédito' : 'Débito'} · Simulación</dd>
            {b.status === 'cancelled' && (
              <>
                <dt>Reembolso</dt>
                <dd>− {money(b.price)}</dd>
              </>
            )}
            <dt>Recaudado</dt>
            <dd>{money(b.status === 'cancelled' ? 0 : b.price)}</dd>
          </dl>
        </details>
      ))}
      {bookings.length > limit && (
        <button className="adm-link" onClick={() => setLimit(limit + 8)}>
          Ver más transacciones
        </button>
      )}
    </section>
  )
}

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
const needsReview = (u: User) => u.role === 'provider' && !u.verified
const displayAccount = (email: string) =>
  email.endsWith('@piloto.atempo.invalid') ? '@' + email.split('@')[0] : email

function People({ state, run, busy, go }: ScreenProps) {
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

type Editor = { kind: 'service' | 'area'; entry?: Area | Service } | { kind: 'fee' }
function Settings({ state, run, busy }: ScreenProps) {
  const [editor, setEditor] = useState<Editor | null>(null)
  return (
    <>
      <div className="adm-heading">
        <h1>Configuración</h1>
      </div>
      <div className="adm-columns adm-catalog">
        {(['service', 'area'] as const).map((kind) => {
          const services = kind === 'service'
          const entries: (Area | Service)[] = services ? state.services : state.areas
          return (
            <section className="panel adm-section" key={kind}>
              <div className="adm-between">
                <h2>{services ? 'Servicios' : 'Comunas'}</h2>
                <button className="btn adm-small" onClick={() => setEditor({ kind })}>
                  <Plus size={16} />
                  {services ? 'Nuevo servicio' : 'Nueva comuna'}
                </button>
              </div>
              {!entries.length && (
                <p className="adm-empty">
                  {services
                    ? 'Agrega el primer servicio e indica su precio por hora.'
                    : 'Agrega la primera comuna para que se pueda reservar en ella.'}
                </p>
              )}
              {entries.map((entry) => (
                <div key={entry.id} className="adm-item">
                  {services ? <CreditCard size={18} /> : <MapPin size={18} />}
                  <div className="adm-grow">
                    <strong>{entry.name}</strong>
                    {'price' in entry && <small>{money(entry.price)}</small>}
                  </div>
                  <button
                    role="switch"
                    className="adm-switch"
                    aria-label={'Disponibilidad de ' + entry.name}
                    aria-checked={entry.active}
                    disabled={busy}
                    onClick={() =>
                      run(
                        'price' in entry
                          ? { ...entry, type: 'service', active: !entry.active }
                          : { ...entry, type: 'area', active: !entry.active },
                        entry.active ? 'Opción deshabilitada' : 'Opción habilitada',
                      )
                    }
                  />
                  <button
                    className="adm-edit"
                    aria-label={'Editar ' + entry.name}
                    onClick={() => setEditor({ kind, entry })}
                  >
                    <Pencil size={16} />
                  </button>
                </div>
              ))}
            </section>
          )
        })}
      </div>
      <section className="panel adm-section adm-fee">
        <Percent size={20} />
        <div className="adm-grow">
          <h2>Comisión de Sengo · {state.fee}%</h2>
          <p>Se descuenta del precio fijo antes de pagar al prestador.</p>
        </div>
        <button className="btn adm-small" onClick={() => setEditor({ kind: 'fee' })}>
          Editar comisión
        </button>
      </section>
      {editor && (
        <CatalogEditor
          editor={editor}
          close={() => setEditor(null)}
          state={state}
          run={run}
          busy={busy}
        />
      )}
    </>
  )
}

function CatalogEditor({
  editor,
  close,
  state,
  run,
  busy,
}: Pick<ScreenProps, 'state' | 'run' | 'busy'> & { editor: Editor; close: () => void }) {
  const entry = editor.kind === 'fee' ? undefined : editor.entry
  const [name, setName] = useState(entry?.name ?? '')
  const [price, setPrice] = useState(entry && 'price' in entry ? String(entry.price) : '')
  const [fee, setFee] = useState(String(state.fee))
  const cleanName = name.trim().replace(/\s+/g, ' ')
  const entries = editor.kind === 'service' ? state.services : state.areas
  const duplicate = entries.some(
    (item) =>
      item.id !== entry?.id &&
      item.name.localeCompare(cleanName, 'es-CL', { sensitivity: 'base' }) === 0,
  )
  const invalidName = cleanName.length < 2 || !/[\p{L}\p{N}]/u.test(cleanName) || /[<>]/.test(cleanName)
  const nameError =
    editor.kind === 'fee' || !name
      ? ''
      : duplicate
        ? 'Ya hay un registro con ese nombre.'
        : invalidName
          ? 'Ingresa un nombre válido de al menos dos caracteres.'
          : ''
  const title =
    editor.kind === 'fee'
      ? 'Editar comisión'
      : editor.kind === 'service'
        ? entry
          ? 'Editar servicio'
          : 'Nuevo servicio'
        : entry
          ? 'Editar comuna'
          : 'Nueva comuna'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (nameError) return
    const fields = { id: entry?.id, name: cleanName, active: entry?.active ?? true }
    if (
      await run(
        editor.kind === 'fee'
          ? { type: 'fee', fee: Number(fee) }
          : editor.kind === 'service'
            ? { type: 'service', ...fields, price: Number(price) }
            : { type: 'area', ...fields },
        'Configuración guardada',
      )
    )
      close()
  }
  return (
    <Modal title={title} onClose={close}>
      <form className="admin adm-stack" onSubmit={submit}>
        {editor.kind !== 'fee' && (
          <label className="field">
            Nombre
            <input
              className="input"
              required
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={!!nameError}
            />
            {nameError && (
              <small className="adm-error" role="alert">
                {nameError}
              </small>
            )}
          </label>
        )}
        {editor.kind === 'service' && (
          <label className="field">
            Precio fijo en pesos chilenos
            <input
              className="input"
              type="number"
              required
              min={1}
              max={9999999}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
        )}
        {editor.kind === 'fee' && (
          <label className="field">
            Porcentaje de comisión
            <input
              className="input"
              type="number"
              required
              min={0}
              max={100}
              value={fee}
              onChange={(e) => setFee(e.target.value)}
            />
          </label>
        )}
        {editor.kind !== 'area' && (
          <p>Los cambios de precio y comisión solo afectan a las nuevas reservas.</p>
        )}
        <button className="btn primary" disabled={busy || !!nameError}>
          Guardar cambios
        </button>
      </form>
    </Modal>
  )
}
