import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { attachCoverage, build } from '../scripts/coverage-client.mjs'
import { JSDOM, VirtualConsole } from 'jsdom'

// Compila la vista de forma aislada. Ningún evento sale al piloto real.
const bundle = await build({
  stdin: {
    loader: 'tsx', resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `
      import { createRoot } from 'react-dom/client'
      import Activity from './features/activity/Activity'
      import { ServicesProvider } from './shared/services'
      import { createPilotServices } from './app/services'
      const services = createPilotServices()
      createRoot(document.getElementById('root')).render(<ServicesProvider value={services}><Activity {...window.fixture} /></ServicesProvider>)
    `,
  },
  bundle: true, write: false, outdir: 'dist', jsx: 'automatic', minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
})
const code = bundle.outputFiles.find(f => f.path.endsWith('.js')).text
const entry = {
  id: 15, at: '2026-12-27T02:41:35Z', source: 'demo', alias: null, visit: 'b422cc01',
  role: 'client', kind: 'view', event: 'view', page: 'reservar', reference: null,
}
function report(rows, next = null) {
  return Response.json({ summary: { visits: 1, demoVisits: 1, accounts: 0, actions: 1 }, rows, next })
}
function mount(t, respond, options = {}) {
  const { role = 'admin', state = { accountId: 'owner', qaRoles: ['admin', 'provider'] } } = options
  const calls = []
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', e => errors.push(e))
  const { window } = new JSDOM('<div id="root"></div>', { runScripts:'outside-only', virtualConsole })
  const { document } = window
  t.after(() => {
    window.close()
    assert.deepEqual(errors, [])
  })
  window.fixture = { actor: { id:'self', role }, state: { actorId:'self', ...state } }
  window.fetch = async (path, opts) => {
    calls.push({path, method:opts.method, headers:{...opts.headers}, body:JSON.parse(opts.body)})
    return respond(calls.length)
  }
  attachCoverage(window)
  window.eval(code)
  async function see(selector, pattern = /./) {
    const deadline = Date.now()+4000
    do {
      if (errors.length) throw errors[0]
      const node = [...document.querySelectorAll(selector)].find(e => pattern.test(e.textContent || e.tagName))
      if (node) return node
      await pause(10)
    } while (Date.now()<deadline)
    assert.fail('Falta ' + selector + ' ' + pattern + ' · ' + document.body.textContent.slice(-280))
  }
  return { calls, see, document, window }
}

test('Actividad QA distingue una sesión anónima, respeta la hora chilena y filtra el recorrido por su código', async t => {
  const { calls, see, document } = mount(t, () => report([
    { ...entry, alias:'oculto' },
    { ...entry, id:14, kind:'action', event:'book' },
  ]))
  const row = await see('li', /Nueva reserva/)
  assert.match(row.textContent,/23:41:35/)
  assert.match(row.textContent,/Demo sin cuenta/)
  assert.doesNotMatch(document.body.textContent,/oculto/)
  await see('li',/Simulada/)
  assert.deepEqual(calls[0], {
    path:'/pilot/activity', method:'POST',
    headers:{'Content-Type':'application/json','X-Atempo-Profile':'owner','X-Atempo-Role':'admin'},
    body:{days:7,source:'all',kind:'all',query:'',cursor:null},
  })
  row.querySelector('button').click()
  await see('button:enabled',/Limpiar filtros/)
  await see('li',/Nueva reserva/)
  assert.deepEqual(calls.at(-1).body,{days:7,source:'demo',kind:'all',query:'b422cc01',cursor:null})
})

test('Actividad paginada usa el titular y elimina resultados si se revoca el acceso', async t => {
  const { calls, see, document } = mount(t, n => {
    if (n === 1) return report([{...entry,source:'pilot',alias:'ana',kind:'action',event:'accept',reference:'AT-51'}], 15)
    if (n === 2) return report([{...entry,id:11,kind:'interaction',event:'help'}])
    return new Response(null,{status:403})
  },{state:{}})
  await see('li',/Aceptó una solicitud/)
  assert.match(document.body.textContent,/@ana/)
  assert.match(document.body.textContent,/AT-51/)
  assert.match(document.body.textContent,/Confirmada/)
  assert.equal(calls[0].headers['X-Atempo-Profile'],'self')
  assert.equal(calls[0].headers['X-Atempo-Role'], undefined)
  ;(await see('button:enabled',/Ver más eventos/)).click()
  await see('li',/Consultó la ayuda/)
  assert.equal(calls[1].body.cursor,15)
  assert.equal(document.querySelectorAll('li').length,2)
  ;(await see('button:enabled',/Actualizar/)).click()
  await see('[role=alert]',/verificar tu acceso/)
  assert.equal(calls[2].body.cursor,null)
  assert.doesNotMatch(document.body.textContent,/@ana|AT-51/)
})

test('La vista de actividad no consulta datos para otro perfil', async t => {
  const {calls,see} = mount(t, () => report([]),{role:'client'})
  await see('[role=alert]',/Administración/)
  assert.deepEqual(calls,[])
})

test('Actividad permite reintentar y muestra un estado vacío al filtrar sin resultados', async t => {
  const {calls,see,window} = mount(t, n => n === 1 ? new Response(null,{status:503,headers:{'Retry-After':'15'}}) : report([]))
  const retry = await see('button',/Reintentar/)
  await see('[role=alert]',/Espera 15 segundos/)
  assert.equal(calls.length,1)
  const afterPause=window.Date.now()+16000
  window.Date.now=()=>afterPause
  retry.click()
  await see('strong',/Aún no hay actividad/)
  const select = await see('select',/Últimas 24 horas/)
  select.value = '1'
  select.dispatchEvent(new window.Event('change', {bubbles:true}))
  await see('strong',/Sin eventos con estos filtros/)
  assert.equal(calls[2].body.days,1)
})
