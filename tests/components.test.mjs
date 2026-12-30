import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { JSDOM, VirtualConsole } from 'jsdom'
import { attachCoverage, build } from '../scripts/coverage-client.mjs'

// Mismos componentes que el piloto. Solo se sustituyen el transporte y las
// primitivas del navegador que JSDOM no ofrece (diálogo, bitmap y canvas).
const bundle = await build({
  stdin: {
    loader: 'tsx', resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `
      import { createRoot } from 'react-dom/client'
      import { act, createElement } from 'react'
      import { ServicesProvider } from './shared/services'
      import { Help } from './app/Help'
      import { PilotAccess } from './features/access/PilotAccess'
      import { CatalogEditor } from './features/admin/CatalogEditor'
      import { Earnings } from './features/bookings/Earnings'
      import NotificationEmail from './features/notifications/NotificationEmail'
      import Documents from './features/providers/Documents'
      import Professional from './features/providers/Professional'
      const components = { Help, PilotAccess, CatalogEditor, Earnings, NotificationEmail, Documents, Professional }
      const root = createRoot(document.querySelector('main'))
      window.act = act
      window.render = (name, props) => root.render(
        <ServicesProvider value={{interaction() {}}}>{createElement(components[name], props)}</ServicesProvider>
      )
      window.unmount = () => root.unmount()
    `,
  },
  bundle: true, write: false, jsx: 'automatic', loader: { '.css': 'empty' },
  define: { PORTABLE: 'false', PILOT: 'true', 'process.env.NODE_ENV': '"development"' },
})

const provider = { id: 'p', name: 'Ada Prueba', role: 'provider', birth: '1995-04-02' }
const state = {
  users: [provider], today: '2026-12-24', fee: 12,
  services: [{ id: 's', name: 'Asistencia', price: 10000, active: true }],
  areas: [{ id: 'a', name: 'Ñuñoa', active: true }],
}

