import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createApp } from '../server/index.mjs'
import { openStore } from '../server/store.mjs'
import { attachCoverage, testAsset } from '../scripts/coverage-client.mjs'
import test from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { JSDOM, VirtualConsole } from 'jsdom'

// Se prueba el artefacto entregable generado por npm run build, sin API ni red.
const portableUrl = new URL('../dist/Atempo.html', import.meta.url)
const html = testAsset('Atempo.html')
const pesos = (value) => Number(value.replace(/[^0-9]/g, ''))

function mount(t, url = portableUrl.href, source = html, mockFetch, savedStorage = {}) {
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (error) => errors.push(error))
  const { window } = new JSDOM(source, {
    url,
    virtualConsole,
    runScripts: 'dangerously',
    beforeParse(w) {
      attachCoverage(w)
      for (const [key, value] of Object.entries(savedStorage)) w.localStorage.setItem(key, value)
      if (mockFetch) w.fetch = mockFetch
      else if (source !== html) {
        w.fetch = (path, opts = {}) =>
          fetch(new URL(path, url), {
            ...opts,
            headers: { ...opts.headers, Origin: url, 'Sec-Fetch-Site': 'same-origin' },
            signal: AbortSignal.timeout(3000),
          })
      }
      w.scrollTo = () => {}
      w.matchMedia = () => ({ matches: false })
      const dialog = w.HTMLDialogElement.prototype
      dialog.showModal ??= function () {
        this.open = true
      }
      dialog.close ??= function () {
        this.open = false
      }
    },
  })
  t.after(() => {
    window.close()
    assert.deepEqual(errors, [])
  })
  const { document } = window
  const query = (selector) => document.querySelector(selector)
  const all = (selector) => Array.from(document.querySelectorAll(selector))
  const label = (node) =>
    (node.getAttribute('aria-label') || node.textContent).trim().replace(/\s+/g, ' ')

  // React puede montar la siguiente vista o el diálogo en otro turno.
  async function waitFor(find, description) {
    const deadline = Date.now() + 3000
    do {
      if (errors.length) throw errors[0]
      const result = find()
      if (result) return result
      await pause(10)
    } while (Date.now() < deadline)
    assert.fail(
      `No se encontró ${description}. Vista actual: ${query('#root')?.textContent.slice(0, 600)}`,
    )
  }
  const see = (pattern, selector = 'main') =>
    waitFor(
      () => all(selector).find((node) => pattern.test(node.textContent)),
      `${pattern} en ${selector}`,
    )
  const click = async (pattern, scope = '') => {
    const button = await waitFor(
      () => all(`${scope} button:enabled`).find((b) => pattern.test(label(b))),
      `botón ${pattern}`,
    )
    button.click()
  }
  const switchRole = async (current, next) => {
    await click(new RegExp('^' + current + '$'), 'header')
    await click(new RegExp('^' + next), 'header')
    await see(new RegExp('^' + next + '$'), 'header button')
  }
  async function reserve() {
    await click(/^12:00$/)
    await click(/Continuar al pago/)
    await click(/^Débito/, 'dialog')
    await click(/^Simular pago/, 'dialog')
    const receipt = await see(/Reserva AT-\d+/, 'dialog')
    return receipt.textContent.match(/AT-\d+/)[0]
  }
  return { window, query, all, click, see, switchRole, reserve, waitFor }
}

const demoWeb = html.replace('<head>', '<head><meta name="sengo-activity" content="enabled">')
const demoUrl = 'https://demo.example.test/demo?referencia=privada'

