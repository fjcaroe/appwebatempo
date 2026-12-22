import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createApp } from '../server/index.mjs'
import { openStore } from '../server/store.mjs'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { JSDOM, VirtualConsole } from 'jsdom'

// Se prueba el artefacto entregable generado por npm run build, sin API ni red.
const html = await readFile('dist/Atempo.html', 'utf8')
const pesos = (value) => Number(value.replace(/[^0-9]/g, ''))

function mount(t, url = 'file:///Atempo.html', source = html) {
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (error) => errors.push(error))
  const { window } = new JSDOM(source, {
    url,
    virtualConsole,
    runScripts: 'dangerously',
    beforeParse(w) {
      if (source !== html) {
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
  return { window, query, all, click, see, switchRole, reserve }
}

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

test('Desde la bandeja móvil el prestador puede cancelar y avisar al cliente', async (t) => {
  const { window, click, see, switchRole, reserve } = mount(t)
  window.matchMedia = () => ({ matches: true })
  const id = await reserve()
  await click(/Cambiar a prestador/, 'dialog')
  await click(new RegExp(id), 'main')
  await click(/Aceptar solicitud/, 'dialog')
  await click(/^Cancelar reserva$/, 'dialog')
  await click(/Sí, cancelar reserva/, 'dialog')
  await see(/Pago anulado/, 'dialog')
  await click(/^Cerrar$/, 'dialog')
  await switchRole('Prestador', 'Cliente')
  await click(/^Notificaciones/, 'header')
  await click(new RegExp('Reserva cancelada.*' + id), 'dialog')
  await see(/Total reembolsado/, 'dialog')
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
