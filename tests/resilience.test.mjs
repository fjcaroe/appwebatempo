import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createPreview, dependencyGate } from '../deploy/server.mjs'

const origin='https://sengo-qa.stepsapp.cl'
async function setup(t,request) {
  const server=createPreview({
    origin,url:'https://aaaaaaaaaaaaaaaaaaaa.supabase.co',
    key:'sb_publishable_abcde123456789',request,
  }).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(done=>server.close(done)))
  const base='http://127.0.0.1:'+server.address().port
  return (path,body={},headers={})=>fetch(base+path,{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json',
      Cookie:'__Host-atempo-access=unit-test-only',...headers},body:JSON.stringify(body),
  })
}

test('Una falla sostenida pausa solo la dependencia afectada y admite una sonda de recuperación',async()=>{
  let now=0
  let calls=0
  const gate=dependencyGate(()=>now)
  const fail=async()=>{calls++;return {status:502,ok:false}}
  for(let i=0;i<5;i++)assert.equal((await gate(fail)).status,502)
  assert.equal((await gate(fail)).status,503)
  assert.equal(calls,5)
  now=15000
  let done
  const probe=gate(()=>new Promise(resolve=>{done=resolve}))
  assert.equal((await gate(fail)).status,503)
  done({status:200,ok:true})
  assert.equal((await probe).status,200)
  for(let i=0;i<8;i++)assert.equal((await gate(async()=>({status:400}))).status,400)
  assert.equal((await gate(fail)).status,502)
  assert.equal(calls,6)
})

test('Las operaciones todavía pendientes en el proveedor tienen un tope independiente',async()=>{
  const gate=dependencyGate()
  let done
  const slow=new Promise(resolve=>{done=resolve})
  const batch=Array.from({length:24},()=>gate(()=>slow))
  assert.equal((await gate(()=>assert.fail('Se superó el máximo'))).status,503)
  done({status:200})
  await Promise.all(batch)
  assert.equal((await gate(async()=>({status:200}))).status,200)
})

test('Una cuota de PostgreSQL deja intacta la sesión y comunica cuándo reintentar',async t=>{
  const post=await setup(t,async()=>Response.json({code:'PT429',message:'privado'},{status:429}))
  const reply=await post('/pilot/action',{type:'read'})
  assert.equal(reply.status,429)
  assert.equal(reply.headers.get('Retry-After'),'60')
  assert.equal(reply.headers.has('Set-Cookie'),false)
  assert.doesNotMatch(await reply.text(),/privado/)
})

test('Un rechazo definitivo de sesión borra ambas cookies sin renovar ni repetir la operación',async t=>{
  let calls=0
  const post=await setup(t,async()=>{
    calls++
    return Response.json({code:'PT401',message:'sesión administrativa vencida'},{status:401})
  })
  const headers={Cookie:'__Host-atempo-access=expirado; __Host-atempo-refresh=renovacion'}
  const res=await post('/pilot/action',{type:'read'},headers)
  assert.equal(res.status,401)
  assert.equal(calls,1)
  assert.equal(res.headers.getSetCookie().length,2)
  assert.ok(res.headers.getSetCookie().every(c=>c.includes('Max-Age=0')))
  assert.doesNotMatch(await res.text(),/administrativa/)
})

test('Los errores de negocio conocidos se conservan y los detalles internos se ocultan incluso con P0001',async t=>{
  const conflict='El plazo de cancelación de esta reserva ya venció.'
  const lead='Elige un horario futuro con al menos 120 minutos de anticipación.'
  const messages=[conflict,lead,conflict+' detalle interno',null]
  const post=await setup(t,async()=>Response.json({
    code:'P0001',message:messages.shift(),details:'dato privado',hint:'pista',
  },{status:400}))
  for(const expected of [conflict,lead,null,null]){
    const res=await post('/pilot/action',{type:'cancel',id:'AT-101'})
    assert.equal(res.status,409)
    const data=await res.json()
    if(expected) assert.deepEqual(data,{error:expected})
    else assert.match(data.error,/Actualiza la agenda/)
    assert.doesNotMatch(JSON.stringify(data),/interno|privado|pista/)
  }
})

test('Las credenciales malformadas del proveedor no crean cookies ni se devuelven al navegador',async t=>{
  const post=await setup(t,async()=>Response.json({access_token:'valor;id=oculto',refresh_token:'reserva',expires_in:3600}))
  const res=await post('/pilot/login',{email:'cuenta_qa',password:'clave_de_prueba'})
  assert.equal(res.status,503)
  assert.equal(res.headers.has('Set-Cookie'),false)
  assert.doesNotMatch(await res.text(),/oculto|reserva/)
})

test('El acceso conserva el vencimiento corto del proveedor y la pasarela acota el de larga duración', async t=>{
  const lifetimes=[300,86400]
  const post=await setup(t,async()=>Response.json({
    access_token:'acceso-prueba',refresh_token:'renovacion-prueba',expires_in:lifetimes.shift(),
  }))
  for (const expected of [240,3540]) {
    const res=await post('/pilot/login',{email:'cuenta_qa',password:'clave_de_prueba'})
    assert.equal(res.status,200)
    const cookies=res.headers.getSetCookie()
    assert.ok(cookies.some(c=>c.startsWith('__Host-atempo-access=') && c.includes('Max-Age='+expected+';')))
    assert.ok(cookies.some(c=>c.startsWith('__Host-atempo-refresh=') && c.includes('Max-Age=604800;')))
  }
})

test('La pasarela filtra cuerpos comprimidos, profundos o con exceso de campos antes de llegar al proveedor',async t=>{
  let calls=0
  const post=await setup(t,async()=>{calls++;return Response.json({})})
  assert.equal((await post('/pilot/action',{type:'read'},{'Content-Encoding':'gzip'})).status,415)
  assert.equal((await post('/pilot/action',{type:'read',n:[[[[[[0]]]]]]})).status,413)
  assert.equal((await post('/pilot/action',{type:'read',n:Array(1100).fill(0)})).status,413)
  assert.equal((await post('/pilot/state?'+'a'.repeat(2100))).status,414)
  assert.equal(calls,0)
})

test('Las lecturas de una sesión no consumen el cupo individual de otra y la pasarela devuelve Retry-After',async t=>{
  let calls=0
  const post=await setup(t,async()=>{calls++;return Response.json({ok:true})})
  let limited
  for (let i=0;i<55;i++) {
    const res=await post('/pilot/state')
    if (res.status===429) { limited=res; break }
    assert.equal(res.status,200)
  }
  assert.ok(limited)
  assert.ok(Number(limited.headers.get('Retry-After'))>0)
  const before=calls
  assert.equal((await post('/pilot/state',{}, {Cookie:'__Host-atempo-access=another-unit-test'})).status,200)
  assert.equal(calls,before+1)
})
