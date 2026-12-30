import { qaRoles } from '../../domain/access/profiles.ts'
import type { Role, State } from '../../domain/types'

export function profileHeaders(state: State, role: Role, action = false): Record<string, string> {
  if (state.accountId && qaRoles(state).includes(role)) {
    return { 'X-Atempo-Profile': state.accountId, 'X-Atempo-Role': role }
  }
  return action && state.actorId ? { 'X-Atempo-Profile': state.actorId } : {}
}
