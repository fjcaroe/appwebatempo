import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { attachCoverage, build } from '../scripts/coverage-client.mjs'
import { JSDOM, VirtualConsole } from 'jsdom'
import { project, projectLaunch } from '../src/domain/finance/projection.ts'

const scenario = { price: 24990, fee: 12, volume: 100, variable: 500, fixed: 100000 }

test('El lanzamiento recupera el presupuesto con el resultado de las comisiones tras costos', () => {
  const plan = {...scenario, month:'2027-07', hours:100, hourlyRate:20000, setup:50000, preparation:5000}
  const run = patch => projectLaunch({...plan,...patch}, '2026-12-29')
  const report = run()
  assert.equal(report.development, 2_000_000)
  assert.equal(report.investment, 2_050_000)
  assert.equal(report.months, 6)
  assert.equal(report.prelaunch, 30_000)
  assert.equal(report.budget, 2_080_000)
  assert.equal(report.result, 149_900)
  assert.equal(report.recovery, 14)
  assert.equal(run({month:'2028-06'}).months, 17)
  assert.equal(run({volume:0}).recovery, null)
  assert.equal(run({hours:0,setup:0,preparation:0}).recovery, 0)
  for (const bad of [{hours:-1},{hourlyRate:3.2},{setup:NaN},{month:'2028-07'},{preparation:'1'},{fee:101}]) {
    assert.equal(run(bad), null)
  }
})

test('La proyección redondea cada comisión en CLP y calcula el mínimo de servicios completos', () => {
  const values = project(scenario)
  assert.deepEqual(values, {
    commission: 2999, provider: 21991, contribution: 2499, commissionTotal: 299900,
    providerTotal: 2199100, variableTotal: 50000, result: 149900, breakEven: 41,
  })
  assert.equal(values.commissionTotal + values.providerTotal, scenario.price * scenario.volume)
  assert.equal(project({ ...scenario, volume: 40 }).result, -40)
  assert.equal(project({ ...scenario, volume: 41 }).result, 2459)
  assert.equal(project({ ...scenario, fixed: 99960 }).breakEven, 40)
  assert.equal(project({ ...scenario, volume: 0 }).result, -100000)
})

test('El simulador distingue costos fijos nulos y contribuciones negativas o iguales a cero', () => {
  assert.equal(project({ ...scenario, fixed: 0 }).breakEven, 0)
  assert.equal(project({ ...scenario, variable: 2999 }).breakEven, null)
  assert.equal(project({ ...scenario, variable: 3000 }).breakEven, null)
  assert.equal(project({ ...scenario, fee: 0, fixed: 0, volume: 0 }).result, 0)
  assert.equal(project({ ...scenario, fee: 100 }).provider, 0)
  assert.equal(project({ ...scenario, price: 105, fee: 10 }).commission, 11)
})

test('Solo se admiten montos y cantidades enteras dentro de los límites de la simulación', () => {
  for (const patch of [
    {price:0}, {price:10_000_000}, {volume:-1}, {volume:1_000_000}, {fee:12.2}, {fee:101},
    {fee:-1}, {variable:Infinity}, {fixed:NaN}, {variable:-1}, {fixed:1_000_000_000},
  ]) assert.equal(project({ ...scenario, ...patch }), null)
  const values = project({price:9_999_999, fee:100, volume:999_999, variable:9_999_999, fixed:999_999_999})
  assert.equal(values.result, -999_999_999)
  assert.ok(Number.isSafeInteger(values.commissionTotal))
})

