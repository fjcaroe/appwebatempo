import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { createPreview } from '../deploy/server.mjs'
import { checkoutPro } from '../deploy/checkout.mjs'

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
async function local(t, enabled = true, rpc) {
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
    if (rpc) return rpc(sql.at(-1))
    if (method === 'atempo_as' || method === 'atempo_state') return Response.json(state)
    if (method === 'atempo_book_once') {
      if (fixture.conflict) return Response.json({code:'P0001', message:'detalle interno'}, {status:400})
      const b = {...sql.at(-1).body.payload,id:'AT-100',clientId:actorId,status:'pending',...fixture.booking}
      return Response.json({id:b.id, state:{...state,bookings:[b]},other:'detalle interno'})
    }
    throw Error('RPC inesperada')
  }
  const mercadoPago = {
    token, payerEmail,
    request:async (target, options) => {
      const {pathname:path,searchParams} = new URL(target)
      mp.push({ path, method:options.method, body:options.body, searchParams, attempt:options.headers['X-Idempotency-Key'] })
      if (path === '/users/me') return Response.json({id:2000,site_id:'MLC',country_id:'CL',tags:['test_user'],email:'test_user_2000@testuser.com'})
      if (path === '/v1/payment_methods') return Response.json([{payment_type_id:'debit_card',status:'active'}])
      if (path === '/v1/orders' && options.method === 'POST') {
        if (fixture.duplicate) return Response.json({errors:[{code:'idempotency_key_already_used'}]}, {status:409})
        const body = JSON.parse(options.body)
        order = {
          id:orderId, type:'online', processing_mode:'manual', country_code:'CHL', currency:'CLP',
          user_id:'2000', total_amount:body.total_amount, total_paid_amount:'0', checkout_url:checkoutUrl,
          external_reference:body.external_reference, status:'created', status_detail:'created',
        }
        if (fixture.lost) throw Error('Respuesta cortada después de crear la orden')
        return Response.json(order, {status:201})
      }
      if (path === '/v1/orders' && options.method === 'GET') {
        const data = order?.external_reference === searchParams.get('external_reference')
          ? [{...order,...fixture.match}] : []
        return Response.json({data,paging:{total:String(data.length),total_pages:'1',offset:'0',limit:'2',...fixture.paging}})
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
        return Response.json({...order,checkout_url:undefined,...fixture.detail})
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
  async function start(selection=intent) {
    const {status,body} = await post('checkout',selection)
    assert.equal(status,200)
    assert.equal(body.checkoutUrl,checkoutUrl)
    assert.equal(body.orderId,orderId)
    assert.match(body.proof,/^[\w-]{43}$/)
    return {...selection,orderId,proof:body.proof}
  }
  const writes = () => sql.filter(c => c.method === 'atempo_book_once')
  const legacy = () => {
    const {requestId,serviceId,areaId,date,time,price} = intent
    const original = {requestId,serviceId,areaId,date,time,price}
    order = {...order,external_reference:requestId}
    const proof = createHmac('sha256',token).update(JSON.stringify(['sengo-qa-v1',actorId,orderId,original])).digest('base64url')
    return {...intent,orderId,proof}
  }
  return { page, post, start, state, fixture, sql, mp, writes, legacy, instance:()=>checkoutPro({origin,...mercadoPago}) }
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

test('Dos aperturas simultáneas comparten un POST, sin reutilizar la misma hora para otra intención', async t => {
  const {state,instance,mp,writes} = await local(t)
  state.availability[0].slots.push('2026-12-30T11:00')
  const service = instance()
  const open = body => service({phase:'checkout',state,body})
  assert.equal((await open({...intent,requestId:'prueba'})).status,400)
  assert.equal((await service({phase:'otra',state,body:intent})).status,400)
  assert.equal(mp.length,0)
  const [first,duplicate,conflict] = await Promise.all([
    open(intent),open({...intent,requestId:intent.requestId.toUpperCase()}),open({...intent,time:'11:00'}),
  ])
  assert.equal(first.data.orderId,orderId)
  assert.deepEqual(first,duplicate)
  assert.equal(conflict.status,409)
  assert.equal(mp.filter(c=>c.method==='POST').length,1)
  assert.equal(writes().length,0)
})

test('Una respuesta perdida al abrir la prueba se recupera en otra instancia con la misma clave y dos lecturas', async t => {
  const {post,state,instance,mp,fixture,writes} = await local(t)
  fixture.lost=true
  assert.equal((await post('checkout',intent)).status,503)
  assert.equal(mp.filter(c=>c.method==='POST').length,1)
  fixture.lost=false
  fixture.duplicate=true
  const check=instance()
  const {data} = await check({phase:'checkout',state,body:intent})
  assert.equal(data.orderId,orderId)
  assert.equal(data.checkoutUrl,checkoutUrl)
  assert.match(data.proof,/^[\w-]{43}$/)
  const [first,retry,extra] = mp.filter(c=>c.method==='POST')
  assert.equal(extra,undefined)
  assert.equal(first.attempt,retry.attempt)
  assert.equal(first.body,retry.body)
  const ref = JSON.parse(first.body).external_reference
  assert.match(ref,/^[\w-]{1,64}$/)
  assert.notEqual(first.attempt,ref)
  for (const id of [intent.requestId,state.actorId,account]) {
    assert.ok(!first.body.includes(id) && !first.attempt.includes(id))
  }
  const {searchParams} = mp.at(-2)
  assert.equal(searchParams.get('external_reference'),ref)
  assert.equal(searchParams.get('page_size'),'2')
  assert.equal(Date.parse(searchParams.get('end_date')) - Date.parse(searchParams.get('begin_date')),30*86400000)
  assert.equal(mp.at(-1).path,'/v1/orders/'+orderId)
  assert.ok(mp.slice(-2).every(c=>c.method==='GET' && !c.attempt))
  assert.equal(writes().length,0)
  fixture.status='processed'
  const result=await post('payment',{...intent,orderId,proof:data.proof})
  assert.deepEqual(result,{status:200,body:{id:'AT-100',paymentStatus:'approved'}})
  assert.equal(writes()[0].body.request_id,intent.requestId)
})

test('El UUID del navegador no permite tomar una orden del mismo precio de otra cuenta, perfil u hora',async t => {
  const {start,state,mp,fixture,instance,writes} = await local(t)
  const ticket=await start()
  state.availability[0].slots.push('2026-12-30T11:00')
  fixture.duplicate=true
  const original=mp.at(-1)
  const actorId=randomUUID()
  for (const [change,body] of [
    [{accountId:randomUUID()},intent],
    [{actorId,users:[{id:actorId,role:'client'}]},intent],
    [{},{...intent,time:'11:00'}],
  ]) {
    const service=instance()
    const context={...state,...change}
    const retry=await service({phase:'checkout',state:context,body})
    assert.equal(retry.status,409)
    assert.equal(retry.data,undefined)
    const post=mp.findLast(c=>c.method==='POST')
    assert.equal(post.attempt===original.attempt,body.time==='11:00')
    assert.notEqual(JSON.parse(post.body).external_reference,JSON.parse(original.body).external_reference)
    const before=mp.length
    assert.equal((await service({phase:'payment',state:context,body:{...ticket,...body}})).status,403)
    assert.equal(mp.length,before)
  }
  assert.equal(writes().length,0)
})

test('Un conflicto no redirige si hay más de una coincidencia, datos ajenos o una orden ya procesada',async t => {
  const {post,start,mp,fixture,writes} = await local(t)
  await start()
  fixture.duplicate=true
  for (const [patch,status] of [
    [{paging:{total:'2'}},409], [{match:{user_id:'9999'}},503],
    [{match:{status:'processed'}},409], [{detail:{currency:'USD'}},503],
    [{detail:{checkout_url:'https://otro.example.test/'}},503], [{status:'processed'},409],
  ]) {
    Object.assign(fixture,{paging:null,match:null,detail:null,status:'created'},patch)
    const before=mp.length
    const res = await post('checkout',intent)
    assert.equal(res.status,status)
    assert.deepEqual(Object.keys(res.body),['error'])
    assert.equal(mp.slice(before).filter(c=>c.method==='POST').length,1)
  }
  assert.equal(writes().length,0)
})

test('Los comprobantes anteriores siguen consultables, sin admitir cambios ni usarlos en órdenes nuevas', async t => {
  const {post,start,legacy,mp,writes} = await local(t)
  await start()
  const ticket=legacy()
  assert.notEqual(JSON.parse(mp.at(-1).body).external_reference,ticket.requestId)
  assert.deepEqual(await post('payment',ticket),{status:200,body:{paymentStatus:'pending'}})
  assert.equal((await post('payment',{...ticket,time:'11:00'})).status,403)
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
    assert.deepEqual(res.body,{id:'AT-100',paymentStatus:'approved'})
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

test('Una acreditación sin coincidencia de titular, condiciones o estado de reserva queda sin confirmar', async t => {
  const {post,start,fixture} = await local(t)
  const input = await start()
  fixture.status = 'processed'
  for (const booking of [{clientId:randomUUID()},{serviceId:'otro'},{areaId:'otra'},{date:'2027-01-01'},
    {time:'11:00'},{card:'credit'},{price:24000},{status:'desconocido'}]) {
    fixture.booking=booking
    const res=await post('payment',input)
    assert.equal(res.status,503)
    assert.match(res.body.error,/misma orden/)
    assert.doesNotMatch(JSON.stringify(res.body),/AT-100|detalle interno|approved/)
  }
})

test('Si la reserva pierde autorización o alcanza la cuota tras el pago, no hay reenvíos automáticos', async t => {
  const blocked=[401,403,429]
  const {post,start,fixture,writes,mp,state}=await local(t,true,async({method})=>{
    if (method==='atempo_as') return Response.json(state)
    const status=blocked.shift()
    return Response.json({code:'PT'+status,message:'detalle privado'},{status})
  })
  const ticket=await start()
  fixture.status='processed'
  for (const [i,status] of [401,403,429].entries()) {
    const res=await post('payment',ticket)
    assert.equal(res.status,status)
    assert.doesNotMatch(JSON.stringify(res.body),/detalle privado|approved/)
    assert.equal(writes().length,i+1)
  }
  assert.equal(mp.filter(c=>c.method==='POST').length,1)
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

// Solo se simulan los transportes. La validación de disponibilidad, la
// reserva idempotente y la auditoría pasan por las funciones SQL del piloto.
test('Una sola orden de prueba permite conciliar la pérdida de cupo y una respuesta perdida tras confirmar', async t => {
  const db=new PGlite()
  t.after(()=>db.close())
  await db.exec(readFileSync(new URL('../scripts/fixtures/supabase.sql',import.meta.url),'utf8'))
  const migrations=new URL('../supabase/migrations/',import.meta.url)
  for (const name of readdirSync(migrations).filter(n=>n.endsWith('.sql')).sort()) {
    const sql=readFileSync(new URL(name,migrations),'utf8')
    await db.exec(sql.replace('create extension if not exists pg_cron with schema pg_catalog;', ''))
  }
  const other=randomUUID(), provider=randomUUID()
  await db.query(`insert into auth.users(id,email)
    select id,id::text||'@example.test' from unnest(array[$1,$2,$3]::uuid[]) u(id)`,[account,other,provider])
  await db.query(`insert into atempo_private.profiles(id,role,name,phone,birth,verified,qa_switch,professional) values
      ($1,'client','Cliente de prueba','+56900000001','1990-01-01',true,true,null),
      ($2,'client','Otro cliente','+56900000002','1990-01-01',true,false,null),
      ($3,'provider','Prestador','+56900000003','1990-01-01',true,false,
       '{"areaIds":["area1"],"serviceIds":["s1"],"days":[1,2,3,4,5,6,7],"start":"09:00","end":"12:00"}')`,
    [account,other,provider])
  const actorQuery=(actor,sql,params)=>db.transaction(async tx=>{
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[actor])
    return (await tx.query(sql,params)).rows[0].result
  })
  const act=(actor,body)=>actorQuery(actor,'select public.atempo_act($1::jsonb) as result',[JSON.stringify(body)])
  let loseReply=false
  async function rpc({method,body}) {
    if (method==='atempo_as') return Response.json(await actorQuery(account,
      'select public.atempo_as($1,null) as result',[body.role_in]))
    assert.equal(method,'atempo_book_once')
    let result
    try {
      result=await actorQuery(account,'select public.atempo_book_once($1,$2,$3::jsonb) as result',
        [body.request_id,body.role_in,JSON.stringify(body.payload)])
    } catch (error) {
      if (error.code!=='P0001') throw error
      return Response.json({code:error.code,message:error.message},{status:400})
    }
    if (loseReply) throw Error('Respuesta cortada después del commit')
    return Response.json(result)
  }
  const {post,start,fixture,mp,writes}=await local(t,true,rpc)
  const date=(await db.query("select ((now() at time zone 'America/Santiago')::date+8)::text as day")).rows[0].day
  const slot={serviceId:'s1',areaId:'area1',price:24990,date,time:'10:00'}
  const ticket=await start({requestId:randomUUID(),...slot})
  const occupied=await act(other,{type:'book',...slot,card:'credit'})
  await act(provider,{type:'accept',id:occupied.id})
  fixture.status='processed'
  const conflict=await post('payment',ticket)
  assert.equal(conflict.status,409)
  assert.match(conflict.body.error,/pago de prueba se aprobó/)
  const effects=async()=> (await db.query(`select
    (select count(*)::int from atempo_private.bookings where "clientId"=$1) as bookings,
    (select count(*)::int from atempo_private.booking_requests where id=$2) as requests,
    (select count(*)::int from atempo_private.activity_log where account_id=$1 and event_name='book') as actions`,
    [account,ticket.requestId])).rows[0]
  assert.deepEqual(await effects(),{bookings:0,requests:0,actions:0})

  await act(other,{type:'cancel',id:occupied.id})
  loseReply=true
  const lost=await post('payment',ticket)
  assert.equal(lost.status,503)
  assert.match(lost.body.error,/misma orden/)
  assert.deepEqual(await effects(),{bookings:1,requests:1,actions:1})
  loseReply=false
  const saved=await post('payment',ticket)
  assert.equal(saved.status,200)
  const id=(await db.query('select booking_id from atempo_private.booking_requests where id=$1',[ticket.requestId])).rows[0].booking_id
  assert.deepEqual(saved.body,{id,paymentStatus:'approved',replayed:true})
  await act(account,{type:'cancel',id})
  const cancelled=await post('payment',ticket)
  assert.equal(cancelled.status,409)
  assert.match(cancelled.body.error,/ya fue cancelada/)
  assert.deepEqual(await effects(),{bookings:1,requests:1,actions:1})
  assert.equal(mp.filter(c=>c.method==='POST').length,1)
  assert.equal(writes().length,4)
  assert.ok(writes().every(c=>c.body.request_id===ticket.requestId))
})
