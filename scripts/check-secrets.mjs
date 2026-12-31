import { spawnSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { credentialKind } from './credentials.mjs'

// npm añade binarios del proyecto al PATH. Usar el Git del sistema incluso
// cuando el árbol de trabajo contiene dependencias todavía sin revisar.
const gitExecutable = process.platform === 'win32' ? 'C:/Program Files/Git/cmd/git.exe' : '/usr/bin/git'

function git(args, input) {
  const result = spawnSync(gitExecutable, ['-c', 'core.fsmonitor=false', ...args], {
    input, maxBuffer:64 * 1024 * 1024, windowsHide:true,
  })
  // Los errores del proceso pueden contener parte de los archivos examinados.
  if (result.error?.code === 'ENOENT') throw Error('Falta Git en ' + gitExecutable)
  if (result.status !== 0) throw Error('No se completó la lectura de Git con ' + args[0])
  return result.stdout
}

const sensitivePath = /(?:^|\/)(?:\.env(?!\.example$)[^/]*|\.npmrc|\.netrc|(?:application_default_)?credentials\.json|gha-creds-[^/]+\.json|[^/]*service[-_]?account[^/]*\.json|[^/]+\.(?:key|pem|pfx|p12|bak|log|dump|sqlite3?|db|sql\.gz))$/i
let found = 0
function check(name, content) {
  const kind = sensitivePath.test(name) ? 'archivo privado' : credentialKind(content)
  if (kind) {
    console.error('Revisar %s en %s', kind, JSON.stringify(name))
    found++
  }
}

const paths = git(['ls-files','-z','--cached','--others','--exclude-standard']).toString().split('\0').filter(Boolean)
for (const name of paths) {
  const info = lstatSync(name,{throwIfNoEntry:false})
  if (info?.isFile()) check(name,readFileSync(name,'utf8'))
}
// Un blob compartido por varias ramas se revisa una sola vez. Incluir también
// mensajes de commit y etiquetas. El lote usa solo identificadores de Git.
const objects = git(['rev-list','--all','--objects']).toString().trim().split('\n').filter(Boolean)
let blobs = 0, commits = 0
for (let i=0; i<objects.length; i+=64) {
  const batch = objects.slice(i,i+64)
  const ids = batch.map(line=>line.split(' ',1)[0])
  const data = git(['cat-file','--batch'],ids.join('\n')+'\n')
  let pos = 0
  for (const line of batch) {
    const end = data.indexOf(10,pos)
    const [id,type,size] = data.toString('ascii',pos,end).split(' ')
    const next = end + 1 + Number(size)
    if (end<0 || !line.startsWith(id) || data[next]!==10) throw Error('Lote de Git incompleto.')
    if (type==='blob') blobs++
    if (type==='commit') commits++
    if (type!=='tree') check(type+' '+id.slice(0,12)+'/'+line.slice(id.length+1),data.toString('utf8',end+1,next))
    pos = next + 1
  }
}
console.log('Revisión de Git · %d commits, %d blobs, %d rutas de trabajo, %d alertas',commits,blobs,paths.length,found)
if (found) process.exitCode = 1
