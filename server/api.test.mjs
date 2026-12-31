import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { existsSync, unlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { createApp } from './index.mjs'
import { secure } from './http.mjs'
import { openStore } from './store.mjs'

const request = {
  type: 'book',
  actorId: 'c1',
  date: '2026-12-23',
  time: '10:00',
  serviceId: 's1',
  areaId: 'area1',
  price: 24990,
  card: 'credit',
}
const signup = {
  type: 'register',
  actorId: 'c1',
  role: 'provider',
  name: 'María Ejemplo',
  birth: '2008-12-22',
  phone: '9 0000 0015',
  email: 'maria@example.test',
}

function fixture(t, now = () => new Date('2026-12-22T18:30:00Z')) {
  const store = openStore(':memory:', now)
  t.after(() => store.close())
  return store
}

async function listen(t, now) {
  const store = fixture(t)
  const server = createApp(store, now).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = 'http://127.0.0.1:' + server.address().port
  const post = (action, extra = {}) =>
    fetch(origin + '/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, ...extra },
      body: JSON.stringify(action),
    })
  return { origin, post, store }
}

test('registra, valida cumpleaños exacto, exige verificación y evita correos duplicados', (t) => {
  const store = fixture(t)
  for (const bad of [
    { birth: '2008-12-23' },
    { birth: '2007-02-29' },
    { role: 'admin' },
    { email: 'x' },
    { email: 'cliente\u0000@example.test' },
    { name: 'Nombre\r\nficticio' },
    { phone: '9 0000\n0015' },
    { phone: '12' },
  ]) {
    assert.throws(() => store.act({ ...signup, ...bad }), { status: 400 })
  }
  const { state, id } = store.act(signup)
  assert.equal(state.users.at(-1).verified, false)
  assert.equal(state.users.at(-1).phone, '+56900000015')
  assert.throws(() => store.act({ ...signup, email: signup.email.toUpperCase() }), { status: 409 })
  const accept = { type: 'accept', id: state.bookings[0].id, actorId: id }
  const verify = { type: 'verify', userId: id, actorId: id }
  assert.throws(() => store.act(accept), { status: 403 })
  assert.throws(() => store.act(verify), { status: 403 })
  store.act({ ...verify, actorId: 'a1' })
  assert.equal(store.act(accept).state.bookings[0].providerId, id)
})

test('procesa en hora chilena, hasta 90 días, a precio fijo y sin solapar al cliente', (t) => {
  const store = fixture(t)
  const { today, now } = store.state()
  assert.equal(today, '2026-12-22')
  assert.equal(now, '15:30')
  for (const bad of [
    { date: today, time: '15:00' },
    { date: '2027-02-29' },
    { date: '2027-03-23' },
    { time: '07:00' },
    { time: '20:00' },
    { time: '10:30' },
    { card: 'cash' },
    { price: 1 },
    { serviceId: 'x' },
    { areaId: 'x' },
  ])
    assert.throws(() => store.act({ ...request, ...bad }))
  store.act({ ...request, date: '2027-03-22', time: '19:00' })
  store.act({ ...request, time: '08:00' })
  const { state } = store.act({ ...request, card: 'debit' })
  assert.equal(state.bookings[0].card, 'debit')
  assert.equal(state.bookings[0].price, 24990)
  assert.equal(state.bookings[0].commission, 2999)
  assert.throws(() => store.act({ ...request, areaId: 'area2' }), { status: 409 })
})

test('dos aceptaciones simultáneas por HTTP dejan una sola asignación y un solo correo', async (t) => {
  const { origin, post } = await listen(t)
  const { id } = await (await post(request)).json()
  const results = await Promise.all(['p1', 'p2'].map((actorId) => post({ type: 'accept', id, actorId })))
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  const state = await (await fetch(origin + '/api/state')).json()
  assert.equal(state.bookings[0].id, id)
  assert.equal(state.bookings[0].providerId, results[0].ok ? 'p1' : 'p2')
  assert.equal(state.notices.filter((n) => n.bookingId === id && n.userId === 'c1').length, 1)
  const duplicate = await (await post({ ...request, actorId: 'c2' })).json()
  const response = await post({
    type: 'accept',
    id: duplicate.id,
    actorId: state.bookings[0].providerId,
  })
  assert.equal(response.status, 409)
})