test('Mural en la demo móvil: oferta privada, aceptación, pago y apertura de la reserva', async t => {
  const { window, click, see, switchRole, query, waitFor } = mount(t, demoUrl)
  window.matchMedia = () => ({ matches: true })
  await click(/^Mural/, 'nav')
  await see(/Paseo de perros.*Providencia.*Martín Silva/, 'main article')
  const posts = [...window.document.querySelectorAll('main article')]
  assert.equal(posts.length,6)
  assert.ok(posts.every(post => post.textContent.includes('Hacer una oferta')))
  await click(/^Hacer una oferta$/, 'article[aria-label="Paseo de perros"]')
  await see(/Próximos días disponibles/, 'dialog')
  const date = query('dialog select')
  date.selectedIndex = 2
  date.dispatchEvent(new window.Event('change', { bubbles: true }))
  await click(/^12:00$/, 'dialog')
  const field = query('dialog input[name="amount"]')
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, '15.000')
  field.dispatchEvent(new window.Event('input', { bubbles: true }))
  await click(/^Enviar oferta de \$15\.000$/, 'dialog')
  await see(/Por responder.*15\.000.*Paseo de perros/, 'main article')
  assert.doesNotMatch(query('main').textContent, /Confirmar y pagar/)

  await switchRole('Cliente', 'Prestador')
  await see(/^Mural1$/, 'nav button')
  await click(/^Mural/, 'nav')
  await see(/^1$/, 'nav .pending-count')
  await see(/Paseo de perros.*12:00/, 'main article')
  const breakdown = /Oferta del cliente\$15\.000.*Sengo \(12 %\)−\$1\.800.*\$13\.200/
  await see(breakdown, 'main article dl')
  await click(/^Aceptar$/, 'main')
  await see(breakdown, 'dialog dl')
  await click(/^Sí, aceptar oferta$/, 'dialog')
  await see(/Aceptada · Falta el pago/, 'main article')
  assert.equal(query('nav .pending-count'), null)

  await switchRole('Prestador', 'Cliente')
  await see(/^Mural1$/, 'nav button')
  await click(/^Mural/, 'nav')
  await see(/^1$/, 'nav .pending-count')
  await click(/^Confirmar y pagar$/, 'main')
  const terms = await see(/podrás cancelar antes del .* a las 10:00 \(Santiago\)/, 'dialog p')
  const cutoff = terms.textContent.split('antes del ')[1]
  await click(/^Débito/, 'dialog')
  await click(/^Simular pago de \$15\.000/, 'dialog')
  const detail = await see(/Puedes cancelar antes del/, 'dialog')
  assert.ok(detail.textContent.includes(cutoff))
  assert.match(detail.textContent, /Confirmada/)
  assert.match(detail.textContent, /Martín Silva/)
  assert.match(detail.textContent, /Paseo de perros/)
  assert.match(detail.textContent, /Tarjeta de débito · Simulación.*Total pagado\$15\.000/)
  const id = detail.textContent.match(/AT-\d+/)[0]
  await click(/^Cerrar$/, 'dialog')
  await waitFor(() => !query('dialog'), 'cierre del detalle del mural')
  await click(/^Mural/, 'nav')
  await click(/^Mis ofertas/, 'main')
  await click(new RegExp('Ver reserva ' + id), 'main')
  await see(new RegExp(id), 'dialog')
  assert.ok(query('dialog').textContent.includes(cutoff))

  // Una sesión nueva debe recuperar la oferta pagada y la misma reserva de la demo.
  const fresh = mount(t, demoUrl, html, undefined, window.localStorage)
  await fresh.click(/^Mural/, 'nav')
  await fresh.click(/^Mis ofertas/, 'main')
  await fresh.click(new RegExp('Ver reserva ' + id), 'main')
  await fresh.see(/Tarjeta de débito · Simulación.*Total pagado\$15\.000/, 'dialog')
  assert.ok(fresh.query('dialog').textContent.includes(cutoff))
})

