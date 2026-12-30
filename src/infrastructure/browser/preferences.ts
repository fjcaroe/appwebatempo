// La demo también debe funcionar cuando la pestaña no permite almacenamiento.

const memory = new Map<string, string>()
export function readSession(key: string) {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return memory.get(key)
  }
}
export function saveSession(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value)
  } catch {
    memory.set(key, value)
  }
}
