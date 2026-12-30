import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { attachCoverage, build } from '../scripts/coverage-client.mjs'
import { JSDOM, VirtualConsole } from 'jsdom'

const bundle = await build({
  stdin: {
    loader: 'tsx', resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `
      import { createRoot } from 'react-dom/client'
      import { flushSync } from 'react-dom'
      import Board from './features/board/Board'
      import { ServicesProvider } from './shared/services'
      import { createPilotServices } from './app/services'
      const services = createPilotServices()
      const root = createRoot(document.getElementById('root'))
      window.render = props => flushSync(() => root.render(<ServicesProvider value={services}><Board {...props} /></ServicesProvider>))
    `,
  },
  bundle: true, write: false, outdir: 'test', jsx: 'automatic', minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
})
const js = bundle.outputFiles.find(f => f.path.endsWith('.js')).text
const createdAt = '2026-12-29T09:00:00Z'
const post = {
  id: 'extra', title: 'Paseo de perros', description: 'Paseo de una hora por el barrio.',
  active: true, areaId: 'a1', providerName: 'Martín', createdAt,
  slots: ['2026-12-29T08:00', '2026-12-29T09:00', '2026-12-29T10:00', '2026-12-30T09:00'],
}
const offer = {
  id: 'offer1', postId: 'extra', amount: 15000, date: '2026-12-29', time: '10:00',
  status: 'pending', createdAt, bookingId: null,
}
function mount(t, role, offers = []) {
  const errors = [], calls = [], visits = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', err => errors.push(err))
  const { window } = new JSDOM('<main id="root"></main>', { runScripts: 'outside-only', virtualConsole })
  const { document } = window
  const dialog = window.HTMLDialogElement.prototype
  dialog.showModal ??= function () { this.open = true }
  dialog.close ??= function () { this.open = false }
  t.after(() => {
    window.close()
    assert.deepEqual(errors, [])
  })
  attachCoverage(window)
  window.eval(js)
  const state = {
    actorId: 'qa', today: '2026-12-29', now: '08:20', fee: 12,
    services: [{ id:'s1', active:true, name:'Diligencias' }],
    areas: [{ id:'a1', active:true, name:'Providencia' }, { id:'a2', active:true, name:'Ñuñoa' }],
    bookings: [{ clientId: 'qa', date: '2026-12-29', time:'09:00', status:'accepted' }],
    board: { basePrice: 10000, posts: [post], offers },
  }
  const props = {
    actor: { id: 'qa', role, verified: true, professional: { areaIds: ['a1'] } },
    state, busy: false, go: page => visits.push(page), viewBooking: id => visits.push(id),
    run: async action => {
      calls.push(JSON.parse(JSON.stringify(action)))
      return { state, id: action.type === 'boardBook' ? 'AT-122' : 'id' }
    },
  }
  const render = (changes = {}) => window.render(Object.assign(props, changes))
  render()
  const query = selector => document.querySelector(selector)
  const find = pattern => [...document.querySelectorAll('button')].find(b => pattern.test(b.textContent.trim()))
  async function click(pattern) {
    const button = find(pattern)
    assert.ok(button, 'Falta el botón ' + pattern + ' en ' + document.body.textContent.slice(-350))
    button.click()
    await pause(10)
  }
  async function fill(name, data) {
    const input = query('[name=' + name + ']')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, data)
    input.dispatchEvent(new window.Event('input', { bubbles:true }))
    await pause(10)
  }
  return { render, props, state, window, query, find, click, fill, calls, visits }
}

test('El prestador publica solo en sus comunas y sin datos de contacto', async t => {
  const { render, props, query, find, click, fill, calls } = mount(t, 'provider')
  const actor = props.actor
  render({ actor: { ...actor, verified: false } })
  assert.equal(find(/Publicar un servicio/), undefined)
  assert.ok(find(/Ver documentos/))
  render({ actor: { ...actor, professional: null } })
  assert.ok(find(/Completar perfil/))
  render({ actor })
  await click(/Publicar un servicio/)
  assert.equal(query('dialog select').options.length, 1)
  await fill('title', ' Paseo    al parque ')
  await fill('description', 'Escríbeme al +56 9 1111 2222')
  await click(/Publicar en el mural/)
  assert.match(query('[role=alert]').textContent, /teléfonos/)
  assert.deepEqual(calls, [])
  await fill('description', 'Paseo de una hora por el barrio.')
  await fill('title', 'DILIGENCIAS')
  await click(/Publicar en el mural/)
  assert.match(query('[role=alert]').textContent, /catálogo/)
  assert.deepEqual(calls, [])
  await fill('title', ' Paseo    al parque ')
  await click(/Publicar en el mural/)
  assert.deepEqual(calls, [{ type: 'boardPost', title:'Paseo al parque', description:post.description, areaId:'a1' }])
})

