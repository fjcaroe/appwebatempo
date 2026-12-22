import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { openStore } from './store.mjs'
import { json, secure, readBody, RequestError, serveStatic } from './http.mjs'

export function createApp(store) {
  return createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    try {
      const { pathname } = secure(req, res)
      if (pathname === '/api/state') {
        if (req.method !== 'GET') throw new RequestError('Método no permitido.', 405)
        return json(res, 200, store.state())
      }
      if (pathname === '/api/action') {
        if (req.method !== 'POST') throw new RequestError('Método no permitido.', 405)
        const action = await readBody(req)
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
