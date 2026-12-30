import { useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Wallet } from 'lucide-react'
import { money } from '../../shared/ui/ui'
import WeeklyPayout from '../finance/WeeklyPayout'
import { DateTile, Empty } from './BookingParts'
import { area, chileDate, counterpart, mine, net, service } from './bookingSelectors'
import type { WithOpen } from './bookingViews'

const shortDate = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const day = 86400000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export function Earnings({ state, actor, open }: WithOpen) {
  const [offset, setOffset] = useState(0)
  const today = Date.parse(state.today)
  const start = today - (((new Date(today).getUTCDay() + 6) % 7) + offset * 7) * day
  const end = start + 6 * day
  const all = state.bookings
    .filter((b) => mine(b, actor) && b.status === 'completed' && b.completedAt)
    .map((b) => ({ b, date: chileDate.format(new Date(b.completedAt!)) }))
  const items = all
    .filter((x) => x.date >= isoDay(start) && x.date <= isoDay(end))
    .sort((a, b) => b.b.completedAt!.localeCompare(a.b.completedAt!))
  const total = items.reduce((sum, { b }) => sum + net(b), 0)
  const paid = items.reduce((sum, { b }) => sum + (b.paid ? net(b) : 0), 0)
  const fees = items.reduce((sum, { b }) => sum + b.commission, 0)
  return (
    <>
      <div className="bk-page-title">
        <div>
          <h1>Mis ingresos</h1>
          <p>Por semana de finalización · Transferencias simuladas</p>
        </div>
        <div className="bk-week">
          <button
            className="btn"
            aria-label="Semana anterior"
            disabled={!all.some((x) => x.date < isoDay(start))}
            onClick={() => setOffset(offset + 1)}
          >
            <ChevronLeft size={18} />
          </button>
          <button className="btn" title="Volver a la semana actual" onClick={() => setOffset(0)}>
            <CalendarDays size={16} />
            {shortDate.format(start)} – {shortDate.format(end)} {isoDay(end).slice(0, 4)}
          </button>
          <button
            className="btn"
            aria-label="Semana siguiente"
            disabled={!offset}
            onClick={() => setOffset(offset - 1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      {offset === 0 && <WeeklyPayout state={state} providerId={actor.id} />}
      <section className="bk-totals panel" aria-label="Resumen semanal">
        <div>
          <span>
            <Wallet size={18} />
            Ingreso líquido
          </span>
          <b>{money(total)}</b>
        </div>
        <div>
          <span>Por transferir</span>
          <b>{money(total - paid)}</b>
        </div>
        <div>
          <span>Transferido</span>
          <b>{money(paid)}</b>
        </div>
        <div>
          <span>Comisión de Sengo</span>
          <b>{money(fees)}</b>
        </div>
      </section>
      {items.length > 0 && <p className="weekly-gross">
        El bruto de tus servicios fue de <b>{money(total + fees)}</b>. Tu ingreso líquido es lo que recibes
        tras descontar la comisión por usar Sengo.
      </p>}
      <h2 className="bk-section-title">Servicios completados ({items.length})</h2>
      {items.length ? (
        <section className="bk-list panel" aria-label="Desglose de ingresos">
          {items.map(({ b, date }) => (
            <button className="bk-row-main bk-earning" key={b.id} onClick={() => open('detail', b.id)}>
              <DateTile date={date} />
              <span className="bk-summary">
                <b>{service(b, state)}</b>
                <small>
                  {area(b, state)} · {b.id}
                </small>
              </span>
              <span className="bk-party">{counterpart(b, state, actor)?.name}</span>
              <span className={'bk-badge ' + (b.paid ? 'bk-completed' : 'bk-pending')}>
                {b.paid ? 'Transferido' : 'Por transferir'}
              </span>
              <b className="bk-price">{money(net(b))}</b>
              <ChevronRight size={18} />
            </button>
          ))}
        </section>
      ) : (
        <Empty title="Sin ingresos esta semana">
          <p>Aquí aparecerá el detalle de cada servicio completado.</p>
        </Empty>
      )}
    </>
  )
}
