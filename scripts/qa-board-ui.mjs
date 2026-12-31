// node scripts/qa-board-ui.mjs --qa [ruta absoluta al paquete playwright-core]
// Por consola, una etapa por línea. Tras locked, habilitar el prestador de prueba.
// info, start, locked, publish, timing, offer, accept, decline, pay, relog, observe, cancel, verify, close, exit
// Tras verify se puede usar second y repetir desde offer con otra hora del mismo aviso.
// reload vuelve a leer este archivo tras corregir un selector, sin repetir acciones.
// La prueba crea dos cuentas y un aviso en QA. No conserva claves ni imágenes.
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { isAbsolute } from 'node:path'
import { createInterface } from 'node:readline'
import { measureBoardClick } from './board-timing.mjs'

const [flag, driver, ...extra] = process.argv.slice(2)
if (flag !== '--qa' || (driver && !isAbsolute(driver)) || extra.length) {
  console.error('Uso: node scripts/qa-board-ui.mjs --qa [ruta absoluta a playwright-core]')
  process.exit(1)
}

const origin = 'https://sengo-qa.stepsapp.cl'
let accounts, provider, client, title
let browser, day, hour, price, booking
let stage
class CheckError extends Error {}
function check(ok, code) {
  if (!ok) throw new CheckError(code)
}
const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' })
const dialog = page => page.locator('dialog[open]')
const field = (scope, name) => scope.locator('[name="' + name + '"]')
const nav = (page, name) => button(page.locator('nav[aria-label="Principal"]'), name).click()
const post = page => page.getByRole('article', { name: title, exact: true })
const offered = page => post(page).filter({ has: page.locator('.board-date').filter({ hasText: hour ?? '10:00' }) })
const accountButton = user => button(user.page, 'Mi cuenta, ' + user.name)
const closeDialog = async page => {
  await button(dialog(page), 'Cerrar').click()
  await dialog(page).waitFor({ state: 'hidden' })
}

// Se observa el estado HTTP de la escritura iniciada por el botón. Nunca se
// leen sus credenciales, el cuerpo de la respuesta ni las cookies del navegador.
async function submit(page, control, action = 'action') {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === origin + '/pilot/' + action && r.request().method() === 'POST'),
    control.click(),
  ])
  check(response.ok(), 'HTTP_' + response.status())
}

async function openPage(user) {
  if (!browser) {
    stage = 'chrome'
    delete process.env.DEBUG
    delete process.env.PWDEBUG
    const { chromium } = createRequire(import.meta.url)(driver || 'playwright-core')
    browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true })
  }
  const context = await browser.newContext({
    locale: 'es-CL', timezoneId: 'America/Santiago', acceptDownloads: false, serviceWorkers: 'block',
    viewport: { width: 1440, height: 900 },
  })
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort())
  context.setDefaultTimeout(35_000)
  user.page = await context.newPage()
  user.password = randomBytes(24).toString('base64url') + 'aA1!'
}

async function credentials(user) {
  const { page } = user
  check(new URL(page.url()).origin === origin, 'dominio')
  await field(page, 'email').fill(user.alias)
  await field(page, 'password').fill(user.password)
}

async function login(user) {
  stage = 'login'
  await credentials(user)
  await submit(user.page, button(user.page, 'Iniciar sesión'), 'login')
}

