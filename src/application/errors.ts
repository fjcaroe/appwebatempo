export type Pause = { until: number; failures: number; status: 429 | 503 }

export class PilotOverload extends Error {
  readonly until: number
  readonly path: string

  constructor(path: string, pause: Pause) {
    const seconds = Math.max(1, Math.ceil((pause.until - Date.now()) / 1000))
    const reason = pause.status === 429 ? 'Demasiadas solicitudes.' : 'Sengo está ocupado.'
    const wait = seconds === 1 ? 'Espera un segundo.' : 'Espera ' + seconds + ' segundos.'
    const advice = path === '/pilot/action' ? ' Revisa el estado antes de repetir la acción.' : ''
    super(reason + ' ' + wait + advice)
    this.until = pause.until
    this.path = path
  }
}

export class SessionError extends Error {}
export class ConflictError extends Error {}
export class ActionError extends Error {}
