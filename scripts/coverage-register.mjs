import { readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

// Los módulos TS importados directamente y los empaquetados por esbuild deben
// usar las mismas ubicaciones originales y los mismos identificadores de contador.
const run = process.env.SENGO_COVERAGE_DIR
registerHooks({
  load(url, context, next) {
    if (url.startsWith('file:') && url.endsWith('.ts')) {
      const file = relative(process.cwd(), fileURLToPath(url)).replaceAll('\\', '/')
      if (file.startsWith('src/')) {
        return { shortCircuit: true, format: 'module-typescript', source: readFileSync(join(run, file), 'utf8') }
      }
    }
    return next(url, context)
  },
})

process.once('exit', () => {
  if (globalThis.__coverage__) {
    writeFileSync(join(run, 'parts', process.pid + '.json'), JSON.stringify(globalThis.__coverage__))
  }
})
