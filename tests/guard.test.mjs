import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { createGuard } from '../deploy/guard.mjs'

function fixture(ipSource, remoteAddress) {
  let time = 0
  const logs = []
  const guard = createGuard({ now:() => time, log:entry => logs.push(entry), ipSource })
  function begin(route, cookie, extra = {}) {
    const req = Object.assign(new EventEmitter(), {
      socket:{ remoteAddress },
      headers:{ cookie:cookie && 'other=ignored; __Host-atempo-access=' + cookie, ...extra },
      url:'/never-print?email=no@example.test',
    })
    const res = Object.assign(new EventEmitter(), {
      statusCode:200,
      writeHead(status, headers) { this.statusCode = status; this.headers = headers; this.headersSent = true },
      end(data) { this.data = data; this.emit('finish') },
      destroy() { this.destroyed = true; this.emit('close') },
    })
    return { admitted:guard.enter(req,res,route), req, res }
  }
  function send(route, cookie, status = 200, extra) {
    const { admitted,res } = begin(route,cookie,extra)
    if (admitted) { res.statusCode = status; res.end() }
    return res
  }
  return { logs, begin, send, advance:ms => { time += ms } }
}

test('El cupo por cookie se repone gradualmente y no depende de otras cookies o cabeceras de red', () => {
  const {send, advance} = fixture()
  for (let i=0; i<40; i++) assert.equal(send('action','alpha').statusCode,200)
  const refused = send('action','alpha',200,{'x-forwarded-for':'192.0.2.1', 'x-real-ip':'192.0.2.2'})
  assert.equal(refused.statusCode,429)
  assert.equal(refused.headers['Retry-After'],'2')
  assert.match(refused.headers['Cache-Control'],/no-store/)
  assert.ok(JSON.parse(refused.data).error)
  assert.equal(send('action','bravo').statusCode,200)
  assert.equal(send('state','alpha').statusCode,200)
  advance(1000)
  assert.equal(send('action','alpha').statusCode,429)
  advance(500)
  assert.equal(send('action','alpha').statusCode,200)
  assert.equal(send('action','alpha').statusCode,429)
})

test('Las cuentas y las solicitudes sin sesión comparten límites globales aunque roten cookies e IP', () => {
  const {send,advance} = fixture()
  for (let i=0; i<90; i++) assert.equal(send('login','rotating'+i).statusCode,200)
  assert.equal(send('login').statusCode,429)
  for (let i=0; i<30; i++) assert.equal(send('recover',null,200,{'x-forwarded-for':'192.0.2.'+i}).statusCode,200)
  assert.equal(send('signup').statusCode,429)
  assert.equal(send('static').statusCode,200)
  assert.equal(send('logout').statusCode,200)
  advance(60000)
  assert.equal(send('signup').statusCode,200)
})

test('La IP directa limita el acceso aunque cambien la cookie, la operación y las cabeceras reenviadas', () => {
  const {send,advance,logs} = fixture('socket','192.0.2.1')
  for (let i=0;i<24;i++) {
    const address = '192.0.2.'+(i+2)
    assert.equal(send('login','prueba'+i,200,{'x-forwarded-for':address,'x-sengo-client-ip':address}).statusCode,200)
  }
  for (const route of ['signup','recover','login']) {
    const res=send(route)
    assert.equal(res.statusCode,429)
    assert.equal(res.headers['Retry-After'],'3')
  }
  assert.equal(send('state').statusCode,200)
  advance(2500)
  assert.equal(send('recover').statusCode,200)
  assert.equal(send('signup').statusCode,429)
  assert.doesNotMatch(JSON.stringify(logs),/192\.0\.2|prueba/)
})

test('Solo el proxy configurado puede declarar una IP, normalizada y acotada si falta o no es válida', () => {
  assert.throws(()=>createGuard({ipSource:'forwarded'}),/Origen de IP/)
  const {send} = fixture('proxy','127.0.0.1')
  const login=address=>send('login',null,200,{'x-sengo-client-ip':address}).statusCode
  for (let i=0;i<24;i++) assert.equal(login('2001:db8::1'),200)
  assert.equal(login('2001:0DB8:0000:0000:0000:0000:0000:0001'),429)
  assert.equal(login('2001:db8::2'),200)
  for (let i=0;i<24;i++) assert.equal(login('::ffff:192.0.2.1'),200)
  assert.equal(login('192.0.2.1'),429)
  for (let i=0;i<24;i++) assert.equal(login('192.0.2.'+i+', 127.0.0.1'),200)
  assert.equal(login(undefined),429)
  assert.equal(login('192.0.2.2'),200)
  const cloud = fixture('platform','127.0.0.1')
  for (let i=0;i<30;i++) assert.equal(cloud.send('login',null,200,{'x-sengo-client-ip':'192.0.2.1'}).statusCode,200)
})

