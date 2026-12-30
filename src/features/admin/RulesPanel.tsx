import { useState, type FormEvent } from 'react'
import { Clock3 } from 'lucide-react'
import { Modal } from '../../shared/ui/ui'
import { duration } from '../../domain/bookings/bookingRules'
import type { State } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'

type Rules = NonNullable<State['rules']>
const labels = {
  lead: 'Anticipación mínima para reservar',
  client: 'Aviso del cliente para cancelar',
  provider: 'Aviso del prestador para pedir reemplazo',
}

function Edit({ rules, run, busy, close, noticeCap }: Pick<ScreenProps, 'run' | 'busy'> & { rules: Rules; noticeCap?: number; close: () => void }) {
  const [draft, setDraft] = useState({lead: String(rules.lead), client: String(rules.client), provider: String(rules.provider)})
  const [cap,setCap] = useState(String(noticeCap ?? 50))
  const valid = /^\d{1,2}$/.test(cap) && Object.values(draft).every(val => /^\d+$/.test(val) && Number(val) <= 10080)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid || busy) return
    const result = await run({ type: 'bookingRules', lead: +draft.lead, client: +draft.client, provider: +draft.provider,
      ...(noticeCap === undefined ? {} : { noticeCap: Number(cap) }) },
      'Plazos guardados para las nuevas reservas.')
    if (result) close()
  }
  return <Modal title="Plazos de reserva" onClose={() => !busy && close()}>
    <form className="rule-form" onSubmit={submit}>
      <p>Ingresa minutos, de 0 a 10.080 (7 días). El cero permite actuar hasta antes del inicio.</p>
      {(Object.keys(labels) as (keyof Rules)[]).map(key =>
        <label key={key} className="field">{labels[key]}
          <span><input name={key} className="input" type="number" min={0} max={10080} step={1}
            required inputMode="numeric" value={draft[key]} onChange={e => setDraft({...draft,[key]:e.target.value})}/>
            <small>{valid && duration(Number(draft[key]))}</small></span>
        </label>)}
      {noticeCap !== undefined && <label className="field">Aviso máximo para reservas cercanas
        <span><input className="input" name="noticeCap" type="number" min={0} max={99} required inputMode="numeric"
          value={cap} onChange={e => setCap(e.target.value)} /><small>% del tiempo disponible</small></span>
      </label>}
      {valid && <p aria-live="polite">Si faltan 2 horas para el servicio, el aviso exigido nunca supera {duration(Math.floor(120 * Number(cap) / 100))}.</p>}
      <p>Las reservas conservan sus plazos. Si nadie acepta, el cliente puede cancelar y recuperar el monto simulado.</p>
      <button type="submit" className="btn primary" disabled={busy || !valid}>Guardar plazos</button>
    </form>
  </Modal>
}

export default function BookingRules({ state, run, busy }: ScreenProps) {
  const [show, setShow] = useState(false)
  const rules = state.rules
  if (!rules) return null
  return <section className="panel adm-section adm-fee">
    <Clock3 size={20} aria-hidden="true" />
    <div className="adm-grow">
      <h2>Reservas y cancelaciones</h2>
      <p>Reserva con {duration(rules.lead)} de anticipación. Aviso del cliente de {duration(rules.client)} y del prestador de {duration(rules.provider)}.</p>
    </div>
    <button className="btn adm-small" onClick={() => setShow(true)}>Editar plazos</button>
    {show && <Edit rules={rules} noticeCap={state.noticeCap} run={run} busy={busy} close={() => setShow(false)} />}
  </section>
}
