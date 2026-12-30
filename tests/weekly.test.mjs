import test from 'node:test'
import assert from 'node:assert/strict'
import { closingCsv, dayOf, weeklyClose } from '../src/domain/finance/weekly.ts'

const dates = ['2026-12-21', '2026-12-22', '2026-12-23']
const standard = {
  createdAt: '2026-12-21T03:00:00Z', completedAt: null, status: 'pending', paid: false,
  price: 24990, commission: 2999,
}

test('Un cobro del domingo en Santiago se incluye en la semana del lunes al finalizar el servicio', () => {
  const previous = {
    ...standard, status: 'completed', createdAt: '2026-12-21T02:59:59Z', completedAt: '2026-12-21T17:00:00Z',
  }
  const sunday = weeklyClose([previous], ['2026-12-20'])
  assert.equal(sunday.totals.collected, 24990)
  assert.equal(sunday.totals.commission, 0)
  assert.equal(sunday.totals.due, 0)
  const current = weeklyClose([previous], dates)
  assert.deepEqual(current.charges, [])
  assert.deepEqual(current.completed, [previous])
  assert.equal(current.totals.collected, 0)
  assert.equal(current.totals.commission, 2999)
  assert.equal(current.totals.due, 21991)
  assert.equal(dayOf('2026-07-06T03:59:59Z'), '2026-07-05')
})

test('El cierre respeta la comisión original, excluye cancelaciones del pago y suma solo transferencias efectuadas', () => {
  const paid = { ...standard, status: 'completed', completedAt: '2026-12-22T18:30:00Z', paid: true }
  const due = { ...paid, price: 40000, commission: 6000, paid: false }
  const report = weeklyClose([paid, due, { ...standard, status: 'cancelled' }, standard], dates)
  assert.deepEqual(report.totals, {
    transactions: 4, gross: 114970, refundCount: 1, refunds: 24990, collected: 89980,
    finished: 2, services: 64990, commission: 8999, providerNet: 55991, transferred: 21991, due: 34000,
  })
  assert.equal(report.totals.services, report.totals.providerNet + report.totals.commission)
  assert.equal(report.totals.providerNet, report.totals.transferred + report.totals.due)
  const csv = closingCsv(report)
  assert.match(csv, /Cobros brutos por cuenta de prestadores CLP.*Ingreso de Sengo por comisión CLP.*Líquido de prestadores CLP/)
  assert.match(csv, /Total del período;4;114970;1;24990;89980;2;64990;8999;21991;34000;55991$/)
  assert.equal(report.daily[0].refunds, 24990)
  assert.equal(report.daily[1].due, 34000)
  for (const key of Object.keys(report.totals)) {
    assert.equal(report.daily.reduce((sum, d) => sum + d[key], 0), report.totals[key])
  }
})

test('CSV de cierre incluye días sin movimiento y totales, sin identificadores ni texto libre', () => {
  const report = weeklyClose([{
    ...standard, id: 'AT-PRIVADO', clientId: 'cliente@ejemplo.test', providerId: 'persona',
    comment: '=1+1;\r\n@SUM(A1)', replacement: true,
  }], dates)
  const csv = closingCsv(report)
  assert.ok(csv.startsWith('\uFEFFDía en Santiago'))
  assert.doesNotMatch(csv, /PRIVADO|cliente|persona|@|=/)
  assert.deepEqual(csv.split('\r\n').slice(1), [
    '2026-12-21;1;24990;0;0;24990;0;0;0;0;0;0',
    '2026-12-22;0;0;0;0;0;0;0;0;0;0;0',
    '2026-12-23;0;0;0;0;0;0;0;0;0;0;0',
    'Total del período;1;24990;0;0;24990;0;0;0;0;0;0',
  ])
  assert.throws(() => closingCsv(weeklyClose([], ['=1+1'])), /Fecha inválida/)
  assert.throws(() => closingCsv(weeklyClose([{ ...standard, price: '+1' }], dates)), /Montos inválidos/)
})
