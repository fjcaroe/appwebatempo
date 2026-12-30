import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { createPreview } from '../deploy/server.mjs'

const origin = 'https://sengo-qa.stepsapp.cl'
const url = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co'
const key = 'sb_publishable_local_only_test'
const account = randomUUID()
const access = 'test.' + Buffer.from(JSON.stringify({ sub:account })).toString('base64url') + '.test'
const session = {
  Cookie:'__Host-atempo-access=' + access, 'X-Atempo-Profile':account, 'X-Atempo-Role':'client',
}
const intent = { requestId:randomUUID(), serviceId:'service1', areaId:'area1', price:24990, date:'2026-12-30', time:'10:00' }
const orderId = 'ORDTST01KS5AJ6HTK2HRQ3XJ3C2JCKP9'
const checkoutUrl = 'https://www.mercadopago.cl/checkout/v1/redirect?order_id=' + orderId
const marker = '<meta name="sengo-checkout-pro" content="test">'

// Solo el tráfico del navegador a la pasarela usa HTTP local. Ambos proveedores se simulan.
async function local(t, enabled = true) {
  const token = 'APP_USR-' + randomUUID()
  const payerEmail = 'test_user_1234@testuser.com'
  const actorId = randomUUID()
  const state = {
    actorId, accountId:account, users:[{ id:actorId, role:'client' }],
    services:[{ id:'service1', active:true, price:24990 }], areas:[{ id:'area1', active:true }],
    availability:[{ serviceId:'service1', areaId:'area1', slots:['2026-12-30T10:00'] }],
  }
  const sql = [], mp = []
  const fixture = { status:'created', conflict:false }
  let order
  const request = async (target, options) => {
    const method = target.slice((url + '/rest/v1/rpc/').length)
    sql.push({ method, body:JSON.parse(options.body), auth:options.headers.Authorization })
    if (method === 'atempo_as' || method === 'atempo_state') return Response.json(state)
    if (method === 'atempo_book_once') {
      if (fixture.conflict) return Response.json({code:'P0001', message:'detalle interno'}, {status:400})
      return Response.json({id:'AT-100', state})
    }
    throw Error('RPC inesperada')
  }
  const mercadoPago = {
    token, payerEmail,
    request:async (target, options) => {
      const path = new URL(target).pathname
      mp.push({ path, method:options.method, body:options.body })
      if (path === '/users/me') return Response.json({id:2000,site_id:'MLC',country_id:'CL',tags:['test_user']})
      if (path === '/v1/payment_methods') return Response.json([{payment_type_id:'debit_card'}])
      if (path === '/v1/orders' && options.method === 'POST') {
        const body = JSON.parse(options.body)
        order = {
          id:orderId, type:'online', processing_mode:'manual', country_code:'CHL', currency:'CLP',
          user_id:'2000', total_amount:body.total_amount, total_paid_amount:'0', checkout_url:checkoutUrl,
          external_reference:body.external_reference, status:'created', status_detail:'created',
        }
        return Response.json(order, {status:201})
      }
      if (path === '/v1/orders/' + orderId && options.method === 'GET') {
        if (fixture.status === 'failed')
          return Response.json({...order, status:'failed', status_detail:'rejected_by_issuer'})
        if (fixture.status === 'processed') {
          const payment = {status:'processed', status_detail:'accredited', amount:'24990', paid_amount:'24990',
            payment_method:{type:'debit_card'}}
          return Response.json({...order, status:'processed', status_detail:'accredited', total_paid_amount:'24990',
            transactions:{payments:[payment]}})
        }
        return Response.json(order)
      }
      throw Error('Endpoint inesperado')
    },
  }
  const server = createPreview({origin,url,key,request,mercadoPago:enabled ? mercadoPago : {}})
    .listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port
  const page = async path => (await fetch(base + path)).text()
  const post = async (route, body, headers = session) => {
    const res = await fetch(base + '/pilot/' + route, {
      method:'POST', headers:{Origin:origin,'Content-Type':'application/json',...headers},
      body:JSON.stringify(body),
    })
    assert.match(res.headers.get('cache-control'),/no-store/)
    const raw = await res.text()
    assert.ok(!raw.includes(token) && !raw.includes(payerEmail) && !raw.includes(access))
    return {status:res.status, body:JSON.parse(raw)}
  }
  async function start() {
    const {status,body} = await post('checkout',intent)
    assert.equal(status,200)
    assert.equal(body.checkoutUrl,checkoutUrl)
    assert.equal(body.orderId,orderId)
    assert.match(body.proof,/^[\w-]{43}$/)
    return {...intent,orderId,proof:body.proof}
  }
  const writes = () => sql.filter(c => c.method === 'atempo_book_once')
  return { page, post, start, state, fixture, sql, mp, writes }
}

