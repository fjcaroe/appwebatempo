// Checkout Pro vía Orders. Este cliente es exclusivo para las pruebas de Sengo en Chile.
const api = 'https://api.mercadopago.com'
const checkout = 'https://www.mercadopago.cl/checkout/v1/redirect?order_id='
const referenceId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const scopedId = /^sg2_[\w-]{43}$/
const testOrder = /^ORDTST[A-Z0-9]{26}$/
const cardTypes = new Map([['debit_card', 'debit'], ['credit_card', 'credit']])
const failure = () => Error('No se pudo verificar la operación de prueba de Mercado Pago.')
const requireValid = condition => { if (!condition) throw failure() }
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value)
const object = value => !!value && typeof value === 'object' && !Array.isArray(value)
export const validRequestId = value => matches(referenceId,value)
export class OrderConflict extends Error {}
// En Chile no hay centavos. Algunas respuestas representan los pesos con decimales nulos.
const sameAmount = (value, expected) =>
  matches(/^(0|[1-9][0-9]{0,6})(\.0{1,2})?$/, value) && Number(value) === expected

function exclusions(methods) {
  requireValid(Array.isArray(methods))
  const blocked = new Set(['account_money', 'wallet'])
  let cards = false
  for (const method of methods) {
    const type = method?.payment_type_id
    requireValid(matches(/^[a-z_]{1,50}$/, type))
    if (cardTypes.has(type)) cards ||= method.status === 'active'
    else blocked.add(type === 'digital_wallet' ? 'wallet' : type)
  }
  requireValid(cards)
  return [...blocked].sort((a, b) => a.localeCompare(b, 'en'))
}

function verifyOrder(order, { reference, amount }, seller) {
  requireValid(object(order) && matches(testOrder, order.id) &&
    order.type === 'online' && order.processing_mode === 'manual' &&
    order.country_code === 'CHL' && order.currency === 'CLP' && order.user_id === seller &&
    order.external_reference === reference && sameAmount(order.total_amount, amount) &&
    (order.live_mode === undefined || order.live_mode === false) &&
    (order.checkout_url === undefined || order.checkout_url === checkout + order.id))
}

function paymentStatus(order, amount) {
  const { status, status_detail: detail, transactions = {} } = order
  requireValid(object(transactions) && matches(/^[a-z_]{1,100}$/, detail))
  const { payments = [], refunds = [], chargebacks = [] } = transactions
  requireValid(Array.isArray(payments) && Array.isArray(refunds) && Array.isArray(chargebacks))
  if (['refunded', 'charged_back'].includes(status) || (status === 'processed' && detail === 'partially_refunded')) {
    return { status: 'rejected' }
  }
  requireValid(!refunds.length && !chargebacks.length)
  if (status === 'processed') {
    requireValid(detail === 'accredited' && sameAmount(order.total_paid_amount, amount) && payments.length === 1)
    const payment = payments[0]
    const card = cardTypes.get(payment?.payment_method?.type)
    requireValid(card && payment.status === 'processed' && payment.status_detail === 'accredited' &&
      sameAmount(payment.amount, amount) && sameAmount(payment.paid_amount, amount) &&
      (payment.confirmed_amount === undefined || sameAmount(payment.confirmed_amount, amount)) &&
      (payment.currency === undefined || payment.currency === 'CLP') &&
      (payment.live_mode === undefined || payment.live_mode === false))
    return { status: 'approved', card }
  }
  requireValid(sameAmount(order.total_paid_amount, 0) && detail !== 'accredited' &&
    payments.every(p => object(p) && p.status !== 'processed' && p.status_detail !== 'accredited' &&
      (p.paid_amount === undefined || sameAmount(p.paid_amount, 0))))
  if (['failed', 'canceled', 'expired'].includes(status)) return { status: 'rejected' }
  requireValid((status === 'created' && detail === 'created') ||
    (status === 'processing' && ['in_process', 'pending_review_manual'].includes(detail)) ||
    (status === 'action_required' && ['waiting_capture', 'waiting_payment'].includes(detail)))
  return { status: 'pending' }
}

// Si se perdió la respuesta de creación y el reintento informa conflicto,
// buscar una sola coincidencia. Nunca emitir otro POST ni cambiar la clave.
async function recoverOrder(call, {reference,amount}, seller) {
  const end = Date.now()
  const filter = new URLSearchParams({
    begin_date:new Date(end - 30 * 86400000).toISOString(), end_date:new Date(end).toISOString(),
    external_reference:reference, page:'1', page_size:'2',
  })
  const {data,paging} = await call('/v1/orders?' + filter)
  if (!Array.isArray(data) || data.length!==1 || paging?.total!=='1' ||
      paging.total_pages!=='1' || paging.offset!=='0') throw new OrderConflict()
  const match = data[0]
  requireValid(matches(testOrder,match?.id) && match.external_reference===reference &&
    match.user_id===seller && match.currency==='CLP' && sameAmount(match.total_amount,amount) &&
    match.type==='online' && match.processing_mode==='manual' &&
    (match.live_mode===undefined || match.live_mode===false))
  if (match.status!=='created') throw new OrderConflict()
  const order = await call('/v1/orders/' + match.id)
  requireValid(order?.id===match.id)
  verifyOrder(order,{reference,amount},seller)
  if (order.status!=='created') throw new OrderConflict()
  // La consulta por ID puede omitir checkout_url. Se conoce el dominio
  // chileno y solo se admite el identificador de prueba ya verificado.
  return {...order,checkout_url:checkout + order.id}
}