test('El cliente oferta en un horario libre, sin pagar ni duplicar una solicitud', async t => {
  const { state, render, find, click, fill, query, calls } = mount(t, 'client')
  await click(/Hacer una oferta/)
  assert.equal(find(/^08:00$/), undefined)
  assert.equal(find(/^09:00$/), undefined)
  await click(/^10:00$/)
  await fill('amount', '9.999')
  await click(/^Enviar oferta/)
  assert.deepEqual(calls, [])
  assert.match(query('[role=alert]').textContent, /10\.000/)
  await fill('amount', '15.000')
  await click(/^Enviar oferta/)
  assert.deepEqual(calls, [{ type:'boardOffer', postId:'extra', amount:15000, date:'2026-12-29', time:'10:00' }])
  state.board.offers = [offer]
  render()
  assert.equal(find(/Confirmar y pagar/), undefined)
  await click(/^Servicios$/)
  assert.equal(find(/Hacer una oferta/), undefined)
  await click(/Ver mi oferta/)
  await click(/^Retirar oferta$/)
  await click(/^Sí, retirar/)
  assert.deepEqual(calls[1], { type:'boardWithdraw', id:'offer1' })
})

test('Cada decisión requiere confirmación y envía solo la referencia y la respuesta', async t => {
  const { click, calls, query } = mount(t, 'provider', [offer])
  const checkBreakdown = scope => {
    const rows = [...query(scope + ' dl').children]
    assert.deepEqual(rows.map(row => row.textContent), [
      'Oferta del cliente$15.000', 'Comisión de uso de Sengo (12 %)−$1.800', 'Neto estimado a recibir$13.200',
    ])
  }
  checkBreakdown('article')
  for (const accept of [true, false]) {
    await click(accept ? /^Aceptar$/ : /^Rechazar$/)
    assert.equal(calls.length, accept ? 0 : 1)
    checkBreakdown('dialog')
    await click(accept ? /^Sí, aceptar/ : /^Sí, rechazar/)
    assert.deepEqual(calls.at(-1), { type:'boardDecide', id:'offer1', accept })
  }
})

test('El desglose conserva la comisión cobrada aunque cambie la tarifa vigente', async t => {
  const { render, state, query, click } = mount(t, 'provider', [{ ...offer, status:'booked', bookingId:'AT-122' }])
  state.bookings = [{ id:'AT-122', price:15000, commission:1500, status:'accepted' }]
  render()
  await click(/^Ofertas recibidas/)
  assert.match(query('article dl').textContent, /Sengo−\$1\.500Neto del servicio\$13\.500/)
  state.bookings[0].status = 'cancelled'
  render()
  assert.equal(query('article dl'), null)
  assert.match(query('article').textContent, /Reserva cancelada/)
})

test('La oferta aceptada conserva su precio y permite pagar solo si sigue disponible', async t => {
  const { render, state, query, click, calls, visits } = mount(t, 'client', [{ ...offer, status:'accepted' }])
  state.board.basePrice = 20000
  render()
  await click(/Confirmar y pagar/)
  assert.equal(query('.pd-hosted'), null)
  query('summary').click()
  query('input[value=pending]').click()
  await pause(10)
  await click(/^Simular pago de \$15\.000/)
  assert.deepEqual(calls, [])
  await click(/^Rechazar pago/)
  await click(/^Reintentar/)
  assert.deepEqual(calls, [])
  await click(/^Débito/)
  await click(/^Simular pago de/)
  assert.deepEqual(calls, [{ type:'boardBook', id:'offer1', amount:15000, card:'debit' }])
  assert.deepEqual(visits, ['AT-122'])
})

test('Una actualización de agenda impide pagar con un horario o valor desactualizado', async t => {
  const accepted = { ...offer, status:'accepted' }
  const { render, state, query, click, find, calls } = mount(t, 'client', [accepted])
  await click(/Confirmar y pagar/)
  state.board.offers = [{ ...accepted, amount: 20000 }]
  render()
  assert.equal(find(/^Simular pago/), undefined)
  assert.match(query('[role=alert]').textContent, /cambió/)
  state.board.offers = [accepted]
  state.board.posts = [{ ...post, slots:[] }]
  render()
  assert.equal(find(/^Simular pago/), undefined)
  assert.deepEqual(calls, [])
})

test('Administración modifica el mínimo y cierra avisos sin responder ni pagar por otros', async t => {
  const { click, fill, query, find, calls } = mount(t, 'admin', [offer])
  assert.equal(find(/Publicar un servicio/), undefined)
  await click(/Cambiar tarifa base/)
  await fill('amount', '12000')
  await click(/Guardar mínimo/)
  await click(/^Cerrar aviso$/)
  assert.match(query('dialog').textContent, /reservas ya confirmadas se mantienen/)
  await click(/^Sí, cerrar aviso/)
  assert.deepEqual(calls, [{ type:'boardPrice', price:12000 }, { type:'boardClose', id:'extra' }])
  await click(/^Ofertas$/)
  assert.equal(find(/Rechazar|Aceptar|Confirmar y pagar|Retirar oferta/), undefined)
})
