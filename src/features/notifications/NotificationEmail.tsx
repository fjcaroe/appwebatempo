import { useState, type FormEvent } from 'react'
import type { ScreenProps } from '../../shared/ScreenProps'
import { Modal } from '../../shared/ui/ui'

export function validContactEmail(value: string) {
  const [local, domain, extra] = value.split('@')
  return value.length <= 254 && extra === undefined && !!domain && local.length <= 64 &&
    local.split('.').every(p => /^[a-z0-9_+%-]+$/i.test(p)) &&
    domain.toLowerCase() !== 'piloto.atempo.invalid' && /\.[a-z]{2,63}$/i.test(domain) &&
    domain.split('.').every(p => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(p))
}

export default function NotificationEmail({ state, busy, run, close }: ScreenProps & { close: () => void }) {
  const [email, setEmail] = useState(state.contactEmail ?? '')
  const [remove, setRemove] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const next = remove ? '' : email.trim().toLowerCase()
    if (!remove && !validContactEmail(next)) return setError('Revisa el correo de contacto.')
    if (await run({ type: 'notificationEmail', contactEmail: next },
      remove ? 'Correo eliminado. Seguirás recibiendo avisos en Sengo.' : 'Correo de contacto actualizado.')) close()
  }
  return <Modal title="Correo de contacto" onClose={() => !busy && close()}>
    <form className="bk-stack" onSubmit={submit}>
      <p>Usamos este correo para los avisos de tus reservas en todos tus perfiles. Tu usuario y tu clave se mantienen.</p>
      {!remove && <label className="field">Correo para notificaciones
        <input className="input" type="email" name="contactEmail" value={email} disabled={busy}
          maxLength={254} placeholder="nombre@example.test" required autoComplete="off"
          onChange={e => { setEmail(e.target.value); setError('') }} />
      </label>}
      <p className="contact-hint">{remove
        ? 'Los próximos avisos solo aparecerán en Sengo. Los mensajes anteriores conservan el destinatario original.'
        : 'En QA usa un correo ficticio. Puedes revisar los mensajes en la campana. No se envían al exterior.'}</p>
      {error && <p role="alert" className="adm-error">{error}</p>}
      <button type="submit" className={'btn ' + (remove ? 'danger' : 'primary')} disabled={busy || (!remove && email.trim() === state.contactEmail)}>
        {remove ? 'Confirmar eliminación' : 'Guardar correo'}
      </button>
      {state.contactEmail && <button className="bk-link" type="button" disabled={busy}
        onClick={() => { setRemove(!remove); setError('') }}>{remove ? 'Volver' : 'Quitar correo de contacto'}</button>}
    </form>
  </Modal>
}