async function register(user) {
  if (!user.page) await openPage(user)
  const { page } = user
  stage = 'acceso'
  await page.goto(origin)
  await page.locator('.profile-button, input[name=name], input[name=email]').first().waitFor()
  if (await field(page, 'email').isVisible()) {
    if (!user.created) {
      stage = 'alta'
      check(await button(page, 'Crear cuenta').isVisible(), 'registro_cerrado')
      await button(page, 'Crear cuenta').click()
      await credentials(user)
      await field(page, 'confirmPassword').fill(user.password)
      await button(page, 'Continuar').click()
      stage = 'respaldo'
      const tail = (await page.locator('code.pilot-key').innerText()).trim().slice(-6)
      await field(page, 'checkCode').fill(tail)
      await submit(page, button(page, 'Crear cuenta'), 'signup')
      user.created = true
      await page.locator('.access-notice, input[name=name]').first().waitFor()
    }
    if (await field(page, 'email').isVisible()) await login(user)
  }
  stage = 'perfil'
  await page.locator('.profile-button, input[name=name]').first().waitFor()
  if (await field(page, 'name').isVisible()) {
    await page.locator('.pilot-roles label').filter({ hasText: user === provider ? 'Prestador' : 'Cliente' }).click()
    await field(page, 'name').fill(user.name)
    await field(page, 'contactEmail').fill(user.alias + '@example.test')
    await field(page, 'phone').fill(user.phone)
    if (user === provider) {
      stage = 'mayoria_de_edad'
      await field(page, 'birth').fill((new Date().getUTCFullYear() - 16) + '-01-01')
      await button(page, 'Guardar perfil').click()
      await page.getByRole('alert').filter({ hasText: 'al menos 18 años' }).waitFor()
    }
    stage = 'guardar_perfil'
    await field(page, 'birth').fill('1990-01-01')
    await submit(page, button(page, 'Guardar perfil'))
  }
  await accountButton(user).waitFor()
}

async function start() {
  for (const user of accounts) await register(user)
  stage = 'ficha_profesional'
  const { page } = provider
  await nav(page, 'Perfil')
  const form = page.locator('form.pro-form')
  const save = form.locator('button[type=submit]')
  if (await field(form, 'title').inputValue() === 'Ensayo de agenda' && await save.isDisabled()) return
  await field(form, 'title').fill('Ensayo de agenda')
  await field(form, 'bio').fill('Ficha ficticia para ensayar la agenda compartida de Sengo.')
  for (const group of ['Servicios que ofrezco', 'Comunas donde atiendo']) {
    const choice = page.getByRole('group', { name: group, exact: true }).getByRole('button').first()
    if (await choice.getAttribute('aria-pressed') === 'false') await choice.click()
  }
  for (const weekday of await form.locator('.pro-days button').all()) {
    if (await weekday.getAttribute('aria-pressed') === 'false') await weekday.click()
  }
  await field(form, 'start').selectOption('09:00')
  await field(form, 'end').selectOption('12:00')
  await submit(page, save)
  await button(form, 'Guardar perfil').waitFor()
  check(await save.isDisabled(), 'ficha_no_guardada')
}

async function reload(user) {
  stage = 'recarga'
  check(user.page, 'falta_start')
  await user.page.reload()
  await accountButton(user).waitFor()
  return user.page
}

async function board(user, offers = false) {
  const page = await reload(user)
  stage = 'mural'
  await nav(page, /^Mural/)
  const tab = user === client
    ? (offers ? /^Mis ofertas/ : 'Servicios')
    : (offers ? /^Ofertas recibidas/ : 'Mis avisos')
  await button(page.locator('.board-switch'), tab).click()
  return page
}

async function locked() {
  const page = await board(provider)
  await page.getByText('Necesitas verificar tu identidad para publicar.', { exact: true }).waitFor()
  check(!await button(page, 'Publicar un servicio').count(), 'publicacion_sin_aprobacion')
}

async function publish() {
  const page = await board(provider)
  stage = 'publicacion'
  if (!await post(page).count()) {
    check(await button(page, 'Publicar un servicio').isVisible(), 'revisar_habilitacion')
    await button(page, 'Publicar un servicio').click()
    await field(dialog(page), 'title').fill(title)
    await field(dialog(page), 'description').fill('Prueba temporal de Sengo. Servicio ficticio, sin atención real.')
    await submit(page, button(dialog(page), 'Publicar en el mural'))
  }
  await button(post(page), 'Cerrar aviso').waitFor()
}

