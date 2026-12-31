# Sengo · Continuidad del desarrollo

**Punto de partida del 31 de diciembre de 2026.** El piloto ya permite ensayar reservas. El próximo objetivo propuesto es verificar que cliente y prestador ven la misma reserva y que una cancelación libera la hora sin generar un pago al prestador. Lee [AGENTS.md](../AGENTS.md) antes de editar. Si cambia la prioridad, actualiza esta página.

## Qué retomar

**Primer paso ejecutable · P01a.** Revisa [el contrato del mural](../supabase/tests/board.sql). Ya prueba reintento de pago y cancelación del prestador con reemplazo. Busca si se añadió después la cancelación **del cliente** sobre una reserva del mural pagada en el simulador. Si sigue faltando, escribe la regresión aislada descrita abajo. Se puede empezar en local sin cuentas ni credenciales de QA.

| Orden propuesto | Estado al inicio | Resultado para cerrar |
| --- | --- | --- |
| P01a · Cancelación por el cliente | Por cubrir en SQL | Un único reembolso simulado, hora disponible y ninguna liquidación por esa reserva |
| P01b · Dos cuentas | Pendiente de comprobación integrada | Evidencia de reserva, recarga, cancelación y permisos en dos sesiones de QA |
| P02 · Catálogo | Flujo existente, concurrencia por verificar | Dos prestadores elegibles intentan aceptar a la vez. Solo uno queda asignado. Al desistir, pasa a reemplazo y queda excluido |
| P03 · Avisos | Campana y preparación de correo disponibles | Registrar por evento y destinatario el intento, resultado y reintento sin duplicar. Validar con transporte simulado |
| P04 · Confianza | Identidad y documentos de muestra | Validar mayoría de edad, rechazo motivado, reenvío, contacto restringido y calificación solo del servicio realizado. Acordar verificación real y conservación |
| P05 · Pagos | Simulador y opción de Checkout Pro de prueba | Ensayar en sandbox el catálogo, conciliación, duplicados, rechazo y aprobación sin cupo. Resolver devoluciones y liquidación antes de dinero real |
| P06 · Capacidad | Proyecciones disponibles | Medir carga, costes y restauración en un entorno aislado. Definir con evidencia cuándo cambiar infraestructura |

Si una tarea depende de una cuenta, despliegue o decisión pendiente, deja constancia de ese límite y avanza en el siguiente caso independiente. Revisa los cambios posteriores antes de dar por vigente la tabla.

## P01a · Prueba de cancelación en local

1. Lee [las reglas de plazo](../supabase/tests/rules.sql), [el corte semanal](../supabase/tests/weekly.sql) y las últimas definiciones en [migraciones](../supabase/migrations/). Ejecuta `npm run test:sql` para conocer el punto de partida.
2. Añade un caso en `supabase/tests/board_cancellation.sql` o amplía el contrato existente con datos independientes. Usa una transacción con reversión, un aviso abierto, un bloque futuro con margen para cancelar, un cliente y el prestador autor. Reserva otra hora si reutilizas el ejemplo de reemplazo. No cierres el aviso antes de comprobar la disponibilidad.
3. Ofrece, acepta y paga con `boardOffer`, `boardDecide` y `boardBook`. Conserva los identificadores devueltos. Repetir el pago debe devolver la misma reserva. Verifica que un tercero no puede cancelarla.
4. Cancela como cliente dentro del plazo y vuelve a consultar ambas vistas. Comprueba el estado `cancelled`, la hora nuevamente ofrecida y los permisos de contacto. La [devolución simulada](../supabase/migrations/005_availability.sql) se comunica en un único aviso al cliente para esa reserva. El campo `paid` indica liquidación al prestador y debe seguir en `false`, sin filas en `payout_entries` para esa reserva. Un segundo intento puede rechazarse o devolver el mismo resultado sin duplicar efectos, avisos ni auditoría de éxito.
5. Si falla, identifica la causa antes de cambiar el producto. Conserva la prueba, corrige la capa responsable y evita editar migraciones aplicadas. Ejecuta `npm run test:sql`, `npm run check` y `npm audit --audit-level=high`. Anota lo que cubre la prueba. P01b requiere evidencia aparte.

## P01b · Ensayo en el piloto compartido

