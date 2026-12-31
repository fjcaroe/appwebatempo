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
      import Operations from './features/admin/Operations'
      import { Help } from './app/Help'
      import { PilotAccess } from './features/access/PilotAccess'
      import { CatalogEditor } from './features/admin/CatalogEditor'
      import { Transactions } from './features/admin/Transactions'
      import { Amounts } from './features/bookings/BookingParts'
      import { Earnings } from './features/bookings/Earnings'
      import NotificationEmail from './features/notifications/NotificationEmail'
      import Documents from './features/providers/Documents'
      import Professional from './features/providers/Professional'
      const components = { Operations, Help, PilotAccess, CatalogEditor, Earnings, NotificationEmail, Documents, Professional, Transactions, Amounts }
      const root = createRoot(document.querySelector('main'))
      window.act = act
      window.render = (name, props) => root.render(
        <ServicesProvider value={{interaction() {}, ...props.services}}>{createElement(components[name], props)}</ServicesProvider>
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
  // React act crea canales de mensajería que Node conserva activos al cerrar el DOM.
  const channels = []
  window.MessageChannel = class extends MessageChannel {
    constructor() {
      super()
      channels.push(this)
    }
  }
  window.HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  window.HTMLDialogElement.prototype.close ??= function () { this.open = false }
  window.eval(bundle.outputFiles[0].text)
  const act = fn => window.act(async () => { await fn() })
  t.after(async () => {
    await act(window.unmount)
    for (const channel of channels) channel.port1.close()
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

const preview = 'data:image/jpeg;base64,/9j/QWJj'
function images({ window, field, act }) {
  const draws = []
  const labels = []
  const closed = []
  window.createImageBitmap = async file => ({
    width: file.name === 'tiny' ? 50 : 2400, height: 1200, close: () => closed.push(file.name),
  })
  window.HTMLCanvasElement.prototype.getContext = () => ({
    drawImage: (_, ...args) => draws.push(args),
    fillText: text => labels.push(text),
    fillRect() {}, beginPath() {}, arc() {}, fill() {},
  })
  window.HTMLCanvasElement.prototype.toDataURL = type => {
    assert.equal(type, 'image/jpeg')
    return preview
  }
  const upload = (name, type = 'image/png') => act(() => {
    const input = field('[type=file]')
    const file = new window.File(['contenido original'], name, { type })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  return { draws, labels, closed, upload }
}

test('Los documentos limitan dimensiones, descartan el original y exigen consentimiento', async t => {
  const view = await mount(t, 'Documents')
  const { actions, button, click, field, find } = view
  const { draws, labels, closed, upload } = images(view)
  await button('Subir imagen')
  await upload('manual', 'application/pdf')
  assert.match(field('[role=alert]').textContent, /JPG, PNG o WebP/)
  await upload('tiny')
  assert.match(field('[role=alert]').textContent, /imagen más clara/)
  await upload('foto')
  assert.deepEqual(draws, [[0, 0, 1280, 640]])
  assert.deepEqual(closed, ['tiny', 'foto'])
  assert.equal(field('.doc-photo img').src, preview)
  await button('Usar muestra ficticia')
  assert.ok(labels.includes('Documento ficticio · Sengo QA'))
  assert.ok(labels.at(-1).includes('MUESTRA SIN VALIDEZ'))
  await button('Enviar a revisión')
  assert.equal(actions.length, 0)
  await click('[type=checkbox]')
  await button('Enviar a revisión')
  assert.deepEqual(actions, [{ type: 'document', image: preview, sample: true }])
  assert.equal(find('.doc-photo'), null)
})

const pending = { id: 'id-1', userId: provider.id, submittedAt: '2026-12-22T10:15:00Z', status: 'pending' }

test('El prestador ve la revisión pendiente, las observaciones o la habilitación de su agenda', async t => {
  const routes = []
  const { button, field, render } = await mount(t, 'Documents', {
    state: { ...state, documents: [pending] }, go: next => routes.push(next),
  })
  assert.match(field('.doc-panel').textContent, /En revisión/)
  await button('Completar perfil')
  await render({ state: { ...state, documents: [{ ...pending, status: 'rejected', reason: 'Muestra borrosa' }] } })
  assert.match(field('.doc-warning').textContent, /Muestra borrosa/)
  await render({ actor: { ...provider, verified: true } })
  await button('Revisar disponibilidad')
  assert.deepEqual(routes, ['perfil', 'perfil'])
})

for (const decision of ['approved', 'rejected']) {
  test('La decisión documental requiere revisar la imagen o justificar la corrección (' + decision + ')', async t => {
    const reviewed = { ...pending, id: 'id-2', userId: 'p2', status: 'approved', reviewedAt: pending.submittedAt }
    const { window, act, actions, button, change, click, field, find } = await mount(t, 'Documents', {
      actor: { role: 'admin' },
      state: { ...state, documents: [pending, reviewed], users: [provider, { ...provider, id: 'p2', name: 'Isabel' }] },
      respond: action => action.type === 'documentView' ? { image: preview } : true,
    })
    await change('[type=search]', 'Isabel')
    assert.equal(find('.doc-item'), null)
    await change('select', 'all')
    assert.match(field('.doc-item').textContent, /Isabel/)
    assert.equal(find('.doc-item button'), null)
    await change('[type=search]', 'ADa')
    await button('Revisar')
    const photo = field('dialog img')
    assert.equal(photo.src, preview)
    assert.ok(field('dialog .primary').disabled)
    const reason = decision === 'approved' ? '' : 'Repite la muestra con más luz'
    if (decision === 'approved') {
      await act(() => photo.dispatchEvent(new window.Event('load')))
      await button('Aprobar')
      await button('Confirmar aprobación')
      assert.equal(actions.length, 1)
      await click('dialog [type=checkbox]')
      await button('Confirmar aprobación')
    } else {
      await act(() => photo.dispatchEvent(new window.Event('error')))
      assert.match(field('dialog [role=alert]').textContent, /no se puede leer/)
      await button('Pedir corrección')
      await change('dialog input', 'Mal')
      await button('Solicitar corrección')
      assert.match(field('dialog [role=alert]').textContent, /8 caracteres/)
      await change('dialog input', ' ' + reason + ' ')
      await button('Solicitar corrección')
    }
    assert.equal(find('dialog'), null)
    assert.deepEqual(actions, [
      { type: 'documentView', id: pending.id },
      { type: 'documentReview', id: pending.id, reason, decision },
    ])
  })
}

test('La ficha profesional recorta la foto, valida la cobertura y ajusta el horario al cambiar el inicio', async t => {
  const view = await mount(t, 'Professional')
  const { actions, button, click, change, field } = view
  const { upload, draws, closed } = images(view)
  await button('Subir foto')
  await upload('manual', 'application/pdf')
  assert.match(field('[role=alert]').textContent, /Elige una foto/)
  await upload('retrato')
  assert.deepEqual(draws, [[600, 0, 1200, 1200, 0, 0, 320, 320]])
  assert.deepEqual(closed, ['retrato'])
  assert.equal(field('.pro-portrait').src, preview)
  await click('[aria-label="Quitar foto"]')
  await change('[name=title]', 'Cuidados de prueba')
  await change('[name=bio]', 'Ficha ficticia para probar la agenda de servicios.')
  await change('[name=years]', '2')
  await button('Guardar perfil')
  assert.match(field('[role=alert]').textContent, /al menos un servicio/)
  await button('Asistencia')
  await button('Ñuñoa')
  await click('[aria-label="Martes"]')
  await click('[aria-label="Sábado"]')
  await change('[name=start]', '18:00')
  assert.equal(field('[name=end]').value, '19:00')
  await change('[name=end]', '20:00')
  await button('Guardar perfil')
  assert.deepEqual(actions, [{ type: 'professional', profile: {
    title: 'Cuidados de prueba', bio: 'Ficha ficticia para probar la agenda de servicios.',
    years: 2, photo: '', serviceIds: ['s'], areaIds: ['a'], days: [1, 3, 4, 5, 6],
    start: '18:00', end: '20:00',
  } }])
})

test('Una solicitud sin medio de pago visible conserva el monto y no se confunde con débito', async t => {
  const booking = {
    id: 'AT-102', status: 'pending', date: '2026-12-25', time: '15:00', createdAt: '2026-12-24T12:00:00Z',
    serviceId: 's', areaId: 'a', price: 10000, commission: 1200,
  }
  const detail = await mount(t, 'Amounts', { b: booking, provider: true, pilot: true })
  assert.match(detail.field('main').textContent, /Tu ingreso líquido\$8\.800/)
  assert.doesNotMatch(detail.field('main').textContent, /tarjeta|débito|crédito/i)
  await detail.render({ provider: false })
  assert.match(detail.field('main').textContent, /Pago simulado\$10\.000/)
  const totals = { transactions: 1, gross: 10000, refunds: 0, collected: 10000 }
  const admin = await mount(t, 'Transactions', { report: { charges: [booking], totals } })
  assert.doesNotMatch(admin.field('details').textContent, /tarjeta|débito|crédito/i)
  await admin.render({ report: { charges: [{ ...booking, card: 'debit' }], totals } })
  assert.match(admin.field('details').textContent, /TarjetaDébito · Simulación/)
})

test('Operación exporta solo las filas filtradas, escapa fórmulas y omite datos de contacto', async t => {
  const downloads = []
  const interactions = []
  const bookings = Array.from({ length: 12 }, (_, i) => ({
    id: 'AT-' + (100 + i), clientId: 'p', serviceId: 's', areaId: 'a', eligibleCount: i,
    date: i ? '2026-12-25' : state.today, time: '15:00', createdAt: '2026-12-20T16:00:00Z',
    status: i === 1 ? 'accepted' : 'pending', comment: 'Nota privada',
  }))
  const { window, change, button, click, field, find } = await mount(t, 'Operations', {
    state: { ...state, bookings, now: '09:00',
      services: [{ ...state.services[0], name: '=muestra\n"QA"' }] },
    services: {
      downloadCsv: (csv, filename) => downloads.push({ csv, filename }),
      interaction: action => interactions.push(action),
    },
  })
  const count = () => window.document.querySelectorAll('.ops-booking').length
  assert.equal(count(), 10)
  await button('Ver más reservas')
  assert.equal(count(), 12)
  await click('.ops-lenses button:nth-child(3)')
  assert.equal(count(), 1)
  assert.match(field('.ops-booking').textContent, /AT-100/)
  await click('.ops-lenses button:nth-child(3)')
  await change('.ops-filters select', 'accepted')
  assert.equal(count(), 1)
  await change('.ops-search input', 'AT-101')
  await button('Exportar CSV')
  assert.equal(downloads.length, 1)
  const { csv, filename } = downloads[0]
  assert.equal(filename, 'Sengo-reservas-2026-12-24.csv')
  assert.equal(csv.split('\r\n').length, 2)
  assert.ok(csv.includes('"AT-101"'))
  assert.ok(csv.includes(`"'=muestra ""QA"""`))
  assert.doesNotMatch(csv, /Ada|Nota privada|AT-100/)
  assert.deepEqual(interactions, ['exportOperations'])
  await button('Hoy')
  assert.equal(count(), 0)
  assert.ok(field('.adm-heading button').disabled)
  await change('.ops-dates label:first-child input', '2026-12-26')
  assert.match(field('[role=alert]').textContent, /fecha final/)
  await change('.ops-dates label:nth-child(2) input', '2026-12-27')
  assert.equal(find('[role=alert]'), null)
  await button('Limpiar')
  assert.equal(field('.ops-result h2').textContent, '12 reservas')
  assert.equal(count(), 10)
})

test('La consulta de cobertura permite volver al bloque original sin modificar la solicitud', async t => {
  const routes = []
  const booking = {
    id: 'AT-300', clientId: 'c', serviceId: 's', areaId: 'a', eligibleCount: 1,
    date: '2026-12-25', time: '10:00', createdAt: '2026-12-20T16:00:00Z', status: 'pending',
  }
  const { window, field, find, button, change, click, actions } = await mount(t, 'Operations', {
    state: { ...state, bookings: [booking], now: '12:00',
      services: [...state.services, { id: 's2', active: true, name: 'Jardinería' }],
      areas: [...state.areas, { id: 'a2', active: true, name: 'Providencia' }] },
    go: route => routes.push(route),
  })
  window.HTMLElement.prototype.scrollIntoView ??= () => {}
  await click('.ops-booking')
  await button('Consultar cobertura')
  assert.match(field('.ops-focus').textContent, /AT-300/)
  await change('.ops-pair select', '12:00')
  await change('.ops-pair input', '2026-12-23')
  assert.match(field('.ops-results').textContent, /horario futuro/)
  await button('Volver al bloque original')
  assert.equal(field('.ops-pair select').value, booking.time)
  assert.equal(field('.ops-pair input').value, booking.date)
  await button('Consulta general')
  assert.equal(find('.ops-focus'), null)
  await change('.ops-fields > label:first-child select', 's2')
  await change('.ops-fields > label:nth-child(2) select', 'a2')
  assert.match(field('.ops-results').textContent, /Estimación general/)
  await click('.adm-review')
  assert.deepEqual(routes, ['revision'])
  assert.deepEqual(actions, [])
})