test('Administración puede parametrizar la anticipación y la proporción para reservas cercanas', async t => {
  const { window, click, see, switchRole, query, waitFor } = mount(t, demoUrl)
  await switchRole('Cliente', 'Administración')
  await click(/^Configuración$/, 'nav')
  await click(/Editar plazos/, 'main')
  await see(/Aviso máximo para reservas cercanas/, 'dialog')
  const set = (name, value) => {
    const input = query('dialog input[name=' + name + ']')
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new window.Event('input', {bubbles:true}))
  }
  set('noticeCap','100')
  await waitFor(() => query('.rule-form button:disabled'), 'un límite inválido impide guardar')
  set('noticeCap','25')
  await see(/nunca supera 30 min/, 'dialog')
  set('lead','90')
  await click(/Guardar plazos/, 'dialog')
  await see(/Reserva con 1 h 30 min de anticipación/, 'main')
  const fresh = mount(t, demoUrl, html, undefined, window.localStorage)
  await fresh.switchRole('Cliente', 'Administración')
  await fresh.click(/^Configuración$/, 'nav')
  await fresh.click(/Editar plazos/, 'main')
  await fresh.see(/nunca supera 30 min/, 'dialog')
  assert.equal(fresh.query('dialog input[name=lead]').value,'90')
})

test('El mínimo del mural se administra desde Configuración y se conserva al reabrir la demo', async t => {
  const { window, click, see, switchRole, query } = mount(t, demoUrl)
  await switchRole('Cliente', 'Administración')
  await click(/^Configuración$/, 'nav')
  await see(/Mínimo del mural · \$10\.000/)
  await click(/^Editar mínimo$/, 'main')
  await see(/ofertas nuevas del mural/, 'dialog')
  const field = query('dialog input[name="amount"]')
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, '17.500')
  field.dispatchEvent(new window.Event('input', { bubbles: true }))
  await click(/^Guardar mínimo de \$17\.500$/, 'dialog')
  await see(/Mínimo del mural · \$17\.500/)
  await click(/^Mural/, 'nav')
  await see(/Tarifa base de \$17\.500/)

  const fresh = mount(t, demoUrl, html, undefined, window.localStorage)
  await fresh.click(/^Mural/, 'nav')
  await fresh.see(/ofrece desde \$17\.500/)
  await fresh.click(/^Hacer una oferta$/, 'article[aria-label="Paseo de perros"]')
  await fresh.see(/Mínimo \$17\.500/, 'dialog')
  assert.equal(fresh.query('dialog input[name="amount"]').value, '17500')
})

test('Pendiente, rechazo y reintento dejan señales de interfaz sin reservar ni incluir tarjeta', async t => {
  const sent = []
  const { window, query, click, see } = mount(t, demoUrl, demoWeb, async (_, options) => {
    sent.push(...JSON.parse(options.body).events)
    return Response.json({ok:true})
  })
  await click(/^12:00$/)
  await click(/Continuar al pago/)
  await see(/Simular pago/, 'dialog')
  query('dialog details summary').click()
  query('dialog input[value="pending"]').click()
  await click(/^Simular pago/, 'dialog')
  await click(/^Rechazar pago/, 'dialog')
  await click(/^Reintentar$/, 'dialog')
  await see(/Simular pago/, 'dialog')
  window.dispatchEvent(new window.Event('pagehide'))
  assert.deepEqual(sent.filter(e=>e.kind!=='view'), ['checkout','paymentPending','paymentRejected','paymentRetry']
    .map(event=>({kind:'interaction',event,page:'reservar'})))
})

