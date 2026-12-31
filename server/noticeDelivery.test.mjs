import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { createNoticeBatch, createNoticeSimulation } from './noticeDelivery.mjs'

// Usa los avisos reales de las RPC sobre datos ficticios. Los únicos destinos
// son las copias de prueba que generó el trigger de contacto de 008.
async function inboxes(t, withPayout = false) {
  const pg = new PGlite()
  t.after(() => pg.close())
  const sql = url => readFileSync(url, 'utf8')
  await pg.exec(sql(new URL('../scripts/fixtures/supabase.sql', import.meta.url)))
  const migrations = new URL('../supabase/migrations/', import.meta.url)
  for (const name of readdirSync(migrations).filter(f => f.endsWith('.sql')).sort()) {
    await pg.exec(sql(new URL(name, migrations)).replace('create extension if not exists pg_cron with schema pg_catalog;', ''))
  }
  const client = randomUUID()
  const provider = randomUUID()
  await pg.query('insert into auth.users(id) values ($1),($2)', [client, provider])
  await pg.query(`insert into atempo_private.profiles(id,role,name,phone,birth,verified,professional) values
    ($1,'client','Cliente QA','+56900000001','1990-01-01',true,null),
    ($2,'provider','Prestador QA','+56900000002','1990-01-01',true,
      '{"title":"Prueba","bio":"Ficha de prueba","areaIds":["area1"],"serviceIds":["s1"],"years":1,
        "days":[1,2,3,4,5,6,7],"start":"09:00","end":"11:00","photo":""}')`, [client, provider])
  const booking = await pg.query(`insert into atempo_private.bookings
      ("clientId","serviceId","areaId","date","time",price,commission,card)
    values($1,'s1','area1',(now() at time zone 'America/Santiago')::date+2,'09:00',15000,1800,'debit')
    returning id`, [client])
  const id = booking.rows[0].id
  await pg.exec('set role authenticated')
  async function act(actor, action) {
    await pg.query("select set_config('request.jwt.claim.sub',$1,false)", [actor])
    const { rows } = await pg.query("select public.atempo_act($1::jsonb)->'state' as state", [action])
    return rows[0].state
  }
  await act(client, { type: 'notificationEmail', contactEmail: 'cliente@example.test' })
  await act(provider, { type: 'notificationEmail', contactEmail: 'prestador@example.test' })
  await act(provider, { type: 'accept', id })
  await act(client, { type: 'notificationEmail', contactEmail: 'nuevo@example.test' })
  const customer = await act(client, { type: 'cancel', id })
  if (withPayout) {
    await pg.exec('reset role')
    const paid = await pg.query(`insert into atempo_private.bookings
      ("clientId","providerId","serviceId","areaId","date","time",price,commission,card,status,"completedAt")
      values($1,$2,'s1','area1',(now() at time zone 'America/Santiago')::date+8,'10:00',15000,1800,'debit',
        'completed',now()+interval '8 days') returning id`, [client, provider])
    const run = await pg.query("select atempo_private.settle_weekly(now()+interval '30 days',$1) as n",[provider])
    assert.equal(run.rows[0].n, 1)
    assert.equal((await pg.query('select net from atempo_private.payout_entries where booking_id=$1',
      [paid.rows[0].id])).rows[0].net, 13200)
    await pg.exec('set role authenticated')
  }
  const worker = await act(provider, { type: 'read' })
  return { customer, worker }
}

test('El lote respeta el destino de la devolución y conserva la liquidación semanal solo en la campana', async t => {
  const {customer, worker} = await inboxes(t, true)
  const receipt = worker.notices.find(n => n.subject.startsWith('Liquidación simulada'))
  assert.match(receipt.body, /13\.200/)
  assert.equal(receipt.mailTo, null)
  assert.equal(worker.contactEmail, 'prestador@example.test')
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const delivered = []
  const batch = createNoticeBatch(db, ({message}) => { delivered.push(message); return 'accepted' })
  const first = await batch(customer)
  const second = await batch(worker)
  assert.equal(first.counts.simulated, 2)
  assert.equal(second.counts.simulated, 1)
  assert.equal(second.counts.internal, 1)
  assert.equal((await batch(customer)).attempted, 0)
  assert.equal((await batch(worker)).attempted, 0)
  assert.equal(delivered.length, 3)
  const decoded = delivered.map(m => Buffer.from(m.split('\r\n\r\n')[1], 'base64').toString())
  const refund = decoded.findIndex(body => body.includes('reembolso completo'))
  assert.match(delivered[refund], /^To: nuevo@example\.test$/m)
  assert.equal(decoded.filter(body => body.includes('reembolso completo')).length, 1)
  assert.doesNotMatch(decoded.join(' '), /13\.200|Líquido/)
  assert.doesNotMatch(JSON.stringify([first,second]), /@|AT-|reembolso|liquidación|cliente|prestador/i)
})

