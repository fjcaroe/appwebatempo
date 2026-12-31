# Sengo · Continuidad del desarrollo

**31 de diciembre de 2026.** 019 está aplicada en QA y ya se observó una ejecución de pg_cron. Las mediciones en Chrome local y el trabajo en la pasarela están en el [registro](#registro-para-el-siguiente-chat). Consulta [AGENTS.md](../AGENTS.md) antes de editar.

## Qué retomar

**Siguiente paso · verificación de la entrega.** Confirma el SHA de la aplicación desplegada. Ejecuta en QA la [prueba de dos cuentas](ci.md#dos-cuentas-en-chrome) con `timing` después de publicar el aviso. Comprueba la simulación programada después de cancelar. Si el registro ya acredita esos pasos en la misma versión, avanza a la comprobación de Checkout Pro con credenciales de prueba autorizadas.

| Orden propuesto | Estado | Resultado para cerrar |
| --- | --- | --- |
| P01a · Cancelación por el cliente | Verificado en PGlite y PostgreSQL 18.7 | Un solo aviso de reembolso simulado, hora disponible y ninguna liquidación |
| P01b · Dos cuentas | [Verificado en QA desde Chrome](ci.md#dos-cuentas-en-chrome) | Dos acuerdos del mismo aviso, rechazo y reintento de pago simulado, reingreso, cancelación, devolución y liberación de cada hora |
| P02 · Catálogo | Verificado con dos conexiones PostgreSQL 18.7 | Una sola aceptación válida. Renuncia, exclusión y reemplazo sin alterar el importe |
| P03 · Avisos | [Simulación programada](ci.md#avisos-programados-en-qa) en QA cada minuto | Comprobar el resultado por titular. La entrega externa requiere un proveedor y una política de contacto |
| P04 · Confianza | [Contrato SQL](../supabase/tests/trust_flow.sql) con cuatro titulares y prueba de alta desde Chrome en QA | El formulario rechazó a un menor y el mural bloqueó la publicación sin aprobación. En SQL se probaron rechazo motivado, reenvío, contacto restringido y calificación única tras completar. Acordar verificación real y conservación |
| P05 · Pagos | [Preparación](ci.md#verificación-de-mercado-pago) y recuperación ante conflictos de creación en el catálogo | Pruebas con proveedor simulado. Falta validar una compra externa con dos cuentas de prueba, webhooks, devoluciones y liquidación |
| P06 · Capacidad | [Tiempo hasta elegir hora](ci.md#desde-el-mural-hasta-elegir-una-hora) en Chrome, cuatro conexiones SQL y restauración local | Comparar con escritorio en QA. Faltan dispositivo móvil, costos y recuperación gestionada |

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

**31-12-2026 · 019.** La [migración de QA](../supabase/migrations/20261231193405_sengo_qa_019_avisos_programados.sql) encola exclusivamente las copias nuevas para `@example.test`. Se verificaron 20 tablas privadas con RLS y sin lectura ni escritura directa de los roles de usuario. Ningún rol de API obtuvo acceso al proceso ni a su cola. En PostgreSQL 18.7 dos conexiones procesaron tres avisos en lotes de uno y dos. Una nueva pasada obtuvo cero y los anteriores a la migración no se incorporaron. En QA se comprobó el programa activo y su primera ejecución satisfactoria, sin invocar manualmente el proceso.

**P06 · Chrome local.** 40 mediciones tras cinco calentamientos con Chrome 159, Playwright Core 1.66.1, Node 24.19.0 y PGlite 0.6.4 hasta 019. En 1440 × 900 se seleccionó una hora en las 45 navegaciones. Las cifras son p50 / p95 en ms. Con 101 perfiles, 20 avisos y 200 reservas, la carga local de estado fue 61,3 / 100,7, incluida la lectura SQL de 56,3 / 92,6. El menú tardó 10,5 / 16,8 en aparecer en el DOM tras la respuesta y 31,7 / 63,7 en quedar disponible. Desde el clic en Mural hasta la primera hora pulsable transcurrieron 74,9 / 102,4, incluido el intervalo automático de 32,4 / 46,9 para pulsar Hacer una oferta. [Método y límites](ci.md#desde-el-mural-hasta-elegir-una-hora).

**P05 · Catálogo.** Las 36 pruebas de pagos con respuestas simuladas cubren vendedor de prueba distinto del comprador, tarjeta activa, apertura simultánea, conflictos, recuperación de una orden única, compatibilidad con comprobantes previos y conciliación con la reserva. El verificador sin variables salió con código 2, sin red. No se encontraron las referencias de prueba en el servicio de QA, Secret Manager ni GitHub. Se mantuvo desactivado Checkout Pro. No se efectuó una compra con el proveedor.

**31-12-2026 · P01b completo en Chrome, hora de Santiago.** Sobre `atempo-qa-qa-cc2e0edf`, un cliente y un prestador se dieron de alta en contextos aislados. El formulario rechazó la edad de 16 años y el prestador adulto sin verificar no pudo publicar. Como preparación, se habilitó temporalmente por SQL la ficha ficticia recién creada. Las cuentas no recibieron permisos administrativos. Las acciones de ambos titulares se realizaron desde la interfaz mediante [el ejecutor de QA](../scripts/qa-board-ui.mjs).

1. El prestador publicó un aviso. Para las 10:00 y después las 11:00 del mismo día, el cliente ofreció $15.000 y solo pudo pagar después de la aceptación. En ambos casos rechazó el pago pendiente y comprobó que no se había creado una reserva. Reintentó y aprobó con débito simulado.
2. Ambos salieron y volvieron a ingresar tras cada aprobación. Sus agendas coincidieron en referencia, fecha, hora e importe. El contacto estaba disponible y la hora dejó de ofrecerse. Tras cancelar desde Mis reservas, ambas vistas mostraron la cancelación, se ocultó el contacto y volvió a ofrecerse la hora. La campana de cada titular mostró una confirmación y una cancelación por referencia. Solo el cliente recibió el aviso de devolución.
3. El prestador cerró el aviso. Se revirtió la habilitación temporal y ambos salieron desde la interfaz. La comprobación final en QA registró dos reservas canceladas de $15.000, comisión calculada de $1.800 por reserva, dos reembolsos simulados, cero liquidaciones, cero avisos abiertos y cero sesiones activas para las cuentas del ensayo. Permanecen los registros ficticios. No hubo mensajes externos ni dinero real.

**31-12-2026 · Publicación de 018.** [Actions 53023871466](https://github.com/fjcaroe/appwebatempo/actions/runs/53023871466) publicó [dcd96a8](https://github.com/fjcaroe/appwebatempo/commit/dcd96a8e62d4619972a847f4bc05ac0386fcd078) en `atempo-qa-qa-cc2e0edf`. Cloud Run confirmó el 100 % del tráfico. SonarQube aprobó con 84,9 % de cobertura, cero bloqueantes y cero vulnerabilidades. La verificación local pasó 248 pruebas, las 18 migraciones y 20 contratos SQL. npm no informó vulnerabilidades. En el dominio canónico se verificaron CSP y HSTS, rechazo sin sesión de estado y actividad (401) y rechazo de otro origen (403). Se mantuvo la función de acceso de 017.

**31-12-2026 · Mural 018.** La [migración](../supabase/migrations/20261231191444_sengo_qa_018_horarios_mural.sql) agrupa el calendario del cliente y la ocupación de los prestadores. El listado mantiene las 60 horas y la prioridad de la oferta vigente. La función puntual de pago y reemplazo sigue intacta. Una copia temporal de la función en QA produjo el mismo JSON que 017 para los 18 perfiles existentes. El nuevo [contrato SQL](../supabase/tests/board_hours.sql) cubre comuna, edad, disponibilidad compartida, bloqueos, anticipación, oferta lejana y liberación.

| Lectura de agenda del cliente | p50 antes | p50 después | p95 antes | p95 después |
| --- | ---: | ---: | ---: | ---: |
| PostgreSQL 18.7 aislado | 266,11 ms | 32,72 ms | 360,03 ms | 40,52 ms |
| PGlite en memoria | 392,30 ms | 39,50 ms | 579,09 ms | 52,50 ms |

En cada motor se midieron 40 lecturas secuenciales por versión con los mismos datos, 20 avisos, 200 reservas y 101 perfiles. El ensayo nativo comparó el JSON de todos los titulares a las 08:00 de Santiago. En PGlite el p95 de prestador pasó de 5,22 a 4,94 ms y el de administración de 11,97 a 13,15 ms. La variación de una corrida no acredita un cambio sostenido. [Reproducción](ci.md#mural-y-avisos). Son mediciones locales, sin latencia de Internet.

**P06 · Cuatro clientes en PostgreSQL 18.7 local.** Con `--concurrent` y cuatro conexiones persistentes, diez lecturas por cliente después de calentar, el p50 pasó de 337,723 a 54,573 ms y el p95 de 380,335 a 89,951 ms. Hubo cero errores en ambas versiones. El lote pasó de 3,456 a 0,606 s, de 11,57 a 66,05 lecturas por segundo. El control secuencial de esa segunda corrida dio p50 de 211,737 a 33,005 ms y p95 de 253,548 a 51,602 ms. Los tiempos varían entre corridas. La salida del mural coincidió para los 101 perfiles. Se mide `atempo_state` en SQL con Auth y cron simulados. Los tiempos excluyen la transferencia al navegador. Estos datos no permiten estimar cuántos usuarios soporta QA.

**31-12-2026 · Entrega en QA.** [Actions 53017934809](https://github.com/fjcaroe/appwebatempo/actions/runs/53017934809) publicó `967ffaa` en `atempo-qa-qa-48c005d0` con el 100 % del tráfico. Se corrigió S4036 del detector de Git tras el primer intento de CI. SonarQube informó cobertura de 87,2 %, cero errores, bloqueantes y vulnerabilidades. Se comprobó la función `atempo-access` v2 con verificación de plataforma y credencial interna. Rechazó la petición sin credencial con 403. Se verificaron CSP, HSTS, origen no permitido (403), estado y actividad sin sesión (401). Cloud Logging registró la cuota de dirección única en modalidad `direct-run`. No se realizó una prueba de saturación.

**31-12-2026 · P01b previo, prueba mixta de 017.** Dos titulares sintéticos distintos en contextos aislados de Chrome. La pasarela rechazó cambiar de titular y pedir Administración. Tras recuperar la cuenta cliente, la sesión anterior perdió acceso y el prestador conservó la suya. Se habilitó temporalmente solo la ficha ficticia del ensayo mediante una actualización acotada en QA. La primera oferta se envió desde el Mural. El contador de ofertas cambió el texto del botón y el automatizador no pudo localizarlo por coincidencia exacta. La aceptación, el pago simulado y el segundo acuerdo se probaron por la API del piloto. Para automatizar la pantalla, busca el botón de navegación por el comienzo del nombre «Mural».

Se rechazaron tanto el pago anticipado como el solicitado por el prestador. Las dos reservas de $15.000 y comisión de $1.800 conservaron sus referencias al reintentar el pago. Tras salir y volver a ingresar ambas pantallas mostraron «Confirmada». Se cancelaron ambas desde Mis reservas. En las dos vistas se comprobó «Cancelada», sin contacto, horarios libres y reembolso simulado único por reserva. La base confirmó dos reservas canceladas sin liquidación y dos avisos de devolución. Al cierre se retiró la habilitación del prestador, se cerró el aviso y quedaron cero sesiones de ensayo. Los perfiles y los movimientos ficticios se conservaron para trazabilidad.

**31-12-2026 · Seguridad y módulos.** La 017 se ensayó con reversión y se aplicó en QA como `20261231182748` sobre 016. La llamada interna de sesión queda revocada a los roles de API. En local pasaron 236 pruebas de Node, 17 migraciones y 19 contratos SQL. El análisis de Git y npm no identificó alertas. P01a y P02 también pasaron en PostgreSQL 18.7 con dos conexiones, Auth y cron simulados.

**P03 y P06 en local.** `node --test server/noticeDelivery.test.mjs` verifica el destinatario original y el reintento sin duplicar tras perder el acuse. No se envían correos. En PGlite, con 200 reservas y el mismo cliente, el p95 de 20 pares de lecturas fue de 596 ms con 20 publicaciones y 54 ms al ocultarlas transitoriamente. Tras la reversión las 20 seguían activas. La restauración del volcado gzip en otra instancia de memoria tardó 448 ms hasta abrir y conservó las vistas y permisos. La diferencia incluye el JSON y el cálculo del mural. No extrapolar estos tiempos a QA o producción.

**31-12-2026 · Referencia técnica previa.** [Actions 52827708189](https://github.com/fjcaroe/appwebatempo/actions/runs/52827708189) sobre `df465ef` completó 213 pruebas, 16 migraciones y 16 contratos SQL locales, SonarQube y publicación de QA. La revisión `atempo-qa-qa-3aa877e4` recibió el tráfico en esa ejecución. Consulta [el historial de develop](https://github.com/fjcaroe/appwebatempo/actions?query=branch%3Adevelop) y el SHA actual para saber qué versión está activa. No se acreditó P01b con ese flujo.

Al terminar cada cambio actualiza el primer paso y la fila afectada. Añade una entrada breve con los siguientes campos. Cuando el historial crezca conserva los últimos hitos y usa Git para consultar los anteriores.

- **Fecha y tarea** con el resultado observable por rol.
- **Evidencia** con archivos, comandos, resultados y enlace de ejecución si ya existe.
- **Entorno** con la distinción entre local, QA desplegado y QA validado con cuentas.
- **Pendiente** con el primer paso reproducible y cualquier decisión que lo condicione.

Una ejecución verde de [CI](ci.md) valida el alcance de sus pruebas. La aceptación del negocio y la habilitación de producción se registran por separado.
