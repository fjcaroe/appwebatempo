import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { openStore } from './store.mjs'
import { json, secure, readBody, RequestError, serveStatic } from './http.mjs'

// secure() solo admite 127.0.0.1. La cuota de esa IP se aplica antes de leer
// el JSON y acota también la cantidad de perfiles ficticios por ventana.
function localLimits(now) {
  let until = 0
  const counts = new Map()
  return (res, scope, limit) => {
    const time = now()
    if (time >= until) {
      counts.clear()
      until = time + 60_000
    }
    const used = counts.get(scope) ?? 0
    if (used >= limit) {
      res.shouldKeepAlive = false
      res.setHeader('Retry-After', String(Math.ceil((until - time) / 1000)))
      throw new RequestError('Demasiadas solicitudes. Intenta más tarde.', 429)
    }
    counts.set(scope, used + 1)
  }
}

export function createApp(store, now = Date.now) {
  const consume = localLimits(now)
  return createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    try {
      const { pathname } = secure(req, res)
      if (pathname === '/api/state') {
        if (req.method !== 'GET') throw new RequestError('Método no permitido.', 405)
        consume(res, 'state', 180)
        return json(res, 200, store.state())
      }
      if (pathname === '/api/action') {
        if (req.method !== 'POST') throw new RequestError('Método no permitido.', 405)
        consume(res, 'action', 120)
        const action = await readBody(req)
        if (typeof action.actorId === 'string' && action.actorId.length <= 64) {
          consume(res, 'actor/' + action.actorId, 40)
        }
        return json(res, 200, store.act(action))
      }
      if (pathname.startsWith('/api/')) throw new RequestError('Ruta no encontrada.', 404)
      await serveStatic(req, res, pathname)
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.destroy()
      if (error instanceof RequestError) return json(res, error.status, { error: error.message })
      console.error('Error interno de Atempo:', error.code || error.name)
      json(res, 500, { error: 'No pudimos procesar la solicitud. Intenta nuevamente.' })
    }
  })
}

if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.env.NODE_ENV === 'production' || process.env.K_SERVICE) {
    throw new Error('El simulador SQLite está reservado para desarrollo local.')
  }
  const port = Number(process.env.PORT ?? 4173)
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('PORT debe estar entre 1 y 65535.')
  mkdirSync(new URL('../data/', import.meta.url), { recursive: true })
  const store = openStore(fileURLToPath(new URL('../data/atempo.sqlite', import.meta.url)))
  const server = createApp(store)
  server.on('close', store.close)
  process.once('SIGTERM', () => server.close())
  process.once('SIGINT', () => server.close())
  server.listen(port, '127.0.0.1', () => console.log('Atempo · Demo local en http://127.0.0.1:' + port))
}
