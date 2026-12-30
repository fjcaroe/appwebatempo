import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, ArrowUpRight, BriefcaseBusiness, Copy, Eye, EyeOff, UserRound } from 'lucide-react'
import type { Action } from '../../domain/types'
import Santiago from '../../shared/ui/Santiago'
import { validContactEmail } from '../notifications/NotificationEmail'
import './pilot.css'

type Mode = 'login' | 'signup' | 'recover'
type Profile = Extract<Action, { type: 'register' }>
type AccessProps = {
  email?: string
  busy: boolean
  error: string
  onAuth: (mode: Mode, email: string, password: string, newCode?: string, recoveryCode?: string) => void
  onProfile: (action: Profile) => void
  onLogout: () => void
}

const timeZone = 'America/Santiago'
const localTime = new Intl.DateTimeFormat('es-CL', {
  timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const localDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
})

function Postcard() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const clock = localTime.format(now)
  const sunset = clock >= '17:00' || clock < '07:00'
  return (
    <div className={'pilot-city' + (sunset ? ' pilot-sunset' : '')}>
      <div className="pilot-mast">
        <div className="pilot-brand">
          <img src="/mark.svg" alt="" width="36" height="35" />
          Sengo
        </div>
        <div className="pilot-clock">
          Santiago <time dateTime={clock}>{clock}</time>
        </div>
      </div>
      <div className="pilot-story">
        <p className="pilot-headline">Tu agenda,<br /><em>a tu ritmo.</em></p>
        <p className="pilot-intro">
          Reserva un servicio para la hora que elijas o acepta solicitudes en tu comuna.
        </p>
      </div>
      <Santiago time={sunset ? '19:00' : '10:00'} area="area1" />
    </div>
  )
}

function ProfileForm({ email, busy, error, onProfile, onLogout }: AccessProps & { email: string }) {
  const [role, setRole] = useState<Profile['role']>('client')
  const [validation, setValidation] = useState('')
  const [edited, setEdited] = useState(false)
  const today = localDate.format(new Date())
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const read = (key: string) => String(fields.get(key) ?? '').trim()
    const name = read('name').replace(/\s+/g, ' ')
    const birth = read('birth')
    const contactEmail = read('contactEmail').toLowerCase()
    const digits = read('phone').replace(/[\s()\-]/g, '')
    const match = /^(?:\+?56)?([2-9]\d{8})$/.exec(digits)
    if (name.length < 2 || !/\p{L}/u.test(name)) return setValidation('Revisa el nombre del perfil.')
    if (!birth || birth >= today) return setValidation('Revisa la fecha de nacimiento.')
    if (!validContactEmail(contactEmail)) return setValidation('Revisa el correo de contacto.')
    const years = +today.slice(0, 4) - +birth.slice(0, 4) - Number(today.slice(5) < birth.slice(5))
    if (role === 'provider' && years < 18)
      return setValidation('Para ser prestador debes tener al menos 18 años.')
    if (!match) return setValidation('Escribe un teléfono chileno de 9 dígitos, por ejemplo 9 0000 0123.')
    setEdited(false)
    setValidation('')
    onProfile({ type: 'register', email, contactEmail, name, birth, role, phone: '+56' + match[1] })
  }
  const feedback = validation || (edited ? '' : error)
  return (
    <>
      <h1>Completa tu perfil</h1>
      <p className="pilot-identity"><UserRound size={16} aria-hidden="true" /> <span>{email.replace(/^([^@]+)@piloto\.atempo\.invalid$/i, '@$1')}</span></p>
      <p className="pilot-hint">Usa datos ficticios en este piloto. No se realizan cobros.</p>
      <form onSubmit={submit} onChange={() => { setValidation(''); setEdited(true) }} aria-busy={busy}>
        <fieldset disabled={busy}>
          <legend>¿Cómo usarás Sengo?</legend>
          <div className="pilot-roles">
            {(['client', 'provider'] as const).map(value => (
              <label key={value} className={role === value ? 'selected' : ''}>
                <input type="radio" name="role" value={value} checked={role === value} onChange={() => setRole(value)} />
                {value === 'client'
                  ? <><UserRound size={18} aria-hidden="true" />Cliente</>
                  : <><BriefcaseBusiness size={18} aria-hidden="true" />Prestador</>}
              </label>
            ))}
          </div>
          <p className="pilot-hint" aria-live="polite">{role === 'client'
            ? 'Podrás reservar, seguir y evaluar tus servicios.'
            : 'Para aceptar solicitudes debes tener 18 años o más y recibir la aprobación de Administración.'}</p>
        </fieldset>
        <label>
          Nombre y apellido
          <input name="name" type="text" placeholder="Daniela Morales" autoComplete="off"
            required minLength={2} maxLength={80} disabled={busy} />
        </label>
        <label>
          Fecha de nacimiento
          <input name="birth" type="date" min="1900-01-01" max={today}
            autoComplete="off" required disabled={busy} />
        </label>
        <label>
          Correo de contacto
          <input name="contactEmail" type="email" placeholder="daniela@example.test" maxLength={254}
            autoComplete="off" required disabled={busy} aria-describedby="contact-info" />
        </label>
        <p className="pilot-hint" id="contact-info">Los correos de prueba se ven en la campana. No se envían al exterior.</p>
        <label>
          Teléfono
          <input name="phone" type="tel" placeholder="+56 9 0000 0123" maxLength={20}
            autoComplete="off" required disabled={busy} />
        </label>
        {feedback && <p role="alert" className="pilot-error">{feedback}</p>}
        <button type="submit" className="pilot-next" disabled={busy}>
          {busy ? 'Guardando…' : 'Guardar perfil'} <ArrowRight size={19} aria-hidden="true" />
        </button>
      </form>
      <button type="button" className="pilot-switch" onClick={onLogout} disabled={busy}>Cerrar sesión</button>
    </>
  )
}

