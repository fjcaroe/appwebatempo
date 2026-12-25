import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRightLeft,
  BadgeCheck,
  Bell,
  BriefcaseBusiness,
  CalendarCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  ClipboardCheck,
  CreditCard,
  LayoutDashboard,
  Mail,
  LogOut,
  KeyRound,
  RefreshCcw,
  RotateCcw,
  UserRound,
  UserRoundPlus,
  UsersRound,
  X,
} from 'lucide-react'
import './style.css'
import { Avatar, Modal, shift } from './ui'
import type { Action, ResponseData, Role, ScreenProps, State, User } from './types'
import Reserve from './Reserve'
import Admin from './Admin'
import Documents from './Documents'
import AdminKey from './AdminKey'
import Bookings from './Bookings'
import Professional from './Professional'
import { offlineState, offlineAction } from './offline'

declare const PORTABLE: boolean
declare const PILOT: boolean
const memory = new Map<string, string>()
function readSession(key: string) {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return memory.get(key)
  }
}
function saveSession(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value)
  } catch {
    memory.set(key, value)
  }
}
const menus = {
  client: { reservar: 'Nueva reserva', reservas: 'Mis reservas' },
  provider: { bandeja: 'Bandeja', agenda: 'Mi agenda', ingresos: 'Ingresos', ...(typeof PILOT !== 'undefined' && PILOT ? { perfil: 'Perfil', documentos: 'Documentos' } : {}) },
  admin: { resumen: 'Resumen', ...(typeof PILOT !== 'undefined' && PILOT ? { operacion:'Operación', revision:'Revisión' } : {}), personas: 'Personas', configuracion: 'Configuración' },
}
const roles = { client: 'Cliente', provider: 'Prestador', admin: 'Administración' }
const roleIcons = { client: UserRound, provider: BriefcaseBusiness, admin: LayoutDashboard }
const roleList: Role[] = ['client', 'provider', 'admin']
type Overlay = 'password' | 'roles' | 'profile' | 'notices' | 'register' | 'help' | 'reset' | 'people' | null
const firstPage = (r: Role) => Object.keys(menus[r])[0]
const stored = (r: Role) => readSession('atempo.' + r)
const findActor = (users: User[], role: Role) =>
  users.find((u) => u.role === role && u.id === stored(role)) ?? users.find((u) => u.role === role)!

function Toast({ text, error, close }: { text: string; error: boolean; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.showPopover?.()
    const t = window.setTimeout(close, error ? 6500 : 3400)
    return () => clearTimeout(t)
  }, [close, error])
  return (
    <div
      className={'toast' + (error ? ' error' : '')}
      ref={ref}
      role="status"
      aria-live="polite"
      popover="manual"
    >
      {error ? <CircleAlert /> : <CheckCircle2 />}
      {text}
      <button onClick={close} aria-label="Descartar">
        <X size={17} />
      </button>
    </div>
  )
}

function Register({
  run,
  busy,
  today,
  select,
}: Pick<ScreenProps, 'run' | 'busy'> & { today: string; select: (u: User) => void }) {
  const [role, setRole] = useState<'client' | 'provider'>('client')
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const get = (k: string) => String(data.get(k) ?? '').trim()
    const result = await run(
      {
        type: 'register',
        role,
        name: get('name'),
        email: get('email'),
        birth: get('birth'),
        phone: get('phone'),
      },
      role === 'client' ? 'Cuenta creada' : 'Cuenta creada. Verificación pendiente en Administración.',
    )
    if (result) select(result.state.users.find((u) => u.id === result.id)!)
  }
  return (
    <form onSubmit={submit} className="register" autoComplete="off">
      <div className="tabs">
        {(['client', 'provider'] as const).map((r) => (
          <button type="button" key={r} onClick={() => setRole(r)} aria-pressed={role === r}>
            {roles[r]}
          </button>
        ))}
      </div>
      <p>
        Usa datos ficticios para esta demostración.{' '}
        {role === 'provider' &&
          'Debes tener al menos 18 años. Administración debe validar tu perfil de prueba antes de que puedas aceptar servicios.'}
      </p>
      <label className="field">
        Nombre y apellido
        <input
          className="input"
          name="name"
          maxLength={80}
          required
          minLength={2}
          placeholder="Daniela Morales"
        />
      </label>
      <label className="field">
        Fecha de nacimiento
        <input
          className="input"
          type="date"
          name="birth"
          required
          min="1900-01-01"
          max={shift(today, -1)}
        />
      </label>
      <label className="field">
        Correo electrónico
        <input
          className="input"
          name="email"
          type="email"
          spellCheck={false}
          maxLength={254}
          required
          placeholder="daniela@example.test"
        />
      </label>
      <label className="field">
        Teléfono
        <input
          className="input"
          name="phone"
          type="tel"
          maxLength={20}
          required
          placeholder="+56 9 0000 0123"
        />
      </label>
      <button className="btn primary" disabled={busy}>
        Crear cuenta
      </button>
    </form>
  )
}

