import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { attachCoverage, build } from '../scripts/coverage-client.mjs'
import { JSDOM } from 'jsdom'
import { noticeMessage, recipientFor } from '../src/domain/notifications/noticeMail.ts'

const actor = { id:'c1', role:'client', email:'acceso@example.test' }
const notice = {
  id:'mail1', userId:actor.id, bookingId:'AT-1234', subject:'Confirmación · AT-1234',
  createdAt:'2026-12-27T02:41:35Z', body:'Camila aceptó tu solicitud en Ñuñoa.',
  mailTo:'avisos+cliente@example.test', read:true,
}

test('El destino corresponde al aviso propio. El piloto jamás usa el correo de acceso como respaldo', () => {
  assert.equal(recipientFor(notice,actor,true),notice.mailTo)
  assert.equal(recipientFor(notice,actor,false),actor.email)
  for (const pilot of [true,false]) assert.equal(recipientFor({...notice,userId:'otro'},actor,pilot),null)
  for (const mailTo of ['',null,undefined,'secreto@example.test\r\nBcc: otra@example.test',
    'a@example.test,b@example.test','A <a@example.test>','x..y@example.test','a@example.test\n']) {
    assert.equal(recipientFor({...notice,mailTo},actor,true),null)
    assert.throws(() => noticeMessage(notice,mailTo))
  }
})

test('El correo conserva texto plano UTF-8, hora y saltos de línea, sin cabeceras inyectadas', () => {
  const subject = '📆 Áéíóú '.repeat(20) + '\r\nBcc: intruso@example.test'
  const body = notice.body + '\n\n<b>🌎</b>\r\nTo: otro\r' + 'ñ'.repeat(180)
  const message = noticeMessage({...notice,subject,body},notice.mailTo)
  const [headers, content] = message.split('\r\n\r\n')
  assert.doesNotMatch(message, /(?<!\r)\n|\r(?!\n)|^Bcc:|^Cc:|text\/html|acceso@example.test/im)
  assert.match(headers,/^Date: Sun, 27 Dec 2026 02:41:35 \+0000$/m)
  assert.match(headers,/^Content-Type: text\/plain; charset=UTF-8$/m)
  assert.match(headers,/^Content-Transfer-Encoding: base64$/m)
  assert.equal(headers.split('\r\n').filter(h=>h.startsWith('To: ')).join(), 'To: '+notice.mailTo)
  for (const line of headers.split('\r\n')) assert.ok(line.length<=78)
  for (const line of content.split('\r\n')) assert.ok(line.length<=76)
  const decoded = [...headers.matchAll(/=\?UTF-8\?B\?([a-zA-Z0-9+/=]+)\?=/g)]
    .map(m=>Buffer.from(m[1],'base64').toString('utf8')).join('')
  assert.equal(decoded,subject.replace('\r\n',' '))
  assert.equal(Buffer.from(content,'base64').toString('utf8'),body.replace(/\r\n?|\n/g,'\r\n'))
})

const bundle = await build({
  stdin: {
    loader:'tsx', resolveDir:fileURLToPath(new URL('../src/', import.meta.url)),
    contents:`
      import { createRoot } from 'react-dom/client'
      import NoticeInbox from './features/notifications/NoticeInbox'
      import { ServicesProvider } from './shared/services'
      import { createPilotServices } from './app/services'
      createRoot(document.getElementById('root')).render(<ServicesProvider value={createPilotServices()}><NoticeInbox {...window.fixture} viewBooking={id=>window.opened=id} /></ServicesProvider>)
    `,
  },
  bundle:true, write:false, outdir:'test', jsx:'automatic', minify:true,
  define:{ 'process.env.NODE_ENV':'"production"' },
})
const code = bundle.outputFiles.find(f=>f.path.endsWith('.js')).text

test('La bandeja filtra avisos, abre la reserva propia y ofrece descarga local solo para correos', async t => {
  const { window } = new JSDOM('<div id="root"></div>', {runScripts:'outside-only'})
  const { document } = window
  t.after(() => window.close())
  const query = s => document.querySelector(s)
  const until = async fn => {
    const end = Date.now()+3000
    while (Date.now()<end) {
      if (fn()) return
      await pause(10)
    }
    assert.fail(document.body.textContent)
  }
  window.fixture = { actor, state:{
    actorId:actor.id, bookings:[{id:'AT-1234',clientId:actor.id},{id:'AT-954',clientId:'otro'}],
    notices:[notice, {...notice,id:'mail2',mailTo:null,bookingId:'AT-954',subject:'Reemplazo'},
      {...notice,id:'mail3',userId:'otro',subject:'Aviso privado'}],
  } }
  let download
  window.TextEncoder = TextEncoder
  window.Blob = Blob
  window.URL.createObjectURL = blob => { download = {blob}; return 'blob:prueba' }
  window.HTMLAnchorElement.prototype.click = function () { download.file = this.download }
  attachCoverage(window)
  window.eval(code)
  await until(() => query('article button'))
  assert.equal(document.querySelectorAll('article').length,2)
  assert.doesNotMatch(document.body.textContent,/acceso@example.test|Aviso privado/)
  assert.equal(document.querySelectorAll('.ni-open').length,1)
  query('.ni-open').click()
  assert.equal(window.opened,notice.bookingId)
  query('summary').click()
  assert.ok(query('details[open]').textContent.includes(notice.mailTo))
  query('details button').click()
  assert.match(download.file,/^Sengo-QA-AT-1234-[0-9]+\.eml$/)
  assert.equal(download.blob.type,'message/rfc822')
  assert.equal(await download.blob.text(),noticeMessage(notice,notice.mailTo))
  const input = query('input')
  const search = text => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(input,text)
    input.dispatchEvent(new window.Event('input',{bubbles:true}))
  }
  search('confirmacion')
  await until(()=>document.querySelectorAll('article').length===1)
  assert.ok(query('details'))
  search('AT-954')
  await until(()=>!query('details'))
  assert.match(query('article').textContent,/Aviso interno/)
  assert.ok(!query('article button'))
  query('.ni-count button').click()
  await until(()=>document.querySelectorAll('article').length===2)
  query('select').value='email'
  query('select').dispatchEvent(new window.Event('change',{bubbles:true}))
  await until(()=>document.querySelectorAll('article').length===1)
  assert.match(query('article').textContent,/Correo de prueba/)
})
