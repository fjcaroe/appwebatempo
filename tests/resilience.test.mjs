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