test('al retirarse el prestador se conserva el bloque hasta que el cliente cancele', (t) => {
  const store = fixture(t)
  for (const recipient of ['p1','p2']) {
    const { id } = store.act(request)
    store.act({ type: 'accept', id, actorId: 'p1' })
    assert.throws(() => store.act({ type: 'cancel', id, actorId: 'p2' }), { status: 403 })
    if (recipient === 'p2') {
      const { state } = store.act({ type:'cancel', id, actorId:'p1' })
      const booking = state.bookings[0]
      assert.equal(booking.status,'pending')
      assert.equal(booking.providerId,null)
      assert.equal(booking.replacement,true)
      assert.deepEqual(booking.withdrawnIds,['p1'])
      assert.ok(state.notices.some(n => n.bookingId === id && n.userId === 'c1' && n.subject.includes('reemplazo')))
      assert.throws(() => store.act(request), { status:409 })
      assert.throws(() => store.act({ type:'accept', id, actorId:'p1' }), {status:409})
      const replacement = store.act({ type:'accept', id, actorId:'p2' }).state.bookings[0]
      assert.equal(replacement.providerId,'p2')
      for (const key of ['id','time','date','price','commission']) assert.equal(replacement[key],booking[key])
    }
    const { state } = store.act({ type: 'cancel', id, actorId:'c1' })
    assert.equal(state.bookings[0].cancelledBy, 'c1')
    assert.equal(state.bookings[0].status, 'cancelled')
    assert.ok(
      state.notices.some(
        (n) => n.bookingId === id && n.userId === recipient && n.subject.includes('cancelada'),
      ),
    )
    assert.throws(() => store.act({ type: 'payout', ids: [id], actorId: 'a1' }), { status: 409 })
    assert.throws(() => store.act({ type: 'accept', id, actorId: 'p2' }), { status: 409 })
  }
  const { state } = store.act({ type: 'read', actorId: 'c1' })
  assert.ok(state.notices.every((n) => n.userId !== 'c1' || n.read))
  assert.ok(state.notices.some((n) => n.userId === 'p1' && !n.read))
})

test('permite evaluar una sola vez tras finalizar y liquida lotes de forma atómica', (t) => {
  const store = fixture(t)
  const { id } = store.act(request)
  const review = { id, type: 'rate', actorId: 'c1', rating: 5, comment: 'Muy atento.' }
  store.act({ type: 'accept', id, actorId: 'p1' })
  assert.throws(() => store.act(review), { status: 409 })
  assert.throws(() => store.act({ id, type: 'complete', actorId: 'p2' }), { status: 403 })
  const { state } = store.act({ id, type: 'complete', actorId: 'p1' })
  assert.equal(state.bookings[0].completedAt, '2026-12-22T18:30:00.000Z')
  assert.throws(() => store.act({ ...review, actorId: 'c2' }), { status: 403 })
  assert.throws(() => store.act({ ...review, rating: 6 }), { status: 400 })
  assert.throws(() => store.act({ ...review, comment: '<b>Texto</b>' }), { status: 400 })
  assert.equal(store.act(review).state.bookings[0].rating, 5)
  assert.throws(() => store.act(review), { status: 409 })
  const payout = { actorId: 'a1', type: 'payout', ids: [id] }
  assert.throws(() => store.act({ ...payout, ids: [id, 'invalid'] }), { status: 409 })
  assert.equal(store.state().bookings[0].paid, false)
  assert.equal(store.act(payout).state.bookings[0].paid, true)
  assert.throws(() => store.act(payout), { status: 409 })
})

