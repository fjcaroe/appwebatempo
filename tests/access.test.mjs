import assert from 'node:assert/strict'
import { attachCoverage, testAsset } from '../scripts/coverage-client.mjs'
import test from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { JSDOM, VirtualConsole } from 'jsdom'

const script = testAsset('pilot.js')
const origin = 'https://sengo-qa.stepsapp.cl'
const actor = {
  id: '0a7724a5-5bf5-4a13-90dc-fbc71429c051', role: 'client', name: 'Ana Piloto',
  email: 'ana@example.test', birth: '1990-01-09', phone: '+56900000011',
  verified: true, createdAt: '2026-12-23T12:00:00Z',
}

function mount(t, signedIn, hash='', { qa = false, savedRole, deniedRole, practice = false, activity = false, fixture } = {}) {
  const calls = []
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (err) => errors.push(err))
  const { window } = new JSDOM('<!doctype html><div id="root"></div>', {
    url: origin + '/' + hash,
    runScripts: 'outside-only',
    virtualConsole,
  })
  const { document } = window
  t.after(() => {
    window.close()
    assert.deepEqual(errors, [])
    assert.ok(calls.every((c) => c.origin === origin && c.method === 'POST'))
  })
  window.scrollTo = () => {}
  window.matchMedia = () => ({ matches: false })
  window.HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  window.HTMLDialogElement.prototype.close ??= function () { this.open = false }
  window.AbortSignal.timeout ??= () => new window.AbortController().signal
  window.structuredClone ??= structuredClone
  if (savedRole) window.sessionStorage.setItem('atempo.qa.role', savedRole)

  const state = {
    actorId: actor.id,
    users: [actor],
    services: [{ id: 'service1', name: 'Asistencia personal', price: 24990, active: true }],
    areas: [{ id: 'area1', name: 'Providencia', active: true }],
    bookings: [], notices: [], reviews: [], fee: 12, today: '2026-12-24', now: '13:00',
  }
  let professional
  if (fixture) fixture(state)
  if (practice) {
    state.areas.push({id:'outside',name:'Ñuñoa',active:true}, {id:'area4',name:'Vitacura',active:true})
    state.availability = [
      {serviceId:'service1', areaId:'outside',slots:['2026-12-25T08:00']},
      {serviceId:'service1', areaId:'area4',slots:['2026-12-25T09:00','2026-12-25T10:00']},
      {serviceId:'service1', areaId:'area1',slots:['2026-12-26T12:00']},
    ]
  }
  // La interfaz usa la misma ruta de compilación del piloto, sin enviar datos a Internet.
  window.fetch = async (path, opts = {}) => {
    const url = new URL(path, origin)
    const body = opts.body ? JSON.parse(opts.body) : {}
    const headers = new Headers(opts.headers)
    const profile = headers.get('X-Atempo-Profile')
    const role = headers.get('X-Atempo-Role')
    calls.push({ origin: url.origin, path: url.pathname, method: opts.method, body, profile, role })
    if (url.pathname === '/pilot/track') {
      Object.assign(calls.at(-1), {credentials:opts.credentials, referrerPolicy:opts.referrerPolicy})
      return Response.json({ok:true})
    }
    if (url.pathname === '/pilot/recover') return Response.json({ok:true})
    if (url.pathname === '/pilot/login' || url.pathname === '/pilot/signup') {
      signedIn = true
      return Response.json({ ok: true })
    }
    if (url.pathname === '/pilot/logout') {
      signedIn = false
      return Response.json({ ok: true })
    }
    if (!signedIn) return Response.json({ error: 'Sesión requerida' }, { status: 401 })
    let current = state
    if (qa) {
      const ids = { provider: actor.id, client: '2db00e11-8782-45b5-b098-c020b977d545', admin: '47753ac8-f824-4405-9497-0ebb8808fc2b' }
      if (role && (profile !== actor.id || role === deniedRole || !Object.hasOwn(ids, role)))
        return Response.json({ error: 'Perfil no disponible.' }, { status: 409 })
      const active = role ?? 'provider'
      const user = { ...actor, role: active, id: ids[active] }
      current = { ...state, accountId: actor.id, qaRoles: Object.keys(ids), actorId: user.id,
        users: [user], bookings: active === 'client' ? state.bookings : [] }
      if (practice && active === 'provider') {
        user.professional = professional
        current.bookings = [
          { id:'AT-1111', providerId: user.id, status:'accepted', date:'2026-12-25', time:'09:00' },
          ...state.bookings,
        ]
        if (url.pathname === '/pilot/action' && body.type === 'professional') {
          user.professional = professional = body.profile
          return Response.json({state:current})
        }
        if (url.pathname === '/pilot/action' && body.type === 'accept') {
          const b = state.bookings.find(b => b.id === body.id && b.status === 'pending')
          if (b) {
            b.providerId = user.id
            b.status = 'accepted'
            return Response.json({state:current})
          }
        }
      }
      if (url.pathname === '/pilot/password' && active === 'admin') return Response.json({ ok: true })
      if (url.pathname === '/pilot/activity' && active === 'admin') {
        return Response.json({
          summary: { visits:1, demoVisits:1, accounts:0, actions:0 }, next:null,
          rows: [{ id:1, at:'2026-12-27T04:01:00Z', source:'demo', alias:null, visit:'bb44ade3010c',
            role:'client', kind:'interaction', event:'help', page:'reservar', reference:null }],
        })
      }
    }
    if (url.pathname === '/pilot/state') return Response.json(current)
    if (url.pathname === '/pilot/action' && body.type === 'book') {
      const id = 'AT-1234'
      current.bookings.push({
        ...body, id, clientId: current.actorId, providerId: null, status: 'pending',
        commission: 2999, paid: false, rating: null, comment: '', completedAt: null,
        cancelledBy: null, createdAt: '2026-12-24T16:00:00Z',
      })
      return Response.json({ state: current, id })
    }
    return Response.json({ error: 'Acción inesperada' }, { status: 400 })
  }

  if (hash) document.head.innerHTML = '<meta name="atempo-signup" content="open">'
  if (activity) document.head.insertAdjacentHTML('beforeend','<meta name="sengo-activity" content="enabled">')
  attachCoverage(window)
  window.eval(script)
  const query = (selector) => document.querySelector(selector)
  const see = async (selector, pattern = /./) => {
    const until = Date.now() + 4000
    do {
      if (errors.length) throw errors[0]
      const node = Array.from(document.querySelectorAll(selector)).find((el) =>
        pattern.test(el.getAttribute('aria-label') || el.textContent || el.tagName))
      if (node) return node
      await pause(10)
    } while (Date.now() < until)
    assert.fail('No apareció ' + selector + ' ' + pattern + '. Vista ' + query('#root').textContent.slice(0, 300))
  }
  function assertNoDemoControls() {
    assert.ok(!query('button.role-button[aria-expanded], .role-drop'), 'el piloto no debe ofrecer cambio de rol')
    assert.doesNotMatch(query('#root').textContent, /Cambiar a prestador|Cambiar de cuenta|Cambiar perfil|Restaurar demo|Cambiar vista/)
  }
  const click = async (selector, pattern) => (await see(selector, pattern)).click()
  return { query, see, click, calls, assertNoDemoControls, window }
}

