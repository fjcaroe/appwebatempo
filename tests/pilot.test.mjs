import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request as httpRequest } from 'node:http'
import test from 'node:test'
import { createPreview } from '../deploy/server.mjs'

const origin = 'https://sengo-qa.stepsapp.cl'
const previous = 'https://atempo-qa.stepsapp.cl'
const url = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co'
const key = 'sb_publishable_1234567890abcdefghij'
const account = { id: 'b5dad5a0-7783-4045-9a20-89f42e659f3d', email: 'agenda@example.test' }
const credentials = { email: account.email, password: 'PruebaLocal-2026!' }
const access = 'fake-access-token-only-used-in-tests'
const refresh = 'fake-refresh-token-only-used-in-tests'
const state = {
  actorId: account.id,
  users: [{ ...account, role: 'client', name: 'Cliente de prueba', verified: true }],
  areas: [], services: [], bookings: [], notices: [], reviews: [],
  fee: 12, today: '2026-12-24', now: '12:00',
}

function assertPublic(body) {
  for (const value of [access, refresh, key, credentials.password]) {
    assert.equal(body.includes(value), false, 'La respuesta del navegador no debe contener claves ni sesiones')
  }
}

const ticket = id => 'fake.' + Buffer.from(JSON.stringify({ sub:id })).toString('base64url') + '.test'
async function pilot(t, signupOpen = false, actorRole = 'client', legacyOrigin, qa = false) {
  const calls = []
  // El único transporte HTTP real de estas pruebas es el servidor en loopback.
  const request = async (target, opts) => {
    const endpoint = new URL(target)
    if (endpoint.origin !== url) throw new Error('Destino no previsto')
    const path = endpoint.pathname + endpoint.search
    const headers = new Headers(opts.headers)
    calls.push({ path, method: opts.method, headers, body: opts.body && JSON.parse(opts.body) })
    if (path === '/functions/v1/atempo-access') {
      const {mode,recoveryCode} = calls.at(-1).body
      if(mode === 'recover' && recoveryCode !== 'b'.repeat(32)) return Response.json({code:'mismatch'}, { status:400 })
      return Response.json({code:mode==='signup'?'created':'recovered'})
    }
    if (path === '/auth/v1/token?grant_type=password') {
      return Response.json({ access_token: access, refresh_token: refresh, expires_in: 3600, user: account })
    }
    if (path === '/auth/v1/token?grant_type=refresh_token') {
      return Response.json({ access_token: ticket(account.id), refresh_token: refresh, expires_in: 3600 })
    }
    if (path === '/rest/v1/rpc/atempo_as') {
      if (!qa) return Response.json({code:'P0001',message:'Perfil no autorizado.'},{status:400})
      const {role_in:role,payload} = calls.at(-1).body
      const id = role === 'provider' ? account.id : role + '-qa'
      const selected = {...state,accountId:account.id,actorId:id,qaRoles:['client','provider','admin'],
        users:[{...state.users[0],id,role}]}
      return Response.json(payload ? {state:selected} : selected)
    }
    if (path === '/rest/v1/rpc/atempo_state') return Response.json({
      ...state, users: [{...state.users[0],role:actorRole}]
    })
    if (path === '/auth/v1/user' && opts.method === 'PUT') return Response.json(account)
    if (path === '/rest/v1/rpc/atempo_act') return Response.json({ state, id: 'AT-101' })
    if (endpoint.pathname === '/auth/v1/logout') return new Response(null, { status: 204 })
    return Response.json({ error: 'Ruta inesperada' }, { status: 404 })
  }
  const server = createPreview({ url, key, origin, legacyOrigin, request, signupOpen, accessKey:'a'.repeat(64) }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port
  const get = (path) => fetch(base + path, { redirect: 'error' })
  const post = (path, body, cookie = '', source = origin, extra = {}) =>
    fetch(base + path, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Origin: source, Cookie: cookie, ...extra },
      body: JSON.stringify(body),
    })

  async function login() {
    const res = await post('/pilot/login', credentials)
    assert.equal(res.status, 200)
    const json = await res.json()
    assertPublic(JSON.stringify(json))
    assert.deepEqual(json, { ok: true })
    const session = res.headers.getSetCookie().filter((entry) => !/Max-Age=0\b/i.test(entry))
    assert.ok(session.length > 0)
    for (const entry of session) {
      assert.match(entry, /;\s*HttpOnly\b/i)
      assert.match(entry, /;\s*Secure\b/i)
      assert.match(entry, /;\s*SameSite=Strict\b/i)
    }
    return session.map((entry) => entry.split(';')[0]).join('; ')
  }
  // Envía el host real de cada dominio a la instancia de prueba sin consultar DNS.
  function page(path, { host=new URL(previous).host, method='GET', cookie='' }={}) {
    return new Promise((resolve,reject)=>{
      const req=httpRequest(base+path, {method,headers:{Host:host,Cookie:cookie}},res=>{
        res.resume()
        res.on('end',()=>resolve(res))
      })
      req.on('error',reject)
      req.end()
    })
  }
  return { get, post, login, calls, page }
}

