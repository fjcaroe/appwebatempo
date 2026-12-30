import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react'
import {
  ArrowRightLeft,
  Bell,
  BriefcaseBusiness,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  LayoutDashboard,
  Mail,
  LogOut,
  KeyRound,
  RefreshCcw,
  RotateCcw,
  UserRound,
  UserRoundPlus,
  UsersRound,
} from 'lucide-react'
import './style.css'
import { Avatar, Modal } from '../shared/ui/ui'
import type { Action, ResponseData, Role, State, User } from '../domain/types'
import Reserve from '../features/bookings/Reserve'
import Admin from '../features/admin/Admin'
import Board from '../features/board/Board'
import { canReassignDemo, demoProjection } from '../domain/board/demoBoard'
import { meetsLead } from '../domain/bookings/bookingRules'
import Activity from '../features/activity/Activity'
import NoticeInbox from '../features/notifications/NoticeInbox'
import NotificationEmail from '../features/notifications/NotificationEmail'
import { demoCode, enterScreen, recording, simulatedAction, subscribeVisit } from '../infrastructure/analytics/telemetry'
import Documents from '../features/providers/Documents'
import AdminKey from '../features/access/AdminKey'
import Bookings from '../features/bookings/Bookings'
import Professional from '../features/providers/Professional'
import { practiceSchedule, type Practice } from '../domain/bookings/practice'
import { useServices } from '../shared/services'
import { ActionError, SessionError, ConflictError, PilotOverload } from '../application/errors'

import { profileHeaders } from '../infrastructure/http/profileHeaders'
import { Help } from './Help'
import { firstPage, menus, roles } from './navigation'
import { Toast } from '../shared/ui/Toast'
import { Register } from '../features/access/Register'
import { readSession, saveSession } from '../infrastructure/browser/preferences'
import { qaRoles, roleList } from '../domain/access/profiles'
import type { ScreenProps } from '../shared/ScreenProps'

declare const PORTABLE: boolean

const roleIcons = { client: UserRound, provider: BriefcaseBusiness, admin: LayoutDashboard }
type Overlay = 'password' | 'email' | 'roles' | 'profile' | 'notices' | 'register' | 'help' | 'reset' | 'people' | null
const stored = (r: Role) => readSession('atempo.' + r)
const findActor = (users: User[], role: Role) =>
  users.find((u) => u.role === role && u.id === stored(role)) ?? users.find((u) => u.role === role)!

interface Pilot {
  Summary: ComponentType<Pick<ScreenProps, 'state' | 'actor'>>
  initial: State
  practice?: Practice
  changeRole: (next: Role, context?: Practice) => Promise<void>
  onLogout: () => void
  expired: () => void
}

function DemoNotice() {
  const code = useSyncExternalStore(subscribeVisit, demoCode)
  return <div className="usage-note">
    <strong>Demo sin cuenta</strong> · Usa datos ficticios. Registramos pantallas y acciones durante 90 días.
    {code && <span> Código de sesión para soporte <code>{code}</code></span>}
  </div>
}

