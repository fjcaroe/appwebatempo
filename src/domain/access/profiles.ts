import type { Role, State } from '../types'

export const roleList: Role[] = ['client', 'provider', 'admin']
export function qaRoles({ accountId, qaRoles: allowed }: State): Role[] {
  return accountId && Array.isArray(allowed)
    ? roleList.filter(role => allowed.includes(role))
    : []
}
export function sameProfile(state: State, current: State, role: Role) {
  return state.actorId === current.actorId && state.accountId === current.accountId &&
    (!current.accountId || qaRoles(state).includes(role)) &&
    state.users.some(user => user.id === state.actorId && user.role === role)
}
