import type { KeyValueStore } from '../../application/services'

// Resolver el almacenamiento al usarlo. El navegador puede bloquear el acceso
// incluso antes de llamar getItem, sin que deba fallar el inicio del portal.
export function browserStorage(scope: 'sessionStorage' | 'localStorage'): KeyValueStore {
  return {
    getItem: key => window[scope].getItem(key),
    setItem: (key, value) => window[scope].setItem(key, value),
    removeItem: key => window[scope].removeItem(key),
  }
}
