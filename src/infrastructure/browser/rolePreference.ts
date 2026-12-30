import { qaRoles } from '../../domain/access/profiles'
import type { Role, State } from '../../domain/types'

// Solo se recuerda una preferencia de la pestaña. La cuenta y los perfiles
// disponibles se consultan al servidor antes de intentar restaurarla.
const roleKey = 'atempo.qa.role'
export function rememberRole(account?: string, role?: Role) {
  try {
    if (account && role) sessionStorage.setItem(roleKey, account + ':' + role)
    else sessionStorage.removeItem(roleKey)
  } catch { /* El selector también funciona sin almacenamiento. */ }
}
export function savedRole(state: State) {
  try {
    const selection = sessionStorage.getItem(roleKey)
    return qaRoles(state).find(role => selection === state.accountId + ':' + role)
  } catch { return undefined }
}
