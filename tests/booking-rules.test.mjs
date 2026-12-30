import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freezeDeadlines, canCancel, meetsLead, duration } from '../src/domain/bookings/bookingRules.ts'

const state = { today:'2026-12-31', now:'11:00', rules:{lead:60, client:120, provider:240} }

test('Anticipación inclusiva, con cero sigue siendo obligatorio reservar a futuro', () => {
  assert.equal(meetsLead(state,state.today,'11:59'),false)
  assert.equal(meetsLead(state,state.today,'12:00'),true)
  assert.equal(meetsLead({...state,rules:{lead:0}},state.today,'11:00'),false)
  assert.equal(duration(90),'1 h 30 min')
})
test('El aviso para ambas partes se acorta automáticamente y al vencer bloquea la cancelación', () => {
  const date=state.today,time='13:01'
  const b={date,time,status:'accepted',...freezeDeadlines(state,date,time)}
  assert.equal(b.clientUntil,'2026-12-31T12:01')
  assert.equal(b.providerUntil,b.clientUntil)
  const expired={...state,now:'12:01',rules:{lead:0,client:0,provider:0}}
  assert.equal(canCancel(expired,b,'client'),false)
  assert.equal(canCancel(expired,b,'provider'),false)
  assert.equal(canCancel(expired,{...b,status:'pending'},'client'),true)
  assert.equal(canCancel({...expired,now:time},{...b,status:'pending'},'client'),true)
  assert.equal(freezeDeadlines({...state,noticeCap:25},date,time).clientUntil,'2026-12-31T12:31')
  assert.equal(freezeDeadlines({...state,noticeCap:0},date,time).providerUntil,'2026-12-31T13:01')
  assert.equal(canCancel(expired,{date,time,status:'accepted'},'client'),true)
})
test('Los plazos se calculan por separado en hora civil de Santiago al cruzar de año', () => {
  assert.deepEqual(freezeDeadlines(state,'2027-01-01','02:00'),{
    clientUntil:'2027-01-01T00:00',providerUntil:'2026-12-31T22:00'
  })
})