test('Sin sesión se muestra el acceso, el cliente inicia sesión y puede cerrarla', async (t) => {
  const { query, see, calls, assertNoDemoControls } = mount(t, false)
  await see('h1', /Inicia sesión/)
  assert.equal(calls[0].path, '/pilot/state')
  assert.ok(query('a[href="/demo"]'))
  assert.match(query('details summary').textContent, /Acceso por invitación/)
  assert.ok(!query('select[name="servicio"]'))
  const form = query('form')
  form.elements.namedItem('email').value = actor.email
  form.elements.namedItem('password').value = 'SoloParaPruebas-123'
  const send = await see('form button[type="submit"]:enabled', /Iniciar sesión/)
  send.click()
  await see('h1', /Reserva un servicio/)
  const login = calls.findIndex((c) => c.path === '/pilot/login')
  assert.ok(login > 0)
  assert.equal(calls[login].body.email, actor.email)
  assert.ok(calls.slice(login + 1).some((c) => c.path === '/pilot/state'))
  assertNoDemoControls()
  const logout = await see('footer button:enabled', /Cerrar sesión/)
  logout.click()
  await see('h1', /Inicia sesión/)
  assert.ok(calls.some((c) => c.path === '/pilot/logout'))
  assert.equal(query('select[name="servicio"]'), null)
  assert.doesNotMatch(query('#root').textContent, /Ana Piloto/)
})

