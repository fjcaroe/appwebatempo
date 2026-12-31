import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { JSDOM, VirtualConsole } from 'jsdom'
import { attachCoverage, build } from '../scripts/coverage-client.mjs'

const bundle = await build({
  stdin: {
    loader:'tsx', resolveDir:fileURLToPath(new URL('../src/',import.meta.url)),
    contents:`
      import { act } from 'react'
      import { createRoot } from 'react-dom/client'
      import Reserve from './features/bookings/Reserve'
      import { ServicesProvider } from './shared/services'
      import { createPilotServices } from './app/services'
      const services = createPilotServices()
      const root = createRoot(document.getElementById('root'))
      window.IS_REACT_ACT_ENVIRONMENT = true
      window.step = async fn => act(async () => { await fn() })
      let visit = 0
      window.render = props => window.step(() => root.render(
        <ServicesProvider value={services}><Reserve key={++visit} {...props} /></ServicesProvider>
      ))
    `,
  },
  bundle:true, write:false, outdir:'test', jsx:'automatic', minify:true,
  define:{ 'process.env.NODE_ENV':'"development"' },
})
const code = bundle.outputFiles.find(f=>f.path.endsWith('.js')).text

const ticket = {
  requestId:'955b1794-6b74-43f0-bc3d-523e341b6b52', date:'2027-01-07', time:'10:00',
  serviceId:'paseo', areaId:'centro', price:24990, orderId:'ORDTST'+'A'.repeat(26), proof:'b'.repeat(43),
}
const key = 'sengo.checkout.cuenta.cliente'
const approved = () => Response.json({paymentStatus:'approved',id:'AT-100',replayed:true})

async function mount(t, replies, refresh) {
  const errors = []
  const requests = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError',error=>errors.push(error))
  const {window} = new JSDOM('<meta name="sengo-checkout-pro" content="test"><div id="root"></div>', {
    url:'https://sengo.example.test/', runScripts:'outside-only', virtualConsole,
  })
  t.after(() => {
    window.close()
    assert.deepEqual(errors,[])
  })
  let now = Date.now()
  window.Date.now = () => now
  window.MessageChannel = class extends MessageChannel {
    constructor() {
      super()
      t.after(() => { this.port1.close(); this.port2.close() })
    }
  }
  window.AbortSignal = AbortSignal
  window.HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  window.HTMLDialogElement.prototype.close ??= function () { this.open = false }
  window.fetch = async (path,init) => {
    requests.push({path, method:init.method, profile:init.headers['X-Atempo-Profile'],
      role:init.headers['X-Atempo-Role'], body:JSON.parse(init.body)})
    return replies.shift()()
  }
  const storage = window.sessionStorage
  storage.setItem(key,JSON.stringify(ticket))
  attachCoverage(window)
  window.eval(code)
  const render = (accountId='cuenta') => window.render({
    actor:{id:'cliente',role:'client'}, busy:false, refresh,
    state:{
      accountId, actorId:'cliente', today:'2027-01-06', now:'11:00', bookings:[],
      services:[{id:'paseo',name:'Paseo',price:24990,active:true}],
      areas:[{id:'centro',name:'Centro',active:true}],
      availability:[{serviceId:'paseo',areaId:'centro',slots:['2027-01-07T10:00']}],
    },
  })
  await render()
  const query = selector => window.document.querySelector(selector)
  const check = () => window.step(() => query('.practice-strip .btn').click())
  return {requests, storage, query, check, render, step:window.step, advance:ms=>{ now += ms }}
}