const { outputFiles } = await build({
    stdin: {
      loader: 'tsx', resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
      contents: `
        import { createRoot } from 'react-dom/client'
        import Admin from './features/admin/Admin'
      import { ServicesProvider } from './shared/services'
      import { createPilotServices } from './app/services'
      const services = createPilotServices()
        createRoot(document.getElementById('root')).render(<ServicesProvider value={services}><Admin
        page={window.state.page ?? "resumen"} state={window.state}
        actor={{ id: window.state.actorId ?? 'demo-admin', role: 'admin' }}
          run={async action => { window.submitted = action; return { state:window.state } }}
        /></ServicesProvider>)
      `,
    },
    bundle: true, write: false, outdir: 'dist', jsx: 'automatic', minify: true,
    define: { 'process.env.NODE_ENV': '"production"', PILOT: 'true', PORTABLE: 'false' },
})
function mount(t, data = {}) {
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', e => errors.push(e))
  const { window } = new JSDOM('<div id="root"></div>', { runScripts:'outside-only', virtualConsole, url:'https://example.test/' })
  const { document, HTMLInputElement, Event } = window
  window.HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  window.HTMLDialogElement.prototype.close ??= function () { this.open = false }
  t.after(() => { window.close(); assert.deepEqual(errors, []) })
  window.state = {
    fee:12, today:'2026-12-28', users:[], bookings:[], areas:[], services:[
      {id:'mural-123', active:true, name:'Mural especial', price:10000},
      {id:'old', active:false, name:'Inactivo', price:8000},
      {id:'a', active:true, name:'Servicio A', price:24990},
      {id:'b', active:true, name:'Servicio B', price:30000},
    ],
    ...data,
  }
  const original = structuredClone(window.state)
  const find = selector => document.querySelector(selector)
  async function waitFor(selector, pattern) {
    const deadline = Date.now() + 3500
    do {
      if (errors.length) throw errors[0]
      const match = Array.from(document.querySelectorAll(selector))
        .find(node => !pattern || pattern.test(node.textContent))
      if (match) return match
      await pause(10)
    } while (Date.now() < deadline)
    assert.fail('Falta ' + selector + ' ' + pattern + ' en ' + document.body.textContent.slice(-380))
  }
  const setField = (key, value) => {
    const input = find('dialog input[id$="' + key + '"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles:true }))
  }
  attachCoverage(window)
  window.eval(outputFiles.find(f => f.path.endsWith('.js')).text)
  return { window, original, find, setField, waitFor }
}

test('Lanzamiento permite guardar solo los números y el mes de una cuenta administradora', async t => {
  const { window, original, find, setField, waitFor } = mount(t, { page:'configuracion', actorId:'profile',
    accountId:'one', users:[{id:'profile',role:'admin',name:'Privado'}] })
  const open = await waitFor('button', /^Simular lanzamiento$/)
  open.click()
  await waitFor('output', /4\.450\.000/)
  assert.match(find('dialog').textContent, /Ejemplo ficticio.*cotización de Steps/)
  assert.equal(find('dialog select').options.length, 12)
  const month = find('dialog select')
  month.value = '2028-01'
  month.dispatchEvent(new window.Event('change',{bubbles:true}))
  await waitFor('output', /4\.600\.000/)
  assert.match(find('.econ-target').textContent, /8 meses/)
  setField('hours','-12')
  await waitFor('dialog input[aria-invalid="true"]')
  assert.equal(find('dialog .btn.primary').disabled,true)
  setField('hours','120')
  await waitFor('output', /3\.400\.000/)
  assert.equal(window.localStorage.length,0)
  find('dialog .btn.primary').click()
  await waitFor('dialog [role="status"]',/guardado/)
  const saved = JSON.parse(window.localStorage.getItem('sengo.launch.v1.one'))
  assert.equal(saved.hours,120)
  assert.equal(saved.month,'2028-01')
  assert.equal(Object.entries(saved).every(([key,v]) => key === 'month' || Number.isInteger(v)),true)
  assert.equal(window.submitted,undefined)
  assert.deepEqual(window.state,original)
  find('dialog button[aria-label="Cerrar"]').click()
  await pause(20)
  open.click()
  await waitFor('output', /3\.400\.000/)
  find('dialog button[aria-label="Cerrar"]').click()
  await pause(20)
  window.state.accountId = 'two'
  open.click()
  await waitFor('output', /4\.450\.000/)
})

test('Desde Resumen, la demo de lanzamiento no lee ni guarda planes de cuentas', async t => {
  const { window, find, waitFor } = mount(t)
  ;(await waitFor('button', /^Simular lanzamiento$/)).click()
  await waitFor('dialog', /se descartan al cerrar/)
  assert.equal(find('dialog .btn.primary'),null)
  assert.equal(window.localStorage.length,0)
})

test('Administración prueba precios y costos sin modificar el catálogo ni conservar las ediciones', async t => {
  const { window, original, find, setField, waitFor } = mount(t)
  const trigger = await waitFor('button', /^Simular comisión$/)
  trigger.click()
  await waitFor('output', /2\.999/)
  assert.match(find('dialog').textContent, /antes de costos/)
  assert.match(find('.econ-split').textContent,
    /Bruto mensual.*24\.990.*Ingreso mensual de Sengo por comisión.*2\.999.*Líquido mensual.*21\.991/)
  assert.equal(find('dialog input[id$="fixed"]').value, '')
  assert.equal(find('dialog input[id$="variable"]').value, '')
  const catalog = find('dialog select')
  assert.equal(catalog.options.length, 2)
  setField('volume', '100')
  setField('variable', '500')
  setField('fixed', '100.000')
  await waitFor('output', /149\.900/)
  await waitFor('dialog', /41 servicios al mes/)
  catalog.value = 'b'
  catalog.dispatchEvent(new window.Event('change', { bubbles:true }))
  await waitFor('output', /210\.000/)
  setField('fee', '101')
  await waitFor('input[aria-invalid="true"]')
  await waitFor('output', /^—$/)
  assert.equal(find('dialog progress'), null)
  setField('fee', '15')
  await waitFor('output', /300\.000/)
  await waitFor('dialog', /90\.000 más que con el precio de catálogo/)
  setField('price', '1e6')
  await waitFor('output', /^—$/)
  ;(await waitFor('dialog button', /Restablecer valores/)).click()
  await waitFor('output', /2\.999/)
  assert.equal(catalog.value, 'a')
  setField('fixed', '0')
  setField('variable', '0')
  setField('fee', '0')
  await waitFor('dialog', /cualquier volumen/)
  find('dialog button[aria-label="Cerrar"]').click()
  await pause(10)
  assert.equal(find('dialog'), null)
  trigger.click()
  await waitFor('output', /2\.999/)
  assert.deepEqual(window.state, original)
})

test('Configuración permite editar el catálogo y excluye servicios creados desde el mural', async t => {
  const { find, waitFor } = mount(t, { page:'configuracion' })
  await waitFor('button[aria-label="Editar Servicio A"]')
  assert.equal(find('button[aria-label="Editar Mural especial"]'), null)
  assert.equal(find('button[aria-label="Disponibilidad de Mural especial"]'), null)
})

test('Al editar el día y hora se anticipa la próxima semana y se envían solo valores enteros', async t => {
  const { window, find, waitFor } = mount(t, {
    page:'configuracion', actorId:'admin', now:'09:00', weekly:{day:4, hour:9},
  })
  ;(await waitFor('button', /^Editar horario$/)).click()
  await waitFor('dialog', /31 dic 2026, 09:00 h.*27 dic 2026/)
  assert.equal(find('dialog button.primary').disabled, true)
  const [day, hour] = window.document.querySelectorAll('dialog select')
  assert.equal(day.options.length, 7)
  assert.equal(hour.options.length, 24)
  day.value = '1'
  day.dispatchEvent(new window.Event('change', {bubbles:true}))
  await waitFor('dialog', /4 ene 2027, 09:00 h.*3 ene 2027/)
  hour.value = '23'
  hour.dispatchEvent(new window.Event('change', {bubbles:true}))
  await waitFor('dialog', /28 dic 2026, 23:00 h.*27 dic 2026/)
  find('dialog button.primary').click()
  await pause(30)
  assert.deepEqual({...window.submitted}, {type:'weeklySettings', day:1, hour:23})
  assert.equal(find('dialog'), null)
})

test('El desglose semanal separa prestadores y estados de pago y respeta la comisión de cada reserva', async t => {
  const user = { role:'provider', verified:true, createdAt:'2026-12-10T14:00:00Z' }
  const booking = {
    serviceId:'a', providerId:'p1', price:20000, commission:2000, paid:false, status:'completed',
    date:'2026-12-28', time:'10:00', createdAt:'2026-12-27T16:00:00Z', completedAt:'2026-12-28T16:00:00Z',
  }
  const { window, original, find, waitFor } = mount(t, {
    actorId:'admin',
    users:[{...user,id:'p1',name:'Persona Uno'},{...user,id:'p2',name:'Persona Dos'}],
    bookings:[
      {...booking,id:'AT-1'},
      {...booking,id:'AT-2',paid:true,serviceId:'b',price:30000,commission:4500},
      {...booking,id:'AT-3',providerId:'p2',serviceId:'mural-123'},
      {...booking,id:'AT-4',completedAt:'2026-12-28T01:00:00Z'},
      {...booking,id:'AT-5',status:'cancelled'},
    ],
  })
  await waitFor('.adm-stack .adm-breakdown',
    /Bruto de servicios finalizados.*70\.000.*Ingreso de Sengo por comisión.*8\.500.*Líquido de los prestadores.*61\.500.*25\.500.*36\.000/)
  ;(await waitFor('button[aria-label="Ver desglose de Persona Uno"]')).click()
  const modal = await waitFor('dialog', /Liquidación semanal/)
  assert.equal(modal.querySelectorAll('tbody tr').length, 2)
  assert.match(modal.textContent, /Persona Uno/)
  assert.doesNotMatch(modal.textContent, /Persona Dos|AT-[345]/)
  await waitFor('dialog tbody tr', /Servicio A · AT-1.*20\.000.*2\.000.*18\.000.*Por transferir/)
  await waitFor('dialog tbody tr', /Servicio B · AT-2.*30\.000.*4\.500.*25\.500.*Transferido/)
  assert.match(find('dialog tfoot').textContent, /50\.000.*6\.500.*43\.500/)
  assert.match(find('dialog dl').textContent, /43\.500.*25\.500.*18\.000/)
  assert.equal(modal.querySelectorAll('button').length, 1)
  assert.deepEqual(window.state, original)
})
