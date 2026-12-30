import type { Interaction, DemoAction, Screen } from '../../application/telemetry'

type Signal = { kind: 'interaction' | 'action' | 'view'; event: Interaction | DemoAction | 'view'; page: string }
export const recording = typeof document !== 'undefined' && /^https?:$/.test(location.protocol) &&
  !!document.querySelector('meta[name="sengo-activity"][content="enabled"]')
const demoKey = 'sengo.demo.visit'
const idle = 30 * 60_000
let batch: Signal[] = []
let screen: Screen | undefined
let timer: number | undefined
let visit = ''
let last = 0
let loginPending = false
const visitListeners = new Set<() => void>()
export function subscribeVisit(listener: () => void) {
  visitListeners.add(listener)
  return () => { visitListeners.delete(listener) }
}
export const demoCode = () => visit.replaceAll('-', '').slice(0, 12)

// Un identificador aleatorio por pestaña, sin cookies ni datos del equipo.
// El servidor sustituye el de las cuentas por un código de su sesión de Auth.
function ensureVisit(demo: boolean) {
  const previous = visit
  const now = Date.now()
  if (demo && !visit) {
    try {
      const stored = JSON.parse(sessionStorage.getItem(demoKey) || 'null')
      if (typeof stored?.id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(stored.id)
          && stored.at <= now && now - stored.at < idle) {
        visit = stored.id
        last = stored.at
      }
    } catch { /* La demo funciona sin almacenamiento. */ }
  }
  if (!visit || (demo && now - last >= idle)) {
    if (batch.length) void flush()
    visit = crypto.randomUUID()
  }
  last = now
  if (demo) {
    try { sessionStorage.setItem(demoKey, JSON.stringify({ id: visit, at: now })) } catch { /* Solo en memoria. */ }
    if (visit !== previous) visitListeners.forEach(listener => listener())
  }
}

async function flush() {
  window.clearTimeout(timer)
  timer = undefined
  if (!screen || !batch.length) return
  const events = batch
  batch = []
  const { owner, role } = screen
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (owner) headers['X-Atempo-Profile'] = owner
  try {
    await fetch('/pilot/track', {
      method: 'POST', headers, credentials: owner ? 'same-origin' : 'omit', keepalive: true,
      referrerPolicy: 'origin', redirect: 'error', signal: AbortSignal.timeout?.(8000),
      body: JSON.stringify({ source: owner ? 'pilot' : 'demo', visit, role, events }),
    })
  } catch { /* Los informes de interfaz nunca bloquean la agenda ni se reenvían a otra sesión. */ }
}

function emit(kind: Signal['kind'], event: Signal['event']) {
  if (!recording || !screen) return
  try {
    ensureVisit(!screen.owner)
    // Durante un despliegue gradual, aislar señales de pantallas nuevas para
    // que un servidor anterior siga recibiendo las de la agenda habitual.
    if (batch.length && batch[0].page !== screen.page && (screen.page === 'mural' || batch[0].page === 'mural')) void flush()
    batch.push({ kind, event, page: screen.page })
    if (batch.length >= 12) void flush()
    else timer ??= window.setTimeout(flush, 250)
  } catch { /* Sin generador de identificadores, omitir la señal. */ }
}

export function markLogin() { loginPending = true }
export function enterScreen(next: Screen) {
  if (!recording) return
  const switched = screen && screen.owner === next.owner && screen.role !== next.role
  if (screen?.role === next.role && screen.owner === next.owner && screen.page === next.page && !loginPending) return
  if (screen && (screen.role !== next.role || screen.owner !== next.owner)) void flush()
  screen = next
  if (loginPending && next.owner) interaction('login')
  else if (switched) interaction('switch')
  loginPending = false
  emit('view', 'view')
}
export function interaction(event: Interaction) { emit('interaction', event) }
export function simulatedAction(event: DemoAction) {
  if (screen && !screen.owner) emit('action', event)
}
export async function finishSession(logout: boolean) {
  if (logout) interaction('logout')
  const sent = flush()
  screen = undefined
  loginPending = false
  visit = ''
  if (recording && logout) await Promise.race([sent, new Promise(resolve => window.setTimeout(resolve, 700))])
}
if (recording) {
  window.addEventListener('pagehide', () => void flush())
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flush()
  })
}
