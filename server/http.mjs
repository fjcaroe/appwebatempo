import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
// La copia HTML portátil y cualquier otro producto de compilación no forman
// parte del sitio servido por HTTP.
const assets = new Map([
  ['index.html', 'text/html; charset=utf-8'],
  ['main.js', 'text/javascript; charset=utf-8'],
  ['main.css', 'text/css; charset=utf-8'],
  ['mark.svg', 'image/svg+xml'],
  ['geist.woff2', 'font/woff2'],
])

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

export function secure(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
      "script-src 'self'",
      "script-src-attr 'none'",
      "style-src 'self'",
      "style-src-attr 'none'",
      "font-src 'self'",
      "img-src 'self'",
      "connect-src 'self'",
      "worker-src 'none'",
      "object-src 'none'",
    ].join('; '),
  )
  // El selector de perfiles sirve solo para una demostración en este equipo.
  const host = req.headers.host?.toLowerCase()
  const port = req.socket.localPort
  const local = new URL('http://127.0.0.1')
  if (host === 'localhost' || host === 'localhost:' + port) local.hostname = 'localhost'
  local.port = String(port)
  const exactHost = host === local.host || (port === 80 && host === local.hostname + ':80')
  // Esta API de perfiles ficticios solo admite conexiones directas al equipo.
  const forwarded = Object.keys(req.headers).some(name => name === 'forwarded' ||
    name.startsWith('x-forwarded-') || name === 'x-real-ip')
  if (req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1' ||
      forwarded || !exactHost || req.headersDistinct.host?.length !== 1) {
    throw new RequestError('Origen no autorizado.', 403)
  }
  if (req.url.length > 2048) throw new RequestError('Ruta demasiado extensa.', 414)
  if (!req.url.startsWith('/') || req.url.startsWith('//') || /[\\\x00-\x1f]/.test(req.url)) {
    throw new RequestError('Ruta no válida.')
  }
  const url = new URL(req.url, local)
  const site = req.headers['sec-fetch-site']
  const origin = req.headers.origin
  // Al cargar directamente una página el navegador suele omitir Origin.
  // Las escrituras siempre requieren el origen local exacto, incluido el puerto.
  const write = req.method !== 'GET' && req.method !== 'HEAD'
  const openHome =
    req.method === 'GET' &&
    url.pathname === '/' &&
    req.headers['sec-fetch-dest'] === 'document' &&
    req.headers['sec-fetch-mode'] === 'navigate' &&
    req.headers['sec-fetch-user'] === '?1'
  if (
    (!openHome && site !== undefined && site !== 'same-origin' && site !== 'none') ||
    ((write || origin !== undefined) && origin !== url.origin)
  ) {
    throw new RequestError('Origen no autorizado.', 403)
  }
  return url
}

export function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

export async function readBody(req) {
  if (
    req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
    (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')
  ) {
    throw new RequestError('Se requiere una solicitud JSON.', 415)
  }
  const max = 16 * 1024
  if (Number(req.headers['content-length']) > max) {
    throw new RequestError('La solicitud supera el tamaño permitido.', 413)
  }
  let bytes = 0
  const chunks = []
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > max) throw new RequestError('La solicitud supera el tamaño permitido.', 413)
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    throw new RequestError('Contenido JSON no válido.')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new RequestError('Solicitud no válida.')
  return body
}

export async function serveStatic(req, res, pathname) {
  if (!['GET', 'HEAD'].includes(req.method)) throw new RequestError('Método no permitido.', 405)
  const missing = new RequestError('Recurso no encontrado.', 404)
  let route
  try {
    route = decodeURIComponent(pathname).slice(1)
  } catch {
    throw missing
  }
  if (/[\\:\x00-\x1f]/.test(route) || route.split('/').some((part) => part.startsWith('.')))
    throw missing
  if (!extname(route)) route = 'index.html'
  const type = assets.get(route)
  if (!type) throw missing
  try {
    const root = await realpath(dist)
    const asset = await realpath(join(root, route))
    const path = relative(root, asset)
    if (isAbsolute(path) || path.startsWith('..' + sep) || path === '..') throw missing
    const info = await stat(asset)
    if (!info.isFile()) throw missing
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size })
    if (req.method === 'HEAD') return res.end()
    await pipeline(createReadStream(asset), res)
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw missing
    throw error
  }
}
