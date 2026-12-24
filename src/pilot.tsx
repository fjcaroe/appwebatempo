import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './main'
import { PilotAccess } from './PilotAccess'
import type { State, ResponseData } from './types'

class SessionError extends Error {}
const networkError = 'No pudimos conectar con Atempo. Revisa tu conexión y vuelve a intentar.'
async function post<T>(path: string, payload: object = {}): Promise<T> {
  const response = await fetch('/pilot/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(35000),
  })
  if (response.status === 401) throw new SessionError()
  const data = await response.json()
  if (!response.ok) throw Error(data.error || networkError)
  return data
}

function Portal() {
  const [initial, setInitial] = useState<State>()
  const [notice, setNotice] = useState('')
  const [step, setStep] = useState(0)
  const [email, setEmail] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [starting, setStarting] = useState(true)
  const [closing, setClosing] = useState(false)

  function reset() {
    setInitial(undefined)
    setEmail(undefined)
    history.replaceState(null, '', '/')
    document.title = 'Atempo · Acceso'
  }
  function expire() {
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
    if (state.actorId === null) setEmail(state.email)
    else open(state)
  }
  async function attempt(work: () => Promise<void>, first = false) {
    if (busy && !first) return
    setError('')
    setBusy(true)
    try {
      await work()
    } catch (e) {
      if (e instanceof SessionError) {
        if (!first) expire()
      } else {
        setError(e instanceof Error && e.name === 'Error' ? e.message : networkError)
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
      history.replaceState(null, '', '/')
    }
    void attempt(load, true)
  }, [])

  function logout() {
    setClosing(true)
    void attempt(async () => {
      await post('logout')
      reset()
    })
  }
  if (starting || closing) return <div className="loading" role="status">
    <img src="/mark.svg" width="46" alt="" />
    {closing ? 'Cerrando sesión…' : 'Abriendo tu agenda…'}
  </div>
  if (initial) return <>
    {error && <p role="alert" className="pilot-error">No se pudo cerrar tu sesión. Vuelve a intentar.</p>}
    <App pilot={{ initial, onLogout: logout, expired: expire }} />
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
      if (['#registro','#recuperar'].includes(location.hash)) history.replaceState(null,'','/')
      await load()
    })}
    onProfile={action => void attempt(async () => {
      const result = await post<ResponseData>('action', action)
      open(result.state)
    })}
    />
  </>
}

createRoot(document.getElementById('root')!).render(<Portal />)