test('La actividad agrupa vistas por perfil del titular QA y omite datos privados y acciones confirmadas', async t => {
  const {query,see,click,calls} = mount(t,false,'',{qa:true,activity:true})
  await see('h1', /Inicia sesión/)
  assert.equal(calls.filter(c=>c.path==='/pilot/track').length,0)
  const password = 'AccesoSoloParaPruebas-123'
  query('form [name=email]').value = actor.email
  query('form [name=password]').value = password
  await click('form button[type=submit]:enabled',/Iniciar sesión/)
  await see('h1',/Bandeja de solicitudes/)
  await click('nav button',/^Perfil$/)
  await see('h1',/Mi perfil profesional/)
  await click('.role-button',/Prestador/)
  await click('.role-drop button',/^Cliente$/)
  await see('h1',/Reserva un servicio/)
  await click('main button:enabled',/^12:00$/)
  await click('main button:enabled',/Continuar al pago/)
  await click('dialog button:enabled',/Simular pago/)
  await see('dialog',/Reserva AT-1234/)
  await click('dialog button',/Ver mi reserva/)
  await see('h1',/Mis reservas/)
  await click('dialog button',/^Cerrar$/)
  await click('footer button',/Cerrar sesión/)
  await see('h1',/Inicia sesión/)

  const batches = calls.filter(c=>c.path==='/pilot/track')
  assert.ok(batches.length >= 2)
  assert.ok(calls.some(c=>c.path==='/pilot/action' && c.body.type==='book'))
  const events = batches.flatMap(({profile,body,credentials,referrerPolicy}) => {
    assert.equal(profile,actor.id)
    assert.equal(credentials,'same-origin')
    assert.equal(referrerPolicy,'origin')
    assert.equal(body.source,'pilot')
    assert.match(body.visit,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i)
    assert.deepEqual(Object.keys(body).sort(),['events','role','source','visit'])
    for (const privateValue of [actor.id,actor.phone,actor.name,actor.email,actor.birth,password,'AT-1234']) {
      assert.equal(JSON.stringify(body).includes(privateValue),false)
    }
    return body.events.map(event=>{
      assert.deepEqual(Object.keys(event).sort(),['event','kind','page'])
      assert.ok(['interaction','view'].includes(event.kind))
      return [body.role,event.page,event.event].join('/')
    })
  })
  for (const expected of ['provider/bandeja/login','provider/bandeja/view','provider/perfil/view',
    'client/reservar/switch','client/reservar/view','client/reservar/checkout','client/reservar/receipt',
    'client/reservas/view','client/reservas/logout']) assert.ok(events.includes(expected),expected)
  assert.ok(!events.some(e=>e.endsWith('/book')))
  assert.equal(calls.at(-1).path,'/pilot/logout')
})

