import { useLayoutEffect, useRef, useState } from 'react'
import type { Action, State } from '../../domain/types'
import { useServices } from '../../shared/services'
import { PilotOverload } from '../../application/errors'

type Order = { requestId: string; date: string; time: string; serviceId: string; areaId: string; price: number }
type Ticket = Order & { orderId: string; proof: string }

// La URL de retorno nunca decide el resultado. Solo se conserva la operación
// de esta pestaña y el servidor vuelve a consultarla al proveedor de prueba.
export function useCheckoutPro(state: State, confirmed: (id: string) => Promise<void>) {
  const { pilotFetch, checkoutStorage } = useServices()
  const owner = state.accountId ?? state.actorId
  const enabled = !!owner && !!document.querySelector('meta[name="sengo-checkout-pro"][content="test"]')
  const key = 'sengo.checkout.' + owner + '.' + state.actorId
  const [ticket, setTicket] = useState<Ticket | null>(() => {
    if (enabled) {
      try {
        const t = JSON.parse(checkoutStorage.getItem(key) || 'null')
        if (t && typeof t.proof === 'string' && typeof t.orderId === 'string') return t
      } catch { /* No se inició un flujo externo. */ }
    }
    return null
  })
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  // Al salir de Reservar, otra visita puede iniciar una orden en la misma
  // pestaña. La respuesta anterior no debe redirigir ni borrar su seguimiento.
  useLayoutEffect(() => () => { lock.current = false }, [])

  async function process(order: Ticket | Order, phase: 'payment' | 'checkout') {
    if (!enabled || !owner || lock.current) return
    lock.current = true
    setBusy(true)
    setMessage('')
    try {
      const body = JSON.stringify(order)
      const res = await pilotFetch('/pilot/' + phase, {
        method: 'POST', headers: { 'Content-Type':'application/json', 'X-Atempo-Profile':owner,
          ...(state.accountId ? { 'X-Atempo-Role':'client' } : {}) },
        body, redirect:'error', signal: AbortSignal.timeout(35000),
      })
      const data = await res.json()
      if (!lock.current) return
      if (!res.ok) {
        setMessage(data.error || 'Revisa tu sesión y vuelve a intentarlo.')
        return
      }
      if (phase === 'checkout') {
        const {orderId, proof, checkoutUrl} = data
        if (!/^ORDTST[A-Z0-9]{26}$/.test(orderId) || typeof proof !== 'string' ||
          checkoutUrl !== 'https://www.mercadopago.cl/checkout/v1/redirect?order_id=' + orderId) throw Error()
        const saved = { ...order, orderId, proof }
        checkoutStorage.setItem(key, JSON.stringify(saved))
        setTicket(saved)
        window.location.assign(checkoutUrl)
        return
      }
      if (data.paymentStatus === 'pending') {
        setMessage('Mercado Pago aún no confirma la operación. Tu hora sigue disponible para otros clientes.')
        return
      }
      if (data.paymentStatus === 'approved' && data.id) await confirmed(data.id)
      else if (data.paymentStatus === 'rejected') setMessage('Pago de prueba rechazado. No se creó una reserva.')
      else throw Error()
      // La confirmación puede navegar a otra pantalla. Limpia solo el mismo
      // comprobante que esta pestaña guardó y envió, incluso tras navegar.
      if (checkoutStorage.getItem(key) === body) checkoutStorage.removeItem(key)
      setTicket(null)
    } catch (err) {
      const reason = err instanceof PilotOverload ? err.message :
        'No pudimos comprobar la operación. Revisa tu conexión y permite el almacenamiento de esta pestaña.'
      setMessage(phase === 'payment'
        ? reason + ' Usa «Verificar pago» para consultar la misma orden sin volver a pagar.'
        : reason)
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  return {
    enabled, ticket, message, busy,
    open: ({requestId,date,time,serviceId,areaId,price}: Extract<Action,{type:'book'}>) =>
      requestId && !ticket ? process({requestId,date,time,serviceId,areaId,price},'checkout') : undefined,
    check: () => ticket && process(ticket,'payment'),
    discard: () => {
      if (lock.current) return
      checkoutStorage.removeItem(key)
      setTicket(null)
      setMessage('Descartaste el seguimiento de la prueba en esta pestaña. Revisa Mis reservas antes de repetirla.')
    },
  }
}
