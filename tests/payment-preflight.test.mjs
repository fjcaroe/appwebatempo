import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { checkPaymentSandbox } from '../scripts/check-payment-sandbox.mjs'

const env = { MP_TEST_ACCESS_TOKEN: 'APP_USR-' + randomUUID(), MP_TEST_PAYER_EMAIL: 'test_user_175@testuser.com' }
const seller = { id: 109, site_id: 'MLC', country_id: 'CL', tags: ['test_user'], email: 'test_user_109@testuser.com' }
const qa = ['--qa']

test('El verificador no admite credenciales como argumentos ni llama con configuración incompleta', async () => {
  let calls = 0
  const request = () => { calls++ }
  for (const [args, config] of [[[], env], [['--qa', 'ejemplo'], env], [qa, {}],
    [qa, { ...env, MP_TEST_PAYER_EMAIL: '' }], [qa, { ...env, MP_TEST_ACCESS_TOKEN: '' }]]) {
    assert.equal((await checkPaymentSandbox(args, config, request)).code, 2)
  }
  assert.equal(calls, 0)
})

test('La preparación del sandbox se limita a dos lecturas. No crea ni consulta órdenes', async () => {
  const calls = []
  const result = await checkPaymentSandbox(qa, env, async (url, init) => {
    calls.push([url, init.method, init.redirect, init.body])
    return Response.json(calls.length === 1 ? seller : [{ payment_type_id: 'credit_card', status: 'active' }])
  })
  assert.deepEqual(calls, ['/users/me', '/v1/payment_methods'].map(path =>
    ['https://api.mercadopago.com' + path, 'GET', 'error', undefined]))
  assert.equal(result.code, 0)
  assert.match(result.message, /No se creó una orden/)
  for (const value of [...Object.values(env), seller.email]) assert.ok(!result.message.includes(value))
})

test('La verificación rechaza un vendedor real, una respuesta sin tarjetas y los errores internos', async () => {
  const reasons = new Set()
  for (const request of [
    async url => Response.json(url.endsWith('/me') ? { ...seller, tags: [] } : [{ payment_type_id: 'debit_card', status: 'active' }]),
    async url => Response.json(url.endsWith('/me') ? seller : [{ payment_type_id: 'credit_card', status: 'inactive' }]),
    async url => Response.json(url.endsWith('/me') ? seller : []),
    async () => { throw new Error(Object.values(env).join(' ')) },
  ]) {
    const result = await checkPaymentSandbox(qa, env, request)
    assert.equal(result.code, 1)
    reasons.add(result.message)
  }
  assert.equal(reasons.size, 1)
  assert.equal([...reasons][0], 'No se pudo validar el entorno de prueba. Mantén Checkout Pro desactivado.')
})
