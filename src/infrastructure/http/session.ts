import type { Role, State } from '../../domain/types'
import type { Http } from '../../application/services'
import { SessionError, ConflictError } from '../../application/errors.ts'
import { qaRoles } from '../../domain/access/profiles.ts'
import { profileHeaders } from './profileHeaders.ts'

export const networkError = 'No pudimos conectar con Sengo. Revisa tu conexión y vuelve a intentar.'

export function createSession({ pilotFetch }: Http) {
  async function post<T>(path: 'login' | 'signup' | 'recover' | 'action' | 'state' | 'logout', payload: object = {}, headers: Record<string, string> = {}): Promise<T> {
    const response = await pilotFetch('/pilot/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(35000),
    })
    if (response.status === 401) throw new SessionError()
    const data = await response.json()
    if (response.status === 409) throw new ConflictError(data.error || networkError)
    if (!response.ok) throw Error(data.error || networkError)
    return data
  }

  async function requestRole(state: State, next: Role) {
    if (!qaRoles(state).includes(next)) throw Error('Este perfil no está disponible.')
    const data = await post<State>('state', {}, profileHeaders(state, next))
    if (data.accountId !== state.accountId || !qaRoles(data).includes(next) ||
        !data.actorId || !data.users.some(user => user.id === data.actorId && user.role === next)) {
      throw Error('No se pudo confirmar el perfil seleccionado. Actualiza la página.')
    }
    return data
  }

  return { post, requestRole }
}