async function mount(t, name, options = {}) {
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', e => errors.push(e))
  const { window } = new JSDOM('<main></main>', { runScripts: 'outside-only', virtualConsole })
  attachCoverage(window)
  window.IS_REACT_ACT_ENVIRONMENT = true
  window.HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  window.HTMLDialogElement.prototype.close ??= function () { this.open = false }
  window.eval(bundle.outputFiles[0].text)
  const act = fn => window.act(async () => { await fn() })
  t.after(async () => {
    await act(window.unmount)
    window.close()
    assert.deepEqual(errors, [])
  })
  const actions = []
  const run = async action => {
    actions.push(JSON.parse(JSON.stringify(action)))
    return options.respond?.(action) ?? true
  }
  const render = props => act(() => window.render(name, { actor: provider, state, run, ...options, ...props }))
  await render()
  const find = selector => window.document.querySelector(selector)
  const field = selector => {
    const el = find(selector)
    assert.ok(el, 'Falta ' + selector)
    return el
  }
  const click = selector => act(() => field(selector).click())
  const button = text => act(() => {
    const match = Array.from(window.document.querySelectorAll('button')).find(b => b.textContent.trim() === text)
    assert.ok(match, 'Falta el botón ' + text)
    match.click()
  })
  const change = (selector, value) => act(() => {
    const el = field(selector)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  return { window, act, actions, find, field, render, click, button, change }
}

test('La ficha de alta exige edad de prestador y normaliza nombre, teléfono y correo de contacto', async t => {
  let saved
  const { click, field, change, button } = await mount(t, 'PilotAccess', {
    email: 'ada@piloto.atempo.invalid', onProfile: data => { saved = data },
  })
  await click('[value=provider]')
  await change('[name=name]', ' Ada   Prueba ')
  await change('[name=birth]', new Date().getUTCFullYear() - 15 + '-04-02')
  await change('[name=contactEmail]', 'ADA@example.test')
  await change('[name=phone]', '9 1234 5678')
  await button('Guardar perfil')
  assert.match(field('[role=alert]').textContent, /18 años/)
  assert.equal(saved, undefined)
  await change('[name=birth]', provider.birth)
  await change('[name=phone]', '123')
  await button('Guardar perfil')
  assert.match(field('[role=alert]').textContent, /teléfono chileno/)
  await change('[name=phone]', '+56 9 1234 5678')
  await button('Guardar perfil')
  assert.equal(saved.phone, '+56912345678')
  assert.equal(saved.name, provider.name)
  assert.equal(saved.contactEmail, 'ada@example.test')
  assert.equal(saved.role, 'provider')
})

test('La ayuda de cada perfil distingue operaciones, práctica y pagos de prueba', async t => {
  const { field, render } = await mount(t, 'Help', { shared: true, role: 'client' })
  const help = () => field('.help').textContent
  assert.match(help(), /Busca en el mural/)
  await render({ role: 'provider', practice: true })
  assert.match(help(), /Prueba una reserva/)
  assert.match(help(), /Publica en el mural/)
  await render({ role: 'admin' })
  assert.match(help(), /Consulta el cierre semanal/)
  assert.doesNotMatch(help(), /Prueba una reserva/)
  await render({ shared: false })
  assert.match(help(), /selector de la barra superior/)
})

test('El correo de avisos rechaza alias internos y exige confirmación para eliminar el destino', async t => {
  let closed = 0
  const { actions, button, change, field, render } = await mount(t, 'NotificationEmail', { close: () => closed++ })
  const fieldName = '[name=contactEmail]'
  for (const invalid of ['ada@piloto.atempo.invalid', 'a..b@example.test']) {
    await change(fieldName, invalid)
    await button('Guardar correo')
    assert.match(field('[role=alert]').textContent, /Revisa el correo/)
  }
  assert.equal(actions.length, 0)
  await change(fieldName, 'Ada+QA@Example.test')
  await button('Guardar correo')
  assert.deepEqual(actions[0], { type: 'notificationEmail', contactEmail: 'ada+qa@example.test' })
  await render({ state: { ...state, contactEmail: actions[0].contactEmail } })
  await button('Quitar correo de contacto')
  await button('Volver')
  assert.equal(actions.length, 1)
  await button('Quitar correo de contacto')
  await button('Confirmar eliminación')
  assert.deepEqual(actions[1], { type: 'notificationEmail', contactEmail: '' })
  assert.equal(closed, 2)
})

for (const [kind, expected] of [
  ['service', { type: 'service', name: 'Paseo guiado', price: 15000, active: true }],
  ['area', { type: 'area', name: 'Parque Norte', active: true }],
  ['fee', { type: 'fee', fee: 14 }],
]) {
  test('El catálogo valida antes de guardar ' + kind, async t => {
    let closed = false
    const { actions, change, button, field } = await mount(t, 'CatalogEditor', {
      editor: { kind }, close: () => { closed = true },
    })
    if (kind !== 'fee') {
      await change('input:not([type=number])', kind === 'area' ? 'ÑUÑOA' : 'asistencia')
      assert.match(field('[role=alert]').textContent, /Ya hay un registro/)
      assert.ok(field('button.primary').disabled)
      await change('input:not([type=number])', '<>')
      assert.match(field('[role=alert]').textContent, /nombre válido/)
      await change('input:not([type=number])', expected.name.replace(' ', '   '))
    }
    if (kind !== 'area') await change('[type=number]', String(expected.price ?? expected.fee))
    await button('Guardar cambios')
    assert.deepEqual(actions, [expected])
    assert.ok(closed)
  })
}

test('Los ingresos separan semanas de Santiago, pagos pendientes y trabajos de otros prestadores', async t => {
  const item = { status: 'completed', serviceId: 's', areaId: 'a', providerId: 'p', price: 10000, commission: 1000 }
  const bookings = [
    { ...item, id: 'AT-1', completedAt: '2026-12-21T02:00:00Z' },
    { ...item, id: 'AT-2', completedAt: '2026-12-21T03:00:00Z', paid: true },
    { ...item, id: 'AT-3', completedAt: '2026-12-22T16:00:00Z' },
    { ...item, id: 'AT-4', completedAt: '2026-12-23T15:00:00Z', providerId: 'other' },
  ]
  let opened
  const { window, field, click } = await mount(t, 'Earnings', {
    state: { ...state, bookings }, open: (...args) => { opened = args },
  })
  const totals = () => Array.from(window.document.querySelectorAll('.bk-totals b'), b => +b.textContent.replace(/\D/g, ''))
  assert.deepEqual(totals(), [18000, 9000, 9000, 2000])
  await click('.bk-earning')
  assert.deepEqual(opened, ['detail', 'AT-3'])
  await click('[aria-label="Semana anterior"]')
  assert.deepEqual(totals(), [9000, 9000, 0, 1000])
  assert.match(field('.bk-earning').textContent, /AT-1/)
  await click('[aria-label="Semana siguiente"]')
  assert.ok(field('[aria-label="Semana siguiente"]').disabled)
  await click('[aria-label="Semana anterior"]')
  await click('[title="Volver a la semana actual"]')
  assert.deepEqual(totals(), [18000, 9000, 9000, 2000])
})