function Help({ shared }: { shared: boolean }) {
  return (
    <div className="help">
      {[
        [
          CalendarCheck,
          'Elige cuándo y dónde',
          'Selecciona un servicio a precio fijo, tu comuna y un horario de una hora. Puedes reservar con hasta 90 días de anticipación.',
        ],
        [
          CreditCard,
          'Confirma tu solicitud',
          'Prueba el pago con débito o crédito. La solicitud llegará a la bandeja de los prestadores verificados.',
        ],
        [
          ClipboardCheck,
          'Recibe la confirmación',
          'El primero que acepte quedará asignado. Abre la campana para leer el aviso y revisa Mis reservas para contactarlo o cancelar.',
        ],
        [
          BadgeCheck,
          'Evalúa el servicio',
          'Cuando el prestador finalice la atención, podrás dejar una calificación y un comentario.',
        ],
      ].map(([Icon, title, body]) => (
        <section key={String(title)}>
          <span>
            <Icon size={21} />
          </span>
          <div>
            <strong>{String(title)}</strong>
            <p>{String(body)}</p>
          </div>
        </section>
      ))}
      <p className="demo-note">
        {shared
          ? 'Piloto con agenda compartida. Usa datos ficticios. Los pagos y las liquidaciones son simulados.'
          : 'Usa el selector de la barra superior para probar cada perfil. Los cobros, correos, transferencias y verificaciones son simulados.'}
      </p>
    </div>
  )
}

interface Pilot {
  initial: State
  onLogout: () => void
  expired: () => void
}

