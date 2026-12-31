import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createNoticeBatch } from './noticeDelivery.mjs'

const actorId = 'titular'
const notice = n => ({
  id:'aviso-'+n, userId:actorId, bookingId:'AT-101', subject:'Reserva de prueba', body:'Mensaje ficticio.',
  createdAt:new Date(1000*n).toISOString(), mailTo:'ejemplo'+n+'@example.test',
})
function ledger(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  return db
}

test('El cupo cuenta intentos nuevos, prioriza reintentos vencidos y evita duplicados al reiniciar', async t => {
  const db = ledger(t)
  let time = 0
  const state = {actorId, notices:[notice(3),notice(2),notice(1),notice(1)]}
  const inbox = new Set()
  const calls = []
  function transport({key,message,attempt}) {
    const to = /^To: (.+)$/m.exec(message)[1]
    calls.push(to)
    if (to==='ejemplo2@example.test') return 'rejected'
    inbox.add(key)
    if (attempt===1 && to==='ejemplo1@example.test') throw Error('Respuesta perdida de '+to)
    return 'accepted'
  }
  const batch = createNoticeBatch(db,transport,()=>time)
  const first = await batch(state,1)
  assert.equal(first.attempted,1)
  assert.equal(first.counts.retry,1)
  assert.equal(first.counts.pending,2)
  assert.equal(first.nextRunAt,0)
  time = 59_999
  const second = await batch(state,1)
  assert.equal(second.counts.rejected,1)
  assert.equal(second.counts.pending,1)
  time++
  const resumed = createNoticeBatch(db,transport,()=>time)
  const third = await resumed(state,1)
  assert.equal(third.counts.simulated,1)
  assert.equal(third.counts.pending,1)
  const last = await resumed(state,1)
  assert.equal(last.counts.simulated,2)
  assert.equal(last.counts.rejected,1)
  assert.equal(last.nextRunAt,null)
  assert.equal((await resumed(state)).attempted,0)
  assert.deepEqual(calls,[1,2,1,3].map(n=>'ejemplo'+n+'@example.test'))
  assert.equal(inbox.size,2)
  assert.doesNotMatch(JSON.stringify([first,second,third,last]),/titular|aviso-|AT-|@|Respuesta perdida/)
})

test('Una bandeja mezclada se rechaza antes de procesar y una fila dañada no bloquea a las demás', async t => {
  const db = ledger(t)
  const sent = []
  const batch = createNoticeBatch(db, ({key})=>{ sent.push(key); return 'accepted' })
  const state = {actorId, notices:[notice(1)]}
  for (const size of [-1,0,1.5,51,'2']) await assert.rejects(batch(state,size),RangeError)
  await assert.rejects(batch({notices:state.notices}), /perfil/)
  await assert.rejects(batch({actorId,notices:[notice(1),{...notice(2),userId:'ajeno'}]}), /perfil/)
  assert.equal(sent.length,0)
  const result = await batch({actorId,notices:[
    {...notice(2),mailTo:'falso@example.test\r\nCc: otro@example.test'},
    {...notice(3),createdAt:'sin fecha'}, {...notice(4),mailTo:null},
    notice(5),{...notice(5),mailTo:'otro@example.test'},notice(6),
  ]})
  assert.equal(result.attempted,1)
  assert.equal(result.counts.invalid,3)
  assert.equal(result.counts.simulated,1)
  assert.equal(result.counts.internal,1)
  assert.equal(result.nextRunAt,null)
  await batch({actorId:'otro',notices:[{...notice(6),userId:'otro'}]})
  assert.equal(new Set(sent).size,2)
})

test('Dos consumidores comparten la espera, descartan el cambio de destino y agotan tres intentos', async t => {
  const db = ledger(t)
  const state = {actorId, notices:[notice(1)]}
  let clock = 0
  let calls = 0
  const pending = Promise.withResolvers()
  const transport = () => ++calls===1 ? pending.promise : 'temporary'
  const first = createNoticeBatch(db, transport, ()=>clock)
  const other = createNoticeBatch(db, transport, ()=>clock)
  const sending = first(state)
  const busy = await other(state)
  assert.equal(busy.counts.sending,1)
  assert.equal(busy.nextRunAt,60_000)
  assert.equal(busy.attempted,0)
  pending.resolve('temporary')
  assert.equal((await sending).nextRunAt,60_000)
  clock = 60_000
  const altered = await other({actorId, notices:[{...notice(1),mailTo:'otro@example.test'}]})
  assert.equal(altered.counts.invalid,1)
  assert.equal(calls,1)
  assert.equal((await other(state)).nextRunAt,180_000)
  clock = 180_000
  const exhausted = await first(state)
  assert.equal(exhausted.counts.exhausted,1)
  assert.equal(exhausted.nextRunAt,null)
  assert.equal((await other(state)).attempted,0)
  assert.equal(calls,3)
})

test('El comando local demuestra fallo, reintento y repetición sin imprimir destinos ni mensajes', () => {
  const script = fileURLToPath(new URL('../scripts/simulate-notices.mjs',import.meta.url))
  const output = execFileSync(process.execPath,[script,'--demo'],{encoding:'utf8'})
  const [first,second,third] = output.trim().split(/\r?\n/).map(line=>JSON.parse(line))
  assert.equal(first.nextRunAt,60_000)
  assert.equal(first.counts.retry,2)
  assert.equal(second.counts.simulated,2)
  assert.equal(third.attempted,0)
  assert.equal(third.nextRunAt,null)
  assert.doesNotMatch(output,/@|AT-|cliente|reserva|reembolso/i)
})