test('La ruta de actividad abre el panel como administrador QA y lo retira al cambiar a cliente', async t => {
  const {query,see,click,calls} = mount(t,true,'#actividad',{qa:true,activity:true,savedRole:actor.id + ':admin'})
  await see('h1',/^Actividad$/)
  await see('li',/Consultó la ayuda/)
  const request = calls.find(c => c.path === '/pilot/activity')
  assert.equal(request.role, 'admin')
  assert.equal(request.profile, actor.id)
  await click('.role-button', /Administración/)
  await click('.role-drop button', /^Cliente$/)
  await see('h1', /Reserva un servicio/)
  assert.doesNotMatch(query('nav').textContent, /Actividad/)
  assert.doesNotMatch(query('main').textContent, /bb44ade3010c/)
  assert.equal(calls.filter(c => c.path === '/pilot/activity').length,1)
})

test('Una sesión normal recuperada registra la vista sin inventar un ingreso ni duplicar al actualizar', async t => {
  const {window,see,calls} = mount(t,true,'',{activity:true})
  await see('h1',/Reserva un servicio/)
  window.dispatchEvent(new window.Event('focus'))
  await pause(20)
  window.dispatchEvent(new window.Event('pagehide'))
  const batches = calls.filter(c=>c.path==='/pilot/track')
  assert.equal(batches.length,1)
  assert.equal(batches[0].profile,actor.id)
  assert.equal(batches[0].body.role,'client')
  assert.deepEqual(batches[0].body.events,[{kind:'view',event:'view',page:'reservar'}])
})

test('Una sesión recuperada reserva sin enviar actorId ni ofrecer cambios de perfil', async (t) => {
  const { query, see, calls, assertNoDemoControls } = mount(t, true)
  await see('h1', /Reserva un servicio/)
  assertNoDemoControls()
  const hour = await see('main button:enabled', /^12:00$/)
  hour.click()
  const checkout = await see('main button:enabled', /Continuar al pago/)
  checkout.click()
  const confirm = await see('dialog button:enabled', /Simular pago/)
  confirm.click()
  await see('dialog', /Reserva AT-1234/)
  const actions = calls.filter((c) => c.path === '/pilot/action')
  assert.equal(actions.length, 1)
  const { body } = actions[0]
  assert.equal(body.type, 'book')
  assert.equal(body.time, '12:00')
  assert.equal(body.date, '2026-12-25')
  assert.equal(body.price, 24990)
  assert.ok(!Object.hasOwn(body, 'actorId'))
  assertNoDemoControls()
  assert.doesNotMatch(query('dialog').textContent, /por correo/)
})

test('el paquete del piloto solo monta la proyección en Resumen del administrador autorizado', async t => {
  const { click, query, see, calls } = mount(t, true, '#resumen', {
    qa: true, savedRole: actor.id + ':admin',
    fixture(state) {
      const variant = { freq: 1, price: 20000, card: 2.5, bank: 0 }
      // Incluso si el servidor enviara supuestos en otro rol, la pantalla no debe montarse.
      state.privateForecast = {
        customers: 100, fee: 10, target: 150000, cloud: 35000, support: 25000, other: 5000,
        marketing: 9000, domain: 12000, verification: 50, transfer: 100, owner: 100, retain: 0,
        adverse: variant, base: variant, favorable: variant,
      }
    },
  })
  await click('summary', /Simulador de ingresos/)
  await click('.sg-campaign button', /100.000/)
  await see('.sg-growth h3', /25.000 clientes/)
  assert.equal(query('.sg-ledger tr:last-child td:nth-child(8)').textContent, '$146.180')
  await click('nav button', /^Personas$/)
  await see('main', /Personas/)
  assert.equal(query('.sf-private'), null)
  await click('nav button', /^Resumen$/)
  await see('.sf-private summary')
  assert.equal(query('.sf-private').open, false)
  await click('.role-button', /Administración/)
  await click('.role-drop button', /^Cliente$/)
  await see('h1', /Reserva un servicio/)
  assert.equal(query('.sf-private'), null)
  assert.ok(calls.every(c => c.path === '/pilot/state'))
})

