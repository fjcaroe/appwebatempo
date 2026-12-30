import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { build as bundle } from 'esbuild'

const run = process.env.SENGO_COVERAGE_DIR

// Los tests normales siguen leyendo el JS de dist y usan esbuild sin plugins.
export function build(options) {
  if (!run) return bundle(options)
  const instrumented = {
    name: 'sengo-coverage',
    setup(builder) {
      builder.onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
        const file = relative(process.cwd(), path).replaceAll('\\', '/')
        if (!file.startsWith('src/')) return
        return {
          contents: readFileSync(join(run, file), 'utf8'),
          loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
        }
      })
    },
  }
  return bundle({ ...options, plugins: [instrumented, ...(options.plugins ?? [])] })
}

// Los contextos aislados de JSDOM comparten contadores, sin reemplazar sus globales.
export function attachCoverage(window) {
  if (run) window.__coverage__ = globalThis.__coverage__ ??= {}
}

export function testAsset(file) {
  return readFileSync(join(run ?? 'dist', file), 'utf8')
}
