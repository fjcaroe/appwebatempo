import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { firstPage } from './navigation'
import PrivateForecast from '../features/forecast/PrivateForecast'
import { ServicesProvider } from '../shared/services'
import { createPilotServices } from './services'
import { createSession, networkError } from '../infrastructure/http/session'
import { rememberRole, savedRole } from '../infrastructure/browser/rolePreference'
import { PilotAccess } from '../features/access/PilotAccess'
import type { Role, State, ResponseData } from '../domain/types'
import type { Practice } from '../domain/bookings/practice'
import { finishSession, markLogin } from '../infrastructure/analytics/telemetry'
import { SessionError, ConflictError, PilotOverload } from '../application/errors'

const services = createPilotServices()
const { post, requestRole } = createSession(services)

function WaitForAgenda({ until, busy, retry }: { until: number; busy: boolean; retry: () => void }) {
  const [now, setNow] = useState(Date.now)
  const left = Math.max(0, Math.ceil((until - now) / 1000))
  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNow(current)
      if (current >= until) window.clearInterval(timer)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [until])
  return <div className="loading">
    <img src="/mark.svg" width="46" alt="" />
    <p role="status">Sengo está ocupado. Espera para abrir tu agenda.</p>
    <button className="btn" disabled={busy || left > 0} onClick={retry}>
      {busy ? 'Abriendo tu agenda…' : left ? 'Reintentar en ' + left + ' s' : 'Reintentar'}
    </button>
  </div>
}

function Portal() {
  const [initial, setInitial] = useState<State>()
  const [practice, setPractice] = useState<Practice>()
  const [notice, setNotice] = useState('')
  const [step, setStep] = useState(0)
  const [email, setEmail] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [starting, setStarting] = useState(true)
  const [closing, setClosing] = useState(false)
  const [delayed, setDelayed] = useState<{ until: number; first: boolean }>()

  function reset() {
    rememberRole()
    setPractice(undefined)
    setInitial(undefined)
    setEmail(undefined)
    history.replaceState(null, '', location.pathname)
    document.title = 'Sengo · Acceso'
  }
  function expire() {
    void finishSession(false)
    reset()
    setError('Tu sesión terminó. Vuelve a ingresar.')
  }
  function open(state: State) {
    if (!state.actorId || !state.users.some(user => user.id === state.actorId)) throw Error(networkError)
    setInitial(state)
    setEmail(undefined)
  }
  async function load() {
    const state = await post<State | { actorId: null; email: string }>('state')
    if (state.actorId === null) {
      rememberRole()
      return setEmail(state.email)
    }
    const saved = savedRole(state)
    if (saved && !state.users.some(user => user.id === state.actorId && user.role === saved)) {
      try {
        return open(await requestRole(state, saved))
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error
      }
    }
    rememberRole()
    open(state)
  }
  async function changeRole(next: Role, context?: Practice) {
    if (!initial) return
    try {
      const state = await requestRole(initial, next)
      history.replaceState(null, '', '#' + firstPage(next))
      rememberRole(state.accountId, next)
      setPractice(context)
      open(state)
      window.scrollTo(0, 0)
    } catch (error) {
      if (error instanceof SessionError) return expire()
      throw error
    }
  }
  async function attempt(work: () => Promise<void>, first = false) {
    if (busy && !starting) return
    setError('')
    setBusy(true)
    try {
      await work()
      setDelayed(undefined)
    } catch (e) {
      if (e instanceof PilotOverload && e.path === '/pilot/state') {
        // Solo se repetirá la lectura, incluso si el acceso ya se completó.
        setDelayed({ until: e.until, first })
      } else {
        setDelayed(undefined)
        if (e instanceof SessionError) {
          if (first) rememberRole()
          else expire()
        } else {
          setError(e instanceof Error && e.name === 'Error' ? e.message : networkError)
        }
      }
    } finally {
      setStarting(false)
      setBusy(false)
      setClosing(false)
    }
  }
  useEffect(() => {
    // El acceso se hace con contraseña. No conservar enlaces de confirmación en el historial.
    if (location.hash.includes('access_token=') || location.hash.includes('error=') || location.search) {
      history.replaceState(null, '', location.pathname)
    }
    void attempt(load, true)
  }, [])

  function logout() {
    const finished = finishSession(true)
    setClosing(true)
    void attempt(async () => {
      await finished
      await post('logout')
      reset()
    })
  }
  if (starting || closing) return <div className="loading" role="status">
    <img src="/mark.svg" width="46" alt="" />
    {closing ? 'Cerrando sesión…' : 'Abriendo tu agenda…'}
  </div>
  if (delayed) return <WaitForAgenda key={delayed.until} until={delayed.until} busy={busy}
    retry={() => void attempt(load, delayed.first)} />
  if (initial) return <>
    {error && <p role="alert" className="pilot-error">No se pudo cerrar tu sesión. {error}</p>}
    <App key={initial.actorId} pilot={{ Summary: PrivateForecast, initial, practice, changeRole, onLogout: logout, expired: expire }} />
  </>
  return <>
    {notice && <div role="status" className="access-notice">{notice}</div>}
    <PilotAccess key={step} email={email} error={error} busy={busy} onLogout={logout}
    onAuth={(mode, email, password, newCode, recoveryCode) => void attempt(async () => {
      setNotice('')
      const result = await post<{ loginRequired?: boolean }>(mode, { email, password, newCode, recoveryCode })
      if (mode === 'recover' || result.loginRequired) {
        reset()
        setStep(n => n + 1)
        setNotice(mode === 'recover'
          ? 'Contraseña actualizada. Inicia sesión con tu nueva clave y conserva el nuevo código.'
          : 'Cuenta creada. Inicia sesión para completar tu perfil.')
        return
      }
      rememberRole()
      markLogin()
      if (['#registro','#recuperar'].includes(location.hash)) history.replaceState(null,'',location.pathname)
      await load()
    })}
    onProfile={action => void attempt(async () => {
      const result = await post<ResponseData>('action', action)
      open(result.state)
    })}
    />
  </>
}

createRoot(document.getElementById('root')!).render(
  <ServicesProvider value={services}><Portal /></ServicesProvider>
)