test('el administrador sin supuestos recibe el resumen habitual en el paquete del piloto', async t => {
  const { query, see } = mount(t, true, '#resumen', { qa: true, savedRole: actor.id + ':admin' })
  await see('h1', /Resumen semanal/)
  assert.equal(query('.sf-private'), null)
})

test('El titular QA alterna los tres perfiles desde la barra y el avatar con una sola sesión', async t => {
  const { click, query, see, calls, window } = mount(t, true, '#perfil', { qa: true })
  await see('h1', /Mi perfil profesional/)
  await click('.role-button', /Prestador/)
  await see('.role-drop [aria-pressed=true]', /^Prestador$/)
  assert.doesNotMatch(query('.role-drop').textContent, /Cambiar de cuenta|Crear cuenta/)
  await click('.role-drop button', /^Administración$/)
  await see('h1', /Resumen semanal/)
  assert.equal(window.location.hash, '#resumen')
  assert.equal(calls.at(-1).role, 'admin')
  assert.equal(window.sessionStorage.getItem('atempo.qa.role'), actor.id + ':admin')
  await click('.profile-button')
  await click('.drop button', /Mi contraseña/)
  await see('dialog', /Nueva contraseña/)
  for (const name of ['password', 'confirm']) query('dialog [name=' + name + ']').value = 'SoloParaPruebas-123'
  await click('dialog button', /Guardar contraseña/)
  await see('dialog', /Contraseña guardada/)
  assert.equal(calls.at(-1).path, '/pilot/password')
  assert.equal(calls.at(-1).role, 'admin')
  await click('dialog button', /Volver al panel/)

  await click('.profile-button')
  await click('.drop button', /Cambiar perfil/)
  await click('.role-drop button', /^Cliente$/)
  await see('h1', /Reserva un servicio/)
  assert.equal(window.location.hash, '#reservar')
  assert.doesNotMatch(query('nav').textContent, /Personas|Configuración|Revisión/)
  await click('main button:enabled', /^12:00$/)
  await click('main button:enabled', /Continuar al pago/)
  await click('dialog button:enabled', /Simular pago/)
  await see('dialog', /Reserva AT-1234/)
  assert.equal(calls.at(-1).path, '/pilot/action')
  assert.equal(calls.at(-1).role, 'client')
  assert.ok(!Object.hasOwn(calls.at(-1).body, 'actorId'))
  await click('dialog button', /Cambiar a prestador/)
  await see('h1', /Bandeja de solicitudes/)
  assert.equal(window.location.hash, '#bandeja')
  assert.equal(query('dialog'), null)
  assert.doesNotMatch(query('main').textContent, /AT-1234/)
  assert.equal(calls.at(-1).role, 'provider')
  assert.ok(calls.slice(1).every(c => c.profile === actor.id))
  assert.ok(!calls.some(c => ['/pilot/login', '/pilot/logout'].includes(c.path)))
})

test('Piloto QA permite preparar una ficha, probar un bloque disponible y aceptar la misma solicitud', async t => {
  const { click, see, query, calls } = mount(t, true, '#perfil', {qa:true,practice:true})
  await click('button', /Usar ficha de ejemplo/)
  await see('.pro-submit button:enabled', /Guardar perfil/)
  assert.equal(query('[name="title"]').value, 'Asistencia personal · Perfil de prueba')
  assert.equal(calls.length, 1)
  await click('button', /Descartar cambios/)
  await click('button', /Usar ficha de ejemplo/)
  await click('.pro-submit button:enabled', /Guardar perfil/)
  await see('button', /Probar como cliente/)
  const saved = calls.find(c => c.body.type === 'professional')
  assert.equal(saved.role, 'provider')
  assert.deepEqual(saved.body.profile.areaIds, ['area1', 'area4'])
  assert.deepEqual(saved.body.profile.days, [1,2,3,4,5,6,7])
  assert.ok(!query('.pro-example'))
  await click('button', /Probar como cliente/)
  await see('.practice-strip', /tu agenda de prestador/)
  assert.equal(query('[name="comuna"]').value, 'area4')
  assert.equal(query('option[value="outside"]'), null)
  assert.equal(query('.rc-hours [aria-pressed="true"]').textContent, '10:00')
  await click('button', /Continuar al pago/)
  await click('dialog button:enabled', /Simular pago/)
  await see('dialog', /Reserva AT-1234/)
  const booking = calls.find(c => c.body.type === 'book')
  assert.equal(booking.body.time,'10:00')
  assert.equal(booking.role,'client')
  assert.equal(booking.body.areaId,'area4')
  assert.equal(booking.body.profile,undefined)
  await click('dialog button', /Cambiar a prestador/)
  await see('dialog', /AT-1234/)
  await click('dialog button:enabled', /Aceptar solicitud/)
  await see('dialog button', /Agregar al calendario/)
  assert.equal(calls.at(-1).role,'provider')
  assert.deepEqual(calls.at(-1).body,{type:'accept',id:'AT-1234'})
})

