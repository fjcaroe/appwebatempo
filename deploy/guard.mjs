import { createHmac, randomBytes } from 'node:crypto'
import { isIP, SocketAddress } from 'node:net'

const minute = 60_000
const maxSessions = 2048
const maxActive = 64
const maxExpensive = 16

// Capacidad de ráfaga y reposición por minuto. El límite global también
// se aplica a cookies arbitrarias o rotadas. Una cookie no acredita identidad.
// Cada fila define grupo, cupo de ruta, cupo por cookie y si la ruta es costosa.
const routes = {
  static:   ['static', 1500, 0],
  unknown:  ['unknown', 120, 0],
  track:    ['track', 1500, 180],
  state:    ['read', 600, 40],
  activity: ['read', 120, 24, true],
  action:   ['write', 240, 40, true],
  checkout: ['payments', 48, 12, true],
  payment:  ['payments', 90, 20, true],
  login:    ['access', 90, 16, true],
  signup:   ['access', 30, 8, true],
  recover:  ['access', 30, 8, true],
  password: ['access', 30, 8, true],
  logout:   ['logout', 120, 20],
}
const shared = { read:660, payments:100, access:120 }
const ipLimits = { static:800, unknown:60, track:600, read:240, write:120, payments:40, access:24, logout:60 }

// El proxy de ingreso debe reemplazar esta cabecera y ser la única entrada.
// En Cloud Run el socket identifica al proxy de la plataforma, no al visitante.
function clientAddress(req, source) {
  if (source === 'platform') return null
  // Dominio directo de Cloud Run. Solo considerar un valor aislado como
  // señal adicional de cuota. Una cadena de proxies comparte el cupo
  // restringido en vez de elegir una IP que pueda indicar el visitante.
  let address = req.socket?.remoteAddress
  if (source === 'direct-run') address = req.headers['x-forwarded-for']
  if (source === 'proxy') address = req.headers['x-sengo-client-ip']
  if (!address && source === 'socket') return null
  const family = typeof address === 'string' && !address.includes('%') && isIP(address)
  if (!family) return 'unknown'
  if (family === 4) return address
  return new SocketAddress({ family:'ipv6', address }).address.replace(/^::ffff:/,'')
}
const categories = new Map([
  [400, ['bad_request',12]], [401, ['unauthorized',12]], [403, ['forbidden',8]],
  [404, ['not_found',12]], [413, ['too_large',3]], [429, ['rate_limited',3]],
  [500, ['server_error',3]],
])

function bucket(limit, at) {
  return { limit, tokens:limit, at }
}

function waitSeconds(b, now) {
  if (now > b.at) {
    b.tokens = Math.min(b.limit, b.tokens + (now - b.at) * b.limit / minute)
    b.at = now
  }
  return b.tokens >= 1 ? 0 : Math.ceil((1 - b.tokens) * 60 / b.limit)
}

function reject(res, status, seconds) {
  const error = status === 429 ? 'Demasiadas solicitudes. Inténtalo más tarde.' : 'Servicio ocupado. Vuelve a intentar.'
  res.shouldKeepAlive = false
  res.writeHead(status, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'private, no-store',
    'Retry-After':String(seconds), 'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",
    'Strict-Transport-Security':'max-age=2592000', 'Referrer-Policy':'no-referrer',
  })
  res.end(JSON.stringify({error}))
  return false
}