export function App({ pilot }: { pilot?: Pilot }) {
  const { agenda, interaction, isPaused } = useServices()
  const [state, setState] = useState<State | undefined>(pilot?.initial)
  const [offline, setOffline] = useState(false)
  const [syncDelay, setSyncDelay] = useState(0)
  const [role, setRole] = useState<Role>(
    () => pilot ? pilot.initial.users.find(u => u.id === pilot.initial.actorId)!.role : roleList.find((r) => r === readSession('atempo.role')) ?? 'client',
  )
  const [page, setPage] = useState(() =>
    Object.hasOwn(menus[role], location.hash.slice(1)) ? location.hash.slice(1) : firstPage(role),
  )
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [focus, setFocus] = useState<{ id: string; key: number } | undefined>(() => {
    const id = pilot?.practice && 'requestId' in pilot.practice ? pilot.practice.requestId : undefined
    if (id && role === 'provider' && page === 'bandeja' &&
        pilot?.initial.bookings.some(b => b.id === id && b.status === 'pending')) return { id, key: 0 }
    return undefined
  })
  const [practice, setPractice] = useState(() => pilot?.practice && 'schedule' in pilot.practice
    && role === 'client' ? pilot.practice.schedule : undefined)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const request = useRef(0)
  const [toast, setToast] = useState<{ text: string; error: boolean; key: number } | undefined>(() =>
    pilot?.practice && 'requestId' in pilot.practice && role === 'provider' && !focus
      ? { text: 'Esta solicitud no está en tu bandeja. Revisa tu disponibilidad o consulta Mis reservas en Cliente.', error: true, key: 0 }
      : undefined)
  const clearToast = useCallback(() => setToast(undefined), [])
  const actor = state && (pilot ? state.users.find(u => u.id === state.actorId) : findActor(state.users, role))
  const owner = pilot ? state?.accountId ?? state?.actorId : undefined
  useLayoutEffect(() => {
    if (actor?.id && (!pilot || owner)) enterScreen({ role, page, owner })
  }, [actor?.id, owner, role, page, !!pilot])
  useEffect(() => {
    if (overlay === 'notices' || overlay === 'help' || overlay === 'profile') interaction(overlay)
  }, [overlay, interaction])
  const refresh = useCallback(async () => {
    if (pending.current) return
    const n = ++request.current
    try {
      const data = await agenda.load(pilot?.initial, role)
      if (n === request.current) {
        setState(data)
        setSyncDelay(0)
        setOffline(false)
      }
    } catch (e) {
      if (n !== request.current) return
      if (e instanceof SessionError) return pilot?.expired()
      if (e instanceof ConflictError) return location.reload()
      setSyncDelay(e instanceof PilotOverload ? e.until : 0)
      setOffline(!(e instanceof PilotOverload))
    }
  }, [agenda, pilot, role])
  // El botón, el foco y el temporizador comparten una consulta a la vez.
  // Actualizar tras una operación explícita sigue usando refresh directamente.
  const nextPoll = useRef(0)
  const poll = useCallback(() => {
    if (!pilot) return void refresh()
    if (pending.current || Date.now() < nextPoll.current || isPaused('/pilot/state')) return
    nextPoll.current = Infinity
    void refresh().finally(() => { nextPoll.current = Date.now() + 2000 })
  }, [isPaused, pilot, refresh])
  useEffect(() => {
    if (!pilot) poll()
    const timer = setInterval(
      () => {
        if (!document.hidden) poll()
      },
      pilot ? 15000 : PORTABLE ? 60000 : 5000,
    )
    window.addEventListener('focus', poll)
    return () => {
      ++request.current
      clearInterval(timer)
      window.removeEventListener('focus', poll)
    }
  }, [poll, pilot])
  useEffect(() => {
    const navigate = () => {
      const to = location.hash.slice(1)
      setPractice(undefined)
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
    if (to !== 'reservar') setPractice(undefined)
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
  const select = (u: User, requestId?: string) => {
    if (pilot) return
    if (actor.role === u.role && actor.id !== u.id) interaction('switch')
    saveSession('atempo.role', u.role)
    saveSession('atempo.' + u.role, u.id)
    setRole(u.role)
    go(firstPage(u.role), requestId, true)
    void refresh()
  }
  const availableRoles = pilot ? qaRoles(state) : roleList
  const canSwitch = !!pilot && availableRoles.includes(role) && availableRoles.length > 1
  const actionHeaders = {
    'Content-Type': 'application/json',
    ...(pilot ? profileHeaders(state, role, true) : {}),
  }
  const chooseRole = async (next: Role, context?: Practice) => {
    if (pending.current) return
    if (!pilot) return select(findActor(state.users, next))
    if (!canSwitch || !availableRoles.includes(next)) return
    setOverlay(null)
    if (next === role) return
    pending.current = true
    ++request.current
    setBusy(true)
    try {
      await pilot.changeRole(next, context)
    } catch (error) {
      setToast({
        text: error instanceof Error && error.name === 'Error' ? error.message : 'No se pudo cambiar de perfil. Inténtalo de nuevo.',
        error: true,
        key: Date.now(),
      })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const run = async (action: Action, message?: string): Promise<ResponseData | null> => {
    if (pending.current) return null
    pending.current = true
    setBusy(true)
    ++request.current
    try {
      const data = await agenda.execute(state, actor, action)
      if (!pilot) {
        const replaced = action.type === 'cancel' && actor.role === 'provider'
          && data.state.bookings.some(b => b.id === action.id && b.status === 'pending' && b.replacement)
        simulatedAction(replaced ? 'replace' : action.type)
      }
      setState(data.state)
      setOffline(false)
      if (message) setToast({ text: message, error: false, key: Date.now() })
      return data
    } catch (e) {
      if (e instanceof SessionError) {
        pilot?.expired()
        return null
      }
      if (e instanceof ConflictError) {
        location.reload()
        return null
      }
      if (e instanceof PilotOverload || e instanceof ActionError) {
        setToast({ text: e.message, error: true, key: Date.now() })
        return null
      }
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
  const repeat = page === 'reservar' && actor.role === 'client' && focus
    ? state.bookings.find(b => b.id === focus.id && b.clientId === actor.id &&
        (b.status === 'completed' || b.status === 'cancelled')) : undefined
  const board = !pilot && PORTABLE ? demoProjection(state, actor, page === 'mural') : state.board
  const waiting = board?.offers.filter(o => (role === 'client' ? o.status === 'accepted' :
    role === 'provider' && o.status === 'pending') && meetsLead(state, o.date, o.time)).length
  const props = {
    state: board && board !== state.board ? { ...state, board } : state, actor, run, busy, go, page,
    repeatBooking: actor.role === 'client' ? (booking: State['bookings'][number]) => {
      setPractice(undefined)
      if (booking.serviceId.startsWith('mural-')) go('mural')
      else go('reservar', booking.id)
    } : undefined,
    viewActivity: pilot && role === 'admin' ? (reference: string) => go('actividad', reference) : undefined,
  }
  const handoff = !pilot && actor.role === 'provider' && (page === 'agenda' || page === 'bandeja')
    ? state.bookings.find(b => b.status === 'pending' && b.withdrawnIds?.includes(actor.id)
        && b.date + b.time > state.today + state.now) : undefined
  const alternate = handoff && state.users.find(user => user.role === 'provider' && user.verified
    && canReassignDemo(state, handoff, user)
    && !handoff.withdrawnIds?.includes(user.id) && !state.bookings.some(b => b.providerId === user.id
      && b.status !== 'cancelled' && b.date === handoff.date && b.time === handoff.time))
  const schedule = canSwitch && role === 'provider' ? practiceSchedule(state, actor) : undefined
  const tryBooking = schedule ? () => void chooseRole('client', { schedule }) : undefined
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
          <nav className={role!=='client'?'wide-nav':''} aria-label="Principal">
            {Object.entries(menus[role]).filter(([key]) => key !== 'mural' || !!board).map(([key, name]) => (
              <button key={key} aria-current={page === key ? 'page' : undefined} onClick={() => go(key)}>
                {name}
                {key === 'mural' && !!waiting && <span className="pending-count" aria-label={waiting === 1 ? '1 oferta por atender' : waiting + ' ofertas por atender'}>{waiting}</span>}
                {key==='revision' && !!state.documents?.some(d=>d.status==='pending') &&
                  <span className="pending-count">{state.documents.filter(d=>d.status==='pending').length}</span>}
              </button>
            ))}
          </nav>
          <div className="top-actions">
            {pilot && !canSwitch ? (
              <button className="role-button" onClick={poll} disabled={busy} title="Actualizar agenda">
                <RefreshCcw size={15} /> {roles[role]}
              </button>
            ) : (
            <div className="menu-wrap">
              <button
                className="role-button"
                aria-label={pilot ? 'Cambiar perfil, ' + roles[role] : undefined}
                disabled={busy}
                aria-expanded={overlay === 'roles'}
                onClick={() => setOverlay(overlay === 'roles' ? null : 'roles')}
              >
                <ArrowRightLeft size={16} />
                {roles[role]}
                <ChevronDown size={15} />
              </button>
              {overlay === 'roles' && (
                <div className="drop role-drop">
                  <h3>{pilot ? 'Cambiar perfil' : 'Cambiar vista'}</h3>
                  {availableRoles.map((r) => {
                    const Icon = roleIcons[r]
                    return (
                      <button key={r} disabled={busy} aria-pressed={role === r} onClick={() => void chooseRole(r)}>
                        <Icon size={18} />
                        <span>
                          {roles[r]}
                          {!pilot && <small>{findActor(state.users, r).name}</small>}
                        </span>
                        {role === r && <Check size={17} />}
                      </button>
                    )
                  })}
                  <hr />
                  {pilot ? (
                    <button title="Actualizar agenda" disabled={busy} onClick={() => { setOverlay(null); poll() }}>
                      <RefreshCcw size={18} />
                      Actualizar agenda
                    </button>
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
                  {canSwitch && <button disabled={busy} onClick={() => setOverlay('roles')}>
                    <ArrowRightLeft size={18} /> Cambiar perfil
                  </button>}
                  {pilot && <button disabled={busy} onClick={() => setOverlay('email')}><Mail size={18} />Correo de contacto</button>}
                  {pilot && actor.role==='admin' && <button disabled={busy} onClick={()=>setOverlay('password')}><KeyRound size={18}/>Mi contraseña</button>}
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
      {recording && !pilot && <DemoNotice />}
      <main id="contenido" tabIndex={-1} className="wrap" key={actor.id}>
        {syncDelay > 0 && (
          <p className="offline" role="status">
            <Clock3 size={16} />
            Sengo está ocupado. La agenda puede estar desactualizada. Volveremos a consultar a partir de las{' '}
            {new Date(syncDelay).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hourCycle: 'h23' })} (hora de Santiago).
          </p>
        )}
        {offline && (
          <button className="offline" onClick={poll}>
            <RefreshCcw size={16} />
            Sin conexión. Reintentar
          </button>
        )}
        {handoff && (
          <div className="practice-strip">
            <div><strong>Reemplazo en curso · {handoff.id}</strong>
              <p>{alternate
                ? 'Prueba la solicitud con otro prestador. El cliente conserva la hora y el precio.'
                : 'Por ahora no hay otro prestador libre en la demo. El cliente puede esperar o cancelar desde Mis reservas.'}</p>
            </div>
            {alternate && <button className="btn" disabled={busy} onClick={() => select(alternate, handoff.id)}>
              <ArrowRightLeft size={16} />Continuar como {alternate.name}
            </button>}
          </div>
        )}
        {page === 'bandeja' && tryBooking && (
          <div className="practice-strip">
            <div><strong>Prueba tu agenda</strong>
              <p>Abre Cliente con tus horarios libres y vuelve aquí para aceptar la solicitud.</p>
            </div>
            <button className="btn" disabled={busy} onClick={tryBooking}><ArrowRightLeft size={16}/>Probar como cliente</button>
          </div>
        )}
        {page === 'mural' ? (
          <Board {...props} viewBooking={viewBooking} />
        ) : pilot && (role==='admin' && page==='revision' || role==='provider' && page==='documentos') ? (
          <Documents {...props} />
        ) : pilot && role === 'admin' && page === 'actividad' ? (
          <Activity {...props} initialReference={focus?.id} />
        ) : role === 'admin' ? (
          <Admin {...props}>
            {pilot && page === 'resumen' && <pilot.Summary key={actor.id} state={state} actor={actor} />}
          </Admin>
        ) : pilot && actor.role === 'provider' && page === 'perfil' ? (
          <Professional {...props} tryBooking={tryBooking} />
        ) : page === 'reservar' ? (
          <Reserve
            {...props}
            onHelp={() => setOverlay('help')}
            key={repeat?.id ?? (practice ? 'practice' : 'regular')}
            repeat={repeat}
            clearRepeat={() => setFocus(undefined)}
            schedule={practice}
            refresh={refresh}
            showAll={() => setPractice(undefined)}
            onProvider={!pilot || (canSwitch && availableRoles.includes('provider')) ? requestId => void chooseRole('provider', { requestId }) : undefined}
            viewBooking={viewBooking}
          />
        ) : (
          <Bookings {...props} key={focus?.key} focusId={focus?.id} />
        )}
      </main>
      <footer className="wrap">
        {pilot ? <>
          <span>Sengo · Piloto compartido · Pagos simulados{recording && ' · Actividad registrada durante 90 días'}</span>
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
      {pilot && actor.role==='admin' && overlay==='password' && <AdminKey actor={actor} headers={actionHeaders} close={()=>setOverlay(null)} />}
      {pilot && overlay === 'email' && <NotificationEmail {...props} close={() => setOverlay(null)} />}
      {overlay === 'notices' && (
        <Modal title="Notificaciones" onClose={() => setOverlay(null)}>
          <NoticeInbox actor={actor} state={state} viewBooking={viewBooking} />
        </Modal>
      )}
      {overlay === 'register' && (
        <Modal title="Crear cuenta de prueba" onClose={() => !busy && setOverlay(null)}>
          <Register busy={busy} run={run} today={state.today} select={select} />
        </Modal>
      )}
      {overlay === 'help' && (
        <Modal title="Cómo funciona Sengo" onClose={() => setOverlay(null)}>
          <Help shared={!!pilot} role={role} practice={canSwitch && availableRoles.includes('client')} />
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