// Una sola recarga. No se envían ofertas ni se fuerzan consultas de agenda
// por muestra. Los horarios provienen del estado que ya tiene el cliente.
async function timing() {
  const page = await reload(client)
  stage = 'medir_mural'
  const initial = await page.evaluate(() => {
    const state = performance.getEntriesByType('resource')
      .filter(r => new URL(r.name).pathname === '/pilot/state').at(-1)
    return state && { stateMs: state.duration, elapsedMs: performance.now() }
  })
  check(initial && initial.stateMs > 0, 'sin_duracion_estado')
  const runs = []
  for (let i = 0; i <= 10; i++) {
    if (i) {
      await nav(page, client.agenda)
      await page.getByRole('heading', { name: client.agenda, exact: true }).waitFor()
    }
    const sample = await measureBoardClick(page, title)
    check(sample.totalMs > 0 && Object.values(sample).every(n => Number.isFinite(n) && n >= 0), 'tiempo_invalido')
    runs.push(sample)
    await closeDialog(page)
  }
  const first = runs.shift()
  const ms = n => Number(n.toFixed(1))
  const summary = {}
  for (const name of Object.keys(first)) {
    const values = runs.map(row => row[name]).sort((a, b) => a - b)
    summary[name] = [ms(values[4]), ms(values[9])]
  }
  // Solo métricas agregadas, sin identificadores, títulos ni contenido de respuestas.
  console.log('QA_MS', JSON.stringify({ initialState: ms(initial.stateMs), initialPage: ms(initial.elapsedMs),
    first: ms(first.totalMs), samples: runs.length, p50_p95: summary }))
}

async function hours() {
  const page = await board(client)
  stage = 'horarios'
  const more = button(page.locator('.board'), 'Ver más')
  while (!await post(page).count() && await more.isVisible()) await more.click()
  await button(post(page), 'Hacer una oferta').click()
  const form = dialog(page)
  await form.getByText(title, { exact: true }).waitFor()
  const dates = form.locator('select')
  // Tres horas diarias. Elige un día con holgura, dentro de los primeros 60 bloques.
  if (!day) day = await dates.locator('option').nth(8).getAttribute('value')
  await dates.selectOption(day)
  hour ??= '10:00'
  return form
}

async function offer() {
  const page = await board(client, true)
  if (!await offered(page).count()) {
    const form = await hours()
    stage = 'oferta'
    await button(form, hour).click()
    const amount = field(form, 'amount')
    const total = Math.max(15_000, Number(await amount.inputValue()))
    price = '$' + total.toLocaleString('es-CL')
    await amount.fill(String(total))
    await submit(page, button(form, 'Enviar oferta de ' + price))
    await form.waitFor({ state: 'hidden' })
  }
  await offered(page).getByText('Por responder', { exact: true }).waitFor()
  check(!await button(offered(page), 'Confirmar y pagar').count(), 'pago_anticipado')
}

async function accept() {
  const page = await board(provider, true)
  stage = 'aceptacion'
  const item = offered(page)
  await item.waitFor()
  check(day && hour && price && await item.locator('.board-date').filter({ hasText: hour }).count() === 1 &&
    await item.locator('dd').first().innerText() === price, 'oferta_incorrecta')
  if (await button(item, 'Aceptar').count()) {
    await button(item, 'Aceptar').click()
    await submit(page, button(dialog(page), 'Sí, aceptar oferta'))
  }
  await item.getByText('Aceptada · Falta el pago', { exact: true }).waitFor()
}

async function decline() {
  const page = await board(client, true)
  stage = 'pago_pendiente'
  await button(offered(page), 'Confirmar y pagar').click()
  const form = dialog(page)
  await form.locator('.pd-options summary').click()
  await form.locator('label').filter({ hasText: 'Pendiente' }).click()
  await button(form, 'Simular pago de ' + price).click()
  await button(form, 'Rechazar pago').click()
  stage = 'rechazo_simulado'
  await form.getByRole('alert').filter({ hasText: 'No se creó la reserva' }).waitFor()
  await button(form, 'Reintentar').click()
  await button(form, 'Simular pago de ' + price).waitFor()
  await closeDialog(page)
  await nav(page, client.agenda)
  await page.getByRole('heading', { name: client.agenda, exact: true }).waitFor()
  const rows = page.locator('main .bk-row-main').filter({ hasText: title })
  check(!await rows.filter({ hasText: hour + ' h' }).count(), 'reserva_tras_rechazo')
}

