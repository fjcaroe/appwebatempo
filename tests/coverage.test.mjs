import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { attachCoverage, build } from '../scripts/coverage-client.mjs'
import { JSDOM, VirtualConsole } from 'jsdom'
import { coverageAt } from '../src/domain/bookings/coverage.ts'

const slot = { serviceId:'s', areaId:'a', date:'2026-12-27', time:'10:00' }
const request = { ...slot, id:'AT-101', status:'pending', clientId:'c', createdAt:'2026-12-25T14:00Z',
  providerId:null, replacement:true, eligibleCount:0 }
const provider = id => ({ userId:id, serviceIds:['s'], areaIds:['a'], start:'10:00', end:'13:00', days:[7,1] })
const state = {
  today:'2026-12-27', now:'09:15', services:[{id:'s', name:'Asistencia', active:true}],
  areas:[{id:'a', name:'Vitacura', active:true}], bookings:[request],
  users: ['p1','p2','p3'].map(id => ({id, name:'Prestador ' + id, role:'provider', verified:id !== 'p3'})),
  coverage: [provider('p1'), provider('p2'), provider('p3')],
}

test('La cobertura estima bloques posteriores sin duplicar ni mezclar personas, comunas o servicios', () => {
  const coverage = [...state.coverage, provider('p1')]
  coverage[1] = {...provider('p2'), start:'11:00', end:'12:00'}
  const result = coverageAt({...state, coverage}, slot)
  assert.equal(result.count, 1)
  assert.deepEqual(result.alternatives, [
    { date:'2026-12-27', time:'11:00', count:2 },
    { date:'2026-12-27', time:'12:00', count:1 },
    { date:'2026-12-28', time:'10:00', count:1 },
  ])
  for (const bad of [{areaIds:['b']},{serviceIds:['x']},{start:'10:30'},{end:'10:00'},{days:[]}]) {
    const r = coverageAt({...state, coverage:[{...provider('p1'),...bad}]}, slot)
    assert.equal(r.count, 0)
    assert.deepEqual(r.alternatives, [])
  }
})

test('Los reemplazos muestran solo el total del servidor para ese bloque y preservan la agenda del cliente', () => {
  const bookings = [
    request,
    { ...slot, id:'AT-102', status:'pending', time:'11:00', clientId:'c' },
    { ...slot, status:'accepted', providerId:'p1', time:'12:00' },
    { ...slot, status:'cancelled', providerId:'p2', clientId:'c', time:'12:00' },
    { ...slot, status:'completed', providerId:'p2', date:'2026-12-28' },
    { ...slot, status:'pending', providerId:null, clientId:'other', date:'2026-12-28' },
  ]
  const data = { ...state, bookings }
  const result = coverageAt(data, slot, request)
  assert.equal(result.original, true)
  assert.equal(result.count, 0)
  assert.equal(result.roster, undefined)
  assert.equal(coverageAt(data, slot, {...request, eligibleCount:undefined}).count, undefined)
  assert.deepEqual(result.alternatives, [
    { date:'2026-12-27', time:'12:00', count:1 },
    { date:'2026-12-28', time:'10:00', count:1 },
    { date:'2026-12-28', time:'11:00', count:2 },
  ])
  const other = coverageAt(data, { ...slot, time:'12:00' }, request)
  assert.equal(other.original, false)
  assert.equal(other.count, 1)
  assert.equal(other.roster, undefined)
  assert.equal(coverageAt(data, { ...slot, time:'11:00' }, request).clientBusy, true)
})

test('Se aplican catálogo, hora actual y límite inclusivo de 90 días de Santiago incluso al cambiar de año', () => {
  for (const patch of [{date:''},{date:'2026-12-26'},{time:'09:00'},{time:'10:15'},{date:'2027-02-30'},
    {date:'2027-03-28'},{time:'20:00'}]) assert.equal(coverageAt(state,{ ...slot, ...patch }).error,'date')
  assert.equal(coverageAt({...state, now:'10:00'},slot).error,'date')
  for (const patch of [{services:[]},{areas:[{id:'a',active:false}]}])
    assert.equal(coverageAt({...state,...patch},slot).error,'catalog')
  const last = coverageAt({...state,coverage:[{...provider('p1'),days:[6,7],end:'20:00'}]},
    {...slot, date:'2027-03-27',time:'18:00'})
  assert.deepEqual(last.alternatives, [{date:'2027-03-27',time:'19:00',count:1}])
})

test('Operación agrupa alertas sin duplicar, compara horarios sin reasignar y abre el historial por código', async t => {
  const bundle = await build({
    stdin: { loader:'tsx', resolveDir:fileURLToPath(new URL('../src/',import.meta.url)), contents:`
      import { createRoot } from 'react-dom/client'
      import Operations from './features/admin/Operations'
      import { ServicesProvider } from './shared/services'
      import { createPilotServices } from './app/services'
      const services = createPilotServices()
      createRoot(document.getElementById('root')).render(<ServicesProvider value={services}><Operations {...window.fixture}/></ServicesProvider>)` },
    bundle:true, write:false, outdir:'dist', jsx:'automatic', minify:true,
    define:{'process.env.NODE_ENV':'"production"'},
  })
  const errors = []
  const virtualConsole = new VirtualConsole().on('jsdomError', e => errors.push(e))
  const {window} = new JSDOM('<div id="root"></div>',{runScripts:'outside-only',virtualConsole})
  t.after(() => { window.close(); assert.deepEqual(errors,[]) })
  window.HTMLElement.prototype.scrollIntoView = () => {}
  const history = []
  const bookings = [request,
    { ...request, id:'AT-102', replacement:false, time:'08:00' },
    { ...request, id:'AT-103', replacement:false, eligibleCount:1, clientId:'other', time:'11:00' },
  ]
  window.fixture = { state:{...state,bookings}, viewActivity:ref => history.push(ref),
    run:() => assert.fail('La consulta debe ser de solo lectura') }
  attachCoverage(window)
  window.eval(bundle.outputFiles.find(f => f.path.endsWith('.js')).text)
  const all = selector => [...window.document.querySelectorAll(selector)]
  async function see(selector, pattern) {
    const end = Date.now() + 4000
    do {
      if (errors.length) throw errors[0]
      const el = all(selector).find(node => pattern.test(node.textContent))
      if (el) return el
      await pause(10)
    } while (Date.now() < end)
    assert.fail('Falta ' + selector + ' ' + pattern)
  }
  const attention = await see('.ops-attention', /2 requieren atención/)
  attention.click()
  await see('.ops-result h2', /2 reservas/)
  assert.equal(all('.ops-booking').length,2)
  const item = await see('.ops-booking', /AT-101/)
  item.click()
  ;(await see('button', /Consultar cobertura/)).click()
  await see('.ops-focus', /AT-101/)
  await see('.ops-count', /0prestadores disponibles/)
  assert.equal(all('.ops-roster').length,0)
  ;(await see('.ops-option', /11:00/)).click()
  await see('.ops-count', /Estimación general/)
  assert.equal(all('.ops-roster').length,0)
  assert.equal(request.time,'10:00')
  ;(await see('button', /Volver al bloque original/)).click()
  await see('.ops-count', /Para esta solicitud/)
  ;(await see('button', /Ver historial/)).click()
  assert.deepEqual(history,['AT-101'])
})
