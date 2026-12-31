import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createPreview } from '../deploy/server.mjs'

const origin = 'https://sengo-qa.stepsapp.cl'
const url = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co'
const key = 'sb_publishable_local_only_test'
const account = randomUUID()
const access = 'test.' + Buffer.from(JSON.stringify({sub:account})).toString('base64url') + '.test'
const headers = {'X-Atempo-Profile':account, Cookie:'__Host-atempo-access='+access+'; __Host-atempo-refresh=test'}
const view = {kind:'view', event:'view', page:'reservar'}
const batch = {source:'demo', role:'client', visit:randomUUID(), events:[view]}
const filters = {days:7, source:'all', query:'', kind:'all', cursor:null}
const report = {summary:{visits:0,demoVisits:0,accounts:0,actions:0}, rows:[], next:null}

test('Se admiten acciones del mural y configuración sin publicar textos ni importes', async t => {
  const { post, calls } = await local(t)
  for (const [role,page,names] of [
    ['provider','mural',['boardPost','boardDecide','boardClose']],
    ['client','mural',['boardOffer','boardWithdraw','boardBook']],
    ['admin','configuracion',['bookingRules','weeklySettings','boardPrice']],
  ]) {
    const events=names.map(event => ({kind:'action',page,event}))
    assert.equal((await post('track',{...batch,role,events})).status,200)
    assert.deepEqual(calls.at(-1).body.events_in,events)
    assert.equal((await post('track',{...batch,role,events:[{...events[0],amount:10000}]})).status,400)
  }
})

async function local(t, reply, enabled = true) {
  const calls = []
  const request = async (target, opts) => {
    const call = {target,body:JSON.parse(opts.body),headers:new Headers(opts.headers)}
    calls.push(call)
    return reply ? reply(call) : Response.json({ok:true})
  }
  const server = createPreview(enabled ? {url, key, origin, request, signupOpen:true, accessKey:'a'.repeat(64)} : undefined)
    .listen(0,'127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port
  const get = path => fetch(base + path)
  const post = (name, body, extra = {}) => fetch(base+'/pilot/'+name,{
    method:'POST', headers:{'Content-Type':'application/json', Origin:origin, ...extra},
    body:JSON.stringify(body),
  })
  return {calls, get, post}
}

test('Solo la demo web y el piloto instrumentan la actividad, conservando la integridad del HTML portátil', async t => {
  const standalone = await local(t, null, false)
  const {get,calls} = await local(t)
  const original = await readFile(new URL('../dist/Atempo.html',import.meta.url),'utf8')
  const marker = '<meta name="sengo-activity" content="enabled">'
  assert.equal(original.includes(marker), false)
  assert.equal(await (await standalone.get('/demo')).text(), original)
  assert.equal((await standalone.post('track', batch)).status, 404)
  const pilot = await (await get('/')).text()
  assert.ok(pilot.includes(marker))
  assert.ok(pilot.includes('<meta name="atempo-signup" content="open">'))
  for (const path of ['/demo','/demo/']) {
    const res = await get(path)
    const html = await res.text()
    assert.ok(html.includes(marker))
    const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1]
    assert.equal(res.headers.get('content-security-policy'),policy+"; frame-ancestors 'none'")
    assert.equal(policy.split('; ').find(d=>d.startsWith('connect-src ')), "connect-src 'self'")
    assert.equal(html.replace(marker,'').replace("; connect-src 'self'",''), original)
    for (const tag of ['script','style']) {
      const opening = '<'+tag+'>'
      const text = html.slice(html.indexOf(opening)+opening.length,html.indexOf('</'+tag+'>')).replace(/\r\n/g,'\n')
      const hash = createHash('sha256').update(text).digest('base64')
      assert.ok(policy.includes(tag+"-src 'sha256-"+hash+"'"))
    }
  }
  assert.equal(calls.length,0)
})

test('La demo omite la identidad, aun con cookies, y nunca devuelve la respuesta interna de escritura', async t => {
  const {post,calls} = await local(t, () => Response.json({internal:'privado'}))
  const events = [view,{kind:'interaction',event:'checkout',page:'reservar'},{kind:'action',event:'book',page:'reservar'}]
  const res = await post('track',{...batch,events},{...headers,Authorization:'Bearer fake','X-Atempo-Role':'admin'})
  assert.equal(res.status,200)
  assert.deepEqual(await res.json(),{ok:true})
  assert.match(res.headers.get('cache-control'),/no-store/)
  assert.equal(res.headers.get('set-cookie'),null)
  assert.equal(calls.length,1)
  assert.equal(calls[0].target,url+'/rest/v1/rpc/atempo_track')
  assert.deepEqual(calls[0].body,{source_in:'demo',role_in:'client',visit_in:batch.visit,events_in:events})
  assert.deepEqual(Object.fromEntries(calls[0].headers),{apikey:key,'content-type':'application/json'})
})