test('En Cloud Run directo las cadenas y direcciones ambiguas comparten un cupo restringido', () => {
  const {send,logs}=fixture('direct-run','127.0.0.1')
  const attempt=ip=>send('login',null,200,{'x-forwarded-for':ip,'x-sengo-client-ip':'192.0.2.99'}).statusCode
  for (let i=0;i<24;i++) assert.equal(attempt('192.0.2.1'),200)
  assert.equal(attempt('192.0.2.1'),429)
  assert.equal(attempt('192.0.2.2'),200)
  for (let i=0;i<24;i++) assert.equal(attempt('192.0.2.'+i+', 192.0.2.1'),200)
  for (const value of ['192.0.2.50, 192.0.2.3','',undefined,'unknown']) assert.equal(attempt(value),429)
  assert.equal(attempt('2001:db8::1'),200)
  assert.deepEqual(logs.filter(x=>x.event==='sengo_ingress').map(x=>x.scope),['single','shared'])
  assert.doesNotMatch(JSON.stringify(logs),/192\.0\.2|2001:db8/)
})

test('No se adelanta al presupuesto de eventos y acota las huellas de acceso en memoria', () => {
  const {send,advance} = fixture()
  for (let i=0; i<150; i++) assert.equal(send('track','cookie0').statusCode,200)
  for (let i=1; i<1350; i++) assert.equal(send('track','cookie'+i).statusCode,200)
  for (let i=0; i<600; i++) assert.equal(send('state','cookie'+i).statusCode,200)
  for (let i=0; i<98; i++) assert.equal(send('logout','cookie'+i).statusCode,200)
  // Tras 2048 pares de ruta y huella, las nuevas entradas comparten un cupo acotado.
  for (let i=0; i<40; i++) assert.equal(send('action','new'+i).statusCode,200)
  assert.equal(send('action','new40').statusCode,429)
  advance(61000)
  for (let i=0; i<41; i++) assert.equal(send('action','new'+i).statusCode,200)
})

test('Se libera una sola plaza por respuesta, por cierre prematuro o por solicitud abortada', () => {
  const {begin,send} = fixture()
  const running = Array.from({length:16},()=>begin('action'))
  assert.ok(running.every(r=>r.admitted))
  assert.equal(send('checkout').statusCode,503)
  assert.equal(send('state').statusCode,200)
  running[0].req.emit('aborted')
  running[0].res.emit('close')
  running[0].res.end()
  const resumed = begin('checkout')
  assert.ok(resumed.admitted)
  assert.equal(send('action').statusCode,503)
  resumed.res.emit('close')
  assert.equal(send('action').statusCode,200)
  for (const item of running) item.res.end()
  const all = Array.from({length:64},()=>begin('static'))
  assert.ok(all.every(r=>r.admitted))
  const refused = send('state')
  assert.equal(refused.statusCode,503)
  assert.equal(refused.headers['Retry-After'],'2')
  for (const item of all) item.res.end()
  assert.equal(send('state').statusCode,200)
})

test('El plazo cierra conexiones atascadas, evita duplicar cabeceras y devuelve capacidad', t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const {begin,send,logs} = fixture()
  const stuck = Array.from({length:16},()=>begin('action'))
  const partial = begin('static')
  partial.res.headersSent = true
  t.mock.timers.tick(10000)
  assert.equal(partial.res.destroyed,true)
  assert.equal(partial.res.data,undefined)
  assert.equal(send('login').statusCode,503)
  t.mock.timers.tick(50000)
  assert.ok(stuck.every(r=>r.res.statusCode===503 && r.res.listenerCount('finish')===0))
  assert.equal(send('login').statusCode,200)
  assert.equal(logs.filter(e=>e.category==='timeout').length,1)
})

test('Las alertas solo incluyen etiquetas conocidas y se agrupan por ruta, categoría y minuto', () => {
  const {begin,send,logs,advance} = fixture()
  for(const status of [400,401,403,404,413,429,502]) {
    for(let i=0;i<15;i++) send('secreto-cambiante-' + i,'tokenPrivado',status)
  }
  assert.deepEqual(logs.map(l=>l.status),[400,401,403,404,413,429,502])
  assert.ok(logs.every(l=>l.route==='unknown' && l.event==='sengo_guard'))
  assert.equal(logs.at(-1).severity,'ERROR')
  assert.doesNotMatch(JSON.stringify(logs),/secreto|tokenPrivado|example|never-print/)
  const unfinished = begin('state')
  unfinished.res.statusCode = 503
  unfinished.res.emit('close')
  for (let i=0;i<2;i++) send('state',null,503)
  assert.equal(logs.length,7)
  for (const name of ['checkout','payment','login','signup','recover','action','activity','state']) {
    for(let i=0;i<4;i++) send(name,null,503)
  }
  assert.equal(logs.length,12)
  advance(60000)
  for(let i=0;i<4;i++) send('action',null,500)
  assert.equal(logs.length,13)
})

test('El servidor HTTP local devuelve JSON 429 con Retry-After y sin caché', async t => {
  const guard = createGuard({ now:()=>0,log:()=>{} })
  const server = createServer((req,res) => {
    if (guard.enter(req,res,'password')) res.writeHead(204).end()
  }).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const post = () => fetch('http://127.0.0.1:' + server.address().port + '/pilot/password', {
    method:'POST', headers:{Cookie:'__Host-atempo-access=soloPrueba'},
  })
  for (let i=0;i<8;i++) assert.equal((await post()).status,204)
  const blocked = await post()
  assert.equal(blocked.status,429)
  assert.equal(blocked.headers.get('retry-after'),'8')
  assert.match(blocked.headers.get('cache-control'),/no-store/)
  assert.match(blocked.headers.get('content-type'),/application\/json/)
  assert.ok((await blocked.json()).error)
})
