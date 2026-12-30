import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { attachCoverage, build } from '../scripts/coverage-client.mjs'
import { JSDOM, VirtualConsole } from 'jsdom'

const bundle = await build({
  stdin: {
    loader: 'tsx', resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `
      import { createRoot } from 'react-dom/client'
      import { flushSync } from 'react-dom'
      import PaymentDemo from './features/payments/PaymentDemo'
      import { ServicesProvider } from './shared/services'
      import { createPilotServices } from './app/services'
      const services = createPilotServices()
      const root = createRoot(document.getElementById('root'))
      window.render = props => flushSync(() => root.render(<ServicesProvider value={services}><PaymentDemo {...props} /></ServicesProvider>))
    `,
  },
  bundle: true, write: false, outdir: 'test', jsx: 'automatic', minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
})
const code = bundle.outputFiles.find(f => f.path.endsWith('.js')).text

function mount(t, options = {}) {
  const errors = []
  const log = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', error => errors.push(error))
  const { window } = new JSDOM('<div id="root" class="checkout"></div>', { runScripts: 'outside-only', virtualConsole })
  t.after(() => {
    window.close()
    assert.deepEqual(errors, [])
  })
  window.fetch = () => { throw Error('La simulación no debe consultar al proveedor') }
  attachCoverage(window)
  window.eval(code)
  const props = {
    amount: 24990, disabled: false, busy: false, hosted: false, blocked: false,
    onApproved: card => { log.push(card) }, onHosted: () => { log.push('hosted') }, ...options,
  }
  const render = values => window.render(Object.assign(props, values))
  render({})
  const query = selector => window.document.querySelector(selector)
  const button = name => {
    const node = [...window.document.querySelectorAll('button')].find(b => name.test(b.textContent))
    assert.ok(node, 'Falta el botón ' + name)
    return node
  }
  const click = async name => {
    button(name).click()
    await pause(0)
  }
  const choose = async value => {
    if (!query('details').open) query('summary').click()
    query('input[value=' + value + ']').click()
    await pause(0)
    assert.equal(query('input:checked').value, value)
  }
  return { log, query, click, button, choose, render }
}

test('El simulador parte en crédito aprobado y el doble clic en pago solo crea una solicitud', async t => {
  const { log, query, button } = mount(t)
  assert.ok(button(/^Crédito/).matches('.pay-card[aria-pressed=true]'))
  assert.equal(query('input:checked').value, 'approved')
  assert.match(query('#root').textContent, /Simulación local.*Mercado Pago/)
  assert.equal(query('a, form, iframe, input:not([type=radio])'), null)
  assert.equal(query('.pd-hosted'), null)
  const pay = button(/^Simular pago de \$24\.990$/)
  pay.click()
  pay.click()
  await pause(0)
  assert.deepEqual(log, ['credit'])
  assert.equal(pay.disabled, true)
})

test('Un pago rechazado permite reintentar sin reservar hasta otra aprobación explícita', async t => {
  const { log, query, click, choose } = mount(t)
  await choose('rejected')
  await click(/^Simular pago/)
  assert.match(query('[role=alert]').textContent, /Pago rechazado.*No se creó la reserva/)
  await click(/^Reintentar/)
  assert.equal(query('input:checked').value, 'approved')
  assert.deepEqual(log, [])
  await click(/^Débito/)
  await click(/^Simular pago/)
  assert.deepEqual(log, ['debit'])
})

test('Una operación pendiente requiere aprobar o rechazar y conserva la tarjeta seleccionada', async t => {
  const { log, query, click, button, choose } = mount(t, { hosted:true })
  await click(/^Débito/)
  await choose('pending')
  await click(/^Simular pago/)
  assert.match(query('[role=status]').textContent, /Pago pendiente/)
  assert.equal(query('.pd-hosted'), null)
  assert.equal(button(/^Crédito/).disabled, true)
  assert.deepEqual(log, [])
  await click(/^Rechazar pago/)
  assert.match(query('[role=alert]').textContent, /Pago rechazado/)
  await click(/^Reintentar/)
  await choose('pending')
  await click(/^Simular pago/)
  assert.deepEqual(log, [])
  await click(/^Aprobar pago/)
  assert.deepEqual(log, ['debit'])
})

test('Checkout Pro requiere una acción independiente y bloquea otros intentos durante el retorno externo', async t => {
  const { render, log, query, button } = mount(t, { hosted:true })
  const external = button(/^Abrir Checkout Pro de prueba/)
  const local = button(/^Simular pago/)
  for (const flag of ['busy','disabled']) {
    render({ [flag]:true })
    assert.ok(local.disabled && external.disabled && query('.pay-card').disabled && query('input').disabled)
    local.click()
    external.click()
    render({ [flag]:false })
  }
  assert.deepEqual(log, [])
  external.click()
  local.click()
  external.click()
  assert.deepEqual(log, ['hosted'])
  render({blocked:true})
  assert.match(query('[role=status]').textContent,/operación pendiente en Checkout Pro/)
  assert.equal(query('button'), null)
})
