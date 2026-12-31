import { useId, useRef, useState } from 'react'
import { Check, ChevronDown, CircleAlert, Clock3, CreditCard, ExternalLink, RotateCcw } from 'lucide-react'
import type { Card } from '../../domain/types'
import { money } from '../../shared/ui/ui'
import { useServices } from '../../shared/services'
import './payment-demo.css'

type Props = {
  amount: number
  disabled: boolean
  busy: boolean
  onApproved: (card: Card) => void
  hosted: boolean
  onHosted: () => void
  blocked: boolean
}
const outcomes = { approved: 'Aprobado', pending: 'Pendiente', rejected: 'Rechazado' }
type Outcome = keyof typeof outcomes

export default function PaymentDemo(props: Props) {
  if (props.blocked) return (
    <div className="pd-feedback" role="status">
      <Clock3 size={20} aria-hidden="true" />
      <div>
        <strong>Pago de prueba en revisión</strong>
        <p>Hay una operación pendiente en Checkout Pro. Espera su resultado antes de iniciar otro pago.</p>
      </div>
    </div>
  )
  return <Simulation key={props.amount} {...props} />
}

function Simulation({ amount, disabled, busy, onApproved, hosted, onHosted }: Props) {
  const { interaction } = useServices()
  const group = useId()
  const [card, setCard] = useState<Card>('credit')
  const [outcome, setOutcome] = useState<Outcome>('approved')
  const [stage, setStage] = useState<'ready' | 'pending' | 'rejected'>('ready')
  const [sending, setSending] = useState<'local' | 'hosted' | null>(null)
  const [failed, setFailed] = useState(false)
  const active = useRef(false)
  const locked = disabled || busy || sending !== null
  const price = money(amount)

  async function submit(path: 'local' | 'hosted') {
    if (active.current || locked) return
    // El bloqueo comienza antes del siguiente render y cubre tanto la espera
    // de la agenda como dos pulsaciones consecutivas en una demo local.
    active.current = true
    setSending(path)
    setFailed(false)
    const cooldown = new Promise(resolve => window.setTimeout(resolve, 600))
    try {
      if (path === 'hosted') await onHosted()
      else await onApproved(card)
    } catch {
      setFailed(true)
    } finally {
      await cooldown
      active.current = false
      setSending(null)
    }
  }

  function simulate() {
    if (locked || active.current) return
    setFailed(false)
    if (outcome === 'approved') void submit('local')
    else {
      interaction(outcome === 'pending' ? 'paymentPending' : 'paymentRejected')
      setStage(outcome)
    }
  }

  return (
    <section className="payment-demo" aria-label="Simulador de pago">
      <div className="pd-heading">
        <h3>Medio de pago</h3>
        <span>Simulación local · QA</span>
      </div>
      <p>Simula la respuesta de Mercado Pago sin conectarte al proveedor ni realizar cargos.</p>
      <div className="pd-cards" role="group" aria-label="Tarjeta de prueba">
        {(['credit', 'debit'] as const).map(key => (
          <button key={key} type="button" className="pay-card" aria-pressed={card === key}
            disabled={locked || stage !== 'ready'} onClick={() => setCard(key)}>
            <CreditCard size={19} aria-hidden="true" />
            <span>
              {key === 'credit' ? 'Crédito •••• 4242' : 'Débito •••• 0134'}
              <small>Tarjeta de prueba</small>
            </span>
            <i aria-hidden="true">{key === card && <Check size={13} strokeWidth={3} />}</i>
          </button>
        ))}
      </div>
      {stage === 'ready' ? (
        <>
          <details className="pd-options">
            <summary>Probar otro resultado <span>{outcomes[outcome]}</span><ChevronDown size={16} aria-hidden="true" /></summary>
            <div role="radiogroup" aria-label="Resultado de la simulación">
              {(Object.keys(outcomes) as Outcome[]).map(value => (
                <label key={value}>
                  <input type="radio" name={group} value={value} checked={outcome === value}
                    disabled={locked} onChange={() => setOutcome(value)} />
                  {outcomes[value]}
                </label>
              ))}
            </div>
          </details>
          <button type="button" className="btn primary rc-next" onClick={simulate} disabled={locked}>
            {sending === 'local' ? 'Procesando…' : 'Simular pago de ' + price}
          </button>
          {hosted && (
            <div className="pd-hosted">
              <p>También puedes salir de Sengo para probar el entorno de Mercado Pago con una cuenta de prueba.</p>
              <button type="button" className="btn" disabled={locked} onClick={() => void submit('hosted')}>
                <ExternalLink size={16} aria-hidden="true" />
                {sending === 'hosted' ? 'Abriendo Checkout Pro…' : 'Abrir Checkout Pro de prueba'}
              </button>
            </div>
          )}
        </>
      ) : stage === 'pending' ? (
        <>
          <div className="pd-feedback" role="status">
            <Clock3 size={20} aria-hidden="true" />
            <div>
              <strong>Pago pendiente · {price}</strong>
              <p>Aún no se creó la reserva ni se bloqueó la hora. Elige cómo termina esta simulación.</p>
            </div>
          </div>
          <div className="pd-actions">
            <button type="button" className="btn primary" disabled={locked} onClick={() => void submit('local')}>
              {sending ? 'Procesando…' : 'Aprobar pago'}
            </button>
            <button type="button" className="btn" disabled={locked} onClick={() => {
              interaction('paymentRejected')
              setFailed(false)
              setStage('rejected')
            }}>
              Rechazar pago
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="pd-feedback pd-rejected" role="alert">
            <CircleAlert size={20} aria-hidden="true" />
            <div>
              <strong>Pago rechazado · {price}</strong>
              <p>No se creó la reserva. Al reintentar podrás cambiar la tarjeta y elegir un nuevo resultado.</p>
            </div>
          </div>
          <button type="button" className="btn" disabled={locked} onClick={() => {
            interaction('paymentRetry')
            setOutcome('approved')
            setStage('ready')
          }}>
            <RotateCcw size={16} aria-hidden="true" />Reintentar
          </button>
        </>
      )}
      {failed && <p role="alert">No pudimos verificar el resultado. Revisa Mis reservas antes de reintentar.</p>}
    </section>
  )
}
