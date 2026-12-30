import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from '../scripts/coverage-client.mjs'
import { openStore } from '../server/store.mjs'

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `
      export { offlineState, offlineAction } from './infrastructure/demo/offline'
      export { demoProjection, canReassignDemo } from './domain/board/demoBoard'
    `,
  },
  write: false, bundle: true, format: 'esm',
})
const { offlineAction: act, offlineState: read, demoProjection, canReassignDemo } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

const user = (s, id) => s.users.find(u => u.id === id)
const board = (s, id) => demoProjection(s, user(s, id))
const post = { type: 'boardPost', areaId: 'area1', title: 'Paseo de perros', description: 'Paseo individual por el barrio.' }
const decide = id => ({ type: 'boardDecide', id, accept: true })
const pay = id => ({ type: 'boardBook', id, card: 'debit', amount: 15000 })

async function fixture(t) {
  const store = openStore(':memory:', () => new Date('2026-12-22T20:00:00Z'))
  const seed = store.state()
  store.close()
  const stored = new Map()
  globalThis.window = { __ATEMPO_SEED__: seed, localStorage: {
    getItem(key) { return stored.get(key) ?? null },
    setItem(key, value) { stored.set(key, value) },
  } }
  t.after(() => { delete globalThis.window })
  const { state: s } = await act('a1', { type: 'reset' })
  const p = board(s, 'p1').posts[0]
  const date = new Date(Date.parse(s.today) + 4 * 86400000).toISOString().slice(0, 10)
  const offer = { type: 'boardOffer', postId: p.id, date, time: '10:00', amount: 15000 }
  return { s, p, offer }
}

const storageKey = 'atempo.portable.v1'
const saved = () => JSON.parse(window.localStorage.getItem(storageKey))
const restore = s => window.localStorage.setItem(storageKey, JSON.stringify(s))

test('La demo nueva trae seis avisos activos y tres de ellos en Vitacura', async t => {
  const { s } = await fixture(t)
  const expected = [
    ['p1','area1','Paseo de perros'], ['p2','area2','Cuidado de plantas'],
    ['p1','area4','Ayuda con el celular'], ['p2','area4','Lectura en voz alta'],
    ['p1','area3','Organización de fotografías'], ['p2','area4','Compras en el barrio'],
  ]
  const entries = s.demoBoard.posts
  assert.deepEqual(entries.map(p => [p.providerId, p.areaId, p.title]), expected)
  assert.ok(entries.every(p => p.active && p.description.includes('una hora')))
  assert.deepEqual(entries.slice(0,2).map(p => p.id), ['post-1','post-2'])
  assert.equal(new Set(entries.map(p => p.id)).size, 6)
  assert.ok(board(s, 'c1').posts.every(p => p.slots.length > 0))
  for (const id of ['p1', 'p2']) assert.equal(board(s, id).posts.length, 3)
  assert.deepEqual((await read()).demoBoard, s.demoBoard)
  assert.deepEqual(saved().demoBoard, s.demoBoard)
})

test('Una ficha antigua sin fecha de nacimiento no publica ejemplos ni interrumpe la agenda', async t => {
  const { s } = await fixture(t)
  delete s.demoBoard
  delete user(s, 'p1').birth
  restore(s)
  const state = await read()
  assert.equal(board(state, 'p1').posts.length, 0)
  assert.equal(board(state, 'c1').posts.length, 3)
  assert.deepEqual(state.bookings, s.bookings)
})

test('La actualización de dos a seis avisos conserva ofertas, mínimo, usuarios y cierres posteriores', async t => {
  const { s, offer } = await fixture(t)
  const old = structuredClone(s)
  old.demoBoard = { basePrice:14300, posts:s.demoBoard.posts.slice(0,2), offers:[{
    id:'offer-1', clientId:'c1', postId:offer.postId, amount:offer.amount, date:offer.date, time:offer.time,
    status:'pending', bookingId:null, createdAt:'2026-12-28T11:00:00Z',
  }] }
  restore(old)
  const state = await read()
  assert.equal(board(state, 'c1').posts.length, 6)
  assert.equal(state.demoBoard.basePrice, old.demoBoard.basePrice)
  assert.deepEqual(state.demoBoard.posts.slice(0,2), old.demoBoard.posts)
  assert.deepEqual(state.demoBoard.offers, old.demoBoard.offers)
  assert.deepEqual(state.users, old.users)
  assert.deepEqual(saved().demoBoard, state.demoBoard)
  assert.deepEqual((await read()).demoBoard, state.demoBoard)
  await act('p1', decide('offer-1'))
  const { state: booked } = await act('c1', pay('offer-1'))
  assert.equal(booked.bookings[0].serviceId, 'mural-' + offer.postId)
  const extra = state.demoBoard.posts.find(p => p.title === 'Lectura en voz alta')
  await act('p2', { type:'boardClose', id:extra.id })
  const after = await read()
  assert.equal(after.demoBoard.posts.length, 6)
  assert.equal(board(after,'c1').posts.some(p => p.id === extra.id), false)
  assert.deepEqual((await read()).demoBoard, after.demoBoard)
})