test('Salir de la prueba permite ver la oferta completa sin crear una reserva',async t => {
  const {click,see,query,calls} = mount(t, true, '#perfil', {qa:true,practice:true})
  await click('button', /Usar ficha de ejemplo/)
  await click('.pro-submit button:enabled', /Guardar perfil/)
  await click('button', /Probar como cliente/)
  await click('button', /Ver toda la oferta/)
  await see('option[value="outside"]')
  assert.equal(query('[name="comuna"]').value,'outside')
  assert.equal(calls.filter(c=>c.body.type==='book').length,0)
})

test('El perfil QA de la pestaña se restaura, se conserva al actualizar y se olvida al salir', async t => {
  const { click, see, calls, window } = mount(t, true, '#personas', { qa: true, savedRole: actor.id + ':admin' })
  await see('h1', /Personas/)
  assert.equal(calls[0].role, null)
  assert.equal(calls.at(-1).role, 'admin')
  await click('.role-button', /Administración/)
  await see('.role-drop button', /Actualizar agenda/)
  const count = calls.length
  window.dispatchEvent(new window.Event('focus'))
  assert.equal(calls.length, count + 1)
  assert.equal(calls.at(-1).path, '/pilot/state')
  assert.equal(calls.at(-1).profile, actor.id)
  assert.equal(calls.at(-1).role, 'admin')
  await click('footer button', /Cerrar sesión/)
  await see('h1', /Inicia sesión/)
  assert.equal(window.sessionStorage.getItem('atempo.qa.role'), null)
})

test('Una selección QA rechazada conserva el perfil original sin mostrar datos de administración', async t => {
  const { click, query, see, window } = mount(t, true, '#perfil', {
    qa: true, savedRole: actor.id + ':admin', deniedRole: 'admin',
  })
  await see('h1', /Mi perfil profesional/)
  assert.equal(window.sessionStorage.getItem('atempo.qa.role'), null)
  await click('.role-button', /Prestador/)
  await click('.role-drop button', /^Administración$/)
  await see('.toast.error', /Perfil no disponible/)
  assert.match(query('h1').textContent, /Mi perfil profesional/)
  assert.doesNotMatch(query('nav').textContent, /Personas|Configuración|Revisión/)
})

test('Una selección guardada no habilita el menú en una cuenta sin permiso QA', async t => {
  const { click, see, calls, assertNoDemoControls } = mount(t, true, '', { savedRole: actor.id + ':admin' })
  await see('h1', /Reserva un servicio/)
  await click('.profile-button')
  await see('.drop button', /Cerrar sesión/)
  assertNoDemoControls()
  assert.ok(calls.every(c => !c.role))
})