test('cambios de tarifa y catálogos solo afectan a nuevas solicitudes', (t) => {
  const store = fixture(t)
  store.act(request)
  const area = { actorId: 'a1', type: 'area', name: 'La Reina', active: true }
  const service = {
    actorId: 'a1',
    type: 'service',
    id: 's1',
    name: 'Asistencia personal',
    active: true,
    price: 20000,
  }
  assert.throws(() => store.act({ ...area, actorId: 'c1' }), { status: 403 })
  assert.throws(() => store.act({ ...area, name: 'ÑUÑOA' }), { status: 409 })
  store.act({ actorId: 'a1', type: 'fee', fee: 20 })
  store.act(service)
  const areaId = store.act(area).state.areas.at(-1).id
  const next = { ...request, areaId, time: '11:00' }
  assert.throws(() => store.act(next), { status: 409 })
  const { state } = store.act({ ...next, price: 20000 })
  assert.deepEqual(
    state.bookings.slice(0, 2).map((b) => [b.price, b.commission]),
    [
      [20000, 4000],
      [24990, 2999],
    ],
  )
  store.act({ ...area, id: areaId, active: false })
  assert.throws(() => store.act({ ...next, time: '12:00', price: 20000 }), { status: 409 })
  assert.throws(() => store.act({ actorId: 'p1', type: 'reset' }), { status: 403 })
  assert.equal(store.act({ actorId: 'a1', type: 'reset' }).state.fee, 12)
})

test('la API rechaza otro origen, cuerpos grandes y formatos no admitidos', async (t) => {
  const { post, origin, store } = await listen(t)
  assert.equal((await post(request, { Origin: 'https://example.test' })).status, 403)
  assert.equal((await post(request, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await post(request, { 'Content-Encoding': 'gzip' })).status, 415)
  assert.equal((await post({ ...request, extra: 'a'.repeat(20000) })).status, 413)
  assert.equal((await post([])).status, 400)
  assert.equal((await fetch(origin + '/api/action')).status, 405)
  assert.equal((await fetch(origin + '/data/atempo.sqlite')).status, 404)
  assert.equal((await fetch(origin + '/server/index.mjs')).status, 404)
  assert.equal((await fetch(origin + '/Atempo.html')).status, 404)
  assert.equal(
    store.state().bookings.some((b) => b.clientId === 'c1' && b.status === 'pending'),
    false,
  )
})

test('la demo se limita a la interfaz local, con un único Host y el puerto de escucha', () => {
  function open(host, localPort = 4173, localAddress = '127.0.0.1', hostHeaders = [host], remoteAddress = '127.0.0.1') {
    const req = {
      method: 'GET', url: '/api/state', headers: { host }, headersDistinct: { host: hostHeaders },
      socket: { localAddress, localPort, remoteAddress },
    }
    return secure(req, { setHeader() {} })
  }
  assert.equal(open('localhost:4173').hostname, 'localhost')
  assert.equal(open('127.0.0.1:80', 80).port, '')
  assert.equal(open('localhost', 80).hostname, 'localhost')
  for (const host of ['localhost', 'localhost:4000', 'example.invalid:4173', undefined]) {
    assert.throws(() => open(host), { status: 403 })
  }
  assert.throws(() => open('localhost:4173', 4173, '192.0.2.2'), { status: 403 })
  assert.throws(() => open('localhost:4173', 4173, '127.0.0.1', ['localhost:4173'], '192.0.2.2'), { status: 403 })
  assert.throws(() => open('localhost:4173', 4173, '127.0.0.1', ['localhost:4173', 'localhost:4173']), { status: 403 })
})

test('la demo rechaza cabeceras de proxy, rutas excesivas y campos ajenos a la acción', async (t) => {
  const { origin, post, store } = await listen(t)
  const before = store.state()
  for (const header of ['Forwarded', 'X-Forwarded-For', 'X-Real-IP']) {
    assert.equal((await post(request, { [header]: '192.0.2.1' })).status, 403)
  }
  assert.equal((await fetch(origin + '/api/state?' + 'q'.repeat(2048))).status, 414)
  for (const action of [
    { ...request, commission: 1 },
    { ...signup, verified: true },
    { type: 'read', actorId: 'c1', userId: 'p1' },
    { type: 'fee', actorId: 'a1', fee: 0, extra: {} },
    { type: 'toString', actorId: 'a1' },
  ]) assert.equal((await post(action)).status, 400)
  assert.deepEqual(store.state(), before)
})

test('la cuota local separa perfiles y lecturas, limita el conjunto y se recupera sin repetir escrituras', async (t) => {
  let time = 0
  const { origin, post, store } = await listen(t, () => time)
  const read = { type: 'read', actorId: 'c1' }
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await post(read)
    assert.equal(response.status, 200)
    await response.arrayBuffer()
  }
  time = 15_100
  const denied = await post(request)
  assert.equal(denied.status, 429)
  assert.equal(denied.headers.get('retry-after'), '45')
  assert.equal((await post({ ...read, actorId: 'p1' })).status, 200)
  const before = store.state()
  // Cuenta también solicitudes que cambian de perfil o fallan la validación.
  for (let attempt = 0; attempt < 78; attempt++) {
    const response = await post({ ...read, actorId: 'otro-' + attempt })
    assert.equal(response.status, 403)
    await response.arrayBuffer()
  }
  const next = { ...request, actorId: 'c2' }
  assert.equal((await post(next)).status, 429)
  assert.deepEqual(await (await fetch(origin + '/api/state')).json(), before)
  time = 60_000
  assert.equal((await post(request)).status, 200)
  assert.equal(store.state().bookings.length, before.bookings.length + 1)
})

