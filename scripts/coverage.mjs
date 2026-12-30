import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import libCoverage from 'istanbul-lib-coverage'
import libInstrument from 'istanbul-lib-instrument'
import libReport from 'istanbul-lib-report'
import reports from 'istanbul-reports'
import { sourceFiles } from './upload.mjs'

process.chdir(resolve(import.meta.dirname, '..'))
const report = 'coverage/lcov.info'
mkdirSync('coverage', { recursive: true })
rmSync(report, { force: true })
const run = mkdtempSync('coverage/run-')
const client = libCoverage.createCoverageMap({})
const sources = sourceFiles().filter(file => /\.tsx?$/.test(file))

// Instrumentar antes de transformar TS y JSX preserva columnas, ramas y líneas.
// El mapa vacío de cada archivo también contabiliza los módulos que nadie importó.
function prepareSources() {
  mkdirSync(join(run, 'parts'))
  for (const file of sources) {
    const instrumenter = libInstrument.createInstrumenter({
      parserPlugins: file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'],
      esModules: true,
      coverageGlobalScope: 'globalThis',
      coverageGlobalScopeFunc: false,
    })
    const code = instrumenter.instrumentSync(readFileSync(file, 'utf8'), file)
    client.addFileCoverage(instrumenter.lastFileCoverage())
    const target = join(run, file)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, code)
  }
}

function execute(args) {
  const result = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    env: { ...process.env, SENGO_COVERAGE_DIR: resolve(run) },
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exitCode = result.status ?? 1
  return result.status === 0
}

const options = [
  '--import=./scripts/coverage-register.mjs',
  '--test',
  '--experimental-test-coverage',
  '--test-coverage-include=server/**/*.mjs',
  '--test-coverage-include=deploy/**/*.mjs',
  '--test-coverage-exclude=**/*.test.*',
  '--test-coverage-exclude=**/*.spec.*',
  '--test-reporter=spec',
  '--test-reporter-destination=stdout',
  '--test-reporter=lcov',
  '--test-reporter-destination=' + run + '/node.lcov',
]

function publishReport() {
  for (const name of readdirSync(join(run, 'parts'))) {
    client.merge(JSON.parse(readFileSync(join(run, 'parts', name), 'utf8')))
  }
  const tsx = libCoverage.createCoverageSummary()
  const components = sources.filter(file => file.endsWith('.tsx'))
  for (const file of components) {
    const fileSummary = client.fileCoverageFor(file).toSummary()
    if (fileSummary.lines.total && !fileSummary.lines.covered) throw new Error('TSX sin ejecutar: ' + file)
    tsx.merge(fileSummary)
  }
  if (!tsx.lines.covered || tsx.lines.pct < 90 || tsx.branches.pct < 80 || tsx.functions.pct < 85) {
    throw new Error('Cobertura TSX insuficiente: ' + JSON.stringify(tsx.toJSON()))
  }

  reports.create('lcovonly', { file: 'client.lcov' }).execute(
    libReport.createContext({ dir: run, coverageMap: client }),
  )
  const lcov = ['node.lcov', 'client.lcov'].map(name => {
    const source = readFileSync(join(run, name), 'utf8').trimEnd()
    if (!source.endsWith('end_of_record')) throw new Error('Informe LCOV incompleto en ' + name)
    return source.replace(/^SF:.+$/gm, line => line.replaceAll('\\', '/')) + '\n'
  }).join('')
  const files = lcov.split(/\r?\n/).filter(line => line.startsWith('SF:'))
  if (new Set(files).size !== files.length) throw new Error('Entradas duplicadas en el informe LCOV')
  for (const file of sources) {
    if (!files.includes('SF:' + file)) throw new Error('Falta cobertura de ' + file)
  }
  for (const folder of ['server', 'deploy']) {
    if (!files.some(line => line.startsWith('SF:' + folder + '/'))) {
      throw new Error('Falta cobertura de ' + folder + ' en el informe LCOV')
    }
  }
  writeFileSync(report, lcov)
  console.log('Cobertura de ' + files.length + ' archivos en ' + report)
  console.log(components.length + ' TSX: ' + tsx.lines.pct + '% líneas, ' +
    tsx.functions.pct + '% funciones, ' + tsx.branches.pct + '% ramas')
}

try {
  prepareSources()
  if (execute(['build.mjs']) && execute(options)) publishReport()
} finally {
  rmSync(run, { recursive: true, force: true })
}
