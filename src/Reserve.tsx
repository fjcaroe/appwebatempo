import { useState } from 'react'
import {
  ArrowRight,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  CreditCard,
  Globe2,
  HandHeart,
  LockKeyhole,
  MapPin,
  ShieldCheck,
  Sun,
  Sunset,
} from 'lucide-react'
import { capitalize, dateFromKey, dateLabel, Modal, money, shift } from './ui'
import Santiago from './Santiago'
import type { Booking, ScreenProps } from './types'
import './reserve.css'
import './availability.css'

const hours = Array.from({ length: 12 }, (_, i) => String(8 + i).padStart(2, '0') + ':00')
const weekdays = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do']
const monthLabel = (date: string) =>
  capitalize(
    dateFromKey(date)
      .toLocaleDateString('es-CL', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      .replace(' de ', ' '),
  )
const nextMonth = (month: string, diff: number) => {
  const d = dateFromKey(month + '-01')
  d.setUTCMonth(d.getUTCMonth() + diff)
  return d.toISOString().slice(0, 7)
}

function Calendar({
  today,
  value,
  month,
  setMonth,
  availableDays,
  onChange,
}: {
  today: string
  value: string
  month: string
  setMonth: (month: string) => void
  availableDays?: Set<string>
  onChange: (s: string) => void
}) {
  const limit = shift(today, 90)
  const first = month + '-01'
  const start = (dateFromKey(first).getUTCDay() + 6) % 7
  const days = dateFromKey(shift(nextMonth(month, 1) + '-01', -1)).getUTCDate()
  return (
    <div className="rc-calendar">
      <div className="rc-month">
        <h2 aria-live="polite">{monthLabel(first)}</h2>
        <button
          className="icon-btn"
          aria-label="Mes anterior"
          disabled={month <= today.slice(0, 7)}
          onClick={() => setMonth(nextMonth(month, -1))}
        >
          <ChevronLeft size={19} />
        </button>
        <button
          className="icon-btn"
          aria-label="Mes siguiente"
          disabled={month >= limit.slice(0, 7)}
          onClick={() => setMonth(nextMonth(month, 1))}
        >
          <ChevronRight size={19} />
        </button>
      </div>
      <div className="rc-days">
        {weekdays.map((s) => (
          <span key={s}>{s}</span>
        ))}
        {Array.from({ length: Math.max(35, Math.ceil((days + start) / 7) * 7) }, (_, i) => {
          const key = shift(first, i - start)
          const open = !availableDays || availableDays.has(key)
          const active = key === value && open
          return (
            <button
              key={key}
              type="button"
              aria-label={dateLabel(key)}
              aria-pressed={active}
              aria-current={key === today ? 'date' : undefined}
              disabled={!open || key < today || key > limit || key.slice(0, 7) !== month}
              onClick={() => onChange(key)}
            >
              {Number(key.slice(-2))}
            </button>
          )
        })}
      </div>
    </div>
  )
}

type Props = ScreenProps & {
  onProvider: () => void
  onHelp: () => void
  viewBooking: (id: string) => void
}

export default function Reserve({ state, actor, run, busy, onProvider, onHelp, viewBooking }: Props) {
  const services = state.services.filter((s) => s.active)
  const areas = state.areas.filter((a) => a.active)
  const live = !!state.actorId && state.availability !== undefined
  const own = new Set(state.bookings
    .filter(b => b.clientId === actor.id && b.status !== 'cancelled')
    .map(b => b.date + 'T' + b.time))
  // El servidor entrega bloques agregados, nunca las agendas privadas de los prestadores.
  const now = state.today + 'T' + state.now
  const limit = shift(state.today, 90) + 'T19:00'
  const choices = (live ? state.availability ?? [] : [])
    .filter(c => services.some(s => s.id === c.serviceId) && areas.some(a => a.id === c.areaId))
    .map(c => ({ ...c, slots: c.slots.filter(slot => slot > now && slot <= limit && !own.has(slot)).sort() }))
    .filter(c => c.slots.length > 0)
    .sort((a, b) => a.slots[0].localeCompare(b.slots[0]))
  const [serviceId, serviceChange] = useState(choices[0]?.serviceId ?? services[0]?.id)
  const [areaId, areaChange] = useState(choices[0]?.areaId ?? areas[0]?.id)
  const service = services.find((s) => s.id === serviceId) ?? services[0]
  const area = areas.find((a) => a.id === areaId) ?? areas[0]
  const findChoice = (s: string, a: string) => choices.find(c => c.serviceId === s && c.areaId === a)
  const available = findChoice(service?.id, area?.id)?.slots ?? []
  const first = available[0]
  const alternative = choices.find(c => c.serviceId === service?.id) ??
    choices.find(c => c.areaId === area?.id) ?? choices[0]
  const blocks = new Set(available)
  const availableDays = live ? new Set(available.map(slot => slot.slice(0,10))) : undefined
  const [date, setDate] = useState(first?.slice(0,10) ?? shift(state.today, 1))
  const [month, setMonth] = useState(date.slice(0,7))
  const [time, setTime] = useState(() => live
    ? first?.slice(11) ?? ''
    : ['10:00', ...hours].find(h => !own.has(date + 'T' + h)) ?? '')
  const [card, setCard] = useState<Booking['card']>('credit')
  const [checkout, setCheckout] = useState<Extract<Parameters<typeof run>[0], { type: 'book' }> | null>(
    null,
  )
  const [receipt, setReceipt] = useState('')
  const taken = (day: string, hour: string) => {
    const slot = day + 'T' + hour
    return slot <= now || own.has(slot) || (live && !blocks.has(slot))
  }
  const chosen = time && !taken(date, time) ? time : ''
  const selectDay = (day: string) => {
    setDate(day)
    if (!time || taken(day, time)) setTime(hours.find((h) => !taken(day, h)) || '')
  }
  function jump(slot: string) {
    setMonth(slot.slice(0,7))
    setDate(slot.slice(0,10))
    setTime(slot.slice(11))
  }
  function selectOffer(nextService: string, nextArea: string) {
    serviceChange(nextService)
    areaChange(nextArea)
    if (!live) return
    const next = findChoice(nextService, nextArea)?.slots[0]
    if (next) jump(next)
    else setTime('')
  }
  const checkoutChanged = !!checkout && !!state.actorId && (
    checkout.serviceId !== service?.id || checkout.areaId !== area?.id ||
    taken(checkout.date, checkout.time) ||
    !services.some((s) => s.id === checkout.serviceId && s.price === checkout.price) ||
    !areas.some((a) => a.id === checkout.areaId)
  )
  async function confirm() {
    if (!checkout || checkoutChanged) return
    const res = await run({ ...checkout, card })
    if (res?.id) {
      setCheckout(null)
      setReceipt(res.id)
      setTime('')
    }
  }
  const weekday = capitalize(
    dateFromKey(date).toLocaleDateString('es-CL', { weekday: 'long', timeZone: 'UTC' }),
  )
  return (
    <div className="reserve">
      {!service || !area ? (
        <div className="panel rc-unavailable">
          <h1>Por ahora no hay {service ? 'comunas' : 'servicios'} disponibles</h1>
          <p>
            {state.actorId
              ? 'Vuelve más tarde para consultar la disponibilidad.'
              : 'Revisa la configuración desde Administración.'}
          </p>
        </div>
      ) : (
        <div className="rc-layout">
          <div className="rc-choices">
            <div className="rc-heading">
              <h1>Reserva un servicio</h1>
              <button className="rc-help" aria-label="Cómo funciona" onClick={onHelp}>
                <span aria-hidden="true">?</span>Cómo funciona
              </button>
            </div>
            <div className="rc-details">
              <label className="field">
                <span className="service-label">
                  Servicio <small>{money(service.price)} por hora</small>
                </span>
                <span className="rc-select">
                  <HandHeart />
                  <select
                    name="servicio"
                    value={service.id}
                    onChange={(e) => selectOffer(e.target.value, area.id)}
                  >
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown />
                </span>
              </label>
              <label className="field">
                Comuna
                <span className="rc-select">
                  <MapPin />
                  <select name="comuna" value={area.id} onChange={(e) => selectOffer(service.id, e.target.value)}>
                    {areas.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown />
                </span>
              </label>
            </div>
            {live && (
              <div className={'av-current' + (first ? '' : ' av-empty')} aria-live="polite">
                {first ? (
                  <>
                    <div>
                      <strong>{time && !chosen ? 'La hora que elegiste ya no está disponible' : 'Primera hora disponible'}</strong>
                      <span>{dateLabel(first.slice(0,10))} · {first.slice(11)} h</span>
                    </div>
                    <button type="button" className="av-jump" onClick={() => jump(first)}>
                      Ir a la primera hora <ArrowRight size={16} />
                    </button>
                  </>
                ) : (
                  <>
                    <div>
                      <strong>Sin horas disponibles en {area.name}</strong>
                      <span>Para este servicio no quedan bloques libres en los próximos 90 días.</span>
                    </div>
                    {alternative ? (
                      <button className="av-jump" type="button"
                        onClick={() => selectOffer(alternative.serviceId, alternative.areaId)}>
                        Ver {services.find(s => s.id === alternative.serviceId)?.name} en{' '}
                        {areas.find(a => a.id === alternative.areaId)?.name} <ArrowRight size={16} />
                      </button>
                    ) : (
                      <p>Vuelve a consultar cuando un prestador habilitado publique nuevos horarios.</p>
                    )}
                  </>
                )}
              </div>
            )}
            {(!live || first) && <div className="rc-when">
              <Calendar today={state.today} value={date} month={month} setMonth={setMonth}
                availableDays={availableDays} onChange={selectDay} />
              <div className="rc-hours">
                <h2>Hora de inicio</h2>
                {['Mañana', 'Tarde'].map((name, i) => (
                  <div key={name} className="rc-timegroup">
                    <h3>
                      {i === 0 ? <Sun /> : <Sunset />}
                      {name}
                    </h3>
                    <div>
                      {(i === 0 ? hours.slice(0, 4) : hours.slice(4)).map((h) => (
                        <button
                          key={h}
                          aria-pressed={chosen === h}
                          disabled={taken(date, h)}
                          onClick={() => setTime(h)}
                        >
                          {h}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="rc-zone">
                  {hours.every((h) => taken(date, h)) ? (
                    'Elige otro día con horas disponibles.'
                  ) : (
                    <>
                      <Globe2 size={15} />
                      Hora local de Santiago
                    </>
                  )}
                </p>
              </div>
            </div>}
          </div>
          <aside className="rc-summary" aria-label="Resumen de tu reserva">
            <Santiago time={chosen} area={area.id} />
            <div className="rc-breakdown">
              <div className="rc-ticket" aria-live="polite" aria-atomic="true">
                <h2>{service.name}</h2>
                <p>
                  <MapPin size={17} />
                  {area.name}
                </p>
                {live && !first ? <p className="av-no-slot">Sin horario seleccionado</p> : <div className="rc-stamp">
                  <time dateTime={date}>
                    <b>{Number(date.slice(-2))}</b>
                    <span>
                      {weekday}
                      <small>{monthLabel(date)}</small>
                    </span>
                  </time>
                  <div>
                    {chosen ? (
                      <>
                        <strong>{chosen}</strong>
                        <small>
                          <Clock3 size={13} />1 hora
                        </small>
                      </>
                    ) : (
                      <span>Elige una hora</span>
                    )}
                  </div>
                </div>}
              </div>
              <div className="rc-perforation" aria-hidden="true" />
              <div className="rc-total">
                <strong>{state.actorId ? 'Total simulado' : 'Total a pagar'}</strong>
                <span>
                  <b>{money(service.price)}</b> CLP
                </span>
              </div>
              <button
                className="btn primary rc-next"
                disabled={!chosen || busy}
                onClick={() =>
                  setCheckout({
                    type: 'book',
                    date,
                    time: chosen,
                    areaId: area.id,
                    serviceId: service.id,
                    card,
                    price: service.price,
                  })
                }
              >
                Continuar al pago
              </button>
              <p className="rc-safe">
                <LockKeyhole size={14} />
                Pago simulado, sin cargos reales
              </p>
            </div>
          </aside>
        </div>
      )}
      {checkout && (
        <Modal title={state.actorId ? 'Confirma tu solicitud' : 'Confirma y paga'} onClose={() => !busy && setCheckout(null)}>
          <div className="checkout">
            <div className="pay-review">
              <strong>{state.services.find((s) => s.id === checkout.serviceId)?.name}</strong>
              <span>
                {state.areas.find((a) => a.id === checkout.areaId)?.name} · {dateLabel(checkout.date)} ·{' '}
                {checkout.time} hrs
              </span>
            </div>
            <h3>Medio de pago</h3>
            {(['credit', 'debit'] as const).map((key) => (
              <button
                key={key}
                className="pay-card"
                aria-pressed={card === key}
                onClick={() => setCard(key)}
              >
                <CreditCard size={22} />
                <span>
                  {key === 'credit' ? 'Crédito •••• 4242' : 'Débito •••• 0134'}
                  <small>Tarjeta de prueba</small>
                </span>
                <i>{key === card && <Check size={14} strokeWidth={3} />}</i>
              </button>
            ))}
            <p className="pay-note">
              <ShieldCheck />
              {state.actorId
                ? 'La hora se confirma cuando un prestador acepta. Si se retira antes del servicio, buscaremos un reemplazo. Si cancelas, simularemos la devolución total.'
                : 'El primer prestador que acepte quedará asignado. Si se cancela la reserva, se simulará la devolución total.'}
            </p>
            {checkoutChanged ? (
              <>
                <p className="pay-note" role="alert">
                  Cambió la tarifa o la disponibilidad. Revisa tu selección antes de continuar.
                </p>
                <button className="btn primary rc-next" onClick={() => setCheckout(null)} disabled={busy}>
                  Revisar reserva
                </button>
              </>
            ) : (
              <button className="btn primary rc-next" onClick={confirm} disabled={busy}>
                {busy ? 'Procesando…' : 'Simular pago de ' + money(checkout.price)}
              </button>
            )}
          </div>
        </Modal>
      )}
      {receipt && (
        <Modal title="Solicitud enviada" onClose={() => viewBooking(receipt)}>
          <div className="receipt">
            <CheckCircle2 size={50} />
            <strong>Reserva {receipt}</strong>
            <p>
              {state.actorId
                ? 'Tu solicitud se guardó sin realizar ningún cargo. Cuando alguien la acepte, te avisaremos en la campana de Sengo.'
                : 'El pago de prueba fue aprobado. Cuando un prestador acepte, verás la confirmación por correo en la campana.'}
            </p>
            <button className="btn primary" onClick={() => viewBooking(receipt)}>
              Ver mi reserva <ArrowRight size={17} />
            </button>
            {!state.actorId && (
              <button className="btn" onClick={onProvider}>
                <ArrowRightLeft size={17} />
                Cambiar a prestador
              </button>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
