import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { JSDOM, VirtualConsole } from 'jsdom'

const script = await readFile(new URL('../dist/pilot.js', import.meta.url), 'utf8')
const origin = 'https://atempo-qa.stepsapp.cl'
const actor = {
  id: '0a7724a5-5bf5-4a13-90dc-fbc71429c051', role: 'client', name: 'Ana Piloto',
  email: 'ana@example.test', birth: '1990-01-09', phone: '+56900000011',
  verified: true, createdAt: '2026-12-23T12:00:00Z',
}

function mount(t, signedIn) {
  const calls = []
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (err) => errors.push(err))
  const { window } = new JSDOM('<!doctype html><div id="root"></div>', {
    url: origin + '/',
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

  const state = {
    actorId: actor.id,
    users: [actor],
    services: [{ id: 'service1', name: 'Asistencia personal', price: 24990, active: true }],
    areas: [{ id: 'area1', name: 'Providencia', active: true }],
    bookings: [], notices: [], reviews: [], fee: 12, today: '2026-12-24', now: '13:00',
  }
  // La interfaz usa la misma ruta de compilación del piloto, sin enviar datos a Internet.
  window.fetch = async (path, opts = {}) => {
    const url = new URL(path, origin)
    const body = opts.body ? JSON.parse(opts.body) : {}
    calls.push({ origin: url.origin, path: url.pathname, method: opts.method, body })
    if (url.pathname === '/pilot/login') {
      signedIn = true
      return Response.json({ ok: true })
    }
    if (url.pathname === '/pilot/logout') {
      signedIn = false
      return Response.json({ ok: true })
    }
    if (!signedIn) return Response.json({ error: 'Sesión requerida' }, { status: 401 })
    if (url.pathname === '/pilot/state') return Response.json(state)
    if (url.pathname === '/pilot/action' && body.type === 'book') {
      const id = 'AT-1234'
      state.bookings.push({
        ...body, id, clientId: actor.id, providerId: null, status: 'pending',
        commission: 2999, paid: false, rating: null, comment: '', completedAt: null,
        cancelledBy: null, createdAt: '2026-12-24T16:00:00Z',
      })
      return Response.json({ state, id })
    }
    return Response.json({ error: 'Acción inesperada' }, { status: 400 })
  }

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
    assert.doesNotMatch(query('#root').textContent, /Cambiar a prestador|Cambiar de cuenta|Restaurar demo|Cambiar vista/)
  }
  return { query, see, calls, assertNoDemoControls }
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
