import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createMercadoPago } from '../deploy/mercadopago.mjs'

// Todo el tráfico se intercepta en memoria. No se leen credenciales del entorno.
const origin = 'https://sengo-qa.stepsapp.cl'
const payerEmail = 'test_user_1000@testuser.com'
const token = 'APP_USR-' + randomUUID()
const reference = randomUUID()
const amount = 24990
const orderId = 'ORDTST01KS5AJ6HTK2HRQ3XJ3C2JCKP9'
const checkoutUrl = 'https://www.mercadopago.cl/checkout/v1/redirect?order_id=' + orderId
const args = { reference, amount, orderId }
const api = 'https://api.mercadopago.com'
const seller = { id:2000, country_id:'CL', site_id:'MLC', tags:['test_user'], email:'test_user_2000@testuser.com' }
const methods = ['debit_card','credit_card','digital_wallet','ticket','ticket','bank_transfer'].map(payment_type_id => ({payment_type_id,status:'active'}))
const created = {
  id:orderId, user_id:'2000', country_code:'CHL', currency:'CLP', type:'online', processing_mode:'manual',
  total_amount:'24990', total_paid_amount:'0', external_reference:reference, checkout_url:checkoutUrl,
  status:'created', status_detail:'created', client_token:'no-devolver',
}
const payment = {
  status:'processed', status_detail:'accredited', amount:'24990.00', paid_amount:'24990.00',
  payment_method:{ type:'credit_card', token:'no-devolver' },
}
const paid = {
  ...created, total_paid_amount:'24990', status:'processed', status_detail:'accredited',
  transactions:{ payments:[payment] },
}
const generic = /^Error: No se pudo verificar la operación de prueba de Mercado Pago\.$/
function setup({ order=created, merchant=seller, list=methods } = {}) {
  const calls = []
  const request = async (url, options) => {
    calls.push({ url, ...options })
    if (url === api + '/users/me') return Response.json(merchant)
    if (url === api + '/v1/payment_methods') return Response.json(list)
    if (url === api + '/v1/orders' && options.method === 'POST') return Response.json(order, { status:201 })
    if (url === api + '/v1/orders/' + orderId && options.method === 'GET') return Response.json(order)
    throw Error('Solicitud inesperada')
  }
  return { client:createMercadoPago({origin,token,payerEmail,request}), calls }
}

test('Checkout Pro crea una orden manual de prueba, restringe medios y conserva la clave de reintento', async () => {
  const { client,calls } = setup()
  const input = { reference, amount, email:'ajeno@example.test', phone:'privado', status:'approved' }
  assert.deepEqual(await client.create(input), { orderId,checkoutUrl })
  assert.deepEqual(calls.map(c => c.url), ['/users/me','/v1/payment_methods','/v1/orders'].map(path => api + path))
  assert.ok(calls.every(c => c.redirect === 'error' && c.credentials === 'omit' &&
    c.signal instanceof AbortSignal && c.headers.Authorization === 'Bearer ' + token))
  const post = calls.at(-1)
  const body = JSON.parse(post.body)
  assert.equal(post.headers['X-Idempotency-Key'],reference)
  assert.equal(body.processing_mode,'manual')
  assert.equal(body.type,'online')
  assert.equal(body.external_reference,reference)
  assert.equal(body.total_amount,'24990')
  assert.deepEqual(body.items,[{title:body.description,quantity:1,unit_price:'24990'}])
  assert.deepEqual(body.payer,{email:payerEmail})
  assert.doesNotMatch(post.body,/privado|example\.test|approved|transactions|APP_USR/)
  const back = origin + '/?retorno=mp'
  assert.deepEqual(body.config.online,{success_url:back,failure_url:back,pending_url:back,auto_return:'all'})
  assert.deepEqual(body.config.payment_method,{max_installments:1,not_allowed_types:['account_money','bank_transfer','ticket','wallet']})
  await client.create(input)
  assert.equal(post.headers['X-Idempotency-Key'],calls.at(-1).headers['X-Idempotency-Key'])
  assert.equal(post.body,calls.at(-1).body)
})

test('Solo un vendedor chileno marcado por el proveedor como usuario de prueba puede operar', async () => {
  for (const patch of [
    {token:'TEST-' + randomUUID()},{token:token + '\r\nX:'},{origin:'http://sengo-qa.stepsapp.cl'},
    {origin:origin + '.example.test'},{payerEmail:seller.email + '.example.test'},{payerEmail:'persona@example.test'},
  ]) assert.throws(() => createMercadoPago({origin,token,payerEmail,request:async()=>{},...patch}),generic)
  for (const change of [
    {tags:[]},{tags:'test_user'},{tags:['real_user']},{site_id:'MLA'},{country_id:'AR'},{email:payerEmail},{id:null},
    {email:payerEmail.toUpperCase()},{email:undefined},{email:' '},{email:null},
  ]) {
    const {client,calls}=setup({merchant:{...seller,...change}})
    await assert.rejects(client.preflight(),generic)
    await assert.rejects(client.create(args),generic)
    await assert.rejects(client.inspect(args),generic)
    assert.ok(calls.every(c => c.url === api + '/users/me'))
  }
  for (const method of [
    {payment_type_id:'ticket',status:'active'}, {payment_type_id:'debit_card',status:'inactive'},
    {payment_type_id:'credit_card'},
  ]) {
    const {client,calls}=setup({list:[method]})
    await assert.rejects(client.preflight(),generic)
    await assert.rejects(client.create(args),generic)
    assert.ok(!calls.some(c=>c.method==='POST'))
  }
})

