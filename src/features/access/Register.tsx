import { useState, type FormEvent } from 'react'
import type { User } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'
import { shift } from '../../shared/ui/ui'

const roles = { client: 'Cliente', provider: 'Prestador' }

export function Register({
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
      <button type="submit" className="btn primary" disabled={busy}>
        Crear cuenta
      </button>
    </form>
  )
}
