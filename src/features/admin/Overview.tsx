import { useState } from 'react'
import {
  BadgeCheck, CalendarDays, ChevronLeft, ChevronRight, CircleDollarSign, CreditCard,
  Download, ShieldCheck, Users,
} from 'lucide-react'
import { closingCsv, dayOf, net, weeklyClose } from '../../domain/finance/weekly'
import type { ScreenProps } from '../../shared/ScreenProps'
import { useServices } from '../../shared/services'
import { dateFromKey, Modal, money, shift } from '../../shared/ui/ui'
import Economics from '../finance/Economics'
import LaunchSimulator from '../finance/LaunchSimulator'
import { countLabel, shortDate } from './adminLabels'
import { type Payout, PayoutDialog, Settlement, Settlements } from './Settlements'
import { Transactions } from './Transactions'

export function Overview({ state, run, busy, go }: ScreenProps) {
  const { interaction, downloadCsv } = useServices()
  const [offset, setOffset] = useState(0)
  const [detailId, setDetailId] = useState('')
  const [payout, setPayout] = useState<Payout | null>(null)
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
  const dates = Array.from({ length: offset === 0 ? weekday : 7 }, (_, i) => shift(start, i))
  const report = weeklyClose(state.bookings, dates)
  const { completed, totals } = report
  function download() {
    downloadCsv(closingCsv(report), 'Sengo-cierre-' + start + '-al-' + dates.at(-1) + '.csv')
    interaction('exportWeek')
  }
  const payouts = state.users
    .filter((u) => u.role === 'provider')
    .map((provider) => {
      const items = completed.filter((b) => b.providerId === provider.id)
      return { provider, items, pending: items.filter((b) => !b.paid) }
    })
    .filter((entry) => entry.items.length)
    .sort((a, b) => net(b.pending) - net(a.pending))
  const settlement = payouts.find(entry => entry.provider.id === detailId)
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
      value: totals.transactions,
      detail: countLabel(totals.refundCount, 'reembolso'),
    },
    {
      Icon: CircleDollarSign,
      title: 'Recaudación',
      value: money(totals.collected),
      detail: 'Por cuenta de prestadores, tras reembolsos',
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
      <div className="adm-between adm-close">
        <p className="adm-row">
          <CreditCard size={16} />
          <span>Montos simulados en pesos chilenos · Hora de Santiago
            {offset === 0 && ' · Datos hasta hoy'}
          </span>
        </p>
        <div className="adm-row">
          <Economics services={state.services} fee={state.fee} />
          <LaunchSimulator state={state} />
          {state.actorId && <button className="btn adm-small" onClick={() => go('operacion')}>
            Ver operación <ChevronRight size={15} />
          </button>}
          <button className="btn adm-small" onClick={download}
            title="Totales por día y del período completo, sin datos personales">
            <Download size={16} /> Descargar cierre semanal (CSV)
          </button>
        </div>
      </div>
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
        <Transactions key={start} report={report} state={state} />
        <div className="adm-stack">
          <Settlements state={state} offset={offset} totals={totals} payouts={payouts}
            setDetailId={setDetailId} setPayout={setPayout} />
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
      {settlement && (
        <Modal title="Liquidación semanal" onClose={() => setDetailId('')}>
          <Settlement {...settlement} period={period} state={state} />
        </Modal>
      )}
      {payout && (
        <PayoutDialog payout={payout} period={period} state={state} busy={busy} run={run}
          close={() => setPayout(null)} />
      )}
    </>
  )
}