test('Eventos con texto libre, identidad inyectada, página ajena, rol inválido o tamaño excesivo no llegan a la base', async t => {
  const {post,get,calls} = await local(t)
  assert.equal((await get('/pilot/track')).status,405)
  assert.equal((await post('track',batch,{Origin:'https://otro.example.test'})).status,403)
  assert.equal((await post('track',batch,{'Sec-Fetch-Site':'cross-site'})).status,403)
  assert.equal((await post('track',batch,{'Content-Type':'text/plain'})).status,415)
  assert.equal((await post('track',{...batch,notes:'x'.repeat(4096)})).status,413)
  for (const patch of [
    {accountId:account},{source:'web'},{role:'constructor'},{visit:'test'},{visit:[batch.visit]},
    {events:[]},{events:Array(13).fill(view)},{events:[null]},{events:[{...view,notes:'dato privado'}]},
    {events:[{...view,page:'resumen'}]},{events:[{...view,event:'book'}]},
    {role:'admin',events:[{...view,page:'actividad'}]},
    {events:[{...view,kind:'interaction',event:'clave'}]},{events:[{...view,kind:'action',event:'password'}]},
    {source:'pilot',events:[{...view,kind:'action',event:'book'}]},
  ]) assert.equal((await post('track',{...batch,...patch},headers)).status,400)
  assert.equal(calls.length,0)
})

test('Las señales del piloto exigen el titular y respetan la sesión sin intentar renovarla', async t => {
  const {post,calls} = await local(t, () => Response.json({code:'PT401',message:'privado'},{status:401}))
  const signed = {...batch,source:'pilot',role:'provider',events:[{page:'perfil',kind:'interaction',event:'example'}]}
  assert.equal((await post('track',signed)).status,401)
  assert.equal((await post('track',signed,{...headers,'X-Atempo-Profile':'otra'})).status,409)
  assert.equal((await post('track',signed,{...headers,'X-Atempo-Role':'admin'})).status,403)
  const res = await post('track',signed,{...headers,'X-Atempo-Role':'provider'})
  assert.equal(res.status,401)
  assert.doesNotMatch(await res.text(),/privado/)
  assert.equal(res.headers.get('set-cookie'),null)
  assert.equal(calls.length,1)
  assert.equal(calls[0].headers.get('authorization'),'Bearer '+access)
  assert.equal(calls[0].body.role_in,'provider')
})

test('Los límites cuentan eventos por visita y por instancia antes de llamar a Supabase', async t => {
  const {post,calls} = await local(t)
  const full = {...batch,events:Array(12).fill(view)}
  for (let i=0;i<10;i++) assert.equal((await post('track',full)).status,200)
  assert.equal((await post('track',{...batch,visit:batch.visit.toUpperCase()})).status,429)
  for (let i=0;i<90;i++) assert.equal((await post('track',{...full,visit:randomUUID()})).status,200)
  assert.equal((await post('track',{...batch,visit:randomUUID()})).status,429)
  assert.equal(calls.length,100)
})

test('La consulta administrativa valida titular, filtros y rol, delega la autorización y oculta errores privados', async t => {
  const {post,calls} = await local(t, ({body})=>body.query_in === 'denegada'
    ? Response.json({code:'42501',message:'dato interno'},{status:403}) : Response.json(report))
  assert.equal((await post('activity',filters)).status,401)
  assert.equal((await post('activity',filters,{Cookie:headers.Cookie})).status,409)
  assert.equal((await post('activity',filters,{...headers,'X-Atempo-Role':'client'})).status,403)
  for (const patch of [{days:2},{source:'app'},{kind:'click'},{query:'x'.repeat(65)},{query:'\0'},
    {cursor:0},{cursor:1.5},{cursor:'123'},{role:'admin'},{accountId:account}]) {
    assert.equal((await post('activity',{...filters,...patch},headers)).status,400)
  }
  assert.equal(calls.length,0)
  const res = await post('activity',{days:30,source:'demo',kind:'interaction',query:'visita',cursor:48},
    {...headers,'X-Atempo-Role':'admin'})
  assert.equal(res.status,200)
  assert.deepEqual(await res.json(),report)
  assert.match(res.headers.get('cache-control'),/no-store/)
  assert.equal(calls[0].target,url+'/rest/v1/rpc/atempo_activity')
  assert.equal(calls[0].headers.get('authorization'),'Bearer '+access)
  assert.deepEqual(calls[0].body,{role_in:'admin',days_in:30,source_in:'demo',kind_in:'interaction',query_in:'visita',cursor_in:48})
  const denied = await post('activity',{...filters,query:'denegada'},headers)
  assert.equal(calls[1].body.role_in,null)
  assert.equal(denied.status,403)
  assert.doesNotMatch(await denied.text(),/dato interno/)
})
