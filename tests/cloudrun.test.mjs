import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createPreview } from '../deploy/server.mjs'

async function listen(t) {
  const server = createPreview().listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return 'http://127.0.0.1:' + server.address().port
}

test('Cloud Run responde en la raíz con la muestra portátil y su política íntegra', async (t) => {
  const origin = await listen(t)
  const file = await readFile(new URL('../dist/Atempo.html', import.meta.url))
  const res = await fetch(origin + '/?ref=qa')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8')
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.match(res.headers.get('x-robots-tag'), /noindex/)
  const policy = file.toString().match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1]
  assert.equal(res.headers.get('content-security-policy'), policy + "; frame-ancestors 'none'")
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), file)
  const head = await fetch(origin, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(Number(head.headers.get('content-length')), file.length)
  assert.equal(await head.text(), '')
})

test('Cloud Run no admite escrituras ni publica la API, fuentes o datos locales', async (t) => {
  const origin = await listen(t)
  const post = await fetch(origin, { method: 'POST', body: '{}' })
  assert.equal(post.status, 405)
  assert.equal(post.headers.get('allow'), 'GET, HEAD')
  for (const url of ['/api/state', '/api/action', '/data/atempo.sqlite', '/server/index.mjs', '/.env', '/main.js']) {
    const res = await fetch(origin + url, { method: url === '/api/action' ? 'POST' : 'GET' })
    assert.equal(res.status, 404, url)
    assert.equal(await res.text(), '')
  }
})
