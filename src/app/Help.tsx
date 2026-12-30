import { ArrowRightLeft, BadgeCheck, BriefcaseBusiness, CalendarCheck, CircleHelp, ClipboardCheck, Clock3, CreditCard, KeyRound, LayoutDashboard } from 'lucide-react'
import type { Role } from '../domain/types'

declare const PORTABLE: boolean

export function Help({ shared, role, practice }: { shared: boolean; role: Role; practice: boolean }) {
  const steps = shared && role === 'provider' ? [
    [BadgeCheck, 'Prepara tu ficha', practice
      ? 'En Perfil puedes usar la ficha de ejemplo si aún no has creado una. Revisa los datos y pulsa Guardar perfil. En Documentos verás si ya estás habilitado.'
      : 'Guarda tus servicios, comunas y horarios en Perfil. En Documentos envía solo una muestra ficticia para que Administración la revise.'],
    ...(practice ? [[ArrowRightLeft, 'Prueba una reserva', 'Usa Probar como cliente en tu ficha guardada. Simula el pago y pulsa Cambiar a prestador para abrir la solicitud si aún está disponible.']] : []),
    [ClipboardCheck, 'Revisa la bandeja', 'El primero que acepte queda asignado. En Mi agenda verás el contacto y el plazo para pedir un reemplazo.'],
    [CalendarCheck, 'Termina la atención', 'Una vez que termine el bloque de una hora, marca el servicio como completado y revisa tus Ingresos.'],
  ] : shared && role === 'admin' ? [
    [LayoutDashboard, 'Consulta el cierre semanal', 'En Resumen revisa cobros, devoluciones y comisiones. Con el simulador puedes probar precios y costos sin cambiar la agenda.'],
    [CalendarCheck, 'Supervisa las solicitudes', 'En Operación filtra las reservas en reemplazo o sin cobertura. Consulta otros horarios posibles o abre el historial de una reserva.'],
    [CircleHelp, 'Ayuda a quien está probando', 'En Actividad busca el usuario o el código de sesión que aparece en la demo para consultar su recorrido.'],
    [ClipboardCheck, 'Revisa las muestras', 'En Revisión puedes habilitar al prestador de prueba o pedirle una corrección. Usa solo documentos ficticios.'],
    [KeyRound, 'Cambia tu contraseña', 'Abre el menú de tu cuenta y elige Mi contraseña. La recuperación por código está desactivada para las cuentas con Administración.'],
  ] : [
    [CalendarCheck, 'Elige cuándo y dónde', 'Selecciona un servicio a precio fijo, tu comuna y un horario de una hora. Puedes reservar con hasta 90 días de anticipación.'],
    [CreditCard, 'Confirma tu solicitud', 'Prueba el pago con débito o crédito. La solicitud llegará a la bandeja de los prestadores verificados.'],
    [ClipboardCheck, 'Recibe la confirmación', 'El primero que acepte quedará asignado. Abre la campana para leer el aviso y revisa Mis reservas para contactarlo o cancelar.'],
    [BadgeCheck, 'Evalúa y vuelve a reservar', 'Al terminar puedes dejar una calificación. Abre una reserva completada o cancelada para solicitar el mismo servicio en una nueva fecha.'],
  ]
  if (shared || PORTABLE) steps.splice(1, 0, role === 'provider'
    ? [BriefcaseBusiness, 'Publica en el mural', 'Ofrece un servicio fuera del catálogo y responde a las ofertas. La hora se reserva cuando el cliente paga.']
    : role === 'admin'
      ? [Clock3, 'Ajusta las reglas de prueba', 'En Configuración elige el mínimo del mural, los plazos, la comisión y el horario de liquidación.']
      : [BriefcaseBusiness, 'Busca en el mural', 'Para otros servicios elige un aviso, propone un precio y revisa Mis ofertas. Paga solo si la aceptan.'])
  return (
    <div className="help">
      {steps.map(([Icon, title, body]) => (
        <section key={String(title)}>
          <span>
            <Icon size={21} />
          </span>
          <div>
            <strong>{String(title)}</strong>
            <p>{String(body)}</p>
          </div>
        </section>
      ))}
      <p className="demo-note">
        {shared
          ? 'Piloto con agenda compartida. Usa datos ficticios. Los pagos y las liquidaciones son simulados.'
          : 'Usa el selector de la barra superior para probar cada perfil. Los cobros, correos, transferencias y verificaciones son simulados.'}
      </p>
    </div>
  )
}
