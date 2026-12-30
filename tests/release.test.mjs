import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { expectedFiles, validateUpload } from '../scripts/upload.mjs'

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