test('Los enlaces anteriores redirigen a Sengo sin exponer parámetros ni mover sesiones', async t=>{
  const {page,login}=await pilot(t,true,'client',previous)
  for(const path of ['/','/demo','/demo/']){
    for(const method of ['GET','HEAD']){
      const res=await page(path+'?next=https://otro.example.test&code=privado',{method})
      assert.equal(res.statusCode,302)
      assert.equal(res.headers.location,origin+path)
      assert.match(res.headers['cache-control'],/no-store/)
      assert.equal(res.headers['set-cookie'],undefined)
    }
  }
  const session=await login()
  for(const cookie of [session,...session.split('; ')]){
    for(const path of ['/','/demo','/demo/']){
      const res=await page(path,{cookie})
      assert.equal(res.statusCode,302)
      assert.equal(res.headers.location,origin+path)
      assert.equal(res.headers['set-cookie'],undefined)
    }
  }
  for(const host of [new URL(origin).host, new URL(previous).host+'.example.test']){
    assert.equal((await page('/',{host})).statusCode,200)
  }
  assert.equal((await page('/main.js')).statusCode,200)
  assert.equal((await page('/',{method:'POST'})).statusCode,405)
  assert.equal((await page('/pilot/state',{method:'POST'})).statusCode,403)
})

test('La página de continuidad solo entrega la aplicación en el host anterior con cookie previa',async t=>{
  const {page,login}=await pilot(t,true,'admin',previous)
  const cookie=await login()
  assert.equal((await page('/sesion-anterior')).statusCode,404)
  assert.equal((await page('/sesion-anterior',{host:new URL(origin).host,cookie})).statusCode,404)
  const res=await page('/sesion-anterior',{cookie})
  assert.equal(res.statusCode,200)
  assert.match(res.headers['cache-control'],/no-store/)
  assert.equal(res.headers['set-cookie'],undefined)
  assert.equal((await page('/sesion-anterior',{cookie,method:'POST'})).statusCode,405)
})

test('La transición permite solo los orígenes HTTPS configurados y exige solicitudes del mismo origen',async t=>{
  const {post,login}=await pilot(t,true,'client',previous)
  const session=await login()
  for(const site of [origin,previous]){
    assert.equal((await post('/pilot/state',{},'',site)).status,401)
    assert.equal((await post('/pilot/state',{},session,site,{'Sec-Fetch-Site':'same-origin'})).status,200)
    assert.equal((await post('/pilot/state',{},session,site,{'Sec-Fetch-Site':'same-site'})).status,403)
  }
  for(const site of ['null','',previous+'.example.test',previous+'/',origin.replace('https:','http:')]){
    assert.equal((await post('/pilot/state',{},session,site)).status,403)
  }
  const canonical=await pilot(t)
  assert.equal((await canonical.post('/pilot/state',{},session,previous)).status,403)
  assert.equal((await canonical.page('/')).statusCode,200)
  assert.throws(()=>createPreview({url,key,origin:'https://otro.example.test'}),/Configuración incompleta/)
  for(const legacyOrigin of [origin,previous+'/',previous.replace('https:','http:'),'https://*.stepsapp.cl','https://otro.example.test']){
    assert.throws(()=>createPreview({url,key,origin,legacyOrigin}),/Configuración incompleta/)
  }
})

