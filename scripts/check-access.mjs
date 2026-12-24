// Verificación explícita de QA. No la incluye npm test. Crea 1 cuenta sintética sin reservas.
// Ejecutar con node scripts/check-access.mjs --qa [--candidate] desde Cloud Shell.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

if (!process.argv.includes('--qa')) throw Error('Esta prueba crea una cuenta. Usa --qa para ejecutarla.')
const origin = 'https://atempo-qa.stepsapp.cl'
const host = process.argv.includes('--candidate') ? 'https://pilot---atempo-qa-5jkdvzfzvq-uc.a.run.app' : origin
const secret = () => randomBytes(16).toString('hex')
const email = 'test_' + secret().slice(0,12)
const oldPassword = 'aQ1!' + secret()
const password = 'bR2!' + secret()
const first = secret()
const next = secret()
async function send(name, body, cookie = '') {
  const r = await fetch(host+'/pilot/'+name, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(35000),
    headers:{Origin:origin, 'Content-Type':'application/json', Cookie:cookie},body:JSON.stringify(body),
  })
  const data = await r.json()
  const status = r.status
  const jar = r.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ')
  return { status, data, jar }
}
function check(r, expected, step){
  if (r.status!==expected) throw Error(step+' HTTP '+r.status+' '+(r.data?.error || ''))
  console.log(step, r.status)
}
const created = await send('signup', {email,password:oldPassword,newCode:first})
check(created,200,'Alta')
assert.ok(created.jar.length>0)
const profile = await send('action',{type:'register',name:'Prestador Pruebas',role:'provider',birth:'1994-11-12',phone:'900000017'},created.jar)
check(profile,200,'Perfil pendiente')
const id = profile.data.state.actorId
assert.equal(profile.data.state.users.find(u=>u.id===id).verified,false)
const who={title:'Apoyo en diligencias',bio:'Perfil de prueba para comprobar el acceso web de Atempo.',
  serviceIds:['s1'],areaIds:['area1'],years:3,days:[2,4],start:'09:00',end:'12:00',photo:''}
check(await send('action',{type:'professional',profile:who},created.jar),200,'Guardar ficha')
const wrong = await send('recover',{email,password,recoveryCode:secret(),newCode:secret()})
check(wrong,400,'Rechazo de respaldo erróneo')
const change = await send('recover',{email,password,recoveryCode:first,newCode:next})
check(change,200,'Recuperación')
check(await send('recover',{email,password:oldPassword,recoveryCode:first,newCode:secret()}),400,'Rechazo de código usado')
check(await send('state',{},created.jar),401,'Sesión anterior invalidada')
check(await send('login',{email,password:oldPassword}),400,'Clave anterior invalidada')
const access = await send('login',{email,password})
check(access,200,'Nueva clave')
const again = await send('state',{},access.jar)
check(again,200,'Lectura de ficha')
assert.equal(again.data.actorId,id)
assert.deepEqual(again.data.users.find(u=>u.id===id).professional,who)
check(await send('logout',{},access.jar),200,'Salida')
console.log('ACCESO_QA_OK')
