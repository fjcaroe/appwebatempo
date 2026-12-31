# Sengo · piloto web

Para retomar el desarrollo, lee [AGENTS.md](AGENTS.md) y [el estado del trabajo](docs/continuidad.md). Los [perfiles de trabajo](.codex/agents/) incluyen procedimientos para producto, interfaz, datos, API, pruebas y entrega. Antes de modificar accesos, datos o publicación consulta los [18 controles de seguridad](SECURITY.md#controles-para-cada-cambio).

Agenda web para solicitar un servicio de precio fijo y asignarlo al primer prestador verificado que acepte. Incluye vistas de cliente, prestador y administración para presentar el flujo completo en una reunión.

**[Piloto con cuenta](https://sengo-qa.stepsapp.cl/)** · **[Demo sin cuenta](https://sengo-qa.stepsapp.cl/demo)**

El piloto comparte una agenda persistente en PostgreSQL. Las reservas, los avisos y los cambios de estado se guardan de verdad. Usa información ficticia. Evita documentos de identidad, datos bancarios y teléfonos de terceros. El pago, el reembolso y la transferencia son simulaciones.

## Probar el piloto con un alias

1. Abre [Crear cuenta](https://sengo-qa.stepsapp.cl/#registro) y elige un usuario único de 4 a 24 caracteres y una clave exclusiva de al menos 12 caracteres.
2. Guarda el código de recuperación en un gestor de contraseñas. Confirma los últimos seis caracteres y pulsa **Crear cuenta**. No compartas el código con el equipo.
3. Completa un perfil con datos ficticios. Elige **Cliente** para reservar o **Prestador** para preparar tu ficha de servicios desde **Perfil**. En **Documentos** pulsa **Usar muestra ficticia**, confirma el contenido y envía la solicitud de revisión. Para representar ambos roles, crea dos cuentas distintas.
4. Para volver usa tu nombre de usuario y clave. [Recupera el acceso](https://sengo-qa.stepsapp.cl/#recuperar) con el código completo, una nueva contraseña y un nuevo respaldo. El código anterior deja de servir. Si pierdes ambos factores no hay recuperación automática.
5. Las cuentas de prueba creadas a mano con correo antes de esta versión pueden seguir iniciando sesión por correo. La recuperación por código aplica a los nuevos alias. El respaldo no acredita la identidad civil ni la propiedad de un buzón o teléfono.

## Cómo abrir la demo en local

Con Node.js 24 y npm, ejecuta estos comandos desde la raíz del proyecto.

```sh
npm ci
npm test
npm start
```

Abre [Sengo en este equipo](http://127.0.0.1:4173/). El servidor escucha únicamente en la interfaz local. Para reconstruir e iniciar en un solo paso, usa `npm run demo`. Puedes cambiar el puerto con la variable `PORT`.

| Versión | Cómo usarla | Dónde guarda los cambios |
| --- | --- | --- |
| Web con API | Inicia el servidor y abre la dirección local. Puedes usar dos pestañas con perfiles distintos. | SQLite en `data/atempo.sqlite`. Cada pestaña recuerda su perfil y consulta los cambios cada cinco segundos. |
| Portátil | Abre con doble clic `dist/Atempo.html` después de compilar. Puedes llevar solo ese archivo a la reunión. | Una pestaña, con almacenamiento local del navegador cuando está disponible. Si se bloquea, los cambios duran hasta recargar o cerrar. |

Las versiones son independientes. El archivo portátil se genera con datos sintéticos y nunca incorpora la base local. La fecha de la muestra se actualiza al abrir una copia nueva o restaurar la demo.

## Piloto con cuenta en Cloud Run

1. Ejecuta las [migraciones](supabase/migrations) por nombre de archivo como propietario. En una base existente aplica únicamente las pendientes. La [017](supabase/migrations/20261231182748_sengo_qa_017_acceso_y_formularios.sql) requiere una sesión válida de Auth y limita el acceso a la agenda a siete días desde el ingreso. Ejecuta `npm run test:sql` para los contratos históricos descritos más abajo. Las pruebas que simulan solo `request.jwt.claim.sub` dependen del entorno local desde 017. La [018](supabase/migrations/20261231191444_sengo_qa_018_horarios_mural.sql) agrupa horarios y ocupación al leer el mural. El pago y el reemplazo vuelven a consultar la disponibilidad puntual. Consulta las [mediciones y el ensayo con Chrome](docs/ci.md#mural-y-avisos). Aplica la [019](supabase/migrations/20261231193405_sengo_qa_019_avisos_programados.sql) en QA para simular cada minuto las copias de avisos nuevos destinadas a `@example.test`. Consulta [la verificación del programa](docs/ci.md#avisos-programados-en-qa).
2. Configura `ATEMPO_ORIGIN=https://sengo-qa.stepsapp.cl`, `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY`. Cloud Run usa la clave publicable de Supabase. Una configuración parcial impide el arranque. Si se omite toda la configuración del piloto se sirve solo la demo.
3. Para registro y recuperación prepara `ATEMPO_ACCESS_KEY` y `ATEMPO_SIGNUP=open` en Cloud Run. Configura [atempo-access](supabase/functions/atempo-access/index.ts) con el verificador SHA-256 de la clave. Sigue el [orden de configuración y entrega](SECURITY.md#configuración-de-acceso-en-qa) antes de publicar. La clave de servicio de Supabase se usa exclusivamente dentro de la función.
4. Inicia sesión en el dominio del piloto. Completa el perfil de cliente o prestador. Para comparar las dos cuentas usa dos perfiles de navegador distintos. Las pestañas normales comparten sesión. Los cambios se consultan al volver a la ventana y cada 15 segundos mientras está visible.
5. Para habilitar la primera cuenta de administración, confirma personalmente quién la controla. Crea un cliente exclusivo sin reservas y copia su UUID desde Authentication. Ejecuta la siguiente consulta en SQL Editor después de sustituir el marcador. Verifica que haya devuelto exactamente una fila y vuelve a entrar.

```sql
update atempo_private.profiles as p
set role='admin', verified=true
where p.id='<UUID verificado>'::uuid and p.role='client'
  and not exists (select 1 from atempo_private.bookings where "clientId"=p.id)
returning id, role;
```

El prestador puede completar título, presentación, experiencia, servicios, comunas, días, horas y foto opcional. La agenda exige fichas aprobadas, servicio y comuna activos, hora dentro de la jornada y ausencia de otra reserva aceptada o completada en ese bloque. La ficha aparece para el cliente que tenga reservas aceptadas o completadas con ese prestador.

Desde el avatar de **Administración** elige **Mi contraseña** para definir una clave privada de 14 caracteres o más y hasta 72 bytes. El código público de recuperación queda deshabilitado para ese rol.

### Selector de perfiles en QA

Las cuentas de prueba habilitadas pueden usar la barra superior o **Mi cuenta → Cambiar perfil** para alternar entre Cliente, Prestador y Administración según sus permisos. Cada pestaña recuerda su elección al recargar. Al iniciar una sesión nueva se abre el perfil original de prestador. La aprobación, las reservas, los avisos y los documentos corresponden a cada perfil. Para cambiar la clave del titular usa **Administración → Mi cuenta → Mi contraseña**. Al tener acceso administrativo se desactiva la recuperación pública por código para toda la cuenta.

#### Probar una reserva desde ambos perfiles

1. Con un prestador de QA aprobado, entra a **Perfil**. Si aún no tiene ficha, pulsa **Usar ficha de ejemplo**. Revisa los servicios, las comunas y los horarios. Al pulsar **Guardar perfil** la disponibilidad se publica en la agenda compartida.
2. Desde la ficha guardada o la bandeja, elige **Probar como cliente**. Se cruzan los horarios de la ficha con los del servidor y se descartan las horas ocupadas. El filtro es temporal y puedes quitarlo con **Ver toda la oferta**. Cambiar de perfil por el menú superior abre la oferta normal.
3. Elige una hora, simula el pago y pulsa **Cambiar a prestador**. Si la solicitud sigue disponible, se abre directamente para que puedas aceptarla. Cualquier prestador habilitado que reúna las condiciones puede tomarla primero.
4. En el detalle de una reserva futura confirmada, ambos participantes pueden elegir **Agregar al calendario** para descargar un archivo iCalendar con la hora de Santiago. El evento es una copia. Si cambia o se cancela la reserva, actualiza tu calendario manualmente.
5. En **Administración → Resumen** elige la semana y pulsa **Descargar cierre semanal (CSV)**. El archivo resume cada día de Santiago y el total del período en pesos chilenos, sin identificadores personales. Los reembolsos se agrupan por día del cobro original y los pagos a prestadores por día de finalización del servicio. El piloto guarda el estado actual de esas operaciones, sin una fecha independiente de devolución o transferencia.

En una instalación de QA, aplica [006](supabase/migrations/006_qa_profiles.sql) tras 005 y ejecuta [la prueba de permisos](supabase/tests/qa_profiles.sql), que revierte sus datos. La migración deja el selector apagado para todas las cuentas. Para activarlo, verifica el UUID de la cuenta de prestador en Authentication y reemplaza los marcadores de UUID y de alias en [el script de habilitación](supabase/enable_qa_profiles.sql). Ejecútalo como propietario solo en QA. El script comprueba el alias y crea dos perfiles sin credenciales adicionales. Conserva la ficha y la verificación del prestador.

Para revocar la selección conserva los perfiles y su historial. Ejecuta `update atempo_private.profiles set qa_switch=false where id='<UUID verificado>'::uuid and qa_switch returning id;`. Comprueba que se actualizó solo el titular. La siguiente operación con rol seleccionado se rechaza. La protección de recuperación permanece mientras exista el perfil administrativo asociado.

### Consultar la actividad en QA

Aplica [007](supabase/migrations/007_activity.sql) después de 006 y antes de desplegar esta versión. Ejecuta [la prueba de actividad](supabase/tests/activity.sql) como propietario en QA. Crea perfiles ficticios y revierte la transacción al terminar. No se importan eventos anteriores.

1. En el piloto selecciona **Administración → Actividad**. Elige las últimas 24 horas o los últimos 7, 30 o 90 días. La hora se muestra en Santiago. Pulsa **Actualizar** para incorporar eventos nuevos.
2. Para una consulta sobre **Demo sin cuenta**, pide el código de sesión de 12 caracteres que aparece sobre la agenda. Escríbelo en **Buscar** o pulsa el código de un evento. Se renueva tras 30 minutos sin actividad al registrar la siguiente interacción. Varias visitas pueden pertenecer a una misma persona.
3. Para el piloto selecciona **Con cuenta**. Busca el alias o la referencia de reserva. Al pulsar una sesión se muestran también las demás pantallas e interacciones del período, aunque hubieras filtrado por acciones. Los totales cubren toda la selección. **Ver más eventos** carga otras 50 filas como máximo.
4. Las pantallas, interacciones y operaciones simuladas dependen de la conexión del navegador. En el piloto, una acción **Confirmada** se guarda en la misma transacción que la operación. El panel distingue consultar una solicitud de aceptarla y abrir el pago de solicitar la reserva.

La agenda de la demo web continúa en el navegador. Restaurar la demo solo restablece esa agenda. Las versiones locales y el archivo portátil no envían actividad.

### Probar el circuito con cuentas separadas

1. **Prestador** completa la ficha y entrega una muestra generada en **Documentos**. En el piloto compartido el envío es privado y permite una solicitud pendiente por persona.
2. **Administración** abre **Revisión**, selecciona el registro y visualiza la muestra antes de aprobar o pedir una corrección con motivo. La decisión libera la imagen y conserva el historial. Si hay observaciones el prestador puede volver a enviar.
3. **Cliente** elige un servicio y una comuna con cobertura. Al solicitar, el bloque queda pendiente hasta que un prestador acepte. La disponibilidad se vuelve a comprobar en la base al solicitar y al aceptar.
4. **Operación** permite filtrar por fecha y estado, buscar reservas, ver bloques sin cobertura o en reemplazo y exportar la selección a CSV sin nombres ni contactos. Para probar el reemplazo prepara dos prestadores con cobertura coincidente. Si el primero deja una reserva futura, el segundo podrá tomarla. El primero queda excluido de ese encargo.
5. Si nadie toma una solicitud a tiempo, aparece en **Sin asignar a tiempo**. Quedan por decidir los plazos, el momento del cobro y las eventuales sanciones.

La bandeja oculta el contacto hasta la asignación. El cliente puede ver el aviso en la campana y cancelar. La finalización está disponible al terminar el bloque en hora chilena. Solo la demo permite anticiparla.

### Dirección pública y transición de dominio

El servicio de Cloud Run conserva el nombre interno `atempo-qa`. Configura `ATEMPO_ORIGIN=https://sengo-qa.stepsapp.cl` y, durante la transición, `ATEMPO_LEGACY_ORIGIN=https://atempo-qa.stepsapp.cl`. Ambos dominios deben apuntar al mismo servicio y contar con certificados HTTPS activos antes de activar la redirección. Usa orígenes distintos, sin barra final ni comodines.

Los enlaces guardados al dominio anterior reciben una redirección temporal en `/`, `/demo` y `/demo/`, incluso cuando hay cookies anteriores. Se omiten parámetros y el navegador conserva los fragmentos de registro y recuperación. Las pestañas abiertas pueden terminar su trabajo. Si hace falta volver a una sesión anterior para definir la contraseña, abre `/sesion-anterior` en el dominio antiguo con el mismo navegador. La API exige una sesión válida. Para entrar en Sengo, inicia sesión con el mismo usuario y contraseña. Las cookies pertenecen exclusivamente a cada host.

Para retirar la compatibilidad con el dominio anterior, elimina la variable opcional `ATEMPO_LEGACY_ORIGIN` y su asociación de dominio una vez terminada la transición. Mantén el proyecto de Supabase, los identificadores internos y los códigos de recuperación existentes.

### Reservas y operación en QA

Después de 007 aplica, una sola vez y en este orden, [008](supabase/migrations/008_contact.sql), [009](supabase/migrations/009_booking_requests.sql) y [010](supabase/migrations/010_guard.sql). Como propietario de QA puedes comprobar los contratos con [contactos](supabase/tests/contact.sql), [reintentos](supabase/tests/booking_requests.sql) y [límites](supabase/tests/guard.sql). Las pruebas terminan en `rollback` y solo pueden avanzar los contadores de secuencias.

- En la ficha de alta, usa una dirección ficticia como `cliente@example.test`. En **Mi cuenta → Correo de contacto** puedes modificarla o retirarla para los próximos avisos. La dirección es privada y común a tus perfiles. El acceso por alias y la recuperación siguen siendo independientes. La campana permite filtrar, abrir la reserva y descargar la copia de correo de prueba en formato EML.
- En **Cliente → Reservar**, elige una hora y pulsa **Continuar al pago → Probar otro resultado**. Prueba un rechazo, reintenta y deja el pago pendiente. Comprueba que no aparece en Mis reservas. Al aprobar, la agenda vuelve a comprobar el precio y la disponibilidad. Un reintento de la misma solicitud devuelve la reserva existente. Cada reserva tiene una comisión fijada al crearla.
- En **Prestador**, acepta una solicitud futura y solicita un reemplazo. El cliente conserva la hora y el valor. El prestador que se retiró queda excluido. Otro prestador elegible puede aceptar y el cliente puede cancelar. En una reserva terminada o cancelada, **Volver a reservar** prepara una solicitud con la tarifa vigente y exige confirmar el horario y el pago.
- En **Administración → Operación** revisa las solicitudes sin cobertura, los reemplazos y los vencimientos. Los horarios sugeridos son estimaciones y no cambian la reserva. **Ver historial** filtra por código exacto. En **Resumen**, **Simular comisión** permite evaluar volumen y costos mensuales sin modificar las tarifas. **Ver desglose** separa montos, comisión y liquidaciones semanales por prestador.

### Mural, plazos y liquidaciones

Tras 010, aplica en orden [011](supabase/migrations/011_board.sql), [012](supabase/migrations/012_weekly.sql) y [013](supabase/migrations/013_rules.sql) como propietario de la base de QA. La 012 registra una tarea con pg_cron. Ejecuta las pruebas de [mural](supabase/tests/board.sql), [liquidación](supabase/tests/weekly.sql) y [plazos](supabase/tests/rules.sql) en el ejecutor local. Cada una revierte sus cambios, salvo el avance normal de las secuencias. Con una base anterior, la interfaz oculta las opciones que aún no devuelve el servidor.

1. En **Administración → Configuración** ajusta la comisión, la tarifa mínima del mural, la anticipación mínima, los dos avisos de cancelación y el horario del corte. **Simular lanzamiento** permite variar el costo de desarrollo, la fecha y los supuestos del negocio. Las cifras son ficticias. Guardar un escenario lo conserva solo en ese navegador para la cuenta administradora.
2. En **Prestador → Mural**, con identidad aprobada y ficha con horario, publica un servicio fuera del catálogo. Para una prueba rápida en la demo, elige **Paseo de perros** en Providencia y cambia al prestador Martín Silva para responder.
3. En **Cliente → Mural**, elige un aviso y una hora y ofrece, por ejemplo, $15.000. El mínimo inicial es $10.000. El prestador puede aceptar o rechazar. Al aceptar, el cliente puede pagar en el simulador. La reserva se confirma al aprobar el pago, previa revisión de disponibilidad. Un reintento del mismo pago devuelve la reserva. El servicio sigue separado del catálogo.
4. En **Mis reservas** o **Mi agenda** revisa el plazo de cancelación. La anticipación inicial es de 60 minutos. Se pide aviso de 120 minutos al cliente y 240 al prestador, con un límite editable de 0 a 99 % del tiempo disponible. Con el 50 % inicial, una reserva a dos horas exige solo una hora de aviso. Si nunca se asignó un prestador o falta el reemplazo, el cliente puede recuperar el importe simulado incluso si ya pasó la hora. Los plazos de cada reserva quedan fijos. Los cambios no se aplican a reservas anteriores.
5. En **Ingresos** y **Resumen** revisa el monto pagado por el cliente, la comisión a cargo del prestador y el líquido. Para nuevos servicios completados, la base revisa cada hora si corresponde aplicar el corte. Por defecto se simula el jueves a las 09:00 de Santiago e incluye hasta el domingo anterior. Un cambio de horario reprograma los pendientes automáticos. Los servicios históricos sin fecha se liquidan manualmente. El cierre genera un registro por reserva y admite reintentos sin duplicados.

Aplica también [014](supabase/migrations/014_mural_limits.sql) y [015](supabase/migrations/015_notice_cap.sql). Comprueba [los límites del mural](supabase/tests/mural_limits.sql) y [el aviso proporcional](supabase/tests/notice_cap.sql). La tarifa visible del servicio es pública. El monto acordado queda en cada reserva y oferta. Las ofertas anteriores sin anticipación suficiente se retiran al enviar otra.

Después de 015, la [migración 016](supabase/migrations/20261230171455_sengo_qa_016_simulador_financiero_privado.sql) restringe el simulador privado a las parejas de cuenta y perfil administrativo autorizadas. La instalación por sí sola no concede acceso. Comprueba [los permisos](supabase/tests/forecast_access.sql) y [los cambios de perfil](supabase/tests/forecast_qa_roles.sql) con los alias de prueba indicados más abajo. El [ejecutor SQL](scripts/test-sql.mjs) ordena por nombre de archivo. Usa marcas de tiempo posteriores a la última migración para que los cambios nuevos queden al final.

En el piloto con cuenta los parámetros operativos son compartidos. En **/demo** el mural y los parámetros se guardan solo en el navegador, la liquidación se simula al abrir o actualizar y el escenario financiero se descarta al cerrar. La variante de desarrollo SQLite mantiene el catálogo básico. Ninguna de estas liquidaciones transfiere dinero a una cuenta externa.

#### Seis avisos de ejemplo

Antes de ejecutar la carga de ejemplos o las pruebas SQL de acceso al simulador, define en la misma sesión PostgreSQL `SET atempo.test_handle_a = 'alias_de_prueba_a'` y `SET atempo.test_handle_b = 'alias_de_prueba_b'` con dos alias verificados en QA. Los scripts abortan si falta alguno. Ejecuta las pruebas que insertan sesiones sintéticas en una copia desechable.

El piloto con cuenta guarda los avisos y las ofertas en Supabase. El [script exclusivo de QA](supabase/seed_qa_board.sql) carga seis avisos de ejemplo con dos prestadores de prueba ya habilitados. Respeta los cupos y comprueba que el perfil de cliente de la segunda cuenta vea horas libres. Repetir la carga conserva los avisos cerrados y las ofertas existentes. Los datos ficticios se identifican en la descripción.

En QA, con el perfil **Cliente** de la segunda cuenta, elige **Ayuda con el celular** en Vitacura. Envía una oferta, cambia a **Prestador** y abre **Mural → Ofertas recibidas**. Acepta la oferta y vuelve a **Cliente → Mural → Mis ofertas** para simular el pago. Los avisos de Providencia, Ñuñoa y San Miguel los responde la primera cuenta.

### Mercado Pago en pruebas

El emulador local de Sengo está disponible en el piloto y en la demo. Los resultados pendiente, rechazo y reintento se registran como interacciones. La reserva del piloto se audita al confirmar la transacción. La demo conserva la reserva en el navegador. No se solicitan números reales de tarjeta.

El acceso separado a Checkout Pro está apagado por defecto. Para una prueba posterior, configura en Cloud Run las referencias a versiones de Secret Manager para `MP_TEST_ACCESS_TOKEN` y `MP_TEST_PAYER_EMAIL`. Usa solo cuentas de prueba chilenas de vendedor y comprador distintos. Limita la lectura de esas versiones al servicio de QA. La configuración requiere ambos valores. No los agregues al repositorio ni a la imagen.

Antes de habilitar la integración ejecuta la [comprobación de lectura](docs/ci.md#verificación-de-mercado-pago) en un entorno autorizado. En el catálogo, cada intento se vincula a cuenta y perfil. La referencia de la orden también incluye servicio, comuna, fecha, hora e importe. Si un reintento recibe un conflicto al crear la orden, la pasarela solo permite retomar una única coincidencia que siga sin procesar, tras consultar su identificador. El mural conserva el emulador.

El servidor consulta la orden externa y verifica vendedor, país, moneda, importe, referencia, estado y medio de pago antes de crear la reserva. Al volver del proveedor, consulta el resultado desde la misma pestaña. El seguimiento depende de esa pestaña y no inmoviliza una hora. Una operación aprobada sin disponibilidad requiere revisión. La prueba de extremo a extremo con el proveedor, la conciliación por webhook, la política de reembolsos y los pagos a prestadores siguen pendientes antes de operar con dinero.

### Publicación de cambios

La publicación de QA usa una revisión candidata sin tráfico. Revisa la [guía de CI y SonarQube](docs/ci.md) para publicar desde GitHub Actions. Para una ejecución local autorizada usa Node 24, una sesión de Google Cloud con acceso al proyecto y una copia revisada del código.

```sh
npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
npm run check
npm audit --audit-level=high
npm run deploy:qa
```

El comando de publicación siempre apunta a `stepsconsulting / us-central1 / atempo-qa`. Repite las pruebas y compara el inventario de Google Cloud con el conjunto permitido. Verifica la aplicación, los gráficos, la demo y el rechazo de solicitudes anónimas en la candidata. Antes de mover el tráfico, comprueba que la revisión activa siga siendo la original. Si falla la verificación del dominio después del cambio, intenta volver a la revisión anterior. No ejecuta migraciones.

La prueba manual `node scripts/check-access.mjs --qa --candidate` crea un prestador sintético sin reservas y recorre alta, ficha, recuperación y cierre. Omite `--candidate` para verificar la URL pública. Solo se imprimen resultados.

Para volver atrás, dirige el 100 % a la revisión anterior. El cambio de tráfico conserva PostgreSQL. Revisa la compatibilidad del esquema antes de cada actualización. Mantén las credenciales de Google fuera de Git y de las imágenes.

## Demostración de tres minutos en /demo

1. **Cliente.** Entra como Valentina Rojas. Elige Asistencia personal en Providencia para mañana a las 10:00. Cambia de comuna o elige un horario desde las 17:00 para mostrar cómo cambia el comprobante.
2. **Pago.** Vuelve a las 10:00. Pulsa *Continuar al pago*, elige crédito o débito y confirma la simulación de $24.990. Identifica el número de solicitud.
3. **Prestador.** Pulsa *Cambiar a prestador*. Martín Silva recibe la nueva solicitud. Ábrela y acepta. Para comprobar la exclusividad, cambia de cuenta a Camila Soto y revisa su bandeja. Vuelve a Martín desde *Cambiar de cuenta*.
4. **Cliente.** Usa el selector superior para volver a Valentina. Abre la campana y revisa el correo de confirmación, la ficha y las opiniones. WhatsApp muestra el texto antes de abrir el enlace externo. Evita enviar mensajes a los números de ejemplo.
5. **Cierre.** Como Martín, abre *Mi agenda* y marca el servicio como completado. La demo permite adelantar este paso. Como Valentina, califica desde *Mis reservas*.
6. **Administración.** Despliega la transacción en *Resumen*. De los $24.990, la comisión ilustrativa del 12 % redondeada al peso es $2.999 y Martín recibe $21.991. La sección de transferencias agrupa todos sus servicios finalizados durante la semana.

Para mostrar el alta de un prestador, elige *Crear cuenta*. Un perfil pendiente queda sin acceso a solicitudes hasta que Administración lo apruebe en *Personas*. En *Configuración* se editan la comisión, los servicios y las comunas. La opción *Restaurar demo*, en el menú del avatar de Administración, elimina los cambios de la versión abierta tras pedir confirmación.

## Decisiones para validar con el cliente

- Marca y catálogo provisionales. Las comunas de ejemplo son Providencia, Ñuñoa, San Miguel y Vitacura. No se pide GPS.
- Bloques de una hora de 08:00 a 19:00, con hasta 90 días de anticipación en hora de Santiago. En el catálogo se reserva sin elegir prestador. En el mural se oferta al autor del aviso. Falta definir cómo se acuerda el lugar exacto y qué ocurre si nadie acepta a tiempo.
- Precio y comisión se fijan al solicitar. El pago simulado se registra al crear la solicitud. En el piloto, si el prestador cancela antes de la hora, se busca reemplazo sin generar un segundo cobro ni una multa. La cancelación del cliente revierte el total simulado. Deben acordarse el momento del cobro, las penalidades y el plazo de devolución.
- La recaudación se muestra por semana del cargo descontando sus devoluciones. La liquidación se calcula por semana de finalización, de lunes a domingo. Antes de habilitar dinero real hay que validar la operación comercial y legal y la modalidad admitida por el proveedor de pagos.
- La verificación de identidad es una aprobación administrativa de prueba. Los correos se ven en la campana. El piloto guarda las copias en la base sin despacharlas al exterior.

## Desarrollo

Consulta la [arquitectura del proyecto](docs/arquitectura.md) y las [comprobaciones de integración](docs/ci.md) antes de agregar una funcionalidad.

React 19 y TypeScript componen la interfaz. Cloud Run usa Node.js con Supabase Auth y PostgreSQL. La API local usa SQLite. El empaquetado con esbuild genera la web y la copia de una sola página. La fuente Geist se sirve desde el proyecto y el paisaje de Santiago se dibuja en SVG.

- `src/features/bookings/Reserve.tsx`, `src/shared/ui/Santiago.tsx`, `src/features/bookings/Bookings.tsx` y `src/features/admin/Admin.tsx` implementan las vistas.
- `src/domain/types.ts` define el contrato. `src/infrastructure/demo/offline.ts` implementa la variante portátil para una pestaña.
- `server/actions.mjs`, `server/store.mjs` y `server/schema.sql` contienen las reglas, las transacciones y las restricciones de persistencia.
- `npm test` comprueba tipos, compila y ejecuta las pruebas de API, persistencia e interacción con React mediante jsdom. Estas últimas no comprueban la apariencia en un navegador real.

`deploy/server.mjs` sirve la interfaz, administra las cookies y llama las funciones SQL con la identidad del usuario. Consulta los [límites de seguridad](SECURITY.md) antes de ampliar el piloto.