for(const hash of ['#registro','#recuperar']){
  test('Acceso directo '+hash+' exige verificar el nuevo respaldo antes de guardar',async t=>{
    const {query,see,calls}=mount(t,false,hash)
    const recover=hash==='#recuperar'
    await see('h1', recover?/Recupera tu cuenta/:/Crea tu cuenta/)
    query('[name=email]').value='prueba_qa'
    for(const name of ['password','confirmPassword']) query('[name='+name+']').value='CuentaSoloDePrueba-8080'
    if(recover)query('[name=recoveryCode]').value='DEADBEEF-00000000-FEEDFACE-00000000'
    query('form button[type=submit]').click()
    const code=(await see('code.pilot-key')).textContent.replaceAll('-','').toLowerCase()
    assert.match(code,/^[0-9a-f]{32}$/)
    query('[name=checkCode]').value='XXXXXX'
    query('form button[type=submit]').click()
    await see('[role=alert]',/últimos 6/)
    assert.equal(calls.length,1)
    query('[name=checkCode]').value=code.slice(-6)
    query('form button[type=submit]').click()
    await see('h1', recover?/Inicia sesión/:/Reserva un servicio/)
    assert.equal(calls[1].path,recover?'/pilot/recover':'/pilot/signup')
    assert.equal(calls[1].body.newCode,code)
    assert.ok(!query('code.pilot-key'))
    if(recover)assert.equal(calls[1].body.recoveryCode,'deadbeef00000000feedface00000000')
  })
}

function repeatFixture(state) {
  state.services.push({ id:'service2', name:'Acompañamiento', price:22000, active:true })
  state.areas.push({ id:'area4', name:'Vitacura', active:true })
  const old = { id:'AT-791', status:'completed', clientId:actor.id, serviceId:'service2', areaId:'area4',
    date:'2026-12-18', time:'13:00', price:19990, card:'debit', rating:5, comment:'' }
  state.bookings.push(old, { ...old, id:'AT-792', status:'pending', date:'2026-12-25', time:'09:00', rating:null })
  state.availability = [
    { serviceId:'service1', areaId:'area1', slots:['2026-12-24T14:00'] },
    { serviceId:'service2', areaId:'area4', slots:[
      '2026-12-24T12:00','2026-12-25T09:00','2026-12-25T15:00','2027-01-04T10:00','2027-01-04T08:00',
    ] },
  ]
}

