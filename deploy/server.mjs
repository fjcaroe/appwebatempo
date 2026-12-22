import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'

// Solo se lee el HTML generado, nunca una ruta proporcionada por el visitante.
export function createPreview() {
  const html = readFileSync(new URL('../dist/Atempo.html', import.meta.url))
  const policy = html.toString('utf8').match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1]
  if (!policy || !policy.includes("default-src 'none'") || !policy.includes("script-src 'sha256-")) {
    throw new Error('No se encontró la política de contenido de la demo. Ejecuta npm run build.')
  }
  const headers = {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': policy + "; frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
  }
  return createServer({ requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => {
    if (req.url.split('?', 1)[0] !== '/') {
      res.writeHead(404, headers).end()
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...headers, Allow: 'GET, HEAD' }).end()
      return
    }
    res.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length })
    res.end(req.method === 'HEAD' ? undefined : html)
  })
}

if (import.meta.main ?? (process.argv[1] === fileURLToPath(import.meta.url))) {
  const port = Number(process.env.PORT ?? 8080)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT debe estar entre 1 y 65535.')
  const server = createPreview()
  process.once('SIGTERM', () => server.close())
  process.once('SIGINT', () => server.close())
  server.listen(port, '0.0.0.0', () => console.log('Atempo QA disponible en el puerto ' + port))
}