test('Actualizar no reabre antiguos, no duplica avisos personales y respeta el cupo incluso después de cerrar', async t => {
  const { s } = await fixture(t)
  const first = { ...s.demoBoard.posts[0], active:false }
  const second = s.demoBoard.posts[1]
  const personal = { ...first, id:'post-3', active:true, title:'AYUDA CON EL CELULAR',
    areaId:'area4', description:'Mi propio aviso para practicar llamadas.' }
  const full = [4,5,6,7].map(n => ({ ...second, id:'post-' + n, title:'Mi aviso ' + n }))
  const posts = [first, second, personal, ...full]
  s.demoBoard = { basePrice:12000, posts, offers:[] }
  restore(s)
  const { demoBoard } = await read()
  assert.deepEqual(demoBoard.posts.slice(0,posts.length), posts)
  assert.equal(demoBoard.posts.length, posts.length + 1)
  assert.equal(demoBoard.posts.at(-1).title, 'Organización de fotografías')
  assert.equal(new Set(demoBoard.posts.map(p => p.id)).size, demoBoard.posts.length)
  await act('p2', { type:'boardClose', id:full[0].id })
  assert.equal(board(await read(), 'p2').posts.filter(p => p.active).length, 4)
  const { state } = await act('p2', { ...post, title:'Otro servicio' })
  assert.equal(board(state, 'p2').posts.filter(p => p.active).length, 5)
  assert.equal(board(state, 'c1').posts.some(p => p.id === first.id), false)
})

test('Cada perfil ve sus avisos y ofertas sin recibir identificadores privados', async t => {
  const { s, p, offer } = await fixture(t)
  assert.equal(board(s, 'c1').basePrice, 10000)
  assert.equal(p.title, 'Paseo de perros')
  assert.equal(p.areaId, 'area1')
  assert.deepEqual(p.slots, [])
  assert.equal(board(s, 'c1').posts.length, 6)
  const first = board(s, 'c1').posts.find(v => v.id === p.id)
  assert.equal(first.slots.length, 60)
  assert.ok(first.slots.includes(offer.date + 'T' + offer.time))
  assert.equal('providerId' in first, false)
  const { state } = await act('c1', offer)
  for (const id of ['c1', 'p1', 'a1']) {
    const entries = board(state, id).offers
    assert.equal(entries.length, 1)
    assert.equal('clientId' in entries[0], false)
  }
  for (const id of ['p2', 'p3', 'c2']) assert.deepEqual(board(state, id).offers, [])
  assert.equal(board(state, 'p2').posts.some(v => v.id === p.id), false)
})

test('Publicar exige verificación, título adicional, una comuna activa y texto sin datos de contacto', async t => {
  await fixture(t)
  for (const id of ['p3', 'c1', 'a1']) await assert.rejects(act(id, post))
  for (const patch of [{ title: 'GESTIÓN DE TRÁMITES' }, { title: '2026' }, { areaId: 'no' },
    { description: 'Llama al 9 1234 5678' }, { title: 'Correo juan@example.test' }, { description: 'Visita sitio.cl' }])
    await assert.rejects(act('p2', { ...post, ...patch }))
  await assert.rejects(act('p1', post), /Ya tienes este aviso/)
  await act('p2', { ...post, title: '  Paseo     de perros ' })
  await assert.rejects(act('p2', post), /Ya tienes este aviso/)
  await act('p2', { ...post, title: 'Riego a domicilio' })
  await assert.rejects(act('p2', { ...post, title: 'Otro aviso' }), /cinco/)
  assert.equal(board(await read(), 'p2').posts.length, 5)
})