test('solo admite escrituras de origen exacto y aísla la API de otros sitios y puertos', async (t) => {
  const { origin, post, store } = await listen(t)
  const headers = { 'Content-Type': 'application/json' }
  const body = JSON.stringify(request)
  const missing = await fetch(origin + '/api/action', { method: 'POST', headers, body })
  assert.equal(missing.status, 403)
  for (const other of ['null', 'http://127.0.0.1', origin.replace('127.0.0.1', 'localhost')]) {
    assert.equal((await post(request, { Origin: other })).status, 403)
  }
  for (const site of ['cross-site', 'same-site']) {
    const headers = { 'Sec-Fetch-Site': site }
    assert.equal((await fetch(origin + '/api/state', { headers })).status, 403)
    assert.equal((await post(request, headers)).status, 403)
  }
  assert.equal(
    store.state().bookings.some((b) => b.clientId === 'c1' && b.status === 'pending'),
    false,
  )
  const ok = await post(request, { 'Sec-Fetch-Site': 'same-origin' })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('cache-control'), 'no-store')
  assert.equal(ok.headers.get('cross-origin-resource-policy'), 'same-origin')
  assert.equal(ok.headers.has('access-control-allow-origin'), false)
})

test(
  'la compilación local, sus recursos y el estado se sirven sin permisos para scripts o estilos incrustados',
  {
    skip:
      !existsSync(new URL('../dist/index.html', import.meta.url)) &&
      'Ejecutar npm run build para comprobar el sitio',
  },
  async (t) => {
    const { origin } = await listen(t)
    for (const [path, type] of Object.entries({
      '/': 'text/html',
      '/main.js': 'text/javascript',
      '/main.css': 'text/css',
      '/mark.svg': 'image/svg+xml',
      '/geist.woff2': 'font/woff2',
      '/api/state': 'application/json',
    })) {
      const res = await fetch(origin + path, {
        headers: { 'Sec-Fetch-Site': path === '/' ? 'none' : 'same-origin' },
      })
      assert.equal(res.status, 200, path)
      assert.equal(res.headers.get('content-type').split(';')[0], type)
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
      const policy = res.headers.get('content-security-policy')
      assert.match(policy, /default-src 'none'/)
      assert.match(policy, /script-src 'self'/)
      assert.match(policy, /style-src 'self'/)
      assert.doesNotMatch(policy, /unsafe-|https?:|\*/)
      assert.ok((await res.arrayBuffer()).byteLength > 0)
    }
  },
)

test('persiste al reiniciar y permite cancelar una solicitud vencida sin asignarla', (t) => {
  const file = fileURLToPath(new URL('./prueba-' + randomUUID() + '.sqlite', import.meta.url))
  const first = openStore(file, () => new Date('2026-12-23T01:00:00Z'))
  t.after(() => unlinkSync(file))
  let id
  try {
    assert.equal(first.state().today, '2026-12-22')
    id = first.act(request).id
  } finally {
    first.close()
  }
  const second = openStore(file, () => new Date('2026-12-23T13:01:00Z'))
  try {
    assert.equal(second.state().bookings[0].id, id)
    assert.throws(() => second.act({ actorId: 'p1', type: 'accept', id }), { status: 409 })
    const { state } = second.act({ actorId: 'c1', type: 'cancel', id })
    assert.equal(state.bookings[0].status, 'cancelled')
    assert.equal(state.bookings[0].providerId, null)
  } finally {
    second.close()
  }
})