test('Sin credenciales no se habilita el botón ni las rutas del pago externo', async t => {
  const {page,post,sql,mp} = await local(t,false)
  assert.ok(!(await page('/')).includes(marker))
  for (const route of ['checkout','payment']) assert.equal((await post(route,intent)).status,404)
  assert.equal(sql.length + mp.length,0)
})

test('Checkout exige sesión de cliente, origen, tarifa y disponibilidad válidos antes de crear una orden', async t => {
  const {page,post,sql,mp,state} = await local(t)
  assert.ok((await page('/')).includes(marker))
  assert.ok(!(await page('/demo')).includes(marker))
  assert.equal((await post('checkout',intent,{})).status,401)
  assert.equal((await post('checkout',intent,{...session, Origin:'https://otro.example.test'})).status,403)
  assert.equal((await post('checkout',intent,{...session,'X-Atempo-Profile':randomUUID()})).status,409)
  assert.equal((await post('checkout',intent,{...session,'X-Atempo-Role':'provider'})).status,400)
  assert.equal((await post('checkout',{...intent,requestId:'invalido'})).status,400)
  assert.equal(sql.length,0)
  for (const patch of [{price:24000},{time:'11:00'},{areaId:'otra'}])
    assert.equal((await post('checkout',{...intent,...patch})).status,409)
  state.users[0].role = 'admin'
  assert.equal((await post('checkout',intent)).status,403)
  assert.equal(mp.length,0)
})

test('La comprobación de pago exige la orden firmada para el perfil y la reserva original', async t => {
  const {start,post,state,sql,mp,writes} = await local(t)
  const input = await start()
  assert.deepEqual(sql[0],{method:'atempo_as',body:{role_in:'client',payload:null},auth:'Bearer ' + access})
  const initial = mp.length
  assert.equal((await post('payment',input,{})).status,401)
  assert.equal((await post('payment',{...input,status:'approved'})).status,400)
  for (const patch of [{proof:'inválida'},{time:'18:00'},{requestId:randomUUID()},{orderId:orderId+'1'},{price:1000}])
    assert.equal((await post('payment',{...input,...patch})).status,403)
  state.actorId = state.users[0].id = randomUUID()
  assert.equal((await post('payment',input)).status,403)
  assert.equal(mp.length,initial)
  assert.equal(writes().length,0)
})

test('Órdenes pendientes y rechazadas nunca solicitan una reserva a Supabase', async t => {
  const {post,start,fixture,writes} = await local(t)
  const input = await start()
  assert.deepEqual(await post('payment',input),{status:200,body:{paymentStatus:'pending'}})
  fixture.status = 'failed'
  assert.deepEqual(await post('payment',input),{status:200,body:{paymentStatus:'rejected'}})
  assert.equal(writes().length,0)
})

test('Una orden acreditada usa la tarjeta verificada y conserva la misma clave de reserva al reintentar', async t => {
  const {post,start,fixture,mp,writes} = await local(t)
  const input = await start()
  fixture.status = 'processed'
  const {requestId,...slot} = intent
  for (let i=0;i<2;i++) {
    const res = await post('payment',input)
    assert.equal(res.status,200)
    assert.equal(res.body.paymentStatus,'approved')
    assert.equal(res.body.id,'AT-100')
  }
  assert.equal(mp.filter(c=>c.method==='POST').length,1)
  assert.equal(writes().length,2)
  for (const write of writes()) {
    assert.equal(write.auth,'Bearer ' + access)
    assert.deepEqual(write.body,{request_id:requestId,role_in:'client',payload:{type:'book',...slot,card:'debit'}})
  }
  fixture.conflict = true
  const conflict = await post('payment',input)
  assert.equal(conflict.status,409)
  assert.doesNotMatch(conflict.body.error,/detalle interno/)
  assert.equal(conflict.body.id,undefined)
})

test('La reserva simulada de /action mantiene requestId separado del cuerpo de negocio en cada reintento', async t => {
  const {post,mp,writes} = await local(t,false)
  const {requestId,...slot} = intent
  const payload = {type:'book', ...slot, card:'credit'}
  assert.equal((await post('action',{...payload,requestId:'no-valido'})).status,400)
  for(let i=0;i<2;i++) assert.equal((await post('action',{...payload,requestId})).status,200)
  assert.deepEqual(writes().map(w=>w.body),Array(2).fill({request_id:requestId,role_in:'client',payload}))
  assert.equal(mp.length,0)
})