export function createGuard({ now = Date.now, log = entry => console.log(JSON.stringify(entry)), ipSource = 'socket' } = {}) {
  if (!['socket','proxy','platform','direct-run'].includes(ipSource)) throw Error('Origen de IP no válido.')
  const key = randomBytes(32)
  const sessions = new Map()
  const addresses = new Map()
  const quotas = new Map()
  const alerts = new Map()
  const reported = new Set()
  let active = 0, expensive = 0, sweep = 0, logReset = 0, logged = 0

  function fixed(name, limit, time) {
    if (!quotas.has(name)) quotas.set(name, bucket(limit,time))
    return quotas.get(name)
  }

  function personalBucket(store, scope, value, limit, time) {
    const id = scope + '/' + createHmac('sha256',key).update(value).digest('base64url')
    if (!store.has(id) && store.size < maxSessions) store.set(id,bucket(limit,time))
    // Si se agota el mapa, las nuevas huellas comparten un único cupo.
    return store.get(id) ?? fixed('shared/' + scope,limit,time)
  }

  function retryAfter(req, name, group, limit, personal) {
    const time = now()
    if (time >= sweep) {
      sweep = time + minute
      for (const store of [sessions, addresses])
        for (const [id, b] of store) if (time - b.at >= minute) store.delete(id)
    }
    const all = [fixed(name, limit, time)]
    if (shared[group]) all.push(fixed('group/' + group, shared[group], time))
    const address = clientAddress(req, ipSource)
    if (ipSource === 'direct-run') {
      const scope = address === 'unknown' ? 'shared' : 'single'
      if (!reported.has(scope)) {
        reported.add(scope)
        try {
          log({ severity:'INFO', message:'Sengo: límite de entrada activo', event:'sengo_ingress', scope })
        } catch { /* El registro no afecta al límite. */ }
      }
    }
    if (address) all.push(personalBucket(addresses, 'ip/' + group, address, ipLimits[group], time))
    const cookie = personal && /(?:^|; *)__Host-atempo-access=([A-Za-z0-9._~-]{1,6400})(?:;|$)/.exec(req.headers.cookie ?? '')
    if (cookie) all.push(personalBucket(sessions, name, cookie[1], personal, time))
    const retry = Math.max(...all.map(b => waitSeconds(b,time)))
    if (!retry) for (const b of all) b.tokens--
    return retry
  }

  function record(name, status, reason) {
    const rule = categories.get(status >= 500 && status < 600 ? 500 : status)
    if (!rule) return
    const time = now()
    const category = reason || rule[0]
    const code = name + '/' + category
    let tally = alerts.get(code)
    if (!tally || time >= tally.reset) {
      tally = { count:0, reset:time + minute }
      alerts.set(code,tally)
    }
    // Una visita al acceso sin sesión suele generar un 401 esperado en /state.
    const threshold = name === 'state' && status === 401 ? 60 : rule[1]
    if (++tally.count !== threshold) return
    if (time >= logReset) { logged = 0; logReset = time + minute }
    if (logged >= 12) return
    logged++
    // Solo claves de cardinalidad limitada. Nunca registrar URL, cuerpo, token ni huella.
    try {
      log({ severity:status >= 500 ? 'ERROR' : 'WARNING', message:'Sengo: solicitudes repetidas',
        event:'sengo_guard', category, route:name, status, count:tally.count, windowSeconds:60 })
    } catch { /* Un fallo del registro no debe bloquear la solicitud. */ }
  }

  function enter(req, res, route) {
    const name = typeof route === 'string' && Object.hasOwn(routes,route) ? route : 'unknown'
    const [group,limit,personal,costly] = routes[name]
    const retry = retryAfter(req,name,group,limit,personal)
    if (retry) {
      record(name,429)
      return reject(res,429,retry)
    }
    if (active >= maxActive || (costly && expensive >= maxExpensive)) {
      record(name,503,'concurrency')
      return reject(res,503,2)
    }
    active++
    if (costly) expensive++
    let released = false
    function release() {
      if (released) return false
      released = true
      clearTimeout(timer)
      req.off('aborted',abort)
      res.off('finish',finish)
      res.off('close',abort)
      active--
      if (costly) expensive--
      return true
    }
    function abort() { release() }
    function finish() { if (release()) record(name,res.statusCode) }
    const timer = setTimeout(() => {
      if (!release() || res.destroyed) return
      record(name,503,'timeout')
      if (res.headersSent) res.destroy()
      else reject(res,503,2)
    }, name === 'static' || name === 'unknown' ? 10_000 : minute)
    timer.unref?.()
    req.once('aborted',abort)
    res.once('finish',finish)
    res.once('close',abort)
    return true
  }
  return { enter }
}
