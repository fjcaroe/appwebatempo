import test from 'node:test'
import assert from 'node:assert/strict'
import { practiceSchedule, fitsSchedule } from '../src/domain/bookings/practice.ts'

const actor = { id:'p1', role:'provider', verified:true, professional:{
  serviceIds:['s1'], areaIds:['a1'], days:[7], start:'10:00', end:'13:00',
  title:'Solo de prueba', photo:'privada', bio:'privada',
} }
const state = {
  accountId:actor.id, actorId:actor.id, qaRoles:['client','provider'],
  services:[{id:'s1',active:true}], areas:[{id:'a1',active:true}],
  bookings:[
    {providerId:'p1',date:'2026-12-27',time:'10:00',status:'cancelled'},
    {providerId:'p1',date:'2026-12-27',time:'11:00',status:'accepted'},
    {providerId:'p2',date:'2026-12-27',time:'12:00',status:'accepted'},
  ],
}

test('La prueba no se ofrece sin ambos perfiles, ficha aprobada y cobertura activa', () => {
  for (const patch of [{accountId:undefined}, {actorId:'p2'}, {qaRoles:['provider']},
    {areas:[{id:'a1',active:false}]}, {services:[]}]) {
    assert.equal(practiceSchedule({...state,...patch},actor),undefined)
  }
  for (const patch of [{verified:false},{professional:null},{role:'client'}]) {
    assert.equal(practiceSchedule(state,{...actor,...patch}),undefined)
  }
})

test('La prueba solo lleva horarios y filtros a Cliente. Respeta domingos, límites y cancelaciones', () => {
  const schedule=practiceSchedule(state,actor)
  assert.deepEqual(Object.keys(schedule).sort(),['areaIds','days','end','occupied','serviceIds','start'])
  assert.deepEqual([...schedule.occupied],['2026-12-27T11:00'])
  for (const slot of ['2026-12-27T10:00','2026-12-27T12:00']) assert.ok(fitsSchedule(schedule,slot))
  for (const slot of ['2026-12-27T09:00','2026-12-27T11:00','2026-12-27T13:00','2026-12-28T10:00'])
    assert.equal(fitsSchedule(schedule,slot),false)
})
