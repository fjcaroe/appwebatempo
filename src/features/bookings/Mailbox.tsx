import { useState } from 'react'
import { ArrowRight, BadgeCheck, Check, ChevronRight, Clock3, MapPin } from 'lucide-react'
import { canReassignDemo } from '../../domain/board/demoBoard'
import { canCancel, localDeadline } from '../../domain/bookings/bookingRules'
import { hasCoverage } from '../../domain/bookings/practice'
import { useServices } from '../../shared/services'
import { money } from '../../shared/ui/ui'
import { Amounts, DateTile, Empty, Hint, Schedule } from './BookingParts'
import { area, expired, needsReplacement, net, service, when } from './bookingSelectors'
import type { ItemProps, WithOpen } from './bookingViews'

export function Request({ state, actor, booking: b, busy, run, open }: ItemProps) {
  const conflict = state.bookings.some(
    (o) => o.providerId === actor.id && o.status !== 'cancelled' && when(o) === when(b),
  )
  async function accept() {
    if (
      await run(
        { type: 'accept', id: b.id },
        state.actorId
          ? 'Reserva confirmada. El cliente recibió un aviso en Sengo.'
          : 'Reserva confirmada. Se generó el correo para el cliente.',
      )
    )
      open('detail', b.id)
  }
  return (
    <div className="bk-stack">
      <div className="bk-heading">
        <small>Solicitud {b.id}</small>
        <span className={'bk-badge ' + (conflict ? 'bk-pending' : 'bk-completed')}>
          {conflict ? 'Horario ocupado' : needsReplacement(b) ? 'Reemplazo' : 'Disponible'}
        </span>
      </div>
      <h3>{service(b, state)}</h3>
      <Schedule b={b} state={state} />
      <Amounts b={b} provider pilot={!!state.actorId} />
      {b.providerUntil && <Hint>{canCancel(state,b,'provider')
        ? 'Si aceptas, podrás pedir un reemplazo antes del ' + localDeadline(b.providerUntil) + ' (Santiago).'
        : 'Ya pasó el plazo para pedir reemplazo. Acepta solo si puedes asistir.'}</Hint>}
      <Hint>
        {!actor.verified
          ? 'Tu identidad debe ser verificada antes de aceptar solicitudes.'
          : conflict
            ? 'Ya tienes un servicio confirmado en este horario.'
            : needsReplacement(b)
              ? 'El cliente necesita un reemplazo. Si aceptas, asumirás el servicio en la hora y comuna indicadas.'
            : state.actorId
              ? 'La reserva se asignará a quien acepte primero. Solo entonces podrás ver el contacto del cliente.'
              : 'El primer prestador en aceptar se queda con la reserva. El cliente recibirá una confirmación por correo en la demo.'}
      </Hint>
      <button className="btn primary" onClick={accept} disabled={busy || conflict || !actor.verified}>
        <Check size={18} />
        Aceptar solicitud
      </button>
    </div>
  )
}