test('Volver a reservar conserva el servicio y la comuna, actualiza la tarifa y descarta horas ocupadas', async t => {
  const {query,see,click,calls} = mount(t,true,'#reservas',{ fixture:repeatFixture })
  await click('main button',/AT-791/)
  await click('dialog button',/^Volver a reservar$/)
  await see('.rc-repeat',/La tarifa cambió de \$19\.990 a \$22\.000/)
  assert.equal(query('[name=servicio]').value,'service2')
  assert.equal(query('[name=comuna]').value,'area4')
  assert.equal(query('.rc-stamp time').dateTime,'2026-12-25')
  assert.equal(query('.rc-stamp strong').textContent,'15:00')
  await click('.rc-quick button',/Primera hora de la mañana/)
  await see('.rc-stamp strong',/^08:00$/)
  assert.equal(query('.rc-stamp time').dateTime,'2027-01-04')
  assert.equal(query('.rc-month'), null)
  await click('.rc-date-actions button',/Cambiar día/)
  await see('.rc-month',/Enero 2027/i)
  await click('dialog button',/^Cerrar$/)
  await click('.rc-quick button',/Primera hora de la tarde/)
  await see('.rc-stamp strong',/^15:00$/)
  assert.equal(query('.rc-stamp time').dateTime,'2026-12-25')
  assert.equal(query('dialog'),null)
  assert.ok(!calls.some(c => c.path==='/pilot/action'))
  await click('main button',/Continuar al pago/)
  await click('dialog button',/Simular pago de \$22\.000/)
  await see('dialog',/Reserva AT-1234/)
  const bookings = calls.filter(c=>c.path==='/pilot/action').map(c=>c.body)
  const requestId = bookings[0]?.requestId
  assert.match(requestId,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.deepEqual(bookings, [{
    type:'book', serviceId:'service2', areaId:'area4', price:22000, card:'credit', requestId,
    date:'2026-12-25', time:'15:00',
  }])
})

for (const unavailable of ['sin horarios','fuera de catálogo']) {
  test('No sustituye una reserva anterior ' + unavailable + ' sin que el cliente lo pida', async t => {
    const {query,see,click,calls} = mount(t,true,'#reservas',{ fixture(state) {
      repeatFixture(state)
      if (unavailable === 'sin horarios') state.availability[1].slots = []
      else state.services[1].active = false
    } })
    await click('main button',/AT-791/)
    await click('dialog button',/^Volver a reservar$/)
    await see('main', unavailable === 'sin horarios' ? /Sin horas disponibles en Vitacura/ : /fuera de catálogo/)
    assert.ok(!query('.rc-next:enabled'))
    assert.ok(!query('.rc-quick'))
    await click('main button',/Ver toda la oferta/)
    await see('.rc-stamp strong',/^14:00$/)
    assert.equal(query('[name=comuna]').value,'area1')
    assert.equal(query('[name=servicio]').value,'service1')
    assert.equal(query('.rc-repeat'),null)
    assert.ok(!calls.some(c => c.path==='/pilot/action'))
  })
}

test('Al cambiar de comuna o servicio el piloto ofrece solo días y horas libres de la selección', async t => {
  const { window, query, click, see, calls } = mount(t, true, '#reservar', { fixture: repeatFixture })
  const change = async (name, value) => {
    const select = await see('[name=' + name + ']')
    select.value = value
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  }
  await see('.rc-stamp strong', /^14:00$/)
  await change('servicio', 'service2')
  await see('.av-empty', /Sin horas disponibles en Providencia/)
  assert.ok(!query('.rc-next:enabled'))
  await click('.av-empty button', /Acompañamiento en Vitacura/)
  await see('.rc-stamp strong', /^15:00$/)
  assert.equal(query('[name=comuna]').value, 'area4')
  await change('comuna', 'area1')
  await see('.av-empty', /Sin horas disponibles en Providencia/)
  await change('comuna', 'area4')
  await click('.rc-date-actions button', /Día disponible siguiente/)
  await see('.rc-stamp strong', /^08:00$/)
  assert.equal(query('.rc-stamp time').dateTime, '2027-01-04')
  await click('.rc-date-actions button', /Día disponible anterior/)
  await see('.rc-stamp strong', /^15:00$/)
  await click('.rc-date-actions button', /Cambiar día/)
  await click('dialog button', /Mes siguiente/)
  await see('.rc-month', /Enero 2027/i)
  assert.equal(window.document.querySelectorAll('.rc-days button:enabled').length, 1)
  await click('dialog button', /Mes anterior/)
  await see('.rc-month', /Diciembre 2026/i)
  assert.ok(query('[aria-label="Mes anterior"]').disabled)
  await click('dialog button', /Mes siguiente/)
  await click('.rc-days button:enabled', /2027/)
  await see('.rc-stamp strong', /^08:00$/)
  await click('main button', /Continuar al pago/)
  await see('dialog .pay-review', /Vitacura.*08:00/)
  await click('dialog button', /^Cerrar$/)
  assert.equal(calls.filter(c => c.path === '/pilot/action').length, 0)
})

test('El titular QA puede actualizar su agenda y consultar el correo sin alterar el perfil', async t => {
  const { query, click, see, calls } = mount(t, true, '#perfil', { qa: true })
  await click('.role-button', /Cambiar perfil/)
  await click('.role-drop button', /Actualizar agenda/)
  await click('.profile-button', /Mi cuenta/)
  await click('.drop button', /Correo de contacto/)
  await see('dialog', /Tu usuario y tu clave se mantienen/)
  await click('dialog button', /^Cerrar$/)
  await see('h1', /Mi perfil profesional/)
  assert.equal(query('dialog'), null)
  assert.ok(calls.filter(c => c.path === '/pilot/state').length >= 2)
  assert.ok(!calls.some(c => c.path === '/pilot/action'))
})