function validateInput({reference, amount, orderId, idempotencyKey = reference}, mode) {
  const scoped = matches(scopedId,reference)
  requireValid((scoped || validRequestId(reference)) &&
    Number.isSafeInteger(amount) && amount > 0 && amount <= 9_999_999)
  if (mode==='inspect') requireValid(matches(testOrder,orderId))
  else requireValid(scoped ? matches(scopedId,idempotencyKey) : idempotencyKey===reference)
}

export function createMercadoPago({ token, origin, payerEmail, request = fetch } = {}) {
  requireValid(origin === 'https://sengo-qa.stepsapp.cl' &&
    matches(/^APP_USR-[A-Za-z0-9_-]{20,512}$/, token) &&
    matches(/^test_user_[0-9]{1,20}@testuser\.com$/, payerEmail) && typeof request === 'function')
  const returnUrl = origin + '/?retorno=mp'

  async function execute(mode, input = {}) {
    const controller = new AbortController()
    let timer
    const idempotencyKey = input?.idempotencyKey ?? input?.reference
    async function call(path, body) {
      controller.signal.throwIfAborted()
      const response = await request(api + path, {
        method: body ? 'POST' : 'GET', signal: controller.signal, redirect: 'error', credentials: 'omit',
        headers: {
          Accept: 'application/json', Authorization: 'Bearer ' + token,
          ...(body ? { 'Content-Type': 'application/json', 'X-Idempotency-Key': idempotencyKey } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      requireValid(!response.redirected)
      if (body && response.status===409 && matches(scopedId,input.reference)) {
        await response.body?.cancel()
        throw new OrderConflict()
      }
      requireValid(response.status === (body ? 201 : 200))
      return response.json()
    }
    async function run() {
      if (mode!=='preflight') validateInput(input,mode)
      const { reference, amount, orderId } = input

      // APP_USR es común a prueba y producción. No crear órdenes sin verificar
      // al vendedor sintético y su país directamente con el proveedor.
      const me = await call('/users/me')
      requireValid(me.site_id === 'MLC' && me.country_id === 'CL' && Array.isArray(me.tags) &&
        me.tags.includes('test_user') && matches(/^[^\s@]{1,64}@[^\s@]{1,253}$/,me.email) &&
        me.email.toLowerCase() !== payerEmail &&
        (Number.isSafeInteger(me.id) && me.id > 0 || matches(/^[1-9][0-9]{0,19}$/, me.id)))
      const seller = String(me.id)
      if (mode==='inspect') {
        const order = await call('/v1/orders/' + orderId)
        verifyOrder(order, { reference, amount }, seller)
        requireValid(order.id === orderId)
        return paymentStatus(order, amount)
      }
      const blocked = exclusions(await call('/v1/payment_methods'))
      if (mode==='preflight') return true
      const description = 'Reserva de prueba de Sengo'
      // La moneda viene determinada por el país del vendedor. Validar CLP en ambas respuestas.
      const order = await call('/v1/orders', {
        type: 'online', processing_mode: 'manual', external_reference: reference,
        total_amount: String(amount), description, payer: { email: payerEmail },
        items: [{ title: description, quantity: 1, unit_price: String(amount) }],
        config: {
          online: { success_url: returnUrl, failure_url: returnUrl, pending_url: returnUrl, auto_return: 'all' },
          payment_method: { not_allowed_types: blocked, max_installments: 1 },
        },
      }).catch(error => {
        if (!(error instanceof OrderConflict)) throw error
        return recoverOrder(call,{reference,amount},seller)
      })
      verifyOrder(order, { reference, amount }, seller)
      requireValid(order.status === 'created' && order.checkout_url === checkout + order.id &&
        paymentStatus(order, amount).status === 'pending')
      return { orderId: order.id, checkoutUrl: checkout + order.id }
    }
    try {
      // El plazo cubre todo el flujo, incluso la descarga de los cuerpos de respuesta.
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(failure()), 12_000) })
      return await Promise.race([run(), timeout])
    } catch (error) {
      if (error instanceof OrderConflict) throw error
      throw failure()
    } finally {
      clearTimeout(timer)
      controller.abort()
    }
  }
  return {
    preflight: () => execute('preflight'),
    create: input => execute('create',input),
    inspect: input => execute('inspect',input),
  }
}
