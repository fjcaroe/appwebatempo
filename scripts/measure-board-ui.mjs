// P06. Tras npm run build: node scripts/measure-board-ui.mjs <ruta a playwright-core>
// Navegaciones secuenciales. El navegador recibe dist/pilot y el estado SQL de
// PGlite por interceptación local. No mide red, Worker, login ni concurrencia.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { measureBoardClick, observeBoardUI } from './board-timing.mjs'

const samples = 40
const warmups = 5
const origin = 'https://sengo.localhost'
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const assets = new Map([
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/main.js', 'pilot.js', 'text/javascript; charset=utf-8'],
  ['/main.css', 'pilot.css', 'text/css; charset=utf-8'],
  ['/mark.svg', 'mark.svg', 'image/svg+xml'],
  ['/geist.woff2', 'geist.woff2', 'font/woff2'],
].map(([path, file, contentType]) => [
  origin + path, { body: readFileSync(new URL('../dist/' + file, import.meta.url)), contentType },
]))

async function prepare(db) {
  await db.exec(read('./fixtures/supabase.sql'))
  const folder = new URL('../supabase/migrations/', import.meta.url)
  const migrations = readdirSync(folder).filter(name => name.endsWith('.sql')).sort()
  for (const file of migrations) {
    const sql = read(new URL(file, folder))
    await db.exec(sql.replace('create extension if not exists pg_cron with schema pg_catalog;', ''))
  }
  await db.exec(read('./fixtures/board-capacity.sql'))
  const { rows: [volume] } = await db.query(`select
    (select count(*)::int from atempo_private.profiles) profiles,
    (select count(*)::int from atempo_private.board_posts) posts,
    (select count(*)::int from atempo_private.bookings) bookings,
    (select count(*)::int from atempo_private.notices) notices`)
  assert.deepEqual(volume, { profiles: 101, posts: 20, bookings: 200, notices: 400 })
  console.log(migrations.at(-1), volume)
  const { rows: [client] } = await db.query('select id from bench_people where n=1')
  return client.id
}

async function loadState(db, id) {
  return db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [id])
    const start = performance.now()
    const { rows: [{ state }] } = await tx.query('select public.atempo_state() as state')
    const sqlMs = performance.now() - start
    assert.equal(state.actorId, id)
    assert.equal(state.board.posts.length, 20)
    assert.equal(state.bookings.length, 1)
    assert.equal(state.bookings[0].clientId, id)
    assert.equal(state.notices.length, 1)
    return { state, sqlMs }
  })
}

async function navigate(page) {
  await page.goto(origin + '/')
  await page.waitForFunction(() => performance.getEntriesByName('menuReady').length === 1)
  return page.evaluate(() => {
    const responses = performance.getEntriesByName(location.origin + '/pilot/state', 'resource')
    if (responses.length !== 1) throw new Error('Se esperaba una única carga de la agenda')
    const dom = performance.getEntriesByName('menuDom')[0].startTime
    const ready = performance.getEntriesByName('menuReady')[0].startTime
    return {
      responseMs: responses[0].duration,
      stateDomMs: dom - responses[0].responseEnd,
      statePaintMs: ready - dom,
    }
  })
}

async function measure(page, db, id) {
  let current
  const failures = []
  const results = []
  page.setDefaultTimeout(10_000)
  page.on('pageerror', error => failures.push(error.message))
  await page.addInitScript(observeBoardUI, { initial: true })
  await page.route('**/*', async route => {
    const request = route.request()
    const url = request.url()
    if (request.method() === 'GET' && assets.has(url)) return route.fulfill(assets.get(url))
    if (request.method() === 'POST' && url === origin + '/pilot/state' && !current) {
      current = await loadState(db, id)
      return route.fulfill({ json: current.state })
    }
    failures.push('Solicitud inesperada ' + new URL(url).pathname)
    return route.abort()
  })
  for (let i = 0; i < warmups + samples; i++) {
    current = undefined
    const state = await navigate(page)
    const click = await measureBoardClick(page)
    const selected = await page.locator('dialog[open]').evaluate(form =>
      form.querySelector('select').value + 'T' + form.querySelector('.board-hours [aria-pressed=true]').textContent)
    assert.ok(current.state.board.posts[0].slots.includes(selected), 'La hora no estaba en el aviso')
    assert.deepEqual(failures, [])
    if (i >= warmups) results.push({ sqlMs: current.sqlMs, ...state, ...click })
  }
  return results
}

function report(results) {
  const timings = {}
  for (const key of Object.keys(results[0])) {
    const values = results.map(row => row[key]).sort((a, b) => a - b)
    assert.ok(values.every(value => Number.isFinite(value) && value >= 0), key)
    const percentile = p => Number(values[Math.ceil(values.length * p) - 1].toFixed(1))
    timings[key] = { p50: percentile(0.5), p95: percentile(0.95) }
  }
  console.log(results.length, 'muestras en ms, tras', warmups, 'calentamientos. Selección verificada.')
  console.log('Previo: responseMs incluye sqlMs. totalMs va de Mural a hora pulsable e incluye autoMs.')
  console.table(timings)
}

const require = createRequire(import.meta.url)
const { chromium } = require(process.argv[2] ? resolve(process.argv[2]) : 'playwright-core')
const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true, headless: true })
const db = new PGlite()
try {
  console.log('Chrome', browser.version(), '· escritorio 1440x900 · Node', process.version)
  const id = await prepare(db)
  const page = await browser.newPage({
    locale: 'es-CL', timezoneId: 'America/Santiago', viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block', acceptDownloads: false,
  })
  report(await measure(page, db, id))
} finally {
  await browser.close()
  await db.close()
}