type Pending = {
  mode: Exclude<Mode, 'login'>
  username: string
  password: string
  newCode: string
  recoveryCode?: string
}

const normalizeCode = (value: string) => value.replace(/[\s-]/g, '').toLowerCase()
function createCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
}

function Backup({ pending, busy, error, onAuth, back }: Pick<AccessProps, 'busy' | 'error' | 'onAuth'> & {
  pending: Pending
  back: () => void
}) {
  const { newCode, username, password, mode, recoveryCode } = pending
  const [copied, setCopied] = useState('')
  const [validation, setValidation] = useState('')
  const [edited, setEdited] = useState(true)
  const formatted = newCode.toUpperCase().match(/.{8}/g)!.join('-')
  const feedback = validation || (!edited && error)
  const signup = mode === 'signup'

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatted)
      setCopied('Código copiado. Guárdalo en tu gestor de contraseñas.')
    } catch {
      setCopied('Selecciona el código y cópialo manualmente.')
    }
  }
  const verify = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const check = normalizeCode(String(data.get('checkCode') ?? ''))
    if (check !== newCode.slice(-6)) {
      setValidation('Revisa los últimos 6 caracteres del código que aparece arriba.')
      return
    }
    setValidation('')
    setEdited(false)
    onAuth(mode, username, password, newCode, recoveryCode)
  }

  return (
    <>
      <div className="pilot-step">Paso 2 de 2 · @{username}</div>
      <h1>{signup ? 'Guarda tu código' : 'Guarda el nuevo código'}</h1>
      <p className="pilot-instruction">
        {signup
          ? 'Lo necesitarás si olvidas tu contraseña. Solo lo verás en esta pantalla.'
          : 'Cuando cambies tu contraseña, este código reemplazará al anterior.'}
      </p>
      <div className="pilot-backup">
        <div>
          <strong>Código de recuperación</strong>
          <button className="pilot-switch" type="button" onClick={copy} disabled={busy}>
            <Copy size={15} aria-hidden="true" /> Copiar
          </button>
        </div>
        <code className="pilot-key" translate="no">{formatted}</code>
        <p role="status" className="pilot-hint">{copied || 'Guárdalo en privado. Quien lo tenga podría acceder a tu cuenta.'}</p>
      </div>
      <form onSubmit={verify} aria-busy={busy} onChange={() => { setEdited(true); setValidation('') }}>
        <label>
          Escribe los últimos 6 caracteres
          <input name="checkCode" className="pilot-check" required autoComplete="off" maxLength={6}
            placeholder="••••••" autoCapitalize="characters" spellCheck={false} disabled={busy} />
        </label>
        {feedback && <p role="alert" className="pilot-error">{feedback}</p>}
        <button className="pilot-next" type="submit" disabled={busy}>
          {busy ? 'Un momento…' : signup ? 'Crear cuenta' : 'Cambiar contraseña'}
          <ArrowRight size={19} aria-hidden="true" />
        </button>
      </form>
      <button type="button" className="pilot-switch" disabled={busy} onClick={back}>Volver a los datos</button>
    </>
  )
}

