import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import test from 'node:test'
import timers from 'node:timers/promises'

const repository = 'us-central1-docker.pkg.dev/stepsconsulting/sengo-qa/web'
const digest = repository + '@sha256:' + 'a'.repeat(64)
const original = 'atempo-qa-original'
const concurrent = 'atempo-qa-concurrent'
const preview = 'https://candidate.run.app'
const publicUrl = 'https://sengo-qa.stepsapp.cl'
const responses = new Map([
  ['/', [200, '<script src="/main.js"></script>']],
  ['/main.js', [200, 'sg-growth sg-ledger Simulador de ingresos privateForecast']],
  ['/main.css', [200, 'sg-growth sg-ledger']],
  ['/demo', [200, 'Demo']],
  ['/api/state', [404, '']],
  ['/pilot/state', [401, '']],
  ['/pilot/activity', [401, '']],
])

// El script ejecuta la publicación al importarse. Sustituir primero las dos
// salidas externas, incluidas las exportaciones nombradas de Node.
function sandbox(t, image = digest) {
  const cwd = process.cwd()
  const env = { SENGO_QA_IMAGE: process.env.SENGO_QA_IMAGE, GITHUB_ACTIONS: process.env.GITHUB_ACTIONS }
  const qa = {
    active: original, tag: null, candidate: null, calls: [], changes: [], probes: [],
    split: false, latest: false, intercept: () => undefined,
    deploy: () => import('../scripts/deploy-simulador-qa.mjs?test=' + randomUUID()),
  }
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
    process.chdir(cwd)
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  process.env.GITHUB_ACTIONS = 'true'
  process.env.SENGO_QA_IMAGE = image
  t.mock.method(console, 'log', () => {})
  t.mock.method(timers, 'setTimeout', async () => {})
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { origin, pathname } = new URL(url)
    assert.equal(origin, qa.active === original ? preview : publicUrl)
    if (pathname.startsWith('/pilot/')) {
      assert.equal(options.method, 'POST')
      assert.equal(options.headers.Origin, publicUrl)
      assert.equal(options.body, '{}')
    }
    qa.probes.push(url)
    const [status, body] = qa.intercept(origin, pathname) ?? responses.get(pathname)
    return new Response(body, { status })
  })
  t.mock.method(childProcess, 'spawnSync', (command, args) => {
    const [binary, ...argv] = [...command.split(' '), ...args]
    qa.calls.push(argv)
    assert.match(binary, /^gcloud(?:\.cmd)?$/)
    assert.equal(argv[0], 'run')
    assert.ok(argv.includes('--project=stepsconsulting') && argv.includes('--region=us-central1'))
    if (argv[1] === 'deploy') {
      assert.equal(argv[2], 'atempo-qa')
      assert.ok(argv.includes('--image=' + digest) && argv.includes('--no-traffic'))
      qa.tag = argv.find(a => a.startsWith('--tag=')).slice(6)
      assert.match(qa.tag, /^qa-[a-f0-9]{8}$/)
      assert.ok(argv.includes('--revision-suffix=' + qa.tag))
      qa.candidate = 'atempo-qa-' + qa.tag
      return { status: 0 }
    }
    assert.equal(argv[1], 'services')
    assert.equal(argv[3], 'atempo-qa')
    if (argv[2] === 'describe') {
      const traffic = [{ revisionName: qa.active, percent: qa.split ? 60 : 100, latestRevision: qa.latest }]
      if (qa.split) traffic.push({ revisionName: concurrent, percent: 40 })
      if (qa.tag) traffic.push({ tag: qa.tag, revisionName: qa.candidate, url: preview })
      const status = { traffic, latestReadyRevisionName: qa.candidate, latestCreatedRevisionName: qa.candidate }
      return { status: 0, stdout: JSON.stringify({ status }) }
    }
    assert.equal(argv[2], 'update-traffic')
    const action = argv.at(-1)
    if (action === '--remove-tags=' + qa.tag) qa.tag = null
    else {
      if (action === '--to-latest') qa.active = qa.candidate
      else qa.active = /^--to-revisions=(atempo-qa-[a-z0-9-]+)=100$/.exec(action)[1]
      qa.changes.push(qa.active)
    }
    return { status: 0 }
  })
  syncBuiltinESMExports()
  return qa
}

for (const image of ['', repository + ':latest', digest.replace('sengo-qa', 'otro'), digest + '0']) {
  test('CI rechaza una imagen ausente o no autorizada antes de invocar gcloud · ' + (image || 'vacía'), async t => {
    const qa = sandbox(t, image)
    await assert.rejects(qa.deploy, { code: 'ERR_ASSERTION' })
    assert.equal(qa.calls.length, 0)
    assert.equal(qa.probes.length, 0)
  })
}

test('un reparto de tráfico preexistente bloquea el despliegue antes de crear una revisión', async t => {
  const qa = sandbox(t)
  qa.split = true
  await assert.rejects(qa.deploy, /distribución de tráfico/)
  assert.equal(qa.candidate, null)
  assert.deepEqual(qa.changes, [])
})

for (const latest of [false, true]) {
  test('valida el candidato, promueve y comprueba la URL pública · latest=' + latest, async t => {
    const qa = sandbox(t)
    qa.latest = latest
    await qa.deploy()
    assert.deepEqual(qa.probes, [preview, publicUrl].flatMap(url => [...responses.keys()].map(path => url + path)))
    assert.deepEqual(qa.changes, [qa.candidate])
    assert.equal(qa.calls.some(args => args.includes('--to-latest')), latest)
    assert.equal(qa.tag, null)
  })
}

test('una demo con el simulador expuesto agota los reintentos y retira la etiqueta sin promover', async t => {
  const qa = sandbox(t)
  qa.intercept = (_, path) => path === '/demo' ? [200, 'Simulador de ingresos'] : undefined
  await assert.rejects(qa.deploy, /paquete de la demo/)
  assert.equal(qa.probes.filter(url => url === preview + '/demo').length, 4)
  assert.deepEqual(qa.changes, [])
  assert.equal(qa.active, original)
  assert.equal(qa.tag, null)
})

for (const otherRelease of [false, true]) {
  test('un fallo público restaura la revisión inicial salvo cambio concurrente · concurrente=' + otherRelease, async t => {
    const qa = sandbox(t)
    qa.intercept = (origin, path) => {
      if (origin !== publicUrl || path !== '/pilot/activity') return
      if (otherRelease) qa.active = concurrent
      return [200, '']
    }
    await assert.rejects(qa.deploy, /activity devolvió 200/)
    assert.deepEqual(qa.changes, otherRelease ? [qa.candidate] : [qa.candidate, original])
    assert.equal(qa.active, otherRelease ? concurrent : original)
    assert.equal(qa.tag, null)
  })
}