test('La aceptación no reserva. El pago usa la comisión vigente, fija plazos y no se duplica', async t => {
  const { s, p, offer } = await fixture(t)
  for (const amount of [9999, 10000.5, 10000000]) await assert.rejects(act('c1', { ...offer, amount }))
  const { id } = await act('c1', offer)
  await assert.rejects(act('c1', offer), /en curso/)
  await assert.rejects(act('c1', pay(id)), /aceptada/)
  await assert.rejects(act('p2', decide(id)), /permiso/)
  await act('p1', decide(id))
  await assert.rejects(act('p1', decide(id)), /respondida/)
  await assert.rejects(act('p1', { type: 'boardPrice', price: 25000 }), /permiso/)
  await act('a1', { type: 'boardPrice', price: 25000 })
  await act('a1', { type: 'fee', fee: 15 })
  await assert.rejects(act('c2', pay(id)), /permiso/)
  await assert.rejects(act('c1', { ...pay(id), amount: 25000 }), /monto/)
  assert.equal((await read()).bookings.length, s.bookings.length)
  const { state, id: bookingId } = await act('c1', pay(id))
  const b = state.bookings[0]
  assert.equal(b.id, bookingId)
  assert.equal(b.providerId, 'p1')
  assert.equal(b.status, 'accepted')
  assert.equal(b.price, offer.amount)
  assert.equal(b.commission, 2250)
  assert.equal(b.clientUntil, offer.date + 'T08:00')
  assert.equal(b.providerUntil, offer.date + 'T06:00')
  assert.equal(state.services.find(v => v.id === b.serviceId).active, false)
  assert.deepEqual(state.notices.filter(n => n.bookingId === bookingId).map(n => n.userId).sort(), ['c1','p1'])
  assert.equal(board(state, 'c1').offers[0].bookingId, bookingId)
  await assert.rejects(act('a1', { type: 'service', id:b.serviceId, name:'Cambio', price:20000, active:true }), /mural/)
  await act('p1', { type: 'boardClose', id: p.id })
  const repeated = await act('c1', pay(id))
  assert.equal(repeated.id, bookingId)
  assert.equal(repeated.state.bookings.length, s.bookings.length + 1)
  assert.equal(repeated.state.notices.length, s.notices.length + 2)
  await assert.rejects(act('c1', { ...pay(id), card: 'credit' }), /ya tiene una reserva/)
})

test('Solo otro prestador con aviso activo equivalente puede sustituir a quien se retiró', async t => {
  const { offer } = await fixture(t)
  const { id } = await act('c1', offer)
  await act('p1', decide(id))
  const { id: bookingId } = await act('c1', pay(id))
  const { state: pending } = await act('p1', { type:'cancel', id:bookingId })
  const b = pending.bookings[0]
  const take = { type:'accept', id:bookingId }
  assert.equal(b.status, 'pending')
  for (const id of ['p1','p2','p3']) {
    assert.equal(canReassignDemo(pending, b, user(pending, id)), false)
    await assert.rejects(act(id, take))
  }
  await act('p2', { ...post, areaId:'area2' })
  await assert.rejects(act('p2', take))
  const { state: candidate } = await act('p2', { ...post, title: 'PASEO DE PERROS' })
  assert.equal(canReassignDemo(candidate, b, user(candidate,'p2')), true)
  const { state } = await act('p2', take)
  assert.equal(state.bookings[0].providerId, 'p2')
  assert.equal(state.bookings[0].price, b.price)
})

test('Se revisa la disponibilidad al reservar y se retiran solo las ofertas sin pago al cerrar', async t => {
  const { s, p, offer } = await fixture(t)
  for (const patch of [{ date:'2026-02-31' }, { time:'07:00' }, { time:'12:30' }, { date:s.today, time:'00:00' }])
    await assert.rejects(act('c1', { ...offer, ...patch }))
  const { id } = await act('c1', offer)
  const { id: second } = await act('c2', offer)
  const { id: third } = await act('c3', offer)
  await act('p1', decide(id))
  await act('p1', decide(second))
  await act('c1', pay(id))
  await assert.rejects(act('c2', pay(second)), /hora/)
  await assert.rejects(act('p1', decide(third)), /hora/)
  await assert.rejects(act('p2', { type:'boardClose', id:p.id }))
  const { state } = await act('a1', { type:'boardClose', id:p.id })
  assert.equal(board(state,'c1').offers[0].status, 'booked')
  for (const client of ['c2','c3']) assert.equal(board(state, client).offers[0].status, 'withdrawn')
  assert.equal(board(state, 'c4').posts.some(v => v.id === p.id), false)
})

test('El mínimo de anticipación, los cambios de horario y el rechazo no dejan bloqueos permanentes', async t => {
  const { offer } = await fixture(t)
  const { id } = await act('c1', offer)
  await act('p1', { ...decide(id), accept:false })
  const { id: next } = await act('c1', offer)
  await act('p1', decide(next))
  await act('a1', { type:'bookingRules', lead:10080, client:120, provider:240 })
  await assert.rejects(act('c1', pay(next)), /hora/)
  await assert.rejects(act('c2', offer), /hora/)
  const date = new Date(Date.parse(offer.date) + 15 * 86400000).toISOString().slice(0,10)
  const { id: later, state } = await act('c1', { ...offer, date })
  assert.equal(board(state,'c1').offers.find(o => o.id === next).status, 'withdrawn')
  assert.ok(board(state, 'c1').posts.find(p => p.id === offer.postId).slots.includes(date + 'T10:00'))
  await assert.rejects(act('c2', { type:'boardWithdraw', id:later }))
  await act('c1', { type:'boardWithdraw', id:later })
  await assert.rejects(act('p1', decide(later)), /respondida/)
})