for (const status of [409,429,503]) {
  test('Checkout Pro conserva la misma orden tras '+status+' y solo verifica el pago al reintentar',async t => {
    let refreshed = 0
    const error = status===409 ? 'El pago de prueba se aprobó, pero no pudimos asignar la hora. Revisa Mis reservas.' : 'Error interno'
    const ui = await mount(t,[
      () => Response.json({error},{status,headers:{'Retry-After':'3'}}),
      approved,
    ],async () => { refreshed++ })
    const {query,check,storage,requests} = ui
    assert.equal(query('.rc-next').disabled,true)
    await check()
    const message = query('.practice-strip [role=status]').textContent
    if (status===409) assert.equal(message,error)
    else {
      assert.match(message,/Espera 3 segundos.*misma orden.*sin volver a pagar/)
      assert.doesNotMatch(message,/Error interno/)
      await check()
      assert.equal(requests.length,1)
      ui.advance(3000)
    }
    assert.deepEqual(JSON.parse(storage.getItem(key)),ticket)
    assert.equal(query('.rc-next').disabled,true)
    assert.equal(refreshed,0)
    await ui.render('otra-cuenta')
    assert.equal(query('.practice-strip'),null)
    assert.equal(query('.rc-next').disabled,false)
    await ui.render()
    assert.equal(query('.rc-next').disabled,true)
    await check()
    const expected = {path:'/pilot/payment',method:'POST',profile:'cuenta',role:'client',body:ticket}
    assert.deepEqual(requests,[expected,expected])
    assert.equal(refreshed,1)
    assert.match(query('dialog').textContent,/Reserva AT-100/)
    assert.equal(storage.getItem(key),null)
    assert.equal(query('.practice-strip'),null)
  })
}

for (const waiting of ['pago','agenda']) {
  test('Salir de Reservar mientras se consulta '+waiting+' no elimina una orden posterior',async t => {
    const pending = Promise.withResolvers()
    let refreshed = 0
    const reply = waiting==='pago' ? () => pending.promise : approved
    const {query,storage,requests,render,step} = await mount(t,[reply],async () => {
      refreshed++
      if (waiting==='agenda') await pending.promise
    })
    const verify = query('.practice-strip .btn')
    const discard = query('.practice-strip .bk-link')
    await step(() => {
      verify.click()
      verify.click()
      discard.click()
    })
    assert.equal(requests.length,1)
    assert.equal(discard.disabled,true)
    assert.equal(verify.disabled,true)
    assert.deepEqual(JSON.parse(storage.getItem(key)),ticket)
    await render()
    await step(() => query('.practice-strip .bk-link').click())
    assert.equal(storage.getItem(key),null)
    const next = {...ticket,orderId:'ORDTST'+'B'.repeat(26),requestId:'2ad53dd5-78ec-43f4-a0f5-82b20e12c87c'}
    storage.setItem(key,JSON.stringify(next))
    await render()
    await step(() => pending.resolve(approved()))
    assert.deepEqual(JSON.parse(storage.getItem(key)),next)
    assert.equal(refreshed,waiting==='pago' ? 0 : 1)
    assert.equal(query('.rc-next').disabled,true)
  })
}

test('Una navegación durante la confirmación limpia solo la orden verificada',async t => {
  const refresh = Promise.withResolvers()
  const {check,render,storage,step,query} = await mount(t,[approved],() => refresh.promise)
  const otherKey = 'sengo.checkout.otra-cuenta.cliente'
  const otherTicket = {...ticket,orderId:'ORDTST'+'C'.repeat(26)}
  storage.setItem(otherKey,JSON.stringify(otherTicket))
  await check()
  assert.equal(query('.practice-strip .btn').disabled,true)
  await render('otra-cuenta')
  await step(() => refresh.resolve())
  assert.equal(storage.getItem(key),null)
  assert.deepEqual(JSON.parse(storage.getItem(otherKey)),otherTicket)
  assert.equal(query('.rc-next').disabled,true)
  await render()
  assert.equal(query('.practice-strip'),null)
})

test('Una respuesta perdida conserva la orden hasta que el pago pendiente se rechaza', async t => {
  const {check,query,storage,requests} = await mount(t,[
    () => { throw Error('Detalle privado') },
    () => Response.json({paymentStatus:'pending'}),
    () => Response.json({paymentStatus:'rejected'}),
  ],() => assert.fail('No hay una reserva aprobada'))
  await check()
  const status = () => query('.practice-strip [role=status]').textContent
  assert.match(status(),/misma orden sin volver a pagar/)
  assert.doesNotMatch(status(),/Detalle privado/)
  await check()
  assert.match(status(),/aún no confirma/)
  assert.deepEqual(JSON.parse(storage.getItem(key)),ticket)
  assert.equal(query('.rc-next').disabled,true)
  await check()
  assert.match(status(),/rechazado/)
  assert.equal(storage.getItem(key),null)
  assert.equal(query('.rc-next').disabled,false)
  assert.equal(query('dialog'),null)
  assert.deepEqual(requests.map(r=>r.body),[ticket,ticket,ticket])
})