test('La demo registra una reserva y su aceptación en una visita anónima sin enviar datos de la reserva', async t => {
  const calls = []
  const { window, reserve, click, see, waitFor, query } = mount(t, demoUrl, demoWeb, async (path, options) => {
    calls.push({ path, options })
    return Response.json({ok:true})
  })
  const id = await reserve()
  await click(/Cambiar a prestador/, 'dialog')
  await click(new RegExp(id), 'main')
  await click(/Aceptar solicitud/, 'main')
  await see(/Confirmada/, 'dialog')
  await click(/Contactar por WhatsApp/, 'dialog')
  await see(/Abrir WhatsApp/, 'dialog')
  await click(/^Cerrar$/, 'dialog')
  await waitFor(() => !query('dialog'), 'cierre de la vista de contacto')
  window.dispatchEvent(new window.Event('pagehide'))

  const visits = new Set()
  const signals = []
  for (const { path, options } of calls) {
    assert.equal(path, '/pilot/track')
    assert.equal(options.method, 'POST')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.referrerPolicy, 'origin')
    assert.deepEqual(Object.fromEntries(new Headers(options.headers)), { 'content-type':'application/json' })
    const data = JSON.parse(options.body)
    assert.deepEqual(Object.keys(data).sort(), ['events','role','source','visit'])
    assert.equal(data.source, 'demo')
    assert.match(data.visit, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    visits.add(data.visit)
    for (const event of data.events) {
      assert.deepEqual(Object.keys(event).sort(), ['event','kind','page'])
      signals.push([data.role,event.page,event.kind,event.event].join('/'))
    }
  }
  assert.equal(visits.size, 1)
  const [visit] = visits
  assert.equal(query('.usage-note code')?.textContent, visit.replaceAll('-', '').slice(0, 12))
  assert.deepEqual(signals, [
    'client/reservar/view/view',
    'client/reservar/interaction/checkout',
    'client/reservar/action/book',
    'client/reservar/interaction/receipt',
    'provider/bandeja/interaction/switch',
    'provider/bandeja/view/view',
    'provider/bandeja/interaction/request',
    'provider/bandeja/action/accept',
    'provider/bandeja/interaction/detail',
    'provider/bandeja/interaction/contact',
  ])
})

test('La demo renueva el código al retomar la actividad tras media hora y no mezcla visitas', async t => {
  const sent = []
  const { window, click, see, waitFor, query } = mount(t, demoUrl, demoWeb, async (_, options) => {
    sent.push(JSON.parse(options.body))
    return Response.json({ok:true})
  })
  const code = () => query('.usage-note code')?.textContent
  const first = await waitFor(code, 'código de sesión')
  window.dispatchEvent(new window.Event('focus'))
  window.Date.now = () => Date.now() + 31 * 60_000
  await click(/^Mis reservas$/, 'nav')
  await see(/Mis reservas/)
  const second = await waitFor(() => code() !== first && code(), 'nuevo código tras inactividad')
  window.dispatchEvent(new window.Event('pagehide'))
  assert.deepEqual(sent.map(b => b.visit.replaceAll('-', '').slice(0, 12)), [first, second])
  assert.deepEqual(sent.flatMap(b => b.events.map(e => e.page)), ['reservar', 'reservas'])
})

test('Un error de red al registrar actividad no impide reservar ni cambiar de perfil', async t => {
  const calls = []
  const { window, reserve, click, see } = mount(t, demoUrl, demoWeb, async path => {
    calls.push(path)
    throw new TypeError('Sin conexión')
  })
  await see(/Reserva un servicio/)
  window.dispatchEvent(new window.Event('pagehide'))
  assert.deepEqual(calls, ['/pilot/track'])
  const id = await reserve()
  await click(/Cambiar a prestador/, 'dialog')
  await see(new RegExp(id))
  assert.ok(calls.length > 1 && calls.every(path => path === '/pilot/track'))
})

test('El archivo portátil y las páginas sin marcador funcionan sin transmitir actividad', async t => {
  for (const [url, source] of [[portableUrl.href, demoWeb], [demoUrl, html]]) {
    const calls = []
    const { window, reserve, query } = mount(t, url, source, async path => calls.push(path))
    await reserve()
    window.dispatchEvent(new window.Event('pagehide'))
    assert.equal(query('.usage-note'), null)
    assert.deepEqual(calls, [])
  }
})

