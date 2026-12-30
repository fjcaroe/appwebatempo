import { Check } from 'lucide-react'
import type { Booking, State, User } from '../../domain/types'
import { dayOf, net, total, type weeklyClose } from '../../domain/finance/weekly'
import type { ScreenProps } from '../../shared/ScreenProps'
import { dateLabel, Modal, money } from '../../shared/ui/ui'
import WeeklyPayout, { payoutLabel } from '../finance/WeeklyPayout'
import { countLabel, shortDate } from './adminLabels'

export type Payout = { provider: User; items: Booking[] }
type ProviderSettlement = Payout & { pending: Booking[] }

export function Settlements({ state, offset, totals, payouts, setDetailId, setPayout }: {
  state: State
  offset: number
  totals: ReturnType<typeof weeklyClose>['totals']
  payouts: ProviderSettlement[]
  setDetailId: (id: string) => void
  setPayout: (payout: Payout) => void
}) {
  return (
    <section className="panel adm-section">
      <h2>Liquidación de servicios</h2>
      <p>Por fecha de finalización · {countLabel(totals.finished, 'servicio')}</p>
      <small className="adm-caption">
        Cada prestador recibe el valor de sus servicios menos la comisión por usar Sengo.
        Esa comisión es el ingreso de la plataforma.
      </small>
      {offset === 0 && <WeeklyPayout state={state} />}
      <dl className="adm-breakdown">
        <dt>Bruto de servicios finalizados</dt>
        <dd>{money(totals.services)}</dd>
        <dt>Ingreso de Sengo por comisión</dt>
        <dd>{totals.commission > 0 && '− '}{money(totals.commission)}</dd>
        <dt>Líquido de los prestadores</dt>
        <dd>{money(totals.providerNet)}</dd>
        <dt>Ya transferido</dt>
        <dd>{totals.transferred > 0 && '− '}{money(totals.transferred)}</dd>
        <dt>Por transferir</dt>
        <dd>{money(totals.due)}</dd>
      </dl>
      {!!payouts.length && <small className="adm-caption">
        Incluye servicios cobrados en otras semanas si se completaron en este período.
      </small>}
      {!payouts.length && <p className="adm-empty">Sin servicios finalizados en este período.</p>}
      {payouts.map(({ provider, items, pending }) => (
        <div key={provider.id} className="adm-item">
          <div className="adm-grow">
            <strong>{provider.name}</strong>
            <small>
              {countLabel(items.length, 'servicio')} · {money(net(items))} líquidos
            </small>
            <button className="adm-link" aria-haspopup="dialog"
              aria-label={'Ver desglose de ' + provider.name} onClick={() => setDetailId(provider.id)}>
              Ver desglose
            </button>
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
  )
}

export function PayoutDialog({ payout, period, state, busy, run, close }: Pick<ScreenProps, 'state' | 'busy' | 'run'> & {
  payout: Payout
  period: string
  close: () => void
}) {
  return (
    <Modal title="Registrar transferencia" onClose={close}>
      <div className="admin adm-stack">
        <p>
          Liquidación de <b>{payout.provider.name}</b> del {period}. La transferencia es simulada.
        </p>
        {state.weeklyPayout && <p>Estos servicios se marcarán como pagados y quedarán fuera del próximo cierre automático.</p>}
        <dl className="adm-breakdown">
          <dt>Bruto de {countLabel(payout.items.length, 'servicio')}</dt>
          <dd>{money(total(payout.items))}</dd>
          <dt>Comisión por usar Sengo</dt>
          <dd>− {money(total(payout.items, 'commission'))}</dd>
          <dt>Líquido a transferir</dt>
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
              close()
          }}
        >
          {state.actorId ? 'Simular transferencia de ' : 'Confirmar pago de '}{money(net(payout.items))}
        </button>
      </div>
    </Modal>
  )
}

export function Settlement({ provider, items, pending, period, state }: ProviderSettlement & {
  period: string
  state: State
}) {
  const serviceNames = new Map(state.services.map(s => [s.id, s.name]))
  const ordered = [...items].sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
  const due = net(pending)
  const amount = net(items)
  return (
    <div className="settlement">
      <h3>{provider.name}</h3>
      <p>{period} · Servicios finalizados en horario de Santiago</p>
      <dl>
        <div><dt>Líquido semanal</dt><dd>{money(amount)}</dd></div>
        <div><dt>Transferido</dt><dd>{money(amount - due)}</dd></div>
        <div><dt>Por transferir</dt><dd>{money(due)}</dd></div>
      </dl>
      <table aria-label="Desglose por servicio">
        <thead>
          <tr>
            <th scope="col">Servicio</th>
            <th scope="col">Bruto</th>
            <th scope="col">Comisión Sengo</th>
            <th scope="col">Líquido</th>
            <th scope="col">Transferencia</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map(b => (
            <tr key={b.id}>
              <th scope="row">
                {serviceNames.get(b.serviceId) || 'Servicio'} · {b.id}
                <small>Reserva del {shortDate(b.date)} a las {b.time}</small>
                {b.completedAt && <small>Finalizado el {dateLabel(dayOf(b.completedAt))}</small>}
              </th>
              <td data-label="Bruto">{money(b.price)}</td>
              <td data-label="Comisión Sengo">{money(b.commission)}</td>
              <td data-label="Líquido">{money(b.price - b.commission)}</td>
              <td data-label="Transferencia">
                <span className={'adm-tag ' + (b.paid ? 'good' : 'pending')}>
                  {b.paid ? 'Transferido' : 'Por transferir'}
                </span>
                {payoutLabel(b, state) && <small className="weekly-stamp">{payoutLabel(b, state)}</small>}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total semanal</th>
            <td data-label="Bruto">{money(total(items))}</td>
            <td data-label="Comisión Sengo">{money(total(items, 'commission'))}</td>
            <td data-label="Líquido">{money(amount)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
      <small>Las transferencias son simuladas. Cada reserva conserva la comisión que se aplicó al solicitarla.</small>
    </div>
  )
}
