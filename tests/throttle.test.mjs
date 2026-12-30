import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { attachCoverage, build } from '../scripts/coverage-client.mjs'
import { JSDOM, VirtualConsole } from 'jsdom'
import { retryDelay } from '../src/infrastructure/http/throttle.ts'

const start = Date.parse('2026-12-28T16:00:00Z')
test('Retry-After admite segundos y fecha HTTP aun si el reloj del dispositivo está adelantado', () => {
  const headers = new Headers({ 'Retry-After':'55' })
  assert.equal(retryDelay(headers,start),55_000)
  headers.set('Retry-After',new Date(start+40_000).toUTCString())
  assert.equal(retryDelay(headers,start),40_000)
  headers.set('Date',new Date(start).toUTCString())
  assert.equal(retryDelay(headers,start+120_000),40_000)
  for (const bad of ['-1','2.5','1e8','', 'no disponible']) {
    headers.set('Retry-After',bad)
    assert.equal(retryDelay(headers,start),undefined)
  }
})

const bundle = await build({
  entryPoints:[fileURLToPath(new URL('../src/app/pilot.tsx',import.meta.url))],
  bundle:true, write:false, jsx:'automatic', minify:true, outdir:'test', external:['/geist.woff2'],
  define:{ 'process.env.NODE_ENV':'"production"', PORTABLE:'false', PILOT:'true' },
})
const code = bundle.outputFiles.find(file=>file.path.endsWith('.js')).text
const actor = { id:'c1', role:'client', name:'Prueba QA', verified:true }
const state = {
  actorId:actor.id, users:[actor], bookings:[], services:[], areas:[], today:'2026-12-28', now:'13:00',
  notices:[{id:'n1',userId:actor.id,subject:'Aviso interno',body:'Prueba',createdAt:new Date(start).toISOString(),read:false}],
}
const overload = (status, wait) => new Response('Servicio ocupado', {
  status, headers: wait ? { 'Retry-After':String(wait) } : {},
})

function mount(t, handle) {
  const errors = []
  const calls = []
  const timers = new Map()
  let clock = start
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError',error=>errors.push(error))
  const { window } = new JSDOM('<div id="root"></div>', {
    url:'https://qa.example.test/#reservas', runScripts:'outside-only', virtualConsole, pretendToBeVisual:true,
  })
  t.after(() => {
    window.close()
    assert.deepEqual(errors,[])
  })
  window.Date.now = () => clock
  window.setInterval = (fn,delay) => { timers.set(delay,fn); return delay }
  window.clearInterval = delay => timers.delete(delay)
  window.scrollTo = () => {}
  window.matchMedia = () => ({matches:false})
  window.HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  window.HTMLDialogElement.prototype.close ??= function () { this.open = false }
  window.AbortSignal.timeout ??= () => new window.AbortController().signal
  window.fetch = async path => {
    calls.push(path)
    return handle(path,calls.length)
  }
  attachCoverage(window)
  window.eval(code)
  const query = selector => window.document.querySelector(selector)
  const until = async predicate => {
    const end = Date.now()+4000
    while (Date.now()<end) {
      if (errors.length) throw errors[0]
      if (predicate()) return
      await pause(10)
    }
    assert.fail(window.document.body.textContent.slice(0,550))
  }
  return {
    query, until, calls, timers,
    advance:ms=>{ clock+=ms },
    focus:()=>window.dispatchEvent(new window.Event('focus')),
  }
}

test('La pausa al entrar sin sesión deja acceder después sin informar una sesión vencida', async t => {
  const {calls,query,until,timers,advance} = mount(t, (_,n) =>
    n===1 ? overload(429,10) : Response.json({}, {status:401}))
  await until(()=>query('.loading button:disabled') && timers.has(1000))
  advance(10_000)
  timers.get(1000)()
  await until(()=>query('.loading button:enabled'))
  query('.loading button').click()
  await until(()=>query('form [name=email]'))
  assert.doesNotMatch(query('#root').textContent,/Tu sesión terminó/)
  assert.deepEqual(calls,['/pilot/state','/pilot/state'])
})

test('Si falla la carga tras ingresar, el reintento lee solo la agenda y no repite credenciales', async t => {
  const {calls,query,until,timers,advance} = mount(t, (path,n) => {
    if (n===1) return Response.json({}, {status:401})
    if (n===2) return Response.json({ok:true})
    if (n===3) return overload(503,20)
    return Response.json(state)
  })
  await until(()=>query('form [name=email]'))
  query('form [name=email]').value='cliente_qa'
  query('form [name=password]').value='ClaveFicticiaQA'
  query('form button[type=submit]').click()
  await until(()=>query('.loading button') && timers.has(1000))
  assert.match(query('.loading').textContent,/Reintentar en 20 s/)
  query('.loading button').click()
  advance(20_000)
  timers.get(1000)()
  await until(()=>query('.loading button:enabled'))
  assert.equal(calls.length,3)
  query('.loading button').click()
  await until(()=>query('main'))
  assert.deepEqual(calls,['/pilot/state','/pilot/login','/pilot/state','/pilot/state'])
})

test('Una ráfaga de foco hace una consulta. Un 429 pausa el sondeo y mantiene visibles las reservas', async t => {
  const {calls,query,until,timers,advance,focus} = mount(t, (_,n)=>n===2 ? overload(429,45) : Response.json(state))
  await until(()=>timers.has(15000))
  for (let i=0;i<8;i++) {
    focus()
    query('header [title="Actualizar agenda"]').click()
    timers.get(15000)()
  }
  await until(()=>query('main [role=status]'))
  assert.match(query('h1').textContent,/Mis reservas/)
  assert.match(query('main [role=status]').textContent,/agenda puede estar desactualizada/)
  for (const ms of [15000,15000,14999]) {
    advance(ms)
    timers.get(15000)()
    focus()
    query('header [title="Actualizar agenda"]').click()
    await pause(5)
  }
  assert.equal(calls.length,2)
  advance(1)
  timers.get(15000)()
  await until(()=>!query('main [role=status]'))
  for (let i=0;i<6;i++) focus()
  assert.deepEqual(calls,['/pilot/state','/pilot/state','/pilot/state'])
})

test('El sondeo en pausa permite actuar y salir. Un 503 sin cabecera no reenvía escrituras', async t => {
  const {calls,query,until,timers,advance,focus} = mount(t, (path,n) => {
    if (n===2) return overload(503,60)
    if (path==='/pilot/action') return overload(503)
    return Response.json(state)
  })
  await until(()=>timers.has(15000))
  focus()
  await until(()=>query('main [role=status]'))
  query('.bell').click()
  await until(()=>query('.toast'))
  assert.match(query('.toast').textContent,/Revisa el estado antes de repetir/)
  query('dialog button[aria-label="Cerrar"]').click()
  await until(()=>!query('dialog'))
  query('.bell').click()
  await until(()=>query('dialog'))
  query('dialog button[aria-label="Cerrar"]').click()
  await until(()=>!query('dialog'))
  advance(35_000)
  timers.get(15000)()
  assert.deepEqual(calls,['/pilot/state','/pilot/state','/pilot/action'])
  query('footer button').click()
  await until(()=>query('form [name=email]'))
  assert.equal(calls.at(-1),'/pilot/logout')
})