test('La copia portátil permite solo el código y los estilos de la compilación', (t) => {
  const dom = new JSDOM(html)
  t.after(() => dom.window.close())
  const doc = dom.window.document
  const csp = doc.querySelector('meta[http-equiv="Content-Security-Policy"]').content
  for (const tag of ['script', 'style']) {
    const element = doc.querySelector(tag)
    const hash = createHash('sha256').update(element.textContent).digest('base64')
    assert.ok(csp.includes(tag + "-src 'sha256-" + hash + "'"))
  }
  assert.doesNotMatch(csp, /unsafe-|https?:/)
})

test('La interfaz web confirma una solicitud contra el servidor HTTP y SQLite', async (t) => {
  const store = openStore(':memory:')
  const server = createApp(store).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    store.close()
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const js = await (await fetch(origin + '/main.js')).text()
  const source = (await (await fetch(origin + '/')).text())
    .replace('<script defer src="/main.js"></script>', '')
    .replace('</body>', () => '<script>' + js + '</script></body>')
  const { reserve, click, see } = mount(t, origin, source)
  const id = await reserve()
  await click(/Cambiar a prestador/, 'dialog')
  await click(new RegExp(id), 'main')
  await click(/Aceptar solicitud/, 'main')
  await see(/Confirmada/, 'dialog')
  const b = store.state().bookings.find((b) => b.id === id)
  assert.equal(b.providerId, 'p1')
  assert.equal(b.price - b.commission, 21991)
})

test('Reserva, pago, asignación, finalización, valoración y recaudación semanal', async (t) => {
  const { window, query, click, see, switchRole, reserve } = mount(t)
  const revenue = async () => {
    const title = await see(/^Recaudación$/, 'main div')
    return pesos(title.nextElementSibling.textContent)
  }
  await switchRole('Cliente', 'Administración')
  const before = await revenue()
  await switchRole('Administración', 'Cliente')
  const id = await reserve()
  await click(/Cambiar a prestador/, 'dialog')
  await click(new RegExp(id), 'main')
  await click(/Aceptar solicitud/, 'main')
  await see(new RegExp(id), 'dialog')
  await see(/Confirmada/, 'dialog')
  await click(/Marcar como completada/, 'dialog')
  await click(/Confirmar finalización/, 'dialog')
  await see(/Completada/, 'dialog')
  await click(/^Cerrar$/, 'dialog')

  await switchRole('Prestador', 'Cliente')
  await click(/^Notificaciones/, 'header')
  await see(new RegExp('Reserva confirmada.*' + id), 'dialog button')
  await click(new RegExp('Servicio finalizado.*' + id), 'dialog')
  await click(/Calificar servicio/, 'dialog')
  await click(/^5 estrellas$/, 'dialog')
  const comment = 'Excelente atención de principio a fin.'
  const field = query('dialog textarea')
  // El setter nativo permite emitir el mismo evento de edición que procesa React.
  Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(field, comment)
  field.dispatchEvent(new window.Event('input', { bubbles: true }))
  await click(/Publicar valoración/, 'dialog')
  await see(/Gracias por compartir/, '[role="status"]')
  await click(new RegExp(id), 'main')
  await see(/Tu valoración/, 'dialog')
  await click(/Ver perfil/, 'dialog')
  await see(/Excelente atención de principio a fin/, 'dialog')
  await click(/^Cerrar$/, 'dialog')

  await switchRole('Cliente', 'Administración')
  const row = await see(new RegExp(id), 'details summary')
  assert.match(row.textContent, /Completada/)
  row.click()
  const detail = await see(/Débito/, 'details[open]')
  assert.match(detail.textContent, /12:00/)
  const amount = pesos(detail.querySelector('dd:last-child').textContent)
  assert.ok(amount > 0)
  assert.equal(await revenue(), before + amount)
})

