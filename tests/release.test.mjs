import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { expectedFiles, validateUpload } from '../scripts/upload.mjs'
import { credentialKind } from '../scripts/credentials.mjs'

test('Los artefactos de navegador excluyen claves, configuración privada y credenciales del servidor', () => {
  for (const name of ['main.js','pilot.js','main.css','pilot.css','index.html','Atempo.html','mark.svg']) {
    const content = readFileSync('dist/'+name,'utf8')
    assert.equal(credentialKind(content),undefined,name)
    assert.equal(/sb_publishable_|ATEMPO_ACCESS_KEY|SUPABASE_(?:SERVICE_ROLE_KEY|SECRET_KEYS)|MP_TEST_ACCESS_TOKEN|X-Sengo-Access-Key/i.test(content),false,name)
  }
  const synthetic = 'a'.repeat(40)
  for (const marker of ['sb_secret_', 'sb_publishable_', 'APP_USR-', 'ATEMPO_ACCESS_KEY=', 'ghp_', 'apiKey="']) {
    const kind = credentialKind(marker+synthetic)
    assert.ok(kind && !kind.includes(synthetic))
  }
})

test('el envío a QA rechaza credenciales, rutas extra, duplicados y omisiones antes de subir archivos', () => {
  const paths = expectedFiles()
  validateUpload(paths)
  assert.ok(paths.includes('src/app/pilot.tsx'))
  assert.ok(paths.includes('src/features/forecast/chart.ts'))
  for (const extra of ['gha-creds-123.json', 'src/app/.env', '../secreto', 'package.json']) {
    assert.throws(() => validateUpload([...paths, extra]), /no coincide/)
  }
  assert.throws(() => validateUpload(paths.filter(file => !file.endsWith('growth.ts'))), /no coincide/)
  assert.equal(readFileSync('.gcloudignore', 'utf8'), readFileSync('.dockerignore', 'utf8'))
})

test('las dos demos excluyen el simulador privado y sus estilos', () => {
  const bundle = name => readFileSync('dist/' + name, 'utf8')
  for (const name of ['main.js', 'main.css', 'Atempo.html']) {
    assert.doesNotMatch(bundle(name), /privateForecast|sg-growth|sg-ledger|sf-private|Simulador de ingresos/)
  }
  assert.match(bundle('pilot.js'), /sg-ledger/)
  assert.match(bundle('pilot.css'), /sg-growth/)
  assert.doesNotMatch(bundle('pilot.js'), /__ATEMPO_SEED__|atempo\.portable\.v1/)
})
