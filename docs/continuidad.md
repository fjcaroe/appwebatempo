# Sengo · Continuidad del desarrollo

**31 de diciembre de 2026.** Migración 017 aplicada en QA. P01a, P02, P03, P04 y conciliación local de P05 probados con datos ficticios. Para confirmar la entrega completa verifica la revisión de Cloud Run, la función y P01b. Lee [AGENTS.md](../AGENTS.md) antes de editar.

## Qué retomar

**Siguiente paso integrado · P01b.** Comprueba el SHA en QA, la [configuración de la función](../SECURITY.md#configuración-de-acceso-en-qa) y el ensayo de abajo con dos titulares independientes. Si el entorno está ocupado, avanza en P06 con mediciones en una base efímera. No enviar correos externos ni generar cobros reales.

| Orden propuesto | Estado | Resultado para cerrar |
| --- | --- | --- |
| P01a · Cancelación por el cliente | Verificado en PGlite y PostgreSQL 18.7 | Un solo aviso de reembolso simulado, hora disponible y ninguna liquidación |
| P01b · Dos cuentas | Pendiente de comprobación integrada | Evidencia de reserva, recarga, cancelación y permisos en dos sesiones de QA |
| P02 · Catálogo | Verificado con dos conexiones PostgreSQL 18.7 | Una sola aceptación válida. Renuncia, exclusión y reemplazo sin alterar el importe |
| P03 · Avisos | [Simulación local](../server/noticeDelivery.mjs) probada | Registrar intentos, respuesta perdida y reintento sin duplicar. Falta programar ejecución y acordar transporte externo |
| P04 · Confianza | [Contrato SQL](../supabase/tests/trust_flow.sql) con cuatro titulares | Se probaron mayoría de edad, rechazo motivado, reenvío, contacto restringido y calificación única tras completar. Acordar verificación real y conservación |
| P05 · Pagos | [Conciliación de prueba](../tests/checkout.test.mjs) contra PostgreSQL en memoria | Se cubrieron duplicados, rechazo, respuesta perdida y aprobación sin cupo. Falta sandbox externo, webhook, devoluciones y liquidación |
| P06 · Capacidad | Proyecciones disponibles | Medir carga, costes y restauración en un entorno aislado. Definir con evidencia cuándo cambiar infraestructura |

Si una tarea depende de una cuenta, despliegue o decisión pendiente, deja constancia de ese límite y avanza en el siguiente caso independiente. Revisa los cambios posteriores antes de dar por vigente la tabla.

## Reproducir P01a y P02 en local

1. Ejecuta `npm run test:sql`. El [contrato de cancelación](../supabase/tests/board_cancellation.sql) usa tres titulares ficticios. Prueba oferta, decisión, pago, reintento y denegación al tercero. Ambas vistas conservan el estado `cancelled`, se ocultan los teléfonos y se vuelve a ofrecer la misma hora. El aviso de devolución simulada es único, incluso después de reintentar. El corte posterior mantiene `paid=false` sin comprobante.
2. Ejecuta [la prueba de concurrencia](../scripts/test-concurrency.sh) según [la guía local](ci.md#verificación-reproducible). Una conexión espera el bloqueo de la otra sobre la misma reserva del catálogo. Solo la aceptación confirmada genera aviso y auditoría. Tras renunciar, el primer prestador queda excluido y el segundo puede tomar el reemplazo.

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
| Automatización | [PGlite](../scripts/test-sql.mjs), [PostgreSQL efímero](../scripts/test-concurrency.sh), [componentes](../tests/ui.test.mjs) y dobles de red | Solo el clúster efímero prueba concurrencia con dos conexiones. Auth gestionado, cron real y proveedores externos requieren validación aparte |

## Decisiones que condicionan el diseño

- **Catálogo y mural.** En catálogo se elige servicio, comuna y hora con tarifa fija. El primer prestador elegible acepta. En el mural la oferta se dirige al autor. Verifica disponibilidad al pagar. Evalúa la sustitución tras un desistimiento por separado de esa aceptación inicial.
- **Acceso.** La selección de perfil en QA no otorga privilegios. El simulador privado de Administración requiere cuenta y perfil autorizados en PostgreSQL. Comprueba [la matriz SQL](../supabase/tests/forecast_access.sql), [el cambio de rol](../supabase/tests/forecast_qa_roles.sql) y [la prueba de interfaz](../tests/forecast-access.test.mjs). Un administrador común tampoco recibe esos supuestos.
- **Pagos y avisos.** Checkout Pro de prueba es opcional para el catálogo. El mural usa el emulador. Un correo preparado o descargado no demuestra envío. Mantén separados interacción, operación confirmada y entrega externa.
- **Seguridad.** Conserva límites, protecciones ante abuso y pausas por 429 o 503. Comprueba autorización también al reanudar una sesión. Las acciones confirmadas se auditan con la operación. La actividad anónima orienta sobre el uso sin identificar personas.
- **Crecimiento.** Distingue usuarios activos, clientes que pagan y reservas por mes. El escenario de 100.000 usuarios es una hipótesis. Mantén PostgreSQL como fuente transaccional. Mide p95, errores, conexiones, saturación y coste por reserva antes de ampliar recursos. Evalúa paginación e índices, después Redis para lecturas públicas repetidas o Cloud SQL si se justifica la migración. Consulta [arquitectura](arquitectura.md).
- **Decisiones de producto abiertas.** Acordar plazos sin asignación, reemplazo, cobro y devolución, canales de contacto y notificación, custodia de documentos y condiciones de salida a producción. Para el piloto se puede evaluar una comuna con cinco prestadores y diez solicitudes en treinta días. Es una propuesta de medición.

## Registro para el siguiente chat

**31-12-2026 · Seguridad y módulos.** La 017 se ensayó con reversión y se aplicó en QA como `20261231182748` sobre 016. La llamada interna de sesión queda revocada a los roles de API. En local pasaron 236 pruebas de Node, 17 migraciones y 19 contratos SQL. El análisis de Git y npm no identificó alertas. P01a y P02 también pasaron en PostgreSQL 18.7 con dos conexiones, Auth y cron simulados.

**Preparación de QA.** Se configuró Secret Manager y una revisión sin tráfico. Al entregar el contenedor, publicar [la función](../SECURITY.md#configuración-de-acceso-en-qa) con su verificador y comprobar altas, sesiones, denegaciones y P01b. Las pruebas P03 se ejecutan explícitamente con `node --test server/noticeDelivery.test.mjs` y conservan el destinatario del aviso original. El transporte de prueba reconoce la misma referencia tras perder el acuse. No se envían correos.

**31-12-2026 · Referencia técnica previa.** [Actions 52827708189](https://github.com/fjcaroe/appwebatempo/actions/runs/52827708189) sobre `df465ef` completó 213 pruebas, 16 migraciones y 16 contratos SQL locales, SonarQube y publicación de QA. La revisión `atempo-qa-qa-3aa877e4` recibió el tráfico en esa ejecución. Consulta [el historial de develop](https://github.com/fjcaroe/appwebatempo/actions?query=branch%3Adevelop) y el SHA actual para saber qué versión está activa. No se acreditó P01b con ese flujo.

Al terminar cada cambio actualiza el primer paso y la fila afectada. Añade una entrada breve con los siguientes campos. Cuando el historial crezca conserva los últimos hitos y usa Git para consultar los anteriores.

- **Fecha y tarea** con el resultado observable por rol.
- **Evidencia** con archivos, comandos, resultados y enlace de ejecución si ya existe.
- **Entorno** con la distinción entre local, QA desplegado y QA validado con cuentas.
- **Pendiente** con el primer paso reproducible y cualquier decisión que lo condicione.

Una ejecución verde de [CI](ci.md) valida el alcance de sus pruebas. La aceptación del negocio y la habilitación de producción se registran por separado.