export function App({ pilot }: { pilot?: Pilot }) {
  const [state, setState] = useState<State | undefined>(pilot?.initial)
  const [offline, setOffline] = useState(false)
  const [role, setRole] = useState<Role>(
    () => pilot ? pilot.initial.users.find(u => u.id === pilot.initial.actorId)!.role : roleList.find((r) => r === readSession('atempo.role')) ?? 'client',
  )
  const [page, setPage] = useState(() =>
    Object.hasOwn(menus[role], location.hash.slice(1)) ? location.hash.slice(1) : firstPage(role),
  )
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [focus, setFocus] = useState<{ id: string; key: number }>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const request = useRef(0)
  const [toast, setToast] = useState<{ text: string; error: boolean; key: number }>()
  const clearToast = useCallback(() => setToast(undefined), [])
  const actor = state && (pilot ? state.users.find(u => u.id === state.actorId) : findActor(state.users, role))
  const refresh = useCallback(async () => {
    if (pending.current) return
    const n = ++request.current
    try {
      let data: State
      if (pilot) {
        const res = await fetch('/pilot/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(15000),
        })
        if (n !== request.current) return
        if (res.status === 401) return pilot.expired()
        if (!res.ok) throw Error()
        data = await res.json()
        if (n !== request.current) return
        if (data.actorId !== pilot.initial.actorId || data.users.find(u => u.id === data.actorId)?.role !== role) {
          location.reload()
          return
        }
      } else if (PORTABLE) data = await offlineState()
      else {
        const res = await fetch('/api/state', { signal: AbortSignal.timeout(8000) })
        if (!res.ok) throw Error()
        data = await res.json()
      }
      if (n === request.current) {
        setState(data)
        setOffline(false)
      }
    } catch {
      if (n === request.current) setOffline(true)
    }
  }, [pilot, role])
  useEffect(() => {
    if (!pilot) void refresh()
    const timer = setInterval(
      () => {
        if (!document.hidden) void refresh()
      },
      pilot ? 15000 : PORTABLE ? 60000 : 5000,
    )
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [refresh, pilot])
  useEffect(() => {
    const navigate = () => {
      const to = location.hash.slice(1)
      setPage(Object.hasOwn(menus[role], to) ? to : firstPage(role))
      setOverlay(null)
      setFocus(undefined)
    }
    window.addEventListener('popstate', navigate)
    return () => window.removeEventListener('popstate', navigate)
  }, [role])
  useEffect(() => {
    document.title =
      (Object.entries(menus[role]).find(([k]) => k === page)?.[1] ?? roles[role]) + ' · Sengo'
  }, [role, page])
  useEffect(() => {
    const close = (e: Event) => {
      if ((overlay === 'profile' || overlay === 'roles') && !(e.target as Element).closest('.menu-wrap'))
        setOverlay(null)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (overlay === 'profile' || overlay === 'roles')) setOverlay(null)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [overlay])
  if (!state || !actor)
    return (
      <div className="loading">
        <img src="/mark.svg" alt="" width="46" />
        {offline ? (
          <>
            <p>No se pudo conectar con Sengo.</p>
            <button className="btn" onClick={refresh}>
              Reintentar
            </button>
          </>
        ) : (
          'Preparando tu agenda…'
        )}
      </div>
    )
  const go = (to: string, id?: string, replace = false) => {
    try {
      if (replace) history.replaceState(null, '', '#' + to)
      else if (location.hash !== '#' + to) history.pushState(null, '', '#' + to)
    } catch {
      /* Vista integrada sin historial. */
    }
    setOverlay(null)
    setPage(to)
    setFocus(id ? { id, key: Date.now() } : undefined)
    window.scrollTo(0, 0)
  }
  const select = (u: User) => {
    if (pilot) return
    saveSession('atempo.role', u.role)
    saveSession('atempo.' + u.role, u.id)
    setRole(u.role)
    go(firstPage(u.role), undefined, true)
    void refresh()
  }
  const run = async (action: Action, message?: string): Promise<ResponseData | null> => {
    if (pending.current) return null
    pending.current = true
    setBusy(true)
    ++request.current
    try {
      let data: ResponseData
      if (PORTABLE) {
        try {
          data = await offlineAction(actor.id, action)
        } catch (e) {
          setToast({
            text: e instanceof Error ? e.message : 'Revisa los datos.',
            error: true,
            key: Date.now(),
          })
          return null
        }
      } else {
        const res = await fetch(pilot ? '/pilot/action' : '/api/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(pilot ? { 'X-Atempo-Profile': actor.id } : {}) },
          body: JSON.stringify(pilot ? action : { ...action, actorId: actor.id }),
          signal: AbortSignal.timeout(12000),
        })
        if (pilot && res.status === 401) {
          pilot.expired()
          return null
        }
        const result = await res.json()
        if (!res.ok) {
          setToast({ text: result.error || 'Revisa los datos.', error: true, key: Date.now() })
          return null
        }
        data = result
      }
      if (pilot && data.state.actorId !== actor.id) {
        location.reload()
        return null
      }
      setState(data.state)
      setOffline(false)
      if (message) setToast({ text: message, error: false, key: Date.now() })
      return data
    } catch {
      setOffline(true)
      setToast({
        text: 'Se perdió la conexión. Revisa el estado antes de reintentar.',
        error: true,
        key: Date.now(),
      })
      return null
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const reset = async () => {
    const result = await run({ type: 'reset' }, 'Se restauraron los datos de prueba.')
    if (result) {
      roleList.forEach((r) => saveSession('atempo.' + r, ''))
      select(result.state.users[0])
    }
  }
  const notices = state.notices.filter((n) => n.userId === actor.id)
  const unread = notices.filter((n) => !n.read).length
  const props = { state, actor, run, busy, go, page }
  const viewBooking = (id: string) => go(role === 'client' ? 'reservas' : 'agenda', id)
  return (
    <>
      <a
        className="skip"
        href="#contenido"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('contenido')?.focus()
        }}
      >
        Saltar al contenido
      </a>
      <header className="topbar">
        <div className="wrap bar-inner">
          <button
            className="brand"
            translate="no"
            aria-label="Sengo, inicio"
            onClick={() => go(firstPage(role))}
          >
            <img src="/mark.svg" width="36" height="34" alt="" />
            Sengo
          </button>
          <nav className={pilot && role!=='client'?'wide-nav':''} aria-label="Principal">
            {Object.entries(menus[role]).map(([key, name]) => (
              <button key={key} aria-current={page === key ? 'page' : undefined} onClick={() => go(key)}>
                {name}
                {key==='revision' && !!state.documents?.some(d=>d.status==='pending') &&
                  <span className="pending-count">{state.documents.filter(d=>d.status==='pending').length}</span>}
              </button>
            ))}
          </nav>
          <div className="top-actions">
            {pilot ? (
              <button className="role-button" onClick={refresh} disabled={busy} title="Actualizar agenda">
                <RefreshCcw size={15} /> {roles[role]}
              </button>
            ) : (
            <div className="menu-wrap">
              <button
                className="role-button"
                aria-expanded={overlay === 'roles'}
                onClick={() => setOverlay(overlay === 'roles' ? null : 'roles')}
              >
                <ArrowRightLeft size={16} />
                {roles[role]}
                <ChevronDown size={15} />
              </button>
              {overlay === 'roles' && (
                <div className="drop role-drop">
                  <h3>Cambiar vista</h3>
                  {roleList.map((r) => {
                    const Icon = roleIcons[r]
                    return (
                      <button key={r} onClick={() => select(findActor(state.users, r))}>
                        <Icon size={18} />
                        <span>
                          {roles[r]}
                          <small>{findActor(state.users, r).name}</small>
                        </span>
                        {role === r && <Check size={17} />}
                      </button>
                    )
                  })}
                  <hr />
                  <button onClick={() => setOverlay('people')}>
                    <UsersRound size={18} />
                    Cambiar de cuenta
                  </button>
                  <button onClick={() => setOverlay('register')}>
                    <UserRoundPlus size={18} />
                    Crear cuenta
                  </button>
                </div>
              )}
            </div>
            )}
            <div className="bar-divider" />
            <button
              className="icon-btn bell"
              aria-label={'Notificaciones, ' + unread + ' sin leer'}
              onClick={() => {
                setOverlay('notices')
                if (unread) void run({ type: 'read' })
              }}
            >
              <Bell size={21} />
              {!!unread && <i />}
            </button>
            <div className="menu-wrap">
              <button
                className="profile-button"
                aria-label={'Mi cuenta, ' + actor.name}
                aria-expanded={overlay === 'profile'}
                onClick={() => setOverlay(overlay === 'profile' ? null : 'profile')}
              >
                <Avatar name={actor.name} />
                <ChevronDown size={15} />
              </button>
              {overlay === 'profile' && (
                <div className="drop">
                  <div className="who">
                    <Avatar name={actor.name} size={42} />
                    <span>
                      {actor.name}
                      <small>{actor.email.endsWith('@piloto.atempo.invalid') ? '@' + actor.email.split('@')[0] : actor.email}</small>
                    </span>
                  </div>
                  <hr />
                  {pilot && actor.role==='admin' && <button onClick={()=>setOverlay('password')}><KeyRound size={18}/>Mi contraseña</button>}
                  {pilot ? (
                    <button disabled={busy} onClick={pilot.onLogout}><LogOut size={18} /> Cerrar sesión</button>
                  ) : <>
                  <button onClick={() => setOverlay('people')}>
                    <UsersRound size={18} />
                    Cambiar de cuenta
                  </button>
                  <button onClick={() => setOverlay('register')}>
                    <UserRoundPlus size={18} />
                    Crear cuenta
                  </button>
                  </>}
                  <button onClick={() => setOverlay('help')}>
                    <CircleHelp size={18} />
                    Cómo funciona
                  </button>
                  {!pilot && role === 'admin' && (
                    <>
                      <hr />
                      <button onClick={() => setOverlay('reset')}>
                        <RotateCcw size={18} />
                        Restaurar demo
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
      <main id="contenido" tabIndex={-1} className="wrap" key={actor.id}>
        {offline && (
          <button className="offline" onClick={refresh}>
            <RefreshCcw size={16} />
            Sin conexión. Reintentar
          </button>
        )}
        {pilot && (role==='admin' && page==='revision' || role==='provider' && page==='documentos') ? (
          <Documents {...props} />
        ) : role === 'admin' ? (
          <Admin {...props} />
        ) : pilot && actor.role === 'provider' && page === 'perfil' ? (
          <Professional {...props} />
        ) : page === 'reservar' ? (
          <Reserve
            {...props}
            onHelp={() => setOverlay('help')}
            onProvider={() => select(findActor(state.users, 'provider'))}
            viewBooking={viewBooking}
          />
        ) : (
          <Bookings {...props} key={focus?.key} focusId={focus?.id} />
        )}
      </main>
      <footer className="wrap">
        {pilot ? <>
          <span>Sengo · Piloto compartido · Pagos simulados</span>
          <button onClick={pilot.onLogout} disabled={busy}><LogOut size={15} />Cerrar sesión</button>
        </> : <>
        {location.pathname.startsWith('/demo') && <a href="/">Volver al piloto</a>}
        <span>Sengo · {PORTABLE && window.location.protocol === 'file:' ? 'Demo sin conexión' : 'Entorno de demostración'}</span>
        <button onClick={() => setOverlay('register')}>
          <UserRoundPlus size={15} />
          Crear cuenta
        </button>
        </>}
      </footer>
      {pilot && actor.role==='admin' && overlay==='password' && <AdminKey actor={actor} close={()=>setOverlay(null)} />}
      {overlay === 'notices' && (
        <Modal title="Notificaciones" onClose={() => setOverlay(null)}>
          <div className="notices">
            <p>{pilot ? 'Actividad de tu agenda' : 'Vista previa de correos de prueba para ' + actor.email}</p>
            {!notices.length && (
              <div className="empty-mails">
                <Mail size={30} />
                <b>Sin mensajes por ahora</b>
                <p>Aquí verás las confirmaciones y cancelaciones.</p>
              </div>
            )}
            {notices.map((n) => (
              <button key={n.id} disabled={!!pilot&&!state.bookings.some(b=>b.id===n.bookingId)} onClick={() => viewBooking(n.bookingId)}>
                <span>
                  <strong>{n.subject}</strong>
                  <p>{n.body}</p>
                  <small>
                    {new Date(n.createdAt).toLocaleString('es-CL', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: 'America/Santiago',
                    })}
                  </small>
                </span>
                <ChevronRight size={18} />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {overlay === 'register' && (
        <Modal title="Crear cuenta de prueba" onClose={() => !busy && setOverlay(null)}>
          <Register busy={busy} run={run} today={state.today} select={select} />
        </Modal>
      )}
      {overlay === 'help' && (
        <Modal title="Cómo funciona Sengo" onClose={() => setOverlay(null)}>
          <Help shared={!!pilot} />
        </Modal>
      )}
      {overlay === 'people' && (
        <Modal title="Cambiar de cuenta" onClose={() => setOverlay(null)}>
          <div className="account-list">
            {roleList.map((r) => (
              <section key={r}>
                <h3>{roles[r]}</h3>
                {state.users
                  .filter((u) => u.role === r)
                  .map((u) => (
                    <button key={u.id} onClick={() => select(u)}>
                      <Avatar name={u.name} size={34} />
                      <span>
                        {u.name}
                        <small>{u.verified ? u.email : 'Verificación pendiente'}</small>
                      </span>
                      {u.id === actor.id && <Check size={17} />}
                    </button>
                  ))}
              </section>
            ))}
          </div>
        </Modal>
      )}
      {overlay === 'reset' && (
        <Modal title="¿Restaurar la demostración?" onClose={() => setOverlay(null)}>
          <p>
            Se eliminarán las cuentas, solicitudes y cambios locales para volver a los ejemplos iniciales
            con fechas actualizadas. Esta acción no se puede deshacer.
          </p>
          <div className="reset-buttons">
            <button className="btn" onClick={() => setOverlay(null)}>
              Volver
            </button>
            <button className="btn danger" disabled={busy} onClick={reset}>
              Restaurar demo
            </button>
          </div>
        </Modal>
      )}
      {toast && (
        <Toast key={toast.key} {...{ text: toast.text, error: toast.error }} close={clearToast} />
      )}
    </>
  )
}
if (typeof PILOT === 'undefined' || !PILOT) createRoot(document.getElementById('root')!).render(<App />)