export function Mailbox(props: WithOpen) {
  const { interaction } = useServices()
  const { actor, state, open, go } = props
  const [chosenArea, setArea] = useState('')
  const all = state.bookings
    .filter((b) => b.status === 'pending' && !expired(b, state) && !b.withdrawnIds?.includes(actor.id))
    .filter(b => state.actorId || canReassignDemo(state, b, actor))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const [selectedId, select] = useState(all[0]?.id || '')
  const items = all.filter((b) => !chosenArea || b.areaId === chosenArea)
  const selected = items.find((b) => b.id === selectedId) || items[0]
  function choose(id: string) {
    select(id)
    if (window.matchMedia('(max-width: 760px)').matches) open('request', id)
    else interaction('request')
  }
  const document = state.documents?.find(item => item.userId === actor.id)
  if (!actor.verified)
    return (
      <>
        <div className="bk-page-title">
          <h1>Bandeja de solicitudes</h1>
        </div>
        <section className="bk-verify panel">
          <span>
            <BadgeCheck size={32} />
          </span>
          {state.actorId ? (
            <>
              <h2>{document?.status === 'pending' ? 'Tu cuenta está en revisión'
                : document?.status === 'rejected' ? 'Revisa las observaciones del equipo' : 'Completa la verificación de tu cuenta'}</h2>
              <p>Para recibir solicitudes necesitas una ficha con horarios y la aprobación de tu documento de prueba.</p>
              <button className="btn primary" onClick={() => go('documentos')}>
                {document ? 'Revisar documentos' : 'Ir a documentos'} <ArrowRight size={16} />
              </button>
              <button className="bk-link" onClick={() => go('perfil')}>
                {actor.professional ? 'Editar mi disponibilidad' : 'Completar mi perfil'}
              </button>
            </>
          ) : (
            <>
              <h2>Verificación de identidad pendiente</h2>
              <p>Tu cuenta de prestador ya está creada. Al aprobarse tu identidad podrás ver y aceptar solicitudes.</p>
              <Hint>
                Para simular la verificación, cambia a <strong>Administración</strong>, abre{' '}
                <strong>Personas</strong> y verifica la cuenta de <strong>{actor.name}</strong>.
              </Hint>
            </>
          )}
        </section>
      </>
    )
  return (
    <>
      <div className="bk-page-title">
        <div>
          <h1>Bandeja de solicitudes</h1>
          <p>
            {all.length === 1 ? '1 solicitud disponible' : all.length + ' solicitudes disponibles'} · Más
            recientes primero
          </p>
        </div>
        <label className="bk-location">
          <MapPin size={17} />
          <select
            className="input"
            aria-label="Filtrar por comuna"
            value={chosenArea}
            onChange={(e) => setArea(e.target.value)}
          >
            <option value="">Todas las comunas</option>
            {state.areas
              .filter((a) => a.active || all.some((b) => a.id === b.areaId) || chosenArea === a.id)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>
      </div>
      {selected ? (
        <div className="bk-inbox">
          <section className="bk-mail-list panel" aria-label="Solicitudes disponibles">
            {items.map((b) => (
              <button
                key={b.id}
                className="bk-mail"
                aria-pressed={selected.id === b.id}
                onClick={() => choose(b.id)}
              >
                <DateTile date={b.date} />
                <span className="bk-mail-info">
                  <b>{service(b, state)}</b>
                  <span>
                    <MapPin size={14} />
                    {area(b, state)}
                    <i />
                    <Clock3 size={14} />
                    {b.time} h
                  </span>
                  <small>
                    {needsReplacement(b) && 'Reemplazo · '}{b.id} · Líquido de {money(net(b))}
                  </small>
                </span>
                <ChevronRight size={18} />
              </button>
            ))}
          </section>
          <section className="bk-reading panel" aria-label="Detalle de la solicitud">
            <Request {...props} booking={selected} />
          </section>
        </div>
      ) : (
        <Empty title={chosenArea ? 'Sin solicitudes en esta comuna'
          : state.actorId && !actor.professional ? 'Define tu disponibilidad'
          : state.actorId && actor.professional && !hasCoverage(state, actor.professional) ? 'Actualiza tu cobertura' : 'Estás al día'}>
          {chosenArea ? (
            <button className="bk-link" onClick={() => setArea('')}>
              Ver todas las comunas
            </button>
          ) : (
            <>
              {state.actorId ? (
                <>
                    <p>{actor.professional
                      ? hasCoverage(state, actor.professional)
                        ? 'Aquí verás servicios de tus comunas que coincidan con tus horarios libres.'
                        : 'Elige un servicio y una comuna activos en tu ficha para volver a recibir solicitudes.'
                      : state.accountId && state.qaRoles?.includes('client')
                        ? 'En Perfil, pulsa «Usar ficha de ejemplo», revisa los horarios y guarda los cambios para probar una reserva.'
                        : 'Guarda tus servicios, comunas y horario de atención para empezar a recibir solicitudes.'}</p>
                  <button className="bk-link" onClick={() => go('perfil')}>
                    {actor.professional ? 'Revisar mi disponibilidad' : 'Completar mi perfil'} <ArrowRight size={16} />
                  </button>
                </>
              ) : <p>Las nuevas solicitudes aparecerán aquí.</p>}
              <button className="bk-link" onClick={() => go('agenda')}>
                Ir a mi agenda <ArrowRight size={16} />
              </button>
            </>
          )}
        </Empty>
      )}
    </>
  )
}