test('La confirmación y cancelación del piloto se simulan una vez por evento y titular tras reiniciar', async t => {
  const { customer, worker } = await inboxes(t)
  const confirmation = customer.notices.find(n => n.subject.startsWith('Reserva confirmada'))
  const cancellation = customer.notices.find(n => n.subject.startsWith('Reserva cancelada'))
  const [release] = worker.notices
  assert.equal(cancellation.bookingId, confirmation.bookingId)
  assert.equal(release.bookingId, confirmation.bookingId)
  const file = fileURLToPath(new URL('./avisos-' + randomUUID() + '.sqlite', import.meta.url))
  let db = new DatabaseSync(file)
  t.after(() => { if (db.isOpen) db.close(); unlinkSync(file) })
  let time = 0
  const inbox = new Map()
  let calls = 0
  function transport({ key, message }) {
    calls++
    if (!inbox.has(key)) inbox.set(key, message)
    if (calls === 1) throw Error('No llegó el acuse de cliente@example.test')
    return 'accepted'
  }
  let simulate = createNoticeSimulation(db, transport, () => time)
  const retry = await simulate(customer, confirmation.id)
  assert.deepEqual(retry, { outcome: 'retry', attempt: 1, retryAt: 60_000 })
  db.close()
  db = new DatabaseSync(file)
  simulate = createNoticeSimulation(db, transport, () => time)
  time = 59_999
  assert.deepEqual(await simulate(customer, confirmation.id), retry)
  assert.equal(calls, 1)
  time++
  const sent = await simulate(customer, confirmation.id)
  assert.deepEqual(sent, { outcome: 'simulated', attempt: 2, retryAt: null })
  assert.deepEqual(await simulate(customer, confirmation.id), sent)
  assert.equal(inbox.size, 1)
  await simulate(customer, cancellation.id)
  await simulate(worker, release.id)
  assert.equal(calls, 4)
  assert.deepEqual([...inbox.values()].map(message => /^To: (.+)$/m.exec(message)[1]),
    ['cliente@example.test', 'nuevo@example.test', 'prestador@example.test'])
  const history = db.prepare('select * from notice_attempts order by rowid').all()
  assert.deepEqual(history.map(row => row.outcome), ['retry','simulated','simulated','simulated'])
  assert.doesNotMatch(JSON.stringify(history), /@|Reserva|acuse/)
})

const notice = {
  id: 'mail-1', userId: 'p1', bookingId: 'AT-1234', subject: 'Reserva confirmada · AT-1234',
  createdAt: '2026-12-28T15:25:00Z', mailTo: 'cliente@example.test', body: 'Confirmación ficticia.',
}
const state = { actorId: 'p1', notices: [notice] }

test('Un tercero, un aviso interno o una dirección manipulada no generan envíos', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  let calls = 0
  const simulate = createNoticeSimulation(db, () => { calls++; return 'rejected' })
  await assert.rejects(simulate({ ...state, actorId: 'p2' }, notice.id), /perfil/)
  await assert.rejects(simulate(state, 'otro'), /perfil/)
  const change = mailTo => simulate({ ...state, notices: [{ ...notice, mailTo }] }, notice.id)
  assert.deepEqual(await change(null), { outcome: 'internal' })
  await assert.rejects(change('a@example.test\r\nBcc: b@example.test'), /destino/)
  assert.equal(calls, 0)
  assert.equal((await simulate(state, notice.id)).outcome, 'rejected')
  await assert.rejects(change('otro@example.test'), /cambió/)
  assert.equal((await simulate(state, notice.id)).outcome, 'rejected')
  assert.equal(calls, 1)
})

test('Las llamadas concurrentes comparten el intento y los fallos temporales tienen un límite', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  let time = 0
  let calls = 0
  const pending = Promise.withResolvers()
  const transport = () => (++calls === 1 ? pending.promise : 'temporary')
  const first = createNoticeSimulation(db, transport, () => time)
  const second = createNoticeSimulation(db, transport, () => time)
  const sending = first(state, notice.id)
  assert.equal((await second(state, notice.id)).outcome, 'sending')
  assert.equal(calls, 1)
  pending.resolve('temporary')
  assert.equal((await sending).outcome, 'retry')
  time = 60_000
  assert.equal((await second(state, notice.id)).retryAt, 180_000)
  time = 180_000
  assert.equal((await first(state, notice.id)).outcome, 'exhausted')
  time += 600_000
  assert.equal((await second(state, notice.id)).outcome, 'exhausted')
  assert.equal(calls, 3)
})

test('Una respuesta tardía no reemplaza el resultado de otro consumidor tras vencer la espera', async t => {
  const file = fileURLToPath(new URL('./avisos-' + randomUUID() + '.sqlite', import.meta.url))
  const original = new DatabaseSync(file)
  const recovery = new DatabaseSync(file)
  t.after(() => { original.close(); recovery.close(); unlinkSync(file) })
  let time = 0
  const pending = Promise.withResolvers()
  const keys = []
  const transport = ({ key }) => {
    keys.push(key)
    return keys.length === 1 ? pending.promise : 'accepted'
  }
  const first = createNoticeSimulation(original, transport, () => time)
  const second = createNoticeSimulation(recovery, transport, () => time)
  const slow = first(state, notice.id)
  assert.equal((await second(state, notice.id)).outcome, 'sending')
  time = 60_000
  const confirmed = await second(state, notice.id)
  assert.deepEqual(confirmed, { outcome: 'simulated', attempt: 2, retryAt: null })
  pending.resolve('temporary')
  assert.deepEqual(await slow, confirmed)
  assert.deepEqual(keys, [keys[0], keys[0]])
  const history = original.prepare('select outcome from notice_attempts order by attempt').all()
  assert.deepEqual(history.map(row => row.outcome), ['unknown', 'simulated'])
})
