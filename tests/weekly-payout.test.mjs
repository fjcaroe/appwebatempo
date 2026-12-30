import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from '../scripts/coverage-client.mjs'

const output = await build({
  entryPoints: [fileURLToPath(new URL('../src/features/finance/WeeklyPayout.tsx', import.meta.url))],
  bundle:true, write:false, minify:true, format:'esm', outdir:'test', jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'},
})
const js = output.outputFiles.find(file => file.path.endsWith('.js'))
const {default: WeeklyPayout, payoutLabel} = await import('data:text/javascript;base64,' + Buffer.from(js.contents).toString('base64'))
const b = {providerId:'p1', price:20000, commission:3000, status:'completed', paid:false, payoutDue:'2026-12-31'}
const state = {
  actorId:'admin',
  weeklyPayout:{nextDate:'2026-12-31',hour:'09:00'},
  bookings:[
    b,{...b,providerId:'p2',price:10000},{...b,paid:true},{...b,status:'accepted'},
    {...b,payoutDue:null},{...b,payoutDue:'2027-01-07'},{...b,payoutDue:'2026-12-24'},
  ],
}
const display = (data,providerId) => renderToStaticMarkup(createElement(WeeklyPayout,{state:data,providerId}))

test('El corte de jueves incluye solo pendientes del ciclo y respeta el perfil',()=>{
  const all = display(state)
  assert.match(all,/24\.000/)
  assert.match(all,/31 dic 2026 a las 09:00 h de Santiago/)
  assert.match(all,/27 dic 2026/)
  assert.match(all,/7 ene 2027/)
  assert.match(all,/anteriores por procesar/)
  assert.match(display(state,'p1'),/17\.000/)
  assert.match(display(state,'p2'),/7\.000/)
  assert.doesNotMatch(display(state,'p2'),/anteriores por procesar/)
})

test('La configuración de domingo conserva el corte hasta el domingo anterior',()=>{
  const sunday = display({...state, weekly:{day:7,hour:22},
    weeklyPayout:{nextDate:'2027-01-03',hour:'22:00'}, bookings:[{...b,payoutDue:'2027-01-03'}]})
  assert.match(sunday,/17\.000/)
  assert.match(sunday,/3 ene 2027 a las 22:00 h de Santiago/)
  assert.match(sunday,/Cada domingo/)
  assert.match(sunday,/27 dic 2026/)
})

test('El desglose distingue manual, automático, anterior y pendiente sin prometer pagos en la demo',()=>{
  assert.equal(display({...state,actorId:undefined}),'')
  const demo = display({...state,actorId:undefined,weeklyPayout:{...state.weeklyPayout,local:true}})
  assert.match(demo,/al abrir o actualizar/)
  assert.doesNotMatch(demo,/cada hora/)
  assert.equal(display({...state,weeklyPayout:null}),'')
  assert.equal(payoutLabel({...b,payoutDue:null},state),'Pendiente de registro manual')
  assert.match(payoutLabel(b,state),/Programada.*31 dic 2026, 09:00/)
  assert.match(payoutLabel({...b,payoutDue:'2026-12-24'},state),/En espera/)
  const paid={...b,paid:true,paidAt:'2026-12-31T12:00:00Z'}
  assert.match(payoutLabel({...paid,payoutMode:'weekly'},state),/Automática.*09:00/)
  assert.match(payoutLabel({...paid,payoutMode:'manual'},state),/Manual.*09:00/)
})

const demoBundle = await build({
  entryPoints:[fileURLToPath(new URL('../src/infrastructure/demo/offline.ts', import.meta.url))],
  bundle:true, write:false, format:'esm',
})
let session = 0
const openDemo = () => import('data:text/javascript;base64,' +
  Buffer.from(demoBundle.outputFiles[0].contents).toString('base64') + '#' + (++session))

async function demo(t,start='2026-12-28T02:59:59Z') {
  t.mock.timers.enable({apis:['Date'], now:Date.parse(start)})
  const seed = {
    today:start.startsWith('2026-06') ? '2026-06-21' : '2026-12-27',
    users:[{id:'admin',role:'admin'}, {id:'p1',role:'provider',verified:true}],
    notices:[], services:[], areas:[], bookings:['A','B','C','legacy'].map(id=>({
      ...b, id, clientId:'c1', status:id==='legacy' ? 'completed' : 'accepted',
      date:'2026-12-27',time:'10:00',payoutDue:undefined,completedAt:id==='legacy' ? start : null,
    })),
  }
  const storage = new Map()
  globalThis.window = { __ATEMPO_SEED__:seed, localStorage:{
    getItem:key=>storage.get(key), setItem:(key,value)=>storage.set(key,value),
  }}
  t.after(()=>{ delete globalThis.window })
  const {offlineAction:act,offlineState:read} = await openDemo()
  const finish = async id => (await act('p1',{type:'complete',id})).state
  return { act,read,finish,at:stamp=>t.mock.timers.setTime(Date.parse(stamp)) }
}

test('La demo procesa el jueves al volver a abrir, omite el historial y no repite cierres manuales',async t=>{
  const { act,read,finish,at } = await demo(t)
  assert.equal((await finish('A')).bookings[0].payoutDue,'2026-12-31')
  await finish('B')
  await act('admin',{type:'payout',ids:['B']})
  at('2026-12-28T03:00:00Z')
  assert.equal((await finish('C')).bookings[2].payoutDue,'2027-01-07')
  at('2026-12-31T11:59:59Z')
  assert.equal((await read()).bookings[0].paid,false)
  at('2026-12-31T12:00:00Z')
  const reopened = await openDemo()
  const result = await reopened.offlineState()
  assert.deepEqual(result.bookings.map(b=>b.paid), [true,true,false,false])
  assert.equal(result.bookings[0].payoutMode,'weekly')
  assert.equal(result.bookings[1].payoutMode,'manual')
  assert.equal(result.bookings[0].paidAt,'2026-12-31T12:00:00.000Z')
  assert.deepEqual(result.weeklyPayout,{nextDate:'2027-01-07',hour:'09:00',local:true})
  assert.match(result.notices[0].body,/17\.000.*No se transfirió/)
  await assert.rejects(act('admin',{type:'payout',ids:['A']}),/modificó/)
  assert.deepEqual((await read()).notices,result.notices)
  at('2027-02-25T14:00:00Z')
  const later = await read()
  assert.deepEqual(later.bookings.map(b=>b.paid), [true,true,true,false])
  assert.equal(later.notices.filter(n=>n.userId==='p1').length,3)
  assert.deepEqual((await reopened.offlineState()).notices,later.notices)
})

test('La demo actualiza pendientes en horario de invierno solo con perfil administrador',async t=>{
  const { act,read,finish,at } = await demo(t,'2026-06-21T20:00:00Z')
  await finish('A')
  await finish('B')
  await act('admin',{type:'payout',ids:['B']})
  const action = {type:'weeklySettings',day:1,hour:0}
  await assert.rejects(act('p1',action),/permiso/)
  const updated=(await act('admin',action)).state
  assert.equal(updated.weeklyPayout.hour,'00:00')
  assert.equal(updated.bookings[0].payoutDue,'2026-06-22')
  assert.equal(updated.bookings[1].payoutDue,'2026-06-25')
  assert.equal(updated.bookings[3].payoutDue,undefined)
  at('2026-06-22T03:59:59Z')
  assert.equal((await read()).bookings[0].paid,false)
  at('2026-06-22T04:00:00Z')
  assert.equal((await read()).bookings[0].paid,true)
  assert.equal((await read()).weeklyPayout.nextDate,'2026-06-29')
})
