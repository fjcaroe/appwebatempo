import { useEffect, useState } from 'react'
import {
  ArrowRight,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Globe2,
  HandHeart,
  LockKeyhole,
  MapPin,
  ShieldCheck,
  Sun,
  Sunset,
} from 'lucide-react'
import { capitalize, dateFromKey, dateLabel, Modal, money, shift } from '../../shared/ui/ui'
import Santiago from '../../shared/ui/Santiago'
import type { Booking } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'
import { fitsSchedule, type Schedule } from '../../domain/bookings/practice'
import { useServices } from '../../shared/services'
import PaymentDemo from '../payments/PaymentDemo'
import { useCheckoutPro } from '../payments/checkoutPro'
import { freezeDeadlines, localDeadline, meetsLead, duration } from '../../domain/bookings/bookingRules'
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
  onProvider?: (requestId: string) => void
  schedule?: Schedule
  showAll?: () => void
  repeat?: Booking
  refresh: () => Promise<void>
  clearRepeat?: () => void
  onHelp: () => void
  viewBooking: (id: string) => void
}

export default function Reserve({ state, actor, run, busy, onProvider, onHelp, viewBooking, schedule, showAll, repeat, clearRepeat, refresh }: Props) {
  const { interaction } = useServices()
  const prior = !schedule && actor.role === 'client' && repeat?.clientId === actor.id &&
    (repeat.status === 'completed' || repeat.status === 'cancelled') ? repeat : undefined
  const services = state.services.filter(s => s.active && (!schedule || schedule.serviceIds.includes(s.id)))
  const areas = state.areas.filter(a => a.active && (!schedule || schedule.areaIds.includes(a.id)))
  const live = !!state.actorId && (!!schedule || !!prior || state.availability !== undefined)
  const own = new Set(state.bookings
    .filter(b => b.clientId === actor.id && b.status !== 'cancelled')
    .map(b => b.date + 'T' + b.time))
  // El servidor entrega bloques agregados, nunca las agendas privadas de los prestadores.
  const limit = shift(state.today, 90) + 'T19:00'
  const choices = (live ? state.availability ?? [] : [])
    .filter(c => services.some(s => s.id === c.serviceId) && areas.some(a => a.id === c.areaId))
    .map(c => ({ ...c, slots: c.slots.filter(slot => meetsLead(state,slot.slice(0,10),slot.slice(11)) && slot <= limit && !own.has(slot)
      && (!schedule || fitsSchedule(schedule, slot))).sort((a, b) => a.localeCompare(b, 'en')) }))
    .filter(c => c.slots.length > 0)
    .sort((a, b) => a.slots[0].localeCompare(b.slots[0]))
  const [serviceId, serviceChange] = useState(prior?.serviceId ?? choices[0]?.serviceId ?? services[0]?.id)
  const [areaId, areaChange] = useState(prior?.areaId ?? choices[0]?.areaId ?? areas[0]?.id)
  // Si el catálogo cambió, nunca sustituir un servicio o una comuna de la reserva original.
  const repeating = prior && prior.serviceId === serviceId && prior.areaId === areaId
  const service = services.find((s) => s.id === serviceId) ?? (repeating ? undefined : services[0])
  const area = areas.find((a) => a.id === areaId) ?? (repeating ? undefined : areas[0])
  const findChoice = (s: string, a: string) => choices.find(c => c.serviceId === s && c.areaId === a)
  const available = service && area ? findChoice(service.id, area.id)?.slots ?? [] : []
  // En la demo cada bloque es seleccionable salvo cuando el propio cliente ya lo ocupa.
  function earliest(morning: boolean) {
    if (live) return available.find(slot => (slot.slice(11) < '12:00') === morning)
    const period = morning ? hours.slice(0, 4) : hours.slice(4)
    for (let offset = 0; offset <= 90; offset++) {
      const day = shift(state.today, offset)
      for (const hour of period) {
        const slot = day + 'T' + hour
        if (meetsLead(state, day, hour) && !own.has(slot)) return slot
      }
    }
    return undefined
  }
  const morning = earliest(true)
  const afternoon = earliest(false)
  const first = morning && afternoon ? (morning < afternoon ? morning : afternoon) : morning ?? afternoon
  const alternative = choices.find(c => c.serviceId === service?.id) ??
    choices.find(c => c.areaId === area?.id) ?? choices[0]
  const blocks = new Set(available)
  const days = live ? [...new Set(available.map(slot => slot.slice(0,10)))] :
    Array.from({length:91},(_,i) => shift(state.today,i)).filter(d =>
      hours.some(h => meetsLead(state,d,h) && !own.has(d + 'T' + h)))
  const availableDays = new Set(days)
  const tomorrow = shift(state.today, 1)
  const [date, setDate] = useState(() => (live || prior || !availableDays.has(tomorrow)) && first ? first.slice(0,10) : tomorrow)
  const [calendar, setCalendar] = useState(false)
  const [month, setMonth] = useState(date.slice(0,7))
  const [time, setTime] = useState(() => live || prior
    ? first?.slice(11) ?? ''
    : ['10:00', ...hours].find(h => meetsLead(state,date,h) && !own.has(date + 'T' + h)) ?? '')
  const [checkout, setCheckout] = useState<Extract<Parameters<typeof run>[0], { type: 'book' }> | null>(
    null,
  )
  const [receipt, setReceipt] = useState('')
  const pro = useCheckoutPro(state, async id => {
    await refresh()
    setReceipt(id)
    setTime('')
  })
  useEffect(() => {
    if (checkout) interaction('checkout')
  }, [checkout, interaction])
  useEffect(() => {
    if (receipt) interaction('receipt')
  }, [receipt, interaction])
  const taken = (day: string, hour: string) => {
    const slot = day + 'T' + hour
    return !meetsLead(state,day,hour) || slot > limit || own.has(slot) || (live && !blocks.has(slot))
  }
  const chosen = time && !taken(date, time) ? time : ''
  const selectDay = (day: string) => {
    setCalendar(false)
    setMonth(day.slice(0,7))
    setDate(day)
    if (!time || taken(day, time)) setTime(hours.find((h) => !taken(day, h)) || '')
  }
  const previous = days.filter(d => d < date).at(-1)
  const next = days.find(d => d > date)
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
  const checkoutChanged = !!checkout && (
    checkout.serviceId !== service?.id || checkout.areaId !== area?.id ||
    taken(checkout.date, checkout.time) ||
    !services.some((s) => s.id === checkout.serviceId && s.price === checkout.price) ||
    !areas.some((a) => a.id === checkout.areaId)
  )
  async function confirm(card: Booking['card']) {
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
      {(pro.ticket || (!checkout && pro.message)) && <div className="practice-strip">
        <div>
          <strong>Mercado Pago · Entorno de prueba</strong>
          {pro.ticket && <p>Comprueba el resultado para terminar tu solicitud. La reserva se crea solo si se acredita el pago y la hora sigue disponible.</p>}
          {pro.message && <p role="status">{pro.message}</p>}
        </div>
        {pro.ticket && <>
          <button className="btn" disabled={pro.busy || busy} onClick={pro.check}>{pro.busy ? 'Consultando…' : 'Verificar pago'}</button>
          <button className="bk-link" disabled={pro.busy || busy} onClick={pro.discard}>Descartar seguimiento</button>
        </>}
      </div>}
      {schedule && (
        <div className="practice-strip">
          <div>
            <strong>Prueba con tu agenda de prestador</strong>
            <p>Filtramos los horarios según tu ficha. La solicitud es compartida y se asigna al primero que la acepte.</p>
          </div>
          <button className="btn" type="button" disabled={busy} onClick={showAll}>Ver toda la oferta</button>
        </div>
      )}
      {repeating && (
        <div className="rc-repeat">
          <div>
            <strong>Nueva solicitud a partir de {prior.id}</strong>
            <p>{!service || !area
              ? 'El servicio o la comuna de esa reserva ya no está disponible. Elige otra opción del catálogo.'
              : <>
                {service.price !== prior.price && <>La tarifa cambió de {money(prior.price)} a {money(service.price)}. </>}
                Revisa el horario y el precio. Puede atenderte otro prestador.
              </>}</p>
          </div>
          <button type="button" className="btn" disabled={busy} onClick={clearRepeat}>Ver toda la oferta</button>
        </div>
      )}
      {repeating && (!service || !area) ? (
        <h1 className="rc-unavailable">Reserva anterior fuera de catálogo</h1>
      ) : !service || !area ? (
        <div className="panel rc-unavailable">
          <h1>Por ahora no hay {service ? 'comunas' : 'servicios'} disponibles</h1>
          <p>
            {schedule ? 'Actualiza tu ficha en Prestador o consulta toda la oferta.' : state.actorId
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
            {time && !chosen && <p role="status">La hora que elegiste ya no está disponible.</p>}
            {first ? (
              <details className="rc-shortcuts">
              <summary>Buscar la primera hora disponible</summary>
              <div className={live ? 'av-current rc-quick' : 'rc-quick'} role="group" aria-label="Primeras horas disponibles">
                {[morning, afternoon].map((slot, i) => slot && (
                  <button type="button" key={i} onClick={() => jump(slot)}
                    aria-pressed={date + 'T' + chosen === slot}>
                    {i === 0 ? <Sun size={18} aria-hidden="true" /> : <Sunset size={18} aria-hidden="true" />}
                    <span>
                      <b>{i === 0 ? 'Primera hora de la mañana' : 'Primera hora de la tarde'}</b>
                      <time dateTime={slot}>{dateLabel(slot.slice(0,10))} · {slot.slice(11)} h</time>
                    </span>
                    {date + 'T' + chosen === slot ? <Check size={16} aria-hidden="true" /> : <ArrowRight size={16} aria-hidden="true" />}
                  </button>
                ))}
              </div>
              </details>
            ) : (
              <div className="av-current av-empty" aria-live="polite">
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
                  <p>{schedule ? 'Revisa tu disponibilidad en Prestador o consulta toda la oferta.'
                    : live ? 'Vuelve a consultar cuando un prestador habilitado publique nuevos horarios.'
                      : 'Revisa los horarios que ya tienes en Mis reservas.'}</p>
                )}
              </div>
            )}
            {first && <div className="rc-when">
              <div className="rc-date-actions">
                <button className="btn" aria-label="Día disponible anterior" disabled={!previous} onClick={() => previous && selectDay(previous)}><ChevronLeft/></button>
                <button className="btn" onClick={() => {setMonth(date.slice(0,7));setCalendar(true)}} aria-haspopup="dialog">
                  <CalendarDays size={21} aria-hidden="true"/><span>{dateLabel(date)}<small>Cambiar día</small></span>
                </button>
                <button className="btn" aria-label="Día disponible siguiente" disabled={!next} onClick={() => next && selectDay(next)}><ChevronRight/></button>
              </div>
              {calendar && <Modal title="Elige un día" onClose={() => setCalendar(false)}>
                <Calendar today={state.today} value={date} month={month} setMonth={setMonth}
                  availableDays={availableDays} onChange={selectDay} />
              </Modal>}
              <div className="rc-hours">
                <h2>Hora de inicio</h2>
                {['Mañana', 'Tarde'].map((name, i) => {
                  const options = (i === 0 ? hours.slice(0,4) : hours.slice(4)).filter(h => !taken(date,h))
                  return options.length > 0 && (
                  <div key={name} className="rc-timegroup">
                    <h3>
                      {i === 0 ? <Sun /> : <Sunset />}
                      {name}
                    </h3>
                    <div>
                      {options.map((h) => (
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
                )})}
                <p className="rc-zone">
                  {hours.every((h) => taken(date, h)) ? (
                    'Elige otro día con horas disponibles.'
                  ) : (
                    <>
                      <Globe2 size={15} />
                      Hora local de Santiago
                      {!!state.rules?.lead && ' · Reserva con ' + duration(state.rules.lead) + ' de anticipación'}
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
                {!first ? <p className="av-no-slot">Sin horario seleccionado</p> : <div className="rc-stamp">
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
                disabled={!chosen || busy || pro.busy || !!pro.ticket}
                onClick={() =>
                  setCheckout({
                    type: 'book',
                    date,
                    time: chosen,
                    areaId: area.id,
                    serviceId: service.id,
                    card: 'credit',
                    ...(state.actorId ? {requestId:crypto.randomUUID()} : {}),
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
        <Modal title={state.actorId ? 'Confirma tu solicitud' : 'Confirma y paga'} onClose={() => !busy && !pro.busy && setCheckout(null)}>
          <div className="checkout">
            <div className="pay-review">
              <strong>{state.services.find((s) => s.id === checkout.serviceId)?.name}</strong>
              <span>
                {state.areas.find((a) => a.id === checkout.areaId)?.name} · {dateLabel(checkout.date)} ·{' '}
                {checkout.time} hrs
              </span>
            </div>
            <p className="pay-note">
              <ShieldCheck />
              <span>La hora se confirma cuando un prestador acepta. Si cancelas, simularemos la devolución total.
              {state.rules && !checkoutChanged && <> Con prestador confirmado, puedes cancelar antes del {localDeadline(freezeDeadlines(state,checkout.date,checkout.time).clientUntil)} (Santiago).</>}</span>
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
              <PaymentDemo amount={checkout.price} busy={busy || pro.busy} disabled={checkoutChanged}
                onApproved={confirm} hosted={pro.enabled} onHosted={() => pro.open(checkout)} blocked={!!pro.ticket} />
            )}
            {pro.message && <p role="alert" className="adm-error">{pro.message}</p>}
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
            {onProvider && (
              <button className="btn" disabled={busy} onClick={() => onProvider(receipt)}>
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