test('El piloto y la demo son independientes y no publican el servidor ni la base local', async (t) => {
  const { get, post, calls } = await pilot(t)
  const home = await get('/')
  assert.equal(home.status, 200)
  const html = await home.text()
  assert.match(html, /src=["']\/main\.js["']/)
  assert.doesNotMatch(html, /__ATEMPO_SEED__/)
  assertPublic(html)
  const js = await get('/main.js')
  assert.equal(js.status, 200)
  assertPublic(await js.text())
  const demo = await get('/demo')
  assert.equal(demo.status, 200)
  const portable = await demo.text()
  assert.match(portable, /__ATEMPO_SEED__/)
  assertPublic(portable)
  for (const path of ['/api/state', '/deploy/server.mjs', '/.env', '/data/atempo.sqlite',
    '/server/actions.mjs', '/supabase/migrations/001_atempo.sql', '/package.json', '/main.js.map',
    '/.env.local','/.git/config','/.npmrc','/index.html.bak','/debug.log','/dump.sql.gz','/config.json']) {
    const res = await get(path)
    assert.equal(res.status,404,path)
    assert.equal(await res.text(),'')
    assert.equal(res.headers.get('x-content-type-options'),'nosniff')
    assert.match(res.headers.get('strict-transport-security'),/max-age=\d+/)
    assert.match(res.headers.get('content-security-policy'),/frame-ancestors 'none'/)
    assert.equal(res.headers.has('access-control-allow-origin'),false)
  }
  assert.equal((await post('/api/action', { type: 'reset' })).status, 404)
  assert.equal(calls.length, 0)
})

test('La API exige una sesión y bloquea mutaciones desde otro origen', async (t) => {
  const { post, login, calls } = await pilot(t)
  assert.equal((await post('/pilot/state', {})).status, 401)
  assert.equal((await post('/pilot/action', { type: 'read' })).status, 401)
  assert.equal(calls.length, 0)
  const cookie = await login()
  const before = calls.length
  const forbidden = await post('/pilot/action', { type: 'read' }, cookie, 'https://otro.example.test')
  assert.equal(forbidden.status, 403)
  assertPublic(await forbidden.text())
  assert.equal(calls.length, before)
})

test('Las acciones no pueden suplantar al titular de la sesión ni reiniciar el piloto', async (t) => {
  const { post, login, calls } = await pilot(t)
  const cookie = await login()
  const before = calls.length
  for (const action of [{ type: 'read', actorId: 'otro' }, { type: 'reset' }]) {
    const response = await post('/pilot/action', action, cookie)
    assert.ok(response.status >= 400 && response.status < 500)
    assertPublic(await response.text())
  }
  assert.equal(calls.length, before)
})

test('Inicio, lectura y escritura por RPC, cierre y eliminación de cookies sin tokens en JSON', async (t) => {
  const { post, login, calls } = await pilot(t)
  const cookie = await login()
  assert.equal(calls[0].path, '/auth/v1/token?grant_type=password')
  assert.equal(calls[0].body.email, credentials.email)
  assert.equal(calls[0].body.password, credentials.password)
  const result = await post('/pilot/state', {}, cookie)
  assert.equal(result.status, 200)
  const json = await result.json()
  assertPublic(JSON.stringify(json))
  assert.deepEqual(json, state)
  const read = calls.at(-1)
  assert.equal(read.path, '/rest/v1/rpc/atempo_state')
  assert.equal(read.headers.get('authorization'), 'Bearer ' + access)
  const action = { type: 'read' }
  const changed = await post('/pilot/action', action, cookie)
  assert.equal(changed.status, 200)
  const saved = await changed.json()
  assertPublic(JSON.stringify(saved))
  assert.deepEqual(saved, { state, id: 'AT-101' })
  const write = calls.at(-1)
  assert.equal(write.path, '/rest/v1/rpc/atempo_act')
  assert.equal(write.headers.get('authorization'), 'Bearer ' + access)
  assert.deepEqual(write.body, { payload: action })
  const logout = await post('/pilot/logout', {}, cookie)
  assert.ok(logout.ok)
  assertPublic(await logout.text())
  const cleared = logout.headers.getSetCookie()
  for (const pair of cookie.split('; ')) {
    const name = pair.split('=')[0]
    assert.ok(cleared.some((entry) =>
      entry.startsWith(name + '=') && /Max-Age=0\b|Expires=Thu, 01 Jan 1970/i.test(entry)))
  }
})

test('La invitación y la cuenta activa se comprueban antes de llamar al proveedor', async t => {
  const { post, calls, get } = await pilot(t)
  assert.doesNotMatch(await (await get('/')).text(), /atempo-signup/)
  assert.equal((await post('/pilot/signup', credentials)).status, 403)
  const ticket = id => '__Host-atempo-access=fake.' + Buffer.from(JSON.stringify({ sub: id })).toString('base64url') + '.test'
  const headers = { 'X-Atempo-Profile': account.id }
  const action = { type: 'read' }
  const send = id => post('/pilot/action', action, ticket(id), origin, headers)
  assert.equal((await send('otro')).status, 409)
  assert.equal(calls.length, 0)
  assert.equal((await send(account.id)).status, 200)
  assert.equal(calls.at(-1).path, '/rest/v1/rpc/atempo_act')
})

test('Un rol requiere titular, sesión coincidente y autorización en PostgreSQL',async t=>{
  const {post,calls}=await pilot(t)
  const headers={'X-Atempo-Role':'admin','X-Atempo-Profile':account.id}
  const cookie='__Host-atempo-access='+ticket(account.id)
  const read=(h,c=cookie)=>post('/pilot/state',{},c,origin,h)
  assert.equal((await read(headers,'')).status,401)
  assert.equal((await read({'X-Atempo-Role':'admin'})).status,400)
  assert.equal((await read({...headers,'X-Atempo-Role':'owner'})).status,400)
  assert.equal((await read({...headers,'X-Atempo-Profile':'otra'})).status,409)
  assert.equal(calls.length,0)
  assert.equal((await read(headers)).status,409)
  assert.equal(calls.at(-1).path,'/rest/v1/rpc/atempo_as')
  assert.deepEqual(calls.at(-1).body,{role_in:'admin',payload:null})
  assert.equal((await post('/pilot/action',{type:'fee',fee:15},cookie,origin,headers)).status,409)
  assert.equal((await post('/pilot/password',credentials,cookie,origin,headers)).status,403)
  assert.ok(calls.every(c=>c.path.endsWith('/atempo_as')))
})

test('El perfil QA conserva el titular en acciones, renovación y cambio de clave',async t=>{
  const {post,calls}=await pilot(t,true,'provider',previous,true)
  const headers={'X-Atempo-Role':'admin','X-Atempo-Profile':account.id}
  const cookie='__Host-atempo-access='+ticket(account.id)
  const refreshCookie='__Host-atempo-refresh='+refresh
  const payload={type:'area',name:'Comuna QA',active:true}
  const res=await post('/pilot/action',payload,refreshCookie,origin,headers)
  assert.equal(res.status,200)
  assert.equal((await res.json()).state.actorId,'admin-qa')
  assert.deepEqual(calls.at(-1).body,{role_in:'admin',payload})
  assert.equal(calls.at(-1).headers.get('authorization'),'Bearer '+ticket(account.id))
  const different={...headers,'X-Atempo-Profile':'otra'}
  assert.equal((await post('/pilot/action',payload,refreshCookie,origin,different)).status,409)
  assert.match(calls.at(-1).path,/grant_type=refresh_token/)
  assert.equal((await post('/pilot/password',credentials,cookie,origin,different)).status,403)
  assert.equal((await post('/pilot/password',credentials,cookie,origin,headers)).status,200)
  assert.deepEqual(calls.at(-2).body,{role_in:'admin',payload:null})
  assert.equal(calls.at(-1).path,'/auth/v1/user')
  assert.equal(calls.at(-1).headers.get('authorization'),'Bearer '+ticket(account.id))
})

test('Alta por alias, ingreso compatible y rotación sin correos ni secretos en las respuestas', async t => {
  const {calls, get, post} = await pilot(t,true)
  assert.match(await (await get('/')).text(), /atempo-signup/)
  const user={email:'Usuario_qa',password:credentials.password,newCode:'a'.repeat(32)}
  const created=await post('/pilot/signup',user)
  assert.equal(created.status,200)
  assert.deepEqual(await created.json(),{ok:true})
  assert.equal(calls[0].body.handle,'usuario_qa')
  assert.equal(calls[1].body.email,'usuario_qa@piloto.atempo.invalid')
  assert.equal((await post('/pilot/login', user)).status,200)
  assert.equal(calls.at(-1).body.email,'usuario_qa@piloto.atempo.invalid')
  const mismatch=await post('/pilot/recover',{...user,recoveryCode:'c'.repeat(32)})
  assert.equal(mismatch.status,400)
  assert.ok(!mismatch.headers.has('set-cookie'))
  const updated=await post('/pilot/recover',{...user,recoveryCode:'b'.repeat(32)})
  assert.equal(updated.status,200)
  assert.deepEqual(await updated.json(),{ok:true})
  assert.ok(updated.headers.getSetCookie().every(v=>v.includes('Max-Age=0')))
  assert.ok(!calls.some(c=>/signup|invite|magiclink/.test(c.path)))
})

test('Se rechazan altas con correos externos, claves cortas y códigos incompletos',async t=>{
  const {calls,post}=await pilot(t,true)
  const body={email:'cuenta',password:credentials.password,newCode:'d'.repeat(32)}
  for (const patch of [{email:'alguien@example.com'},{password:'corta'},{newCode:'123456'}]){
    assert.equal((await post('/pilot/signup',{...body,...patch})).status,400)
  }
  assert.equal((await post('/pilot/recover',{...body,recoveryCode:body.newCode})).status,400)
  assert.equal(calls.length,0)
})

test('La pasarela rechaza campos ajenos al formulario antes de enviarlos a Auth o a la agenda',async t=>{
  const {calls,post}=await pilot(t,true)
  const auth={email:'alias_qa',password:credentials.password,newCode:'d'.repeat(32)}
  const cookie='__Host-atempo-access='+ticket(account.id)
  const headers={'X-Atempo-Profile':account.id}
  for (const [path,body] of [
    ['login',{...credentials,role:'admin'}], ['login',{...credentials,password:'invalida\0'}],
    ['login',{...credentials,email:'yo@example.test\u0001'}], ['login',{...credentials,email:'yo@-qa.test'}],
    ['signup',{...auth,accountId:account.id}], ['recover',{...auth,recoveryCode:'e'.repeat(32),verified:true}],
    ['password',{password:credentials.password,userId:account.id}],
    ['state',{role:'admin'}], ['logout',{all:true}],
  ]) {
    const res=await post('/pilot/'+path,body,cookie,origin,headers)
    assert.equal(res.status,400,path)
    assertPublic(await res.text())
  }
  assert.equal(calls.length,0)
})

test('La salida revoca la sesión renovable aunque ya no quede la cookie de acceso',async t=>{
  const {post,calls}=await pilot(t)
  const res=await post('/pilot/logout',{},'__Host-atempo-refresh='+refresh)
  assert.equal(res.status,200)
  assert.deepEqual(calls.map(c=>c.path),['/auth/v1/token?grant_type=refresh_token','/auth/v1/logout?scope=local'])
  assert.equal(calls.at(-1).headers.get('authorization'),'Bearer '+ticket(account.id))
  assert.equal(res.headers.getSetCookie().length,2)
  assert.ok(res.headers.getSetCookie().every(c=>c.includes('Max-Age=0')))
  assertPublic(await res.text())
})

test('Solo la ficha admite una carga mayor y siempre con sesión',async t=>{
  const {login,post}=await pilot(t)
  const cookie=await login()
  const body={type:'professional',profile:{photo:'a'.repeat(60000)}}
  assert.equal((await post('/pilot/action',body)).status,401)
  assert.equal((await post('/pilot/action',body,cookie)).status,200)
  assert.equal((await post('/pilot/action',{...body,type:'rate'},cookie)).status,413)
  assert.equal((await post('/pilot/action',{type:'professional',profile:{photo:'b'.repeat(100000)}},cookie)).status,413)
})

test('Solo la cuenta administrativa activa puede cambiar su propia clave desde el panel', async t => {
  const admin = await pilot(t, true, 'admin')
  const member = await pilot(t, true)
  const session = await admin.login()
  const header = { 'X-Atempo-Profile': account.id }
  const change = (client, cookie, data = credentials, profile = header) =>
    client.post('/pilot/password', data, cookie, origin, profile)
  assert.equal((await change(admin, '')).status, 401)
  assert.equal((await change(admin, session, {password:'breve'})).status, 400)
  assert.equal((await change(admin, session, {password:'á'.repeat(37)})).status, 400)
  assert.equal((await change(admin, session, credentials, {'X-Atempo-Profile':'other'})).status, 403)
  assert.equal((await change(member, await member.login())).status, 403)
  assert.ok(!member.calls.some(c=>c.path==='/auth/v1/user'))
  const res = await change(admin,session)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(),{ok:true})
  const updates = admin.calls.filter(c=>c.path==='/auth/v1/user')
  assert.equal(updates.length,1)
  assert.equal(updates[0].method,'PUT')
  assert.equal(updates[0].headers.get('authorization'),'Bearer '+access)
  assert.deepEqual(updates[0].body,{password:credentials.password})
})

test('La pasarela reserva el límite ampliado para la muestra y deshabilita el alta directa', async t => {
  const {post,login,calls} = await pilot(t)
  const cookie = await login()
  const submit = data => post('/pilot/action', data, cookie)
  const doc = { type:'document', image:'a'.repeat(240000), sample:true }
  assert.equal((await submit({type:'verify'})).status,400)
  assert.equal((await submit({...doc,type:'documentReview'})).status,413)
  assert.equal((await submit({...doc,image:'b'.repeat(410000)})).status,413)
  assert.equal((await submit({...doc,actorId:account.id})).status,400)
  assert.equal((await submit(doc)).status,200)
  assert.equal((await submit({type:'documentView',id:'fixture'})).status,200)
  assert.equal((await submit({type:'documentReview',id:'fixture',decision:'approved'})).status,200)
  assert.deepEqual(calls.filter(c=>c.path.endsWith('atempo_act')).map(c=>c.body.payload.type),
    ['document','documentView','documentReview'])
})