Usa [QA con cuenta](https://sengo-qa.stepsapp.cl/) y datos ficticios en dos perfiles de navegador aislados. Dos pestañas normales pueden compartir la sesión. El cambio de rol de una misma cuenta ayuda a recorrer pantallas, pero no demuestra aislamiento entre titulares. Usa cuentas de prueba habilitadas y coordina cualquier modificación del entorno compartido.

| Paso | Cliente | Prestador y comprobación conjunta |
| --- | --- | --- |
| Preparar | Buscar un aviso con horas libres y un mínimo conocido | Autor con ficha aprobada, cobertura y horario futuro. Usar un aviso de prueba propio o un ejemplo disponible |
| Negociar | Enviar una oferta válida. Comprobar que aún no puede pagar | Solo el autor puede decidir sobre el aviso. Otros usuarios no ven la oferta privada |
| Confirmar | Tras la aceptación, simular el pago y volver a abrir Mis reservas | En Mi agenda figura una sola reserva, misma referencia, importe y hora ocupada |
| Persistir | Recargar y volver a iniciar sesión | Verificar el mismo estado. Consultar los avisos y el historial autorizado sin revelar contactos a terceros |
| Cancelar | Repetir en otro bloque y cancelar antes del límite indicado | Ambas vistas reflejan la cancelación, el horario vuelve a estar disponible y el servicio cancelado no genera liquidación |

Como ejemplo aritmético, una oferta de $15.000 con una comisión de 12 % deja $1.800 de comisión y $13.200 para el prestador si completa el servicio. Usa los parámetros reales del ensayo. Los pagos son simulados. Registra fecha de Santiago, versión, roles, pasos y resultado anonimizado. Evita copiar claves, identificadores personales o evidencias de terceros al repositorio.

## Qué sistema estás probando

| Entorno | Entrada y persistencia | Qué demuestra |
| --- | --- | --- |
| Piloto con cuenta | [pilot.tsx](../src/app/pilot.tsx), [Cloud Run](../deploy/server.mjs), [acceso](../supabase/functions/atempo-access/index.ts), Supabase Auth y PostgreSQL | Agenda compartida, sesiones, RPC y permisos efectivos |
| [Demo web](https://sengo-qa.stepsapp.cl/demo) | [main.tsx](../src/app/main.tsx) y almacenamiento del navegador | Recorrido de ejemplo y posible telemetría anónima. Su agenda es independiente |
| Desarrollo | `npm run demo`, [servidor local](../server/index.mjs), SQLite | Catálogo básico y API local. El archivo `dist/Atempo.html` usa datos del navegador. Ambos funcionan sin enviar telemetría de QA |
| Automatización | [PGlite](../scripts/test-sql.mjs), [componentes](../tests/ui.test.mjs) y dobles de red | Contratos reproducibles. Quedan fuera la concurrencia real, Auth gestionado, cron real y proveedores externos |

## Decisiones que condicionan el diseño

- **Catálogo y mural.** En catálogo se elige servicio, comuna y hora con tarifa fija. El primer prestador elegible acepta. En el mural la oferta se dirige al autor. Verifica disponibilidad al pagar. Evalúa la sustitución tras un desistimiento por separado de esa aceptación inicial.
- **Acceso.** La selección de perfil en QA no otorga privilegios. El simulador privado de Administración requiere cuenta y perfil autorizados en PostgreSQL. Comprueba [la matriz SQL](../supabase/tests/forecast_access.sql), [el cambio de rol](../supabase/tests/forecast_qa_roles.sql) y [la prueba de interfaz](../tests/forecast-access.test.mjs). Un administrador común tampoco recibe esos supuestos.
- **Pagos y avisos.** Checkout Pro de prueba es opcional para el catálogo. El mural usa el emulador. Un correo preparado o descargado no demuestra envío. Mantén separados interacción, operación confirmada y entrega externa.
- **Seguridad.** Conserva límites, protecciones ante abuso y pausas por 429 o 503. Comprueba autorización también al reanudar una sesión. Las acciones confirmadas se auditan con la operación. La actividad anónima orienta sobre el uso sin identificar personas.
- **Crecimiento.** Distingue usuarios activos, clientes que pagan y reservas por mes. El escenario de 100.000 usuarios es una hipótesis. Mantén PostgreSQL como fuente transaccional. Mide p95, errores, conexiones, saturación y coste por reserva antes de ampliar recursos. Evalúa paginación e índices, después Redis para lecturas públicas repetidas o Cloud SQL si se justifica la migración. Consulta [arquitectura](arquitectura.md).
- **Decisiones de producto abiertas.** Acordar plazos sin asignación, reemplazo, cobro y devolución, canales de contacto y notificación, custodia de documentos y condiciones de salida a producción. Para el piloto se puede evaluar una comuna con cinco prestadores y diez solicitudes en treinta días. Es una propuesta de medición.

## Registro para el siguiente chat

**31-12-2026 · Referencia técnica previa.** [Actions 52827708189](https://github.com/fjcaroe/appwebatempo/actions/runs/52827708189) sobre `df465ef` completó 213 pruebas, 16 migraciones y 16 contratos SQL locales, SonarQube y publicación de QA. La revisión `atempo-qa-qa-3aa877e4` recibió el tráfico en esa ejecución. Consulta [el historial de develop](https://github.com/fjcaroe/appwebatempo/actions?query=branch%3Adevelop) y el SHA actual para saber qué versión está activa. No se acreditó P01b con ese flujo.

Al terminar cada cambio actualiza el primer paso y la fila afectada. Añade una entrada breve con los siguientes campos. Cuando el historial crezca conserva los últimos hitos y usa Git para consultar los anteriores.

- **Fecha y tarea** con el resultado observable por rol.
- **Evidencia** con archivos, comandos, resultados y enlace de ejecución si ya existe.
- **Entorno** con la distinción entre local, QA desplegado y QA validado con cuentas.
- **Pendiente** con el primer paso reproducible y cualquier decisión que lo condicione.

Una ejecución verde de [CI](ci.md) valida el alcance de sus pruebas. La aceptación del negocio y la habilitación de producción se registran por separado.
