import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, ArrowUpRight, BriefcaseBusiness, Eye, EyeOff, Mail, UserRound } from 'lucide-react'
import type { Action } from './types'
import Santiago from './Santiago'
import './pilot.css'

type Mode = 'login' | 'signup'
type Profile = Extract<Action, { type: 'register' }>
type AccessProps = {
  email?: string
  busy: boolean
  error: string
  onAuth: (mode: Mode, email: string, password: string) => void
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
          Atempo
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
    const digits = read('phone').replace(/[\s()\-]/g, '')
    const match = /^(?:\+?56)?([2-9]\d{8})$/.exec(digits)
    if (name.length < 2 || !/\p{L}/u.test(name)) return setValidation('Revisa el nombre del perfil.')
    if (!birth || birth >= today) return setValidation('Revisa la fecha de nacimiento.')
    const years = +today.slice(0, 4) - +birth.slice(0, 4) - Number(today.slice(5) < birth.slice(5))
    if (role === 'provider' && years < 18)
      return setValidation('Para ser prestador debes tener al menos 18 años.')
    if (!match) return setValidation('Escribe un teléfono chileno de 9 dígitos, por ejemplo 9 0000 0123.')
    setEdited(false)
    setValidation('')
    onProfile({ type: 'register', email, name, birth, role, phone: '+56' + match[1] })
  }
  const feedback = validation || (edited ? '' : error)
  return (
    <>
      <h1>Completa tu perfil</h1>
      <p className="pilot-identity"><Mail size={16} aria-hidden="true" /> <span>{email}</span></p>
      <p className="pilot-hint">Usa datos ficticios en este piloto. No se realizan cobros.</p>
      <form onSubmit={submit} onChange={() => { setValidation(''); setEdited(true) }} aria-busy={busy}>
        <fieldset disabled={busy}>
          <legend>¿Cómo usarás Atempo?</legend>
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

function Credentials({ busy, error, onAuth }: AccessProps) {
  const selfSignup = document.querySelector('meta[name="atempo-signup"]')?.getAttribute('content') === 'open'
  const [mode, setMode] = useState<Mode>('login')
  const [reveal, setReveal] = useState(false)
  const [edited, setEdited] = useState(false)
  const signup = mode === 'signup'
  const headline = signup ? 'Crea tu cuenta' : 'Inicia sesión'
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    setEdited(false)
    setReveal(false)
    onAuth(mode, String(data.get('email') ?? '').trim().toLowerCase(), String(data.get('password') ?? ''))
  }
  return (
    <>
      <h1>{headline}</h1>
      {selfSignup ? <p className="pilot-alternate">
        {signup ? '¿Ya tienes una cuenta?' : '¿Primera vez en Atempo?'}{' '}
        <button type="button" className="pilot-switch" disabled={busy} onClick={() => {
          setMode(signup ? 'login' : 'signup')
          setReveal(false)
          setEdited(true)
        }}>{signup ? 'Iniciar sesión' : 'Crear cuenta'}</button>
      </p> : (
        <details className="pilot-invite">
          <summary>Acceso por invitación <span>¿Cómo participar?</span></summary>
          <p>Pide tu cuenta de prueba al equipo de Atempo. Cuando entres por primera vez podrás elegir si quieres reservar o prestar servicios. Para conocer la plataforma sin cuenta, abre la demo.</p>
        </details>
      )}
      <form onSubmit={submit} onChange={() => setEdited(true)} aria-busy={busy}>
        <label>
          Correo electrónico
          <input name="email" type="email" inputMode="email" autoComplete="username" required
            autoCapitalize="none" spellCheck={false} maxLength={254} disabled={busy} placeholder="tu@correo.cl" />
        </label>
        <div>
          <label htmlFor="pilot-password">Contraseña</label>
          <div className="pilot-password">
            <input key={mode} id="pilot-password" name="password" type={reveal ? 'text' : 'password'}
              required minLength={signup ? 10 : undefined} autoComplete={signup ? 'new-password' : 'current-password'}
              aria-describedby={signup ? 'pilot-length' : undefined} spellCheck={false}
              autoCapitalize="none" disabled={busy} />
            <button type="button" aria-label={reveal ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              disabled={busy} onClick={() => setReveal(!reveal)}>
              {reveal ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
            </button>
          </div>
          {signup && <p id="pilot-length" className="pilot-hint">Usa al menos 10 caracteres y una clave exclusiva para esta prueba.</p>}
        </div>
        {error && !edited && <p role="alert" className="pilot-error">{error}</p>}
        <button className="pilot-next" type="submit" disabled={busy}>
          {busy ? 'Un momento…' : signup ? 'Crear cuenta' : 'Iniciar sesión'}
          <ArrowRight size={19} aria-hidden="true" />
        </button>
      </form>
      <a className="pilot-demo" href="/demo">
        <span>Explorar la demo sin cuenta</span>
        <ArrowUpRight size={18} aria-hidden="true" />
      </a>
    </>
  )
}

export function PilotAccess(props: AccessProps) {
  return (
    <main className="pilot-access">
      <Postcard />
      <div className="pilot-side">
        <div className="pilot-content">
          <div className="pilot-label">Piloto de Atempo</div>
          {props.email ? <ProfileForm {...props} email={props.email} /> : <Credentials {...props} />}
          {!props.email && <p className="pilot-note">Usa datos ficticios para tu perfil. Los pagos son simulados.</p>}
        </div>
      </div>
    </main>
  )
}
