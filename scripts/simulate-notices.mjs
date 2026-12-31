// Node 24. --once ejecuta una pasada programable cada minuto con estado
// local. --demo adelanta el reloj en memoria y nunca escribe en disco.
import { mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { createNoticeBatch } from '../server/noticeDelivery.mjs'

const actorId = 'cliente-sintetico'
const sample = {userId:actorId, bookingId:'AT-1001', mailTo:'cliente@example.test'}
const state = {actorId, notices:[
  {...sample, id:'confirmacion', createdAt:'2026-12-28T12:00:00Z',
    subject:'Reserva confirmada · AT-1001', body:'Reserva ficticia confirmada.'},
  {...sample, id:'cancelacion', createdAt:'2026-12-28T12:01:00Z',
    subject:'Reserva cancelada · AT-1001', body:'Se simuló el reembolso completo.'},
]}

async function run(mode) {
  const demo = mode === '--demo'
  const dir = new URL('../data/', import.meta.url)
  if (!demo) mkdirSync(dir, {recursive:true})
  const db = new DatabaseSync(demo ? ':memory:' : new URL('notice-simulation.sqlite', dir), {timeout:2000})
  try {
    let clock = 0
    // El primer intento de cada aviso falla temporalmente. No hay cliente
    // de correo, acceso a la agenda del piloto ni credenciales de transporte.
    const transport = ({attempt}) => attempt === 1 ? 'temporary' : 'accepted'
    const batch = createNoticeBatch(db, transport, demo ? () => clock : Date.now)
    const first = await batch(state)
    console.log(JSON.stringify(first))
    if (demo) {
      clock = first.nextRunAt
      console.log(JSON.stringify(await batch(state)))
      console.log(JSON.stringify(await batch(state)))
    }
  } finally {
    db.close()
  }
}

if (process.argv.length !== 3 || !['--once','--demo'].includes(process.argv[2])) {
  console.error('Uso: node scripts/simulate-notices.mjs --once | --demo')
  process.exitCode = 2
} else {
  try { await run(process.argv[2]) }
  catch {
    console.error('No fue posible procesar el lote de avisos de prueba.')
    process.exitCode = 1
  }
}
