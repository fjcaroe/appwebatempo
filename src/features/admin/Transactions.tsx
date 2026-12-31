import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { State } from '../../domain/types'
import { dayOf, type weeklyClose } from '../../domain/finance/weekly'
import { dateLabel, money } from '../../shared/ui/ui'
import { countLabel, shortDate } from './adminLabels'

const statuses = {
  pending: 'Pendiente',
  accepted: 'Confirmada',
  completed: 'Completada',
  cancelled: 'Reembolsada',
}

export function Transactions({ report, state }: { report: ReturnType<typeof weeklyClose>; state: State }) {
  const { charges, totals } = report
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(8)
  const bookings = charges.filter((b) => !filter || b.status === filter)
  return (
    <section className="panel adm-section">
      <h2>Transacciones</h2>
      <p>Por fecha de cobro · {countLabel(totals.transactions, 'reserva')}</p>
      <dl className="adm-breakdown">
        <dt>Bruto cobrado por cuenta de prestadores</dt>
        <dd>{money(totals.gross)}</dd>
        <dt>Reembolsos</dt>
        <dd>{totals.refunds > 0 && '− '}{money(totals.refunds)}</dd>
        <dt>Recaudación tras reembolsos</dt>
        <dd>{money(totals.collected)}</dd>
      </dl>
      <small className="adm-caption">Incluye reservas aún sin finalizar. Cada reembolso se descuenta del día del cobro original.</small>
      <div className="adm-between adm-detail-filter">
        <strong>Detalle de cobros</strong>
        <select
          className="input adm-select"
          aria-label="Filtrar transacciones"
          value={filter}
          onChange={(e) => { setFilter(e.target.value); setLimit(8) }}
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
            {b.card && (
              <>
                <dt>Tarjeta</dt>
                <dd>{b.card === 'credit' ? 'Crédito' : 'Débito'} · Simulación</dd>
              </>
            )}
            {b.status === 'completed' && (
              <>
                <dt>Comisión de Sengo</dt>
                <dd>{money(b.commission)}</dd>
                <dt>Líquido del prestador</dt>
                <dd>{money(b.price - b.commission)} · {b.paid ? 'Transferido' : 'Por transferir'}</dd>
              </>
            )}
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