test('Cancelar una solicitud devuelve el monto y libera la hora', async (t) => {
  const { click, see, reserve } = mount(t)
  const id = await reserve()
  await click(/Ver mi reserva/, 'dialog')
  await see(new RegExp(id), 'dialog')
  await click(/^Cancelar reserva$/, 'dialog')
  await click(/Sí, cancelar reserva/, 'dialog')
  const detail = await see(/Total reembolsado/, 'dialog')
  assert.match(detail.textContent, /Cancelada/)
  await click(/^Cerrar$/, 'dialog')
  await click(/Nueva reserva/, 'nav')
  assert.notEqual(await reserve(), id)
})

test('Al retirarse el prestador se conserva la reserva y otro prestador puede reemplazarlo', async (t) => {
  const sent = []
  const { window, click, see, switchRole, reserve, query, waitFor } = mount(t, demoUrl, demoWeb, async (_, options) => {
    sent.push(...JSON.parse(options.body).events)
    return Response.json({ok:true})
  })
  window.matchMedia = () => ({ matches: true })
  const id = await reserve()
  await click(/Cambiar a prestador/, 'dialog')
  await click(new RegExp(id), 'main')
  await click(/Aceptar solicitud/, 'dialog')
  await click(/^Solicitar reemplazo$/, 'dialog')
  await click(/Retirarme y buscar reemplazo/, 'dialog')
  await see(new RegExp('Reemplazo en curso.*' + id))
  assert.ok(!query('.bk-mail-list')?.textContent.includes(id))
  await click(/Continuar como Camila/, 'main')
  await see(/Reemplazo/, 'dialog')
  await click(/Aceptar solicitud/, 'dialog')
  await see(/Confirmada/, 'dialog')
  await click(/^Cerrar$/, 'dialog')
  await waitFor(() => !query('dialog'), 'cierre del detalle')
  await switchRole('Prestador', 'Cliente')
  await click(/^Notificaciones/, 'header')
  await see(new RegExp('Buscando reemplazo.*' + id), 'dialog')
  await click(/Camila Soto aceptó/, 'dialog')
  await see(/Camila Soto/, 'dialog')
  window.dispatchEvent(new window.Event('pagehide'))
  assert.equal(sent.filter(e=>e.event==='replace').length,1)
  assert.ok(!sent.some(e=>e.event==='cancel'))
})

test('El alta de un prestador exige mayoría de edad y verificación', async (t) => {
  const { click, query, all, see, switchRole } = mount(t, 'https://demo.example.test/')
  await click(/Crear cuenta/, 'footer')
  await click(/^Prestador$/, 'dialog')
  const form = query('dialog form')
  const input = (name) => form.elements.namedItem(name)
  input('name').value = 'Daniela Prueba'
  input('birth').value = new Date().getUTCFullYear() - 10 + '-01-12'
  input('email').value = 'daniela@example.test'
  input('phone').value = '900000091'
  await click(/^Crear cuenta$/, 'dialog')
  await see(/18 años/, '[role="status"]')
  input('birth').value = '1991-01-12'
  await click(/^Crear cuenta$/, 'dialog')
  await see(/identidad pendiente/i)
  assert.ok(!all('main button:enabled').some((node) => /Aceptar solicitud/.test(node.textContent)))
  await switchRole('Prestador', 'Administración')
  await click(/^Personas$/, 'nav')
  await click(/Daniela Prueba/, 'main')
  await click(/Aprobar verificación/, 'dialog')
  await see(/Prestador verificado/, '[role="status"]')
  await switchRole('Administración', 'Prestador')
  await see(/Aceptar solicitud/, 'main button:enabled')
})

