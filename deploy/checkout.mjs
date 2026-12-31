import { createHmac, timingSafeEqual } from 'node:crypto'
import { createMercadoPago, OrderConflict, validRequestId } from './mercadopago.mjs'

const uncertain = () => ({status:503,
  error:'El pago de prueba figura aprobado, pero aún no confirmamos la reserva. Consulta la misma orden sin volver a pagar.'})

// Una orden acreditada y una reserva guardada son hechos distintos. También
// en un reintento se contrasta la reserva actual, no la disponibilidad inicial.
function reconcile(result, state, payload) {
  const data = result?.data
  if (result?.status===429 || data?.code==='PT429')
    return {status:429,error:'Espera un minuto y vuelve a consultar la misma orden de prueba.'}
  if (result?.status===401 || data?.code==='PT401')
    return {status:401,error:'Vuelve a ingresar y consulta la misma orden de prueba.'}
  if (result?.status===403 || data?.code==='PT403')
    return {status:403,error:'Elige tu perfil de cliente para consultar esta orden.'}
  if (!result?.ok) return data?.code==='P0001'
    ? {status:409,error:'El pago de prueba se aprobó, pero no pudimos asignar la hora. Revisa Mis reservas antes de volver a pagar.'}
    : uncertain()
  const {id, state:current} = data ?? {}
  if (typeof id!=='string' || !/^AT-[0-9]{1,18}$/.test(id) || current?.actorId!==state.actorId ||
      current.accountId!==state.accountId || !Array.isArray(current.bookings)) return uncertain()
  const rows = current.bookings.filter(b=>b?.id===id)
  const booking = rows[0]
  if (rows.length!==1 || booking.clientId!==state.actorId ||
      !['serviceId','areaId','date','time','price','card'].every(field=>booking[field]===payload[field]))
    return uncertain()
  if (booking.status==='cancelled')
    return {status:409,error:'La reserva de esta orden ya fue cancelada. Revisa Mis reservas.'}
  if (!['pending','accepted','completed'].includes(booking.status)) return uncertain()
  return {data:{id,paymentStatus:'approved',...(data.replayed===true ? {replayed:true} : {})}}
}

// La clave del proveedor identifica el intento del titular. La referencia
// distingue además sus condiciones, incluso entre dos horas de igual precio.
// El UUID original sigue siendo la clave de la reserva en PostgreSQL.
function orderKeys(token, state, intent) {
  const scope = [state.accountId ?? state.actorId, state.actorId, intent.requestId.toLowerCase()]
  const sign = (...parts) => createHmac('sha256',token).update(JSON.stringify(parts)).digest('base64url')
  const idempotencyKey = 'sg2_' + sign('attempt',scope)
  const reference = 'sg2_' + sign('order',scope,intent.serviceId,intent.areaId,intent.date,intent.time,intent.price)
  const proof = orderId => sign('ticket',reference,orderId)
  function verifiedReference(orderId, value) {
    if (typeof orderId!=='string' || typeof value!=='string' || !/^[\w-]{43}$/.test(value)) return null
    const matches = expected => timingSafeEqual(Buffer.from(expected),Buffer.from(value))
    if (matches(proof(orderId))) return reference
    // Solo lectura de comprobantes ya firmados antes de vincular la referencia.
    return matches(sign('sengo-qa-v1',state.actorId,orderId,intent)) ? intent.requestId : null
  }
  return {idempotencyKey, reference, proof, verifiedReference}
}

// Solo se habilita con un vendedor de pruebas. Un retorno del navegador no acredita el pago.
export function checkoutPro({ token, payerEmail, origin, request }) {
  if (!token && !payerEmail) return null
  if (!token || !payerEmail) throw Error('Configuración de pruebas de Mercado Pago incompleta.')
  const gateway = createMercadoPago({ token, payerEmail, origin, request })
  const creating = new Map()
  async function openOrder({idempotencyKey,reference,proof},amount) {
    // Solo agrupa llamadas simultáneas. Otra instancia obtiene la misma clave
    // y consulta al proveedor, sin depender de la memoria de este proceso.
    const active = creating.get(idempotencyKey)
    if (active && active.reference !== reference) throw new OrderConflict()
    if (active) return active.result
    const result = gateway.create({reference,idempotencyKey,amount}).then(({orderId,checkoutUrl}) =>
      ({orderId,checkoutUrl,proof:proof(orderId)}))
    creating.set(idempotencyKey,{reference,result})
    try { return await result }
    finally { creating.delete(idempotencyKey) }
  }
  return async function check({ phase, state, body, book }) {
    const actor = state.actorId
    if (!actor || !state.users?.some(u => u.id === actor && u.role === 'client'))
      return {status:403,error:'Elige tu perfil de cliente.'}
    const {requestId,serviceId,areaId,date,time,price,orderId} = body
    const intent = {requestId,serviceId,areaId,date,time,price}
    if (!['checkout','payment'].includes(phase) || !validRequestId(requestId) ||
      ![serviceId,areaId,date,time].every(x=>typeof x==='string' && x.length>0 && x.length<=80)
      || !Number.isInteger(price) || price<1 || price>9999999)
      return {status:400,error:'Revisa los datos de la reserva.'}
    const keys = orderKeys(token,state,intent)
    if (phase==='checkout') {
      const service = state.services.find(s=>s.active && s.id===serviceId && s.price===price)
      const slot = state.availability?.some(o=>o.serviceId===serviceId && o.areaId===areaId
        && o.slots.includes(date+'T'+time))
      if (!service || !slot || !state.areas.some(a=>a.id===areaId && a.active))
        return {status:409,error:'Cambió la tarifa o el horario. Revisa la reserva.'}
      try { return {data:await openOrder(keys,service.price)} }
      catch (error) {
        if (!(error instanceof OrderConflict)) throw error
        return {status:409,error:'No se puede volver a abrir esta orden de prueba. Revisa Mis reservas sin volver a pagar.'}
      }
    }
    const reference = keys.verifiedReference(orderId,body.proof)
    if (!reference) return {status:403,error:'No se pudo validar la orden de esta cuenta.'}
    const payment = await gateway.inspect({orderId,reference,amount:price})
    if (['pending','rejected'].includes(payment.status)) return {data:{paymentStatus:payment.status}}
    if (payment.status!=='approved' || !['debit','credit'].includes(payment.card)) throw Error('Pago no verificado.')
    // La operación de reserva vuelve a comprobar precio y disponibilidad en PostgreSQL.
    const payload = {type:'book',serviceId,areaId,date,time,price,card:payment.card}
    let result
    try { result = await book(payload,requestId) }
    catch { return uncertain() }
    return reconcile(result,state,payload)
  }
}