async function pay() {
  const page = await board(client, true)
  stage = 'pago_simulado'
  const item = offered(page)
  await item.waitFor()
  if (await button(item, 'Confirmar y pagar').count()) {
    await button(item, 'Confirmar y pagar').click()
    await button(dialog(page), /^Débito/).click()
    await submit(page, button(dialog(page), 'Simular pago de ' + price))
  } else {
    await button(item, /^Ver reserva AT-/).click()
  }
  const detail = dialog(page)
  await detail.getByText('Confirmada', { exact: true }).waitFor()
  const code = await detail.locator('.bk-heading small').innerText()
  check(/^AT-\d+$/.test(code) && (!booking || code === booking), 'referencia_incorrecta')
  booking = code
  await closeDialog(page)
}

async function detail(user) {
  check(booking && day && hour, 'falta_reserva')
  const page = await reload(user)
  stage = 'agenda'
  await nav(page, user.agenda)
  const row = page.locator('main .bk-row-main').filter({ hasText: title }).filter({ hasText: booking })
  await row.waitFor()
  check(await row.locator('time').getAttribute('datetime') === day &&
    (await row.locator('.bk-summary small').innerText()).endsWith(hour + ' h · ' + booking), 'agenda_incorrecta')
  await row.click()
  const view = dialog(page)
  check(await view.locator('.bk-heading small').innerText() === booking &&
    (await view.locator('.bk-amounts > div').first().innerText()).includes(price), 'detalle_incorrecto')
  return view
}

async function notices(user, cancelled) {
  const { page } = user
  stage = 'avisos'
  await button(page, /^Notificaciones,/).click()
  const inbox = dialog(page)
  await inbox.locator('.ni-open strong').first().waitFor()
  const subjects = await inbox.locator('.ni-open strong').allTextContents()
  for (const [subject, count] of [['Reserva confirmada', 1], ['Reserva cancelada', Number(cancelled)]]) {
    check(subjects.filter(text => text === subject + ' · ' + booking).length === count, 'avisos_incorrectos')
  }
  const refunds = inbox.locator('.ni-open').filter({
    has: page.getByText('Reserva cancelada · ' + booking, { exact: true }),
  }).locator('.ni-body').filter({ hasText: 'Se simuló el reembolso completo.' })
  check(await refunds.count() === Number(cancelled && user === client), 'reembolso_incorrecto')
  await closeDialog(page)
  await button(page, 'Notificaciones, 0 sin leer').waitFor()
}

async function observe(cancelled = false) {
  for (const user of accounts) {
    const view = await detail(user)
    stage = 'estado'
    await view.getByText(cancelled ? 'Cancelada' : 'Confirmada', { exact: true }).waitFor()
    check(await button(view, 'Contactar por WhatsApp').count() === Number(!cancelled), 'contacto_incorrecto')
    const amount = user === client
      ? (cancelled ? 'Total reembolsado' : 'Total pagado')
      : (cancelled ? 'Pago anulado' : 'Tu ingreso líquido')
    await view.getByText(amount, { exact: true }).waitFor()
    await closeDialog(user.page)
    await notices(user, cancelled)
  }
  const form = await hours()
  check(await button(form, hour).count() === Number(cancelled), 'disponibilidad_incorrecta')
  await closeDialog(client.page)
}

async function cancel() {
  const view = await detail(client)
  stage = 'cancelacion'
  if (!await view.getByText('Cancelada', { exact: true }).count()) {
    await button(view, 'Cancelar reserva').click()
    await submit(client.page, button(view, 'Sí, cancelar reserva'))
  }
  await view.getByText('Cancelada', { exact: true }).waitFor()
  await closeDialog(client.page)
}

