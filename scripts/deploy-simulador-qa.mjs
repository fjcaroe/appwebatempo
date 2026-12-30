import { validateUpload } from './upload.mjs'
// Uso con Node 24 o posterior desde el proyecto. El alcance está fijado a Sengo QA.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const service = 'atempo-qa'
const scope = ['--region=us-central1','--project=stepsconsulting','--quiet']
const canonical = 'https://sengo-qa.stepsapp.cl'
const suffix = 'qa-' + randomUUID().slice(0,8)
const candidate = service + '-' + suffix
const windows = process.platform === 'win32'

function run(command, args, capture=false) {
  // Solo se usan argumentos fijos o identificadores de revisiones ya comprobados.
  assert.ok(['npm','gcloud'].includes(command) && args.every(x => /^[\w.:=@/,-]+$/.test(x)), 'Argumento no válido')
  const child = spawnSync(windows ? command+'.cmd '+args.join(' ') : command, windows ? [] : args, {
    shell:windows, windowsHide:true, encoding:'utf8', stdio:capture?['ignore','pipe','inherit']:'inherit',
    maxBuffer:4*1024*1024
  })
  if (child.error) throw child.error
  if (child.status!==0) {
    const failure = new Error('Falló '+command+' '+args.slice(0,2).join(' ')+' (salida '+(child.status??child.signal)+')')
    // Conservar el error original del compilador, del test o de gcloud a la vista en Windows.
    failure.stack = failure.message
    throw failure
  }
  return capture ? child.stdout.trim() : ''
}
function describe(){
  // Solo se usa el estado. Nunca se imprime la configuración del servicio.
  const json = run('gcloud',['run','services','describe',service,...scope,'--format=json'],true)
  const {status}=JSON.parse(json)
  assert.ok(status?.traffic?.length,'No se encontró el tráfico de QA')
  return status
}
function current(status){
  const active=status.traffic.filter(t=>Number(t.percent)>0)
  assert.equal(active.length,1,'Existe una distribución de tráfico que se debe revisar')
  assert.equal(Number(active[0].percent),100)
  const revision=active[0].revisionName
  assert.match(revision,/^atempo-qa-[a-z0-9-]+$/)
  return revision
}
function traffic(revision){
  assert.match(revision,/^atempo-qa-[a-z0-9-]+$/)
  run('gcloud',['run','services','update-traffic',service,...scope,'--to-revisions='+revision+'=100'])
}
async function check(url){
  async function hit(path,status,post=false){
    const response=await fetch(url+path,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(25000),
      ...(post?{method:'POST',headers:{Origin:canonical,'Content-Type':'application/json'},body:'{}'}:{})})
    assert.equal(response.status,status,path+' devolvió '+response.status)
    return response.text()
  }
  const index=await hit('/',200)
  assert.ok(index.includes('/main.js')||index.includes('src="main.js"'))
  const js=await hit('/main.js',200)
  const css=await hit('/main.css',200)
  assert.ok(css.includes('sg-growth') && css.includes('sg-ledger'),'Faltan estilos del simulador')
  assert.ok(js.includes('sg-growth') && js.includes('sg-ledger'),'Falta la proyección mensual')
  assert.ok(js.includes('Simulador de ingresos') && js.includes('privateForecast'),'Falta el simulador en la versión publicada')
  assert.doesNotMatch(js, /\w@piloto\.atempo\.invalid/i, 'Alias de una cuenta incrustado en el piloto')
  const demo=await hit('/demo',200)
  assert.ok(!/Simulador de ingresos|sg-growth|sg-ledger/.test(demo),'Revisar el paquete de la demo')
  await hit('/api/state',404)
  await hit('/pilot/state',401,true)
  await hit('/pilot/activity',401,true)
  console.log('OK',url,'· aplicación, simulador, demo y sesión anónima')
}
async function verify(url) {
  for (let n=1;n<=4;n++) {
    try {return await check(url)} catch(e) {
      if(n===4) throw e
      console.log('Esperando propagación de la revisión:',e.message)
      await wait(n*3500)
    }
  }
}
assert.ok(Number(process.versions.node.split('.')[0])>=24,'Se necesita Node 24 o posterior')
const image = process.env.SENGO_QA_IMAGE
if (image !== undefined) assert.match(image, /^us-central1-docker\.pkg\.dev\/stepsconsulting\/sengo-qa\/web@sha256:[a-f0-9]{64}$/)
if (process.env.GITHUB_ACTIONS === 'true') assert.ok(image, 'CI requiere una imagen de QA identificada por digest')
const initial=describe()
const original=current(initial)
const followLatest=initial.traffic.some(t=>Number(t.percent)===100 && t.latestRevision===true)
console.log('Servicio anterior:',original)
if (!image) {
  if (!existsSync('node_modules/esbuild') || !existsSync('node_modules/jsdom')) {
    run('npm',['ci','--include=dev','--include=optional','--ignore-scripts','--no-audit','--no-fund'])
  }
  run('npm',['test'])
  const pilotBundle=readFileSync('dist/pilot.js','utf8')
  assert.ok(pilotBundle.includes('Simulador de ingresos') && pilotBundle.includes('privateForecast'),'Falta el simulador en el piloto local')
  for(const file of ['dist/main.js','dist/Atempo.html']) {
    assert.ok(!/Simulador de ingresos|privateForecast|sg-growth|sg-ledger/.test(readFileSync(file,'utf8')),'Revisar el paquete de la demo en '+file)
  }
  console.log('Simulador incluido exclusivamente en el piloto.')
  const paths=run('gcloud',['meta','list-files-for-upload'],true).split(/\r?\n/).map(p=>p.trim().replaceAll('\\','/').replace(/^\.\//,'')).filter(Boolean)
  validateUpload(paths)
  console.log('Archivos de despliegue verificados:',paths.length)
}
assert.equal(current(describe()),original)
run('gcloud',['run','deploy',service,...scope,image ? '--image='+image : '--source=.','--no-traffic','--tag='+suffix,'--revision-suffix='+suffix])
let promoted=false
try {
  const info=describe()
  const tagged=info.traffic.find(t=>t.tag===suffix)
  assert.equal(tagged?.revisionName,candidate)
  assert.equal(info.latestReadyRevisionName,candidate)
  assert.equal(current(info),original)
  assert.match(tagged.url,/^https:\/\/[a-z0-9.-]+\.run\.app$/)
  await verify(tagged.url)
  const before=describe()
  assert.equal(current(before),original)
  assert.equal(before.latestReadyRevisionName,candidate)
  if(followLatest && before.latestCreatedRevisionName===candidate) {
    run('gcloud',['run','services','update-traffic',service,...scope,'--to-latest'])
  } else {
    traffic(candidate)
  }
  promoted=true
  assert.equal(current(describe()),candidate)
  await verify(canonical)
  console.log('Sengo QA publicada al 100 %:',candidate)
} catch(error) {
  if(promoted && current(describe())===candidate) {
    console.log('Restableciendo',original)
    traffic(original)
    assert.equal(current(describe()),original)
  }
  throw error
} finally {
  if(describe().traffic.some(t=>t.tag===suffix && t.revisionName===candidate))
    run('gcloud',['run','services','update-traffic',service,...scope,'--remove-tags='+suffix])
}
