import { PilotOverload, type Pause } from '../../application/errors.ts'
import type { Http } from '../../application/services'

export function retryDelay(headers: Headers, now: number) {
  const hint = headers.get('Retry-After')?.trim()
  if (!hint) return undefined
  if (/^\d+$/.test(hint)) {
    const delay = Number(hint) * 1000
    return Number.isSafeInteger(delay + now) ? delay : undefined
  }
  // Date.parse acepta también números sueltos como si fueran fechas.
  if (!/^[a-z]{3}/i.test(hint)) return undefined
  const target = Date.parse(hint)
  const server = Date.parse(headers.get('Date') || '')
  if (!Number.isFinite(target)) return undefined
  return Math.max(0, target - (Number.isFinite(server) ? server : now))
}

export function createHttp(request: Http['pilotFetch']): Http {
  // El límite se comparte por ruta en la pestaña. Una consulta de agenda
  // saturada no puede impedir que se cancele una reserva o se cierre la sesión.
  const pauses = new Map<string, Pause>()

  function isPaused(path: string) {
    return (pauses.get(path)?.until ?? 0) > Date.now()
  }

  // Nunca reenvía una petición ni conserva datos de la solicitud. Solo recuerda
  // hasta cuándo evitar otra llamada. Incluso una respuesta HTML puede indicar
  // sobrecarga cuando la petición no llega a la aplicación.
  async function pilotFetch(path: string, init: RequestInit) {
    if (!path.startsWith('/pilot/')) return request(path, init)
    const previous = pauses.get(path)
    if (previous && previous.until > Date.now()) throw new PilotOverload(path, previous)
    const response = await request(path, init)
    if (response.status !== 429 && response.status !== 503) {
      if (pauses.get(path) === previous) pauses.delete(path)
      return response
    }
    const now = Date.now()
    const failures = Math.min(6, (previous?.failures ?? 0) + 1)
    const base = response.status === 429 ? 60_000 : 15_000
    const delay = retryDelay(response.headers, now) ??
      Math.min(300_000, base * 2 ** (failures - 1)) + Math.random() * 3000
    const until = Math.max(now + Math.max(1000, delay), pauses.get(path)?.until ?? 0)
    const pause = { until, failures, status: response.status } as const
    pauses.set(path, pause)
    if (response.status === 503 && (path === '/pilot/signup' || path === '/pilot/recover')) {
      // El alta o la recuperación pueden haberse completado parcialmente.
      const data = await response.json().catch(() => null)
      if (typeof data?.error === 'string' && /respaldo|código/i.test(data.error)) throw Error(data.error)
      throw Error('No se pudo confirmar la operación. Conserva tus códigos e intenta iniciar sesión antes de repetirla.')
    }
    throw new PilotOverload(path, pause)
  }

  return { pilotFetch, isPaused }
}
