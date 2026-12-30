import type { Agenda, Http } from '../../application/services'
import type { ResponseData, Role, State } from '../../domain/types'
import { ActionError, ConflictError, SessionError } from '../../application/errors.ts'
import { sameProfile } from '../../domain/access/profiles.ts'
import { profileHeaders } from './profileHeaders.ts'

function verify(data: State, current: State, role: Role) {
  if (!sameProfile(data, current, role)) throw new ConflictError()
}

const json = { 'Content-Type': 'application/json' }

export function createPilotAgenda({ pilotFetch }: Http): Agenda {
  return {
    async load(current, role) {
      if (!current) throw new SessionError()
      const response = await pilotFetch('/pilot/state', {
        method: 'POST',
        headers: { ...json, ...profileHeaders(current, role) },
        body: '{}',
        signal: AbortSignal.timeout(15_000),
      })
      if (response.status === 401) throw new SessionError()
      if (response.status === 409 && current.accountId) throw new ConflictError()
      if (!response.ok) throw new Error('No se pudo obtener la agenda')
      const data: State = await response.json()
      verify(data, current, role)
      return data
    },
    async execute(state, actor, action) {
      const response = await pilotFetch('/pilot/action', {
        method: 'POST',
        headers: { ...json, ...profileHeaders(state, actor.role, true) },
        body: JSON.stringify(action),
        signal: AbortSignal.timeout(12_000),
      })
      if (response.status === 401) throw new SessionError()
      const data = await actionResult(response)
      verify(data.state, state, actor.role)
      return data
    },
  }
}

async function actionResult(response: Response): Promise<ResponseData> {
  const data = await response.json()
  if (!response.ok) throw new ActionError(data.error || 'Revisa los datos.')
  return data
}

export function createLocalAgenda({ pilotFetch }: Http): Agenda {
  return {
    async load() {
      const response = await pilotFetch('/api/state', { signal: AbortSignal.timeout(8_000) })
      if (!response.ok) throw new Error('No se pudo obtener la agenda local')
      return response.json()
    },
    async execute(_state, actor, action) {
      return actionResult(await pilotFetch('/api/action', {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ ...action, actorId: actor.id }),
        signal: AbortSignal.timeout(12_000),
      }))
    },
  }
}
