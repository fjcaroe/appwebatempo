import { createHmac, timingSafeEqual } from 'node:crypto'
import { createMercadoPago } from './mercadopago.mjs'

// Solo se habilita con un vendedor de pruebas. Un retorno del navegador no acredita el pago.
export function checkoutPro({ token, payerEmail, origin, request }) {
  if (!token && !payerEmail) return null
  if (!token || !payerEmail) throw Error('Configuración de pruebas de Mercado Pago incompleta.')
  const gateway = createMercadoPago({ token, payerEmail, origin, request })
  function proof(actor, orderId, intent) {
    return createHmac('sha256',token).update(JSON.stringify(['sengo-qa-v1',actor,orderId,intent])).digest()
  }
  return async function check({ phase, state, body, book }) {
    const actor = state.actorId
    if (!actor || !state.users?.some(u => u.id === actor && u.role === 'client'))
      return {status:403,error:'Elige tu perfil de cliente.'}
    const {requestId,serviceId,areaId,date,time,price,orderId} = body
    const intent = {requestId,serviceId,areaId,date,time,price}
    if (![serviceId,areaId,date,time].every(x=>typeof x==='string' && x.length>0 && x.length<=80)
      || !Number.isInteger(price) || price<1 || price>9999999)
      return {status:400,error:'Revisa los datos de la reserva.'}
    if (phase==='checkout') {
      const service = state.services.find(s=>s.active && s.id===serviceId && s.price===price)
      const slot = state.availability?.some(o=>o.serviceId===serviceId && o.areaId===areaId
        && o.slots.includes(date+'T'+time))
      if (!service || !slot || !state.areas.some(a=>a.id===areaId && a.active))
        return {status:409,error:'Cambió la tarifa o el horario. Revisa la reserva.'}
      const created = await gateway.create({reference:requestId,amount:service.price})
      return {data:{orderId:created.orderId,checkoutUrl:created.checkoutUrl,
        proof:proof(actor,created.orderId,intent).toString('base64url')}}
    }
    if (typeof orderId!=='string' || typeof body.proof!=='string' ||
      !/^[\w-]{43}$/.test(body.proof) ||
      !timingSafeEqual(proof(actor,orderId,intent),Buffer.from(body.proof,'base64url')))
      return {status:403,error:'No se pudo validar la orden de esta cuenta.'}
    const payment = await gateway.inspect({orderId,reference:requestId,amount:price})
    if (['pending','rejected'].includes(payment.status)) return {data:{paymentStatus:payment.status}}
    if (payment.status!=='approved' || !['debit','credit'].includes(payment.card)) throw Error('Pago no verificado.')
    // La operación de reserva vuelve a comprobar precio y disponibilidad en PostgreSQL.
    const result = await book({type:'book',serviceId,areaId,date,time,price,card:payment.card},requestId)
    if (result.status===429 || result.data?.code==='PT429')
      return {status:429,error:'Espera un minuto y vuelve a consultar la misma orden de prueba.'}
    if (!result.ok || !result.data?.id) return result.data?.code==='P0001'
      ? {status:409,error:'El pago de prueba se aprobó, pero cambió la disponibilidad. Revisa Mis reservas antes de volver a intentar.'}
      : {status:503,error:'No se pudo confirmar la reserva. Vuelve a consultar el estado del pago.'}
    return {data:{...result.data,paymentStatus:'approved'}}
  }
}