async function closePost() {
  const page = await board(provider)
  stage = 'cierre_aviso'
  const item = post(page)
  if (!await item.count()) return
  if (await button(item, 'Cerrar aviso').count()) {
    await button(item, 'Cerrar aviso').click()
    await submit(page, button(dialog(page), 'Sí, cerrar aviso'))
  }
  await item.getByText('Aviso cerrado', { exact: true }).waitFor()
}

async function logout(user) {
  const { page } = user
  stage = 'salida'
  if (!page || page.isClosed()) return
  if (await dialog(page).isVisible()) await closeDialog(page)
  const target = page.locator('footer, .pilot-access')
  const leave = button(target, 'Cerrar sesión')
  if (await leave.isVisible()) {
    await submit(page, leave, 'logout')
    await button(page, 'Iniciar sesión').waitFor()
  }
}

async function relog() {
  for (const user of accounts) {
    await logout(user)
    await login(user)
    await accountButton(user).waitFor()
    await detail(user)
    await closeDialog(user.page)
  }
}

async function second() {
  check(booking && hour === '10:00', 'falta_primera_reserva')
  const view = await detail(client)
  check(await view.getByText('Cancelada', { exact: true }).isVisible(), 'primera_reserva_vigente')
  await closeDialog(client.page)
  hour = '11:00'
  booking = undefined
}

const commands = { start, locked, publish, timing, offer, accept, decline, pay, relog, observe, cancel, verify: () => observe(true), second, close: closePost }

// Las páginas y las fichas siguen en este proceso. Incluso si una acción se
// interrumpe, el siguiente comando verá la misma reserva y las mismas cuentas.
export async function execute(command, session) {
  accounts = session.accounts
  ;[provider, client] = accounts
  ;({ title, browser, day, hour, price, booking } = session)
  if (command === 'exit') {
    const results = await Promise.allSettled(accounts.map(logout))
    await browser?.close()
    console.log(results.every(r => r.status === 'fulfilled') ? 'OK exit' : 'ERROR salida')
    return
  }
  if (!Object.hasOwn(commands, command)) { console.log('ERROR comando'); return }
  stage = command
  try {
    await commands[command]()
    console.log('OK', command)
  } catch (error) {
    // Los mensajes de Playwright pueden incluir valores de formulario.
    const line = error.stack?.match(/qa-board-ui\.mjs(?:\?revision=\d+)?:(\d+)/)?.[1]
    console.log('ERROR', command, stage, error instanceof CheckError ? error.message : 'revisar_interfaz', line ?? '')
  } finally {
    Object.assign(session, { browser, day, hour, price, booking })
  }
}

async function main() {
  const runId = randomBytes(6).toString('hex')
  const session = {
    title: 'Ensayo de agenda QA ' + randomBytes(5).toString('hex').replace(/\d/g, d => 'ghijklmnop'[d]),
    accounts: [
      { name: 'Prestador Ensayo QA', alias: 'qa_p_' + runId, phone: '900000091', agenda: 'Mi agenda' },
      { name: 'Cliente Ensayo QA', alias: 'qa_c_' + runId, phone: '900000092', agenda: 'Mis reservas' },
    ],
  }
  const input = createInterface({ input: process.stdin, terminal: false })
  let run = execute
  let revision = 0
  try {
    for await (const line of input) {
      const command = line.trim()
      if (command === 'exit') break
      if (command === 'info') { console.log('RUN_ID=' + runId); continue }
      if (command === 'reload') {
        try {
          const next = await import(import.meta.url + '?revision=' + ++revision)
          check(typeof next.execute === 'function', 'ejecutor')
          run = next.execute
          console.log('OK reload')
        } catch {
          console.log('ERROR reload')
        }
        continue
      }
      await run(command, session)
    }
  } finally {
    input.close()
    await run('exit', session)
  }
}

if (import.meta.main) await main()