test('La preparación exige una tarjeta activa y aborta si la segunda consulta supera el plazo compartido', async t => {
  const {client}=setup({list:[{payment_type_id:'credit_card',status:'active'}]})
  assert.equal(await client.preflight(),true)
  t.mock.timers.enable({apis:['setTimeout']})
  const started = Promise.withResolvers()
  const request = (url,{signal}) => {
    if (url===api+'/users/me') {
      t.mock.timers.tick(8000)
      return Response.json(seller)
    }
    started.resolve(signal)
    return new Promise(()=>{})
  }
  const pending = createMercadoPago({origin,token,payerEmail,request}).preflight()
  const signal = await started.promise
  assert.equal(signal.aborted,false)
  t.mock.timers.tick(4000)
  await assert.rejects(pending,generic)
  assert.equal(signal.aborted,true)
})

test('Rechaza importes, referencias e identificadores inválidos antes de iniciar solicitudes', async () => {
  const {client,calls}=setup()
  for(const change of [{amount:0},{amount:1.1},{amount:10_000_000},{amount:'24990'},{reference:'AT-123'}]) {
    await assert.rejects(client.create({...args,...change}),generic)
    await assert.rejects(client.inspect({...args,...change}),generic)
  }
  for(const bad of [orderId.replace('TST',''),orderId+'/../',orderId+'?id=1',null])
    await assert.rejects(client.inspect({...args,orderId:bad}),generic)
  await assert.rejects(client.create({...args,idempotencyKey:randomUUID()}),generic)
  await assert.rejects(client.create({...args,reference:'sg2_'+'x'.repeat(43),idempotencyKey:'otro\r\n'}),generic)
  assert.equal(calls.length,0)
})

test('Ni la creación ni la consulta aceptan órdenes ajenas, productivas o con redirecciones alteradas', async () => {
  for (const change of [
    { country_code:'ARG' },{currency:'USD'},{live_mode:true},{external_reference:randomUUID()},{user_id:'3000'},
    {id:orderId.replace('TST','')},{type:'point'},{processing_mode:'automatic'},{total_amount:'24990.01'},
    {checkout_url:checkoutUrl.replace('.cl/', '.cl.example.test/')},{checkout_url:checkoutUrl + '&next=1'},
    {checkout_url:checkoutUrl.replace('https:', 'http:')},{checkout_url:checkoutUrl.replace('TST','')},
    {checkout_url:checkoutUrl.replace('www.','fake@www.')},
  ]) {
    await assert.rejects(setup({order:{...created,...change}}).client.create(args),generic)
    await assert.rejects(setup({order:{...paid,...change}}).client.inspect(args),generic)
  }
  await assert.rejects(setup({order:{...created,checkout_url:undefined}}).client.create(args),generic)
  await assert.rejects(setup({order:{...paid,id:orderId.slice(0,-1)+'8',checkout_url:undefined}}).client.inspect(args),generic)
})

test('La consulta valida la acreditación para crédito y débito sin confiar en datos del retorno', async () => {
  for (const card of ['debit','credit']) {
    const order={...paid,transactions:{payments:[{...payment,payment_method:{type:card+'_card'}}]}}
    const {client,calls}=setup({order})
    assert.deepEqual(await client.inspect({...args,status:'failed'}),{status:'approved',card})
    assert.equal(calls.at(-1).url,api+'/v1/orders/'+orderId)
    assert.ok(calls.every(c => c.method==='GET' && !c.body))
  }
  for (const [status,status_detail,expected] of [
    ['created','created','pending'],['processing','in_process','pending'],['action_required','waiting_capture','pending'],
    ['failed','rejected_by_issuer','rejected'],['canceled','canceled','rejected'],['expired','expired','rejected'],
    ['processed','partially_refunded','rejected'],['refunded','refunded','rejected'],['charged_back','in_process','rejected'],
  ]) {
    const {client}=setup({order:{...created,status,status_detail}})
    assert.deepEqual(await client.inspect({...args,status:'approved',card:'credit'}),{status:expected})
  }
})

test('No acredita pagos parciales, inconsistentes, sin tarjeta o con más de una transacción', async () => {
  for (const change of [
    {status:'created'},{status_detail:'processing_error'},{total_paid_amount:'24989'},{transactions:{}},
    {transactions:{payments:[payment,payment]}},{transactions:{payments:[payment],refunds:[{}]}},
    {transactions:{payments:[payment],chargebacks:[{}]}},
    ...[{amount:'24991'},{confirmed_amount:'15'},{paid_amount:'24989'},{status:'processing'},{status_detail:'in_process'},
      {payment_method:{type:'account_money'}},{currency:'ARS'},{live_mode:true}].map(patch => ({
        transactions:{payments:[{...payment,...patch}]},
      })),
  ]) await assert.rejects(setup({order:{...paid,...change}}).client.inspect(args),generic)
})

test('Los errores externos quedan ocultos y las solicitudes bloqueadas se abortan dentro del plazo', async t => {
  for (const request of [
    async()=>{throw Error(token)}, async()=>Response.json({token},{status:401}),
    async()=>new Response('texto ajeno'),async()=>({status:200,redirected:true,json:async()=>seller}),
  ]) await assert.rejects(createMercadoPago({origin,token,payerEmail,request}).create(args),generic)
  t.mock.timers.enable({apis:['setTimeout']})
  let signal
  const request = (_,opts)=>{ signal=opts.signal; return new Promise(()=>{}) }
  const pending = createMercadoPago({origin,token,payerEmail,request}).inspect(args)
  t.mock.timers.tick(12000)
  await assert.rejects(pending,generic)
  assert.equal(signal.aborted,true)
})
