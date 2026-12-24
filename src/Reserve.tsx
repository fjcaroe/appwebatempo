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
  onChange,
}: {
  today: string
  value: string
  onChange: (s: string) => void
}) {
  const [month, setMonth] = useState(value.slice(0, 7))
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
          const active = key === value
          return (
            <button
              key={key}
              type="button"
              aria-label={dateLabel(key)}
              aria-pressed={active}
              aria-current={key === today ? 'date' : undefined}
              disabled={key < today || key > limit || key.slice(0, 7) !== month}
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
  const [serviceId, serviceChange] = useState(services[0]?.id)
  const [areaId, areaChange] = useState(areas[0]?.id)
  const service = services.find((s) => s.id === serviceId) ?? services[0]
  const area = areas.find((a) => a.id === areaId) ?? areas[0]
  const [date, setDate] = useState(shift(state.today, 1))
  const [time, setTime] = useState(
    () =>
      ['10:00', ...hours].find(
        (h) =>
          !state.bookings.some(
            (b) =>
              b.clientId === actor.id && b.date === date && b.time === h && b.status !== 'cancelled',
          ),
      ) ?? '',
  )
  const [card, setCard] = useState<Booking['card']>('credit')
  const [checkout, setCheckout] = useState<Extract<Parameters<typeof run>[0], { type: 'book' }> | null>(
    null,
  )
  const [receipt, setReceipt] = useState('')
  const taken = (day: string, hour: string) =>
    (day === state.today && hour <= state.now) ||
    day < state.today ||
    state.bookings.some(
      (b) => b.clientId === actor.id && b.date === day && b.time === hour && b.status !== 'cancelled',
    )
  const chosen = time && !taken(date, time) ? time : ''
  const selectDay = (day: string) => {
    setDate(day)
    if (!time || taken(day, time)) setTime(hours.find((h) => !taken(day, h)) || '')
  }
  const checkoutChanged = !!checkout && !!state.actorId && (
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
                    onChange={(e) => serviceChange(e.target.value)}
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
                  <select name="comuna" value={area.id} onChange={(e) => areaChange(e.target.value)}>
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
            <div className="rc-when">
              <Calendar today={state.today} value={date} onChange={selectDay} />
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
                    'Sin horarios disponibles. Elige otro día.'
                  ) : (
                    <>
                      <Globe2 size={15} />
                      Hora local de Santiago
                    </>
                  )}
                </p>
              </div>
            </div>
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
                <div className="rc-stamp">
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
                </div>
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
              El primer prestador que acepte quedará asignado. Si se cancela la reserva, se simulará la
              devolución total.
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
                ? 'Tu solicitud se guardó sin realizar ningún cargo. Cuando alguien la acepte, te avisaremos en la campana de Atempo.'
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
