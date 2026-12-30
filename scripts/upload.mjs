import assert from 'node:assert/strict'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'

const inputs = [
  'Dockerfile', '.dockerignore', 'package.json', 'package-lock.json', 'tsconfig.json', 'build.mjs',
  'public/index.html', 'public/mark.svg', 'public/geist.woff2', 'public/Geist-LICENSE.txt',
  'deploy/checkout.mjs', 'deploy/guard.mjs', 'deploy/mercadopago.mjs', 'deploy/server.mjs',
  'server/actions.mjs', 'server/calendar.mjs', 'server/http.mjs', 'server/schema.sql',
  'server/seed.mjs', 'server/store.mjs',
]
const allowed = /^src\/(?:app|application|domain|features|infrastructure|shared)\/(?:[\w-]+\/)?[\w-]+\.(?:tsx?|css)$/
const secretName = /secret|credential|passwords|private[-_]?key/i
const secretValue = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|sb_secret_[\w-]{20,}/

export function sourceFiles(dir = 'src') {
  assert.ok(!lstatSync(dir).isSymbolicLink(), 'No se permiten enlaces en ' + dir)
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const name = dir + '/' + entry.name
    if (entry.isDirectory()) return sourceFiles(name)
    assert.ok(entry.isFile() && allowed.test(name) && !secretName.test(name), 'Revisa ' + name)
    return [name]
  })
}

export function expectedFiles() {
  return [...inputs, ...sourceFiles()].sort((a, b) => a.localeCompare(b, 'en'))
}

export function validateUpload(paths) {
  // Ni rutas adicionales ni faltantes. Comparar antes de abrir archivos.
  assert.deepEqual([...paths].sort((a, b) => a.localeCompare(b, 'en')), expectedFiles(), 'El envío a Cloud Run no coincide con el proyecto')
  for (const dir of ['public', 'deploy', 'server']) {
    assert.ok(!lstatSync(dir).isSymbolicLink(), 'No se permiten enlaces en ' + dir)
  }
  for (const name of paths) {
    assert.ok(lstatSync(name).isFile(), 'Archivo irregular en ' + name)
    if (name.endsWith('.woff2')) continue
    assert.ok(!secretValue.test(readFileSync(name, 'utf8')), 'Revisa las credenciales en ' + name)
  }
}
