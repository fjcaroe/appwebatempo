import { build as bundle } from 'esbuild'
import { createHash } from 'node:crypto'
import { cp, readFile, writeFile } from 'node:fs/promises'
import { openStore } from './server/store.mjs'

// La pasada adicional de cobertura genera variantes aisladas, nunca en dist.
const run = process.env.SENGO_COVERAGE_DIR
const build = run ? (await import('./scripts/coverage-client.mjs')).build : bundle
const outdir = run ?? 'dist'
// Los archivos auxiliares de un editor o una copia local no pertenecen al sitio.
for (const asset of ['index.html', 'mark.svg', 'geist.woff2', 'Geist-LICENSE.txt']) {
  await cp('public/' + asset, outdir + '/' + asset)
}
const config = {
  entryPoints: ['src/app/main.tsx'],
  metafile: true,
  bundle: true,
  external: ['/geist.woff2'],
  target: 'es2022',
  outdir,
  minify: true,
  legalComments: 'eof',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"', PORTABLE: 'false', PILOT: 'false' },
  logLevel: 'info',
}
// Validar el grafo efectivo, incluidos los estilos. Ninguna variante pública
// debe importar el simulador, ni siquiera como código que el bundler eliminaría.
async function buildInterface(options) {
  const result = await build(options)
  const pilot = options.define.PILOT === 'true'
  const sources = Object.keys(result.metafile.inputs).map(file => file.replaceAll('\\', '/'))
  const forecast = sources.filter(file => /^src\/(domain|features)\/forecast\//.test(file))
  if (!pilot && forecast.length) throw new Error('Simulador privado en demo: ' + forecast.join(', '))
  if (pilot && !forecast.includes('src/features/forecast/PrivateForecast.tsx')) {
    throw new Error('Falta el simulador en el piloto')
  }
  if (pilot && sources.some(file => file.startsWith('src/infrastructure/demo/'))) {
    throw new Error('El piloto no debe incluir la persistencia de la demo')
  }
  return result
}

await buildInterface(config)
await buildInterface({ ...config, entryPoints: ['src/app/pilot.tsx'], define: { ...config.define, PILOT: 'true' } })

// Archivo de presentación sin servidor, con la misma interfaz y una muestra reproducible.
const portable = await buildInterface({
  ...config,
  write: false,
  logLevel: 'silent',
  define: { ...config.define, PORTABLE: 'true' },
})
const code = (extension) => portable.outputFiles.find((file) => file.path.endsWith(extension)).text
const dataUri = async (name, type) =>
  'data:' + type + ';base64,' + (await readFile('public/' + name)).toString('base64')
const store = openStore(':memory:', () => new Date('2026-12-22T20:00:00Z'))
const seed = JSON.stringify(store.state()).replaceAll('<', '\\u003c')
store.close()
const logo = await dataUri('mark.svg', 'image/svg+xml')
const font = await dataUri('geist.woff2', 'font/woff2')
const js = code('.js').replaceAll('/mark.svg', logo).replaceAll('</script', '<\\/script')
const styles = code('.css').replaceAll('/geist.woff2', font)
const script = 'window.__ATEMPO_SEED__=' + seed + ';\n' + js
const integrity = (text) =>
  "'sha256-" + createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('base64') + "'"
const policy = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  'img-src data:',
  'font-src data:',
  'script-src ' + integrity(script),
  'style-src ' + integrity(styles),
].join('; ')
const license = (
  await Promise.all(
    [
      'public/Geist-LICENSE.txt',
      'node_modules/lucide-react/LICENSE',
      'node_modules/react/LICENSE',
      'node_modules/react-dom/LICENSE',
      'node_modules/scheduler/LICENSE',
    ].map(async (path) => path + '\n' + (await readFile(path, 'utf8'))),
  )
).join('\n\n')
const html = (await readFile('public/index.html', 'utf8'))
  .replace(
    '<head>',
    () => '<head>\n    <meta http-equiv="Content-Security-Policy" content="' + policy + '">',
  )
  .replaceAll('/mark.svg', logo)
  .replace(/<link rel="preload".*?>/, '')
  .replace('<link rel="stylesheet" href="/main.css">', () => '<style>' + styles + '</style>')
  .replace('<script defer src="/main.js"></script>', '')
  .replace(
    '</body>',
    () => '<script>' + script + '</script>\n<!-- ' + license.replaceAll('--', '- -') + ' -->\n</body>',
  )
await writeFile(outdir + '/Atempo.html', html)