test('En la demo se puede volver a reservar desde una cancelación sin generar una solicitud automática', async t => {
  const { query, click, see, reserve } = mount(t)
  const id = await reserve()
  await click(/Ver mi reserva/, 'dialog')
  await click(/^Cancelar reserva$/, 'dialog')
  await click(/Sí, cancelar reserva/, 'dialog')
  await click(/^Volver a reservar$/, 'dialog')
  await see(new RegExp(id), '.rc-repeat')
  assert.equal(query('dialog'), null)
  assert.equal(query('.rc-quick [aria-pressed=true] time').dateTime,
    query('.rc-stamp time').dateTime + 'T' + query('.rc-stamp strong').textContent)
  await click(/Primera hora de la tarde/, '.rc-quick')
  await see(/Primera hora de la tarde/, '.rc-quick [aria-pressed=true]')
  assert.equal(query('[name=servicio]').value, 's1')
  assert.equal(query('[name=comuna]').value, 'area1')
  await click(/^Mis reservas$/, 'nav')
  await see(new RegExp(id), '.bk-row')
  assert.equal(query('.bk-pending'),null)
})

test('La navegación accesible cierra menús y no permite abrir una vista de otro rol por historial', async t => {
  const { window, query, click, see, waitFor } = mount(t, demoUrl)
  await see(/Reserva un servicio/, 'h1')
  query('.skip').click()
  assert.equal(window.document.activeElement, query('#contenido'))
  await click(/^Cliente$/, 'header')
  await see(/Cambiar vista/, '.role-drop')
  window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
  await waitFor(() => !query('.role-drop'), 'cierre por Escape')
  await click(/Mi cuenta/, 'header')
  await see(/Cambiar de cuenta/, '.drop')
  query('main').dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
  await waitFor(() => !query('.drop'), 'cierre al pulsar fuera')
  await click(/Cómo funciona/, 'main')
  await see(/Busca en el mural/, 'dialog')
  await click(/^Cerrar$/, 'dialog')
  const navigate = hash => {
    window.history.pushState(null, '', hash)
    window.dispatchEvent(new window.PopStateEvent('popstate'))
  }
  navigate('#reservas')
  await see(/Mis reservas/, 'nav [aria-current=page]')
  await click(/Sengo, inicio/, 'header')
  await see(/Reserva un servicio/, 'h1')
  await click(/Mi cuenta/, 'header')
  await click(/Cómo funciona/, '.drop')
  await see(/Cómo funciona Sengo/, 'dialog')
  navigate('#configuracion')
  await waitFor(() => !query('dialog'), 'el historial cierra la ayuda')
  await see(/Nueva reserva/, 'nav [aria-current=page]')
  assert.equal(query('.admin'), null)
})

test('La demo permite cambiar de cuenta, cancelar el reinicio y restaurar los ejemplos locales', async t => {
  const { query, click, see, waitFor, switchRole } = mount(t, demoUrl)
  const close = async () => {
    await click(/^Cerrar$/, 'dialog')
    await waitFor(() => !query('dialog'), 'cierre del diálogo')
  }
  for (const menu of [/^Cliente$/, /Mi cuenta/]) {
    await click(menu, 'header')
    await click(/Crear cuenta/, '.drop')
    await see(/Crear cuenta de prueba/, 'dialog')
    await close()
  }
  await click(/Mi cuenta/, 'header')
  await click(/Cambiar de cuenta/, '.drop')
  await see(/Administración/, '.account-list')
  await close()
  await click(/^Cliente$/, 'header')
  await click(/Cambiar de cuenta/, '.role-drop')
  const provider = await see(/Prestador/, '.account-list section')
  provider.querySelector('button').click()
  await see(/Prestador/, '.role-button')
  await switchRole('Prestador', 'Administración')
  const reset = async () => {
    await click(/Mi cuenta/, 'header')
    await click(/Restaurar demo/, '.drop')
    await see(/¿Restaurar la demostración/, 'dialog')
  }
  await reset()
  await close()
  await reset()
  await click(/^Volver$/, 'dialog')
  await waitFor(() => !query('dialog'), 'se canceló el reinicio')
  assert.match(query('.role-button').textContent, /Administración/)
  await reset()
  await click(/Restaurar demo/, 'dialog')
  await see(/Reserva un servicio/, 'h1')
  assert.match(query('.role-button').textContent, /Cliente/)
  assert.equal(query('dialog'), null)
})