function accessMode(open: boolean): Mode {
  if (open && location.hash === '#registro') return 'signup'
  if (open && location.hash === '#recuperar') return 'recover'
  return 'login'
}

function Credentials({ busy, error, onAuth }: AccessProps) {
  const selfSignup = document.querySelector('meta[name="atempo-signup"]')?.getAttribute('content') === 'open'
  const [mode, setMode] = useState<Mode>(() => accessMode(selfSignup))
  const [reveal, setReveal] = useState(false)
  const [edited, setEdited] = useState(false)
  const [validation, setValidation] = useState('')
  const [pending, setPending] = useState<Pending>()
  const [savedUsername, setSavedUsername] = useState('')
  const login = mode === 'login'
  const signup = mode === 'signup'
  const recover = mode === 'recover'
  const feedback = validation || (!edited && error)

  function clearStep() {
    setPending(undefined)
    setReveal(false)
    setEdited(true)
    setValidation('')
  }
  function switchMode(next: Mode) {
    clearStep()
    setMode(next)
    setSavedUsername('')
    history.replaceState(null, '', next === 'signup' ? '/#registro' : next === 'recover' ? '/#recuperar' : '/')
  }
  useEffect(() => {
    const followLink = () => {
      clearStep()
      setMode(accessMode(selfSignup))
      setSavedUsername('')
    }
    window.addEventListener('hashchange', followLink)
    return () => window.removeEventListener('hashchange', followLink)
  }, [selfSignup])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const username = String(data.get('email') ?? '').trim().toLowerCase()
    const password = String(data.get('password') ?? '')
    setReveal(false)
    setValidation('')
    if (mode === 'login') {
      setEdited(false)
      onAuth(mode, username, password)
      return
    }
    if (!/^[a-z][a-z0-9_]{3,23}$/.test(username))
      return setValidation('Usa de 4 a 24 caracteres. Empieza con una letra y usa solo letras de la a a la z, números o guion bajo.')
    const recoveryCode = recover ? normalizeCode(String(data.get('recoveryCode') ?? '')) : undefined
    if (recover && !/^[a-f0-9]{32}$/.test(recoveryCode || ''))
      return setValidation('Revisa el código de recuperación. Debe tener 32 caracteres, sin contar los guiones.')
    if (Array.from(password).length < 12 || new Blob([password]).size > 72)
      return setValidation('La contraseña requiere al menos 12 caracteres y un máximo de 72 bytes. Los emojis y las tildes ocupan más espacio.')
    if (password !== data.get('confirmPassword'))
      return setValidation('Las contraseñas no coinciden. Vuelve a escribirlas.')
    setSavedUsername(username)
    setPending({ mode, username, password, recoveryCode, newCode: createCode() })
  }

  if (pending) return <Backup {...{ pending, busy, error, onAuth }} back={clearStep} />

  return (
    <>
      {!login && <div className="pilot-step">Paso 1 de 2</div>}
      <h1>{signup ? 'Crea tu cuenta' : recover ? 'Recupera tu cuenta' : 'Inicia sesión'}</h1>
      {selfSignup ? (
        login ? <p className="pilot-alternate">
          ¿Primera vez en Sengo?{' '}
          <button type="button" className="pilot-switch" disabled={busy} onClick={() => switchMode('signup')}>Crear cuenta</button>
        </p> : <p className="pilot-instruction">{signup
          ? 'Elige tu usuario. Después guardarás un código de recuperación y completarás tu perfil con un correo de contacto.'
          : 'Ingresa el código que guardaste y elige una nueva contraseña. Si perdiste el código, contacta al equipo de Sengo.'}</p>
      ) : (
        <details className="pilot-invite">
          <summary>Acceso por invitación <span>¿Cómo participar?</span></summary>
          <p>Pide tu cuenta de prueba al equipo de Sengo. Cuando entres por primera vez podrás elegir si quieres reservar o prestar servicios. Para conocer la plataforma sin cuenta, abre la demo.</p>
        </details>
      )}
      <form key={mode} onSubmit={submit} onChange={() => { setEdited(true); setValidation('') }} aria-busy={busy}>
        <div>
          <label>
            {login ? 'Usuario o correo electrónico' : 'Nombre de usuario'}
            <input name="email" type="text" autoComplete="username" required defaultValue={savedUsername}
              autoCapitalize="none" spellCheck={false} maxLength={login ? 254 : 24} disabled={busy}
              aria-describedby={signup ? 'pilot-name' : undefined} placeholder={signup ? 'Ej. camila_23' : 'Tu usuario'} />
          </label>
          {signup && <p id="pilot-name" className="pilot-hint">De 4 a 24 caracteres. Empieza con una letra y usa letras sin tildes, números o guion bajo.</p>}
        </div>
        {recover && <label>
          Código de recuperación
          <input name="recoveryCode" type="password" required autoComplete="off" maxLength={64}
            placeholder="Pega tu código de 32 caracteres" spellCheck={false} disabled={busy} />
        </label>}
        <div>
          <label htmlFor="pilot-password">{recover ? 'Nueva contraseña' : 'Contraseña'}</label>
          <div className="pilot-password">
            <input id="pilot-password" name="password" type={reveal ? 'text' : 'password'}
              required minLength={login ? undefined : 12} autoComplete={login ? 'current-password' : 'new-password'}
              aria-describedby={login ? undefined : 'pilot-length'} spellCheck={false}
              autoCapitalize="none" disabled={busy} />
            <button type="button" aria-label={reveal ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              disabled={busy} onClick={() => setReveal(!reveal)}>
              {reveal ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
            </button>
          </div>
          {!login && <p id="pilot-length" className="pilot-hint">Usa al menos 12 caracteres y una clave exclusiva para esta prueba.</p>}
          {login && selfSignup && (
            <button className="pilot-switch pilot-forgot" type="button" disabled={busy} onClick={() => switchMode('recover')}>
              Olvidé mi contraseña
            </button>
          )}
        </div>
        {!login && <label>
          Confirma tu contraseña
          <input type="password" name="confirmPassword" autoComplete="new-password" required minLength={12}
            spellCheck={false} disabled={busy} />
        </label>}
        {feedback && <p role="alert" className="pilot-error">{feedback}</p>}
        <button className="pilot-next" type="submit" disabled={busy}>
          {busy ? 'Un momento…' : login ? 'Iniciar sesión' : 'Continuar'}
          <ArrowRight size={19} aria-hidden="true" />
        </button>
      </form>
      {login ? <a className="pilot-demo" href="/demo">
        <span>Explorar la demo sin cuenta</span>
        <ArrowUpRight size={18} aria-hidden="true" />
      </a> : <button type="button" className="pilot-switch" disabled={busy} onClick={() => switchMode('login')}>
        Volver al inicio de sesión
      </button>}
    </>
  )
}

export function PilotAccess(props: AccessProps) {
  return (
    <main className="pilot-access">
      <Postcard />
      <div className="pilot-side">
        <div className="pilot-content">
          <div className="pilot-label">Piloto de Sengo</div>
          {props.email ? <ProfileForm {...props} email={props.email} /> : <Credentials {...props} />}
          {!props.email && <p className="pilot-note">Usa datos ficticios. Los pagos son simulados. Registramos las pantallas y acciones durante 90 días, por cuenta en el piloto y por sesión en la demo.</p>}
        </div>
      </div>
    </main>
  )
}
