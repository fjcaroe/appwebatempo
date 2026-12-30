import { useEffect, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { canReassignDemo } from '../../domain/board/demoBoard'
import { canCancel } from '../../domain/bookings/bookingRules'
import { useServices } from '../../shared/services'
import { Modal } from '../../shared/ui/ui'
import { Confirm, Contact, Rating } from './BookingActions'
import { Details, Profile } from './BookingDetails'
import { Hint } from './BookingParts'
import { Request } from './Mailbox'
import { active, canWithdraw, counterpart, expired, mine, readyToFinish } from './bookingSelectors'
import type { Dialog, View, WithOpen } from './bookingViews'

const dialogTitles: Record<View, string> = {
  detail: 'Detalle de la reserva',
  request: 'Solicitud disponible',
  cancel: '¿Cancelar la reserva?',
  complete: '¿Finalizar el servicio?',
  rate: 'Calificar servicio',
  contact: 'Contactar por WhatsApp',
  profile: 'Perfil público',
}

export function BookingDialog({ dialog, close, ...props }: WithOpen & { dialog: Dialog; close: () => void }) {
  const { interaction } = useServices()
  const { state, actor, open } = props
  const b = state.bookings.find((item) => item.id === dialog.id)
  const view = dialog.view
  const ownProfile = view === 'profile' && actor.role === 'provider'
  const profile = ownProfile ? actor : b && mine(b, actor) ? counterpart(b, state, actor) : undefined
  const allowed = b && mine(b, actor)
  let content: ReactNode
  if (view === 'profile' && profile) content = <Profile user={profile} state={state} />
  else if (
    view === 'request' &&
    b?.status === 'pending' &&
    !b.withdrawnIds?.includes(actor.id) &&
    (state.actorId || canReassignDemo(state,b,actor)) &&
    !expired(b, state) &&
    actor.role === 'provider' &&
    actor.verified
  ) {
    content = <Request {...props} booking={b} />
  } else if (b && allowed) {
    const item = { ...props, booking: b }
    if (view === 'detail') content = <Details {...item} />
    if (view === 'rate' && b.status === 'completed' && b.rating === null && actor.role === 'client')
      content = <Rating {...item} close={close} />
    if (view === 'contact' && b.status === 'accepted') content = <Contact {...item} />
    if (view === 'cancel' && active(b)) content = canCancel(state,b,actor.role)
      ? <Confirm {...item} cancel close={close} /> : <Hint>Ya venció el plazo para cancelar esta reserva.</Hint>
    if (view === 'complete' && readyToFinish(b, state) && actor.role === 'provider')
      content = <Confirm {...item} cancel={false} close={close} />
  }
  // El diálogo también puede abrirse desde una notificación o al cambiar de perfil.
  const visibleView = content ? view : null
  useEffect(() => {
    if (visibleView === 'request') interaction('request')
    if (visibleView === 'detail') interaction('detail')
    if (visibleView === 'contact') interaction('contact')
  }, [visibleView, interaction])
  const title = view === 'cancel' && b && canWithdraw(b, actor, state) ? '¿Solicitar un reemplazo?' : dialogTitles[view]
  return (
    <Modal title={content ? title : 'Solicitud actualizada'} onClose={close}>
      {content || <Hint>La solicitud cambió de estado y esta acción ya no está disponible.</Hint>}
      {(view === 'contact' || view === 'rate' || (view === 'profile' && !ownProfile)) && allowed && (
        <button className="bk-link bk-return" onClick={() => open('detail', dialog.id)}>
          <ArrowLeft size={15} /> Volver al detalle
        </button>
      )}
    </Modal>
  )
}
