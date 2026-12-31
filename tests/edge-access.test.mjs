import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { createPreview } from '../deploy/server.mjs'

const url = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co'
const origin = 'https://sengo-qa.stepsapp.cl'
const accessKey = randomBytes(32).toString('hex')
const key = 'sb_publishable_' + randomUUID()
const account = randomUUID()
const signup = { mode:'signup', handle:'cliente_qa', password:randomUUID(), newCode:randomBytes(16).toString('hex') }
const recovery = { ...signup, mode:'recover', recoveryCode:signup.newCode, newCode:randomBytes(16).toString('hex') }

// Se ejecuta el controlador real con dobles locales de Deno, Auth y PostgreSQL.
let handle
const env = new Map()
globalThis.Deno = { env:{ get:name=>env.get(name) }, serve:fn=>{ handle=fn } }
await import('../supabase/functions/atempo-access/index.ts')
const send = (body, secret=accessKey, headers={}) => handle(new Request(url+'/functions/v1/atempo-access', {
  method:'POST', headers:{'Content-Type':'application/json','X-Sengo-Access-Key':secret,...headers},
  body:typeof body==='string' ? body : JSON.stringify(body),
}))
function fixture(t) {
  env.clear()
  env.set('SUPABASE_URL', url)
  env.set('ATEMPO_SIGNUP', 'open')
  env.set('ATEMPO_ACCESS_KEY_SHA256', createHash('sha256').update(accessKey).digest('hex'))
  const service = randomUUID()
  env.set('SUPABASE_SERVICE_ROLE_KEY', service)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (target, options) => {
    const headers = new Headers(options.headers)
    assert.equal(headers.get('apikey'), service)
    assert.equal(headers.has('X-Sengo-Access-Key'), false)
    assert.equal(options.redirect, 'error')
    const body = JSON.parse(options.body)
    calls.push({target, method:options.method, body})
    if (target===url+'/rest/v1/rpc/atempo_web') {
      return Response.json(['bind','exchange'].includes(body.op) ? account : 'ok')
    }
    if (target===url+'/auth/v1/admin/users' || target===url+'/auth/v1/admin/users/'+account) {
      return Response.json({id:account})
    }
    throw Error('Destino inesperado')
  })
  return calls
}

test('La función exige habilitación y clave propia antes de usar permisos administrativos', async t=>{
  const calls = fixture(t)
  for (const body of [signup, recovery]) {
    for (const secret of ['', key, randomBytes(32).toString('hex')]) {
      const res = await send(body,secret)
      assert.equal(res.status,403)
      assert.deepEqual(await res.json(),{code:'denied'})
    }
  }
  env.delete('ATEMPO_SIGNUP')
  assert.equal((await send(signup)).status,403)
  env.set('ATEMPO_SIGNUP','open')
  assert.equal((await send(signup,env.get('ATEMPO_ACCESS_KEY_SHA256'))).status,403)
  env.delete('ATEMPO_ACCESS_KEY_SHA256')
  assert.equal((await send(signup)).status,403)
  assert.equal((await send(signup,'')).status,403)
  assert.equal(calls.length,0)
})

test('Se rechazan campos ajenos, formatos ambiguos y cuerpos grandes antes de consultar Auth',async t=>{
  const calls = fixture(t)
  for (const body of ['{',null,[],{...signup,account},{...signup,recoveryCode:recovery.newCode},
    {...signup,password:'🌿'.repeat(6)},{...recovery,newCode:recovery.recoveryCode}]) {
    assert.equal((await send(body)).status,400)
  }
  assert.equal((await send(signup,accessKey,{'Content-Type':'application/jsonextra'})).status,400)
  assert.equal((await send('x'.repeat(4097))).status,413)
  env.set('SUPABASE_URL','https://otro.example.test')
  const res = await send(signup)
  assert.equal(res.status,503)
  assert.deepEqual(await res.json(),{code:'unavailable'})
  assert.equal(calls.length,0)
})

test('La pasarela solo comparte la clave con atempo-access y conserva alta y recuperación',async t=>{
  const localFetch = globalThis.fetch
  const calls = fixture(t)
  const config = {url,key,origin,signupOpen:true}
  assert.throws(()=>createPreview(config),/Configuración/)
  const request = async (target,opts)=>{
    const headers = new Headers(opts.headers)
    if (target===url+'/functions/v1/atempo-access') return handle(new Request(target,opts))
    assert.equal(headers.has('X-Sengo-Access-Key'),false)
    assert.equal(target,url+'/auth/v1/token?grant_type=password')
    return Response.json({access_token:randomUUID(),refresh_token:randomUUID(),expires_in:3600})
  }
  const server = createPreview({...config,accessKey,request}).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base = 'http://127.0.0.1:'+server.address().port
  for (const {mode,handle:email,...fields} of [signup,recovery]) {
    const res = await localFetch(base+'/pilot/'+mode,{method:'POST',
      headers:{Origin:origin,'Content-Type':'application/json','X-Sengo-Access-Key':'ignorar'},
      body:JSON.stringify({email,...fields})})
    assert.equal(res.status,200)
    assert.deepEqual(await res.json(),{ok:true})
    assert.equal(JSON.stringify([...res.headers]).includes(accessKey),false)
  }
  const rpc = calls.filter(call=>call.body.op).map(call=>call.body)
  assert.deepEqual(rpc.map(r=>r.op),['signup','bind','recover','exchange'])
  assert.match(rpc[1].next_hash,/^[a-f0-9]{64}$/)
  assert.equal(rpc[1].next_hash,rpc[3].current_hash)
  assert.notEqual(rpc[3].next_hash,rpc[3].current_hash)
  assert.equal(JSON.stringify(rpc).includes(signup.password),false)
  assert.equal(calls.at(-1).method,'PUT')
  assert.equal(calls.at(-1).target,url+'/auth/v1/admin/users/'+account)
})
