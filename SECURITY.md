# Sengo · Seguridad del piloto

La ruta principal del dominio de QA es multiusuario. La demo pública en `/demo` y el servidor local son independientes. Solo se admiten datos ficticios en esta etapa.

## Controles para cada cambio

Usa la tabla al cambiar una ruta, un formulario, una consulta o la entrega. Registra en [continuidad](docs/continuidad.md) los resultados locales y qué falta comprobar en el servicio desplegado.

La gravedad describe el hallazgo inicial. «Sin hallazgo» indica que la revisión no identificó un problema en ese punto. Para el resultado en el servicio desplegado consulta el [registro de QA](docs/continuidad.md#registro-para-el-siguiente-chat).

| Nº | Control | Gravedad inicial | Estado local al 31-12-2026 | Qué verificar | Archivo y pruebas |
| --- | --- | --- | --- | --- | --- |
| 1 | Claves API | Sin hallazgo | Claves solo en servidores | Solo en el servidor que las necesita. Excluirlas de respuestas, demos y paquetes del navegador | [server.mjs](deploy/server.mjs), [Compilación](tests/release.test.mjs), [alta](tests/edge-access.test.mjs) |
| 2 | Variables de entorno | Baja | Exclusiones ampliadas | Rechazar configuración parcial y excluir archivos de entorno de Git, Docker y Google Cloud | [.gitignore](.gitignore), [inventario](scripts/upload.mjs) |
| 3 | Administración | Sin hallazgo | Rol comprobado en el servidor | Rechazar al no administrador aunque solicite el perfil. El simulador privado exige autorización individual | [forecast_qa_roles.sql](supabase/tests/forecast_qa_roles.sql), [actividad](tests/telemetry-api.test.mjs) |
| 4 | Login y caducidad | Media | Máximo de siete días desde el ingreso | Validar identidad, sesión activa y vencimiento antes y después de renovar. Revocar al salir | [017.sql](supabase/migrations/20261231182748_sengo_qa_017_acceso_y_formularios.sql), [Sesiones](supabase/tests/session_access.sql), [pasarela](tests/resilience.test.mjs) |
| 5 | Datos propios | Baja | Tarjeta oculta al prestador sin asignación | Probar titular y tercero al leer y editar. Ocultar contactos al terminar la asignación | [session_access.sql](supabase/tests/session_access.sql), [Mural](supabase/tests/board_cancellation.sql), [documentos](supabase/tests/documents.sql) |
| 6 | Formularios | Media | Validaciones reforzadas en los dos servidores y la base | Validar campos, tipos, tamaño, importes y transiciones en servidor y RPC | [actions.mjs](server/actions.mjs), [Acciones](supabase/tests/session_access.sql), [SQLite](server/api.test.mjs) |
| 7 | XSS | Sin hallazgo | Se agregó una comprobación contra HTML directo | Renderizar texto sin insertar HTML, validar enlaces e imágenes, mantener la CSP | [architecture.mjs](scripts/architecture.mjs), [demo](build.mjs) |
| 8 | Límites | Media | Cuota por dirección única o compartida en acceso directo | Probar cupos por titular e IP confiable, rotación de cookies, 429 y recuperación | [guard.mjs](deploy/guard.mjs), [HTTP](tests/guard.test.mjs), [cuotas SQL](supabase/tests/guard.sql) |
| 9 | Permisos por ruta | Alta | Credencial obligatoria entre la pasarela y la función de alta y recuperación | Definir quién puede invocar cada ruta y RPC. Probar llamadas directas sin credencial | [index.ts](supabase/functions/atempo-access/index.ts), [Piloto](tests/pilot.test.mjs), [función de acceso](tests/edge-access.test.mjs) |
| 10 | CORS y origen | Sin hallazgo | Solo orígenes configurados | Aceptar el origen exacto. Rechazar orígenes nulos, subdominios ajenos y solicitudes cruzadas | [server.mjs](deploy/server.mjs), [Orígenes](tests/pilot.test.mjs) |
| 11 | Cabeceras | Sin hallazgo | CSP y HSTS verificadas en QA y respuestas HTTP probadas en local | Comprobar CSP, HSTS en HTTPS, bloqueo de marcos, tipos de contenido y caché también en errores | [server.mjs](deploy/server.mjs), [sobrecarga](deploy/guard.mjs) |
| 12 | Errores y depuración | Media | Mensajes de la base filtrados | Compilar en modo producción. Excluir trazas, SQL, tokens y cuerpos de respuestas de error y registros | [server.mjs](deploy/server.mjs), [Errores](tests/resilience.test.mjs), [contenedor](Dockerfile) |
| 13 | Dependencias | Sin hallazgo | 0 avisos de npm | Auditar el árbol bloqueado. Corregir avisos aplicables y repetir las pruebas | [CI](docs/ci.md), [package-lock.json](package-lock.json) |
| 14 | Código sin uso | Baja | Tipos sin uso retirados. Las 13 dependencias directas tienen referencias | Revisar importaciones, dependencias directas, tipos y módulos alcanzables desde ambas entradas | [types.ts](src/domain/types.ts), [TypeScript](tsconfig.json), [arquitectura](scripts/architecture.mjs) |
| 15 | Archivos expuestos | Baja | Lista explícita de recursos para la compilación | Comprobar rutas públicas y rechazo de copias, logs, configuración, bases y mapas | [build.mjs](build.mjs), [Servidor](tests/pilot.test.mjs), [entrega](tests/release.test.mjs) |
| 16 | Base de datos | Sin hallazgo | Permisos, RLS y aislamiento probados en local | RLS, permisos mínimos, consultas parametrizadas, ruta de búsqueda fija y autorización por recurso | [session_access.sql](supabase/tests/session_access.sql), [acciones locales](server/actions.mjs) |
| 17 | Contraseñas | Sin hallazgo | bcrypt a cargo de Supabase Auth | Delegar almacenamiento en Auth. Tratar por separado el respaldo aleatorio de recuperación | [index.ts](supabase/functions/atempo-access/index.ts), [bcrypt y sal de Auth](https://supabase.com/docs/guides/auth/password-security) |
| 18 | Historial de Git | Sin hallazgo | 25 commits hasta `dcd96a8` y 4 ramas revisados sin alertas por patrones | Ejecutar `npm run security:git` tras actualizar las referencias. Ante una exposición confirmada, revocar o rotar la credencial y revisar su uso | [check-secrets.mjs](scripts/check-secrets.mjs), [CI](docs/ci.md) |

## Piloto compartido

- La pasarela admite POST JSON desde `https://sengo-qa.stepsapp.cl` y, durante la transición configurada, `https://atempo-qa.stepsapp.cl`. No emite permisos de lectura entre orígenes. Las operaciones privadas requieren sesión incluso desde un origen permitido.
- El login es público. El alta y la recuperación requieren habilitación y credencial entre servidores. El cierre elimina las cookies y solicita la revocación cuando hay sesión. Solo la telemetría de la demo admite eventos anónimos. El resto de las rutas de datos requieren sesión y las acciones administrativas exigen rol resuelto en la base.
- Las sesiones de Supabase se transportan en cookies de host con Secure, HttpOnly y SameSite=Strict. La aplicación no entrega tokens en JSON ni guarda contraseñas en la base de negocio. El contenedor usa una clave publicable y la sesión del usuario. Nunca necesita la clave de servicio.
- La cookie de acceso dura hasta 59 minutos y la de renovación hasta siete días. La [migración 017](supabase/migrations/20261231182748_sengo_qa_017_acceso_y_formularios.sql) exige un JWT vigente, un titular habilitado y una [sesión de Auth](https://supabase.com/docs/guides/auth/sessions) activa de menos de 168 horas desde el ingreso original. La renovación no extiende ese máximo de acceso a la agenda. La política general de tokens de Supabase se configura por separado.
- Las tablas de `atempo_private` tienen RLS activado y no conceden acceso directo a los roles de la API. Las funciones públicas delegan en funciones privadas con ruta de búsqueda fija. Las reglas se aplican en PostgreSQL incluso si se llama directamente a la API de datos.
- En QA se verificaron 20 tablas privadas con RLS y sin acceso directo para `anon` ni `authenticated`. Revisa en cada migración los avisos del asesor de Supabase sobre RLS sin políticas y funciones con permisos del propietario. Entre las RPC de Sengo solo `atempo_track` permite uso anónimo para la demo. La RPC `atempo_web` tampoco está concedida a cuentas autenticadas. El asesor también señala la protección de contraseñas filtradas desactivada en Auth. Revisa esta configuración antes de admitir cuentas reales.
- El rol se resuelve con `auth.uid()`. La aplicación solo da de alta clientes o prestadores. Estos requieren aprobación manual. No se deduce acceso administrativo del correo. No se confía en el rol que declare el navegador.
- Las reservas pendientes ocultan al cliente ante prestadores. Solo las partes asignadas ven el número de contacto mientras hay una reserva aceptada. Administración puede ver los perfiles y reservas. Una calificación puede aparecer en el perfil del prestador sin identificar al autor. Evita información privada en comentarios.
- La base valida el precio y la disponibilidad, registra la comisión al reservar, bloquea la fila al asignar y aplica índices únicos por horario. Los avisos internos y el cambio de estado se escriben en la misma transacción. La campana no envía correos.

## Configuración de acceso en QA

1. Para abrir altas y recuperación usa una clave aleatoria exclusiva de 32 bytes codificados como 64 caracteres hexadecimales en minúsculas. Configura Cloud Run con `ATEMPO_SIGNUP=open` y la versión concreta de `ATEMPO_ACCESS_KEY` desde Secret Manager. Autoriza al servicio sobre ese secreto. Genera la huella SHA-256 del texto hexadecimal ASCII sin salto de línea. Solo la huella en hexadecimal minúsculo se utiliza en la función.
2. Puedes configurar los [secretos de Supabase](https://supabase.com/docs/guides/functions/secrets) `ATEMPO_SIGNUP=open` y `ATEMPO_ACCESS_KEY_SHA256`. En QA se envía junto al controlador una copia de [policy.ts](supabase/functions/atempo-access/policy.ts) con `signup` en `open` y `sha256` con la huella. La plantilla de Git queda cerrada. Las variables de entorno de la función tienen precedencia. Publicar solo la plantilla cierra las altas si faltan esas variables. Conserva la verificación de la plataforma y de la credencial de la pasarela.
3. En una instalación existente prepara los secretos antes de promover la pasarela. La nueva pasarela envía la clave solo a `atempo-access` y es compatible con la función anterior. Despliega luego la función protegida. Si falta el secreto con el alta abierta, la nueva pasarela rechaza el arranque. Si la clave no coincide, la función rechaza la solicitud antes de consultar Auth. Para cerrar el registro desactiva la apertura en ambos servicios.
4. Prueba en una copia las columnas de Auth y los contratos de sesión de 017. Aplica la migración después de 016 en una entrega coordinada. Verifica en QA una sesión vigente, una revocada, el ingreso después de recuperar la cuenta y el rechazo de llamadas sin clave a la función. Las sesiones de siete días o más deberán iniciar sesión de nuevo.

## Protección de disponibilidad y detección de anomalías

La pasarela descarta solicitudes fuera de formato antes de consultar al proveedor. Comprueba origen, tipo y tamaño del cuerpo, limita la profundidad de los objetos, rechaza compresión de entrada y limita la URL a 2048 caracteres. Node admite hasta 16 KiB en las cabeceras, 10 segundos para recibirlas y 15 segundos para recibir la solicitud completa.

| Alcance | Control inicial en QA |
| --- | --- |
| Cuenta autenticada, entre perfiles e instancias | Ventana móvil de 60 segundos con 30 acciones, 60 consultas de Actividad y 180 lecturas del estado. Los intentos revertidos en PostgreSQL no consumen la cuota. Una reserva repetida consume una lectura. |
| Acceso por alias, clave o verificación de pagos | Hasta 8 intentos por clave de control y minuto en cada instancia. Los contadores en memoria usan un resumen con clave aleatoria por proceso. |
| Pasarela por instancia | Hasta 64 solicitudes simultáneas y 16 operaciones costosas. Cada ruta tiene una capacidad de ráfaga con reposición gradual. Se agrupan lectura, acceso y pago con topes adicionales. Consulta la tabla de rutas en [guard.mjs](deploy/guard.mjs). |
| Sesión e IP | Hasta 2048 huellas efímeras por conjunto y cupos compartidos al agotarlo. Por IP y minuto se reponen 24 accesos, 240 lecturas, 120 escrituras, 40 pagos, 600 solicitudes de telemetría, 60 salidas, 800 recursos y 60 rutas desconocidas. |
| Proveedor | Máximo de 24 consultas pendientes por grupo de Supabase. Tras cinco fallos consecutivos de red o de servidor, el grupo se pausa por 15 segundos y admite una sola consulta de recuperación. Agenda, actividad, acceso y autenticación tienen grupos independientes. |

Las respuestas 429 y 503 incluyen `Retry-After`. El piloto pausa las consultas afectadas sin repetir escrituras. El presupuesto de eventos de uso es independiente. El límite por instancia también se aplica a solicitudes sin sesión y a los intentos con identificadores rotados.

La ejecución local usa la dirección del socket. En los dominios directos de Cloud Run, `ATEMPO_IP_SOURCE=direct-run` añade un cupo por dirección cuando `X-Forwarded-For` contiene exactamente una IP válida. Las cadenas de proxies y las direcciones ausentes o ambiguas comparten un cupo restringido. La señal es complementaria, nunca autoriza una solicitud ni reemplaza las cuotas de cuenta, sesión o ruta. El evento `sengo_ingress` informa solo la primera aparición de cada modalidad por instancia. El modo `platform` conserva las cuotas de ruta, sesión y cuenta sin agrupar por IP.

Para un origen de IP garantizado en el perímetro hay que restringir la entrada al balanceador y hacer que [reemplace la cabecera](https://docs.cloud.google.com/load-balancing/docs/https/custom-headers) `X-Sengo-Client-IP` con `{client_ip_address}`. Solo entonces usa `ATEMPO_IP_SOURCE=proxy`. Los límites HTTP se aplican por instancia.

En el explorador de registros de Google Cloud usa este filtro para ver anomalías agregadas. No hay destinatarios externos configurados.

```
resource.type="cloud_run_revision"
resource.labels.service_name="atempo-qa"
jsonPayload.event="sengo_guard"
```

Se registran umbrales por ruta y minuto para errores de entrada, accesos denegados, rutas inexistentes, carga excesiva, saturación y fallos del servicio. El máximo es de 12 avisos por minuto e instancia. Los avisos de la aplicación contienen categoría, ruta enumerada, estado, conteo y ventana. Excluyen cookies, direcciones, cuerpos, URLs y cuentas. Los registros de acceso administrados por la plataforma son independientes. Una señal agregada requiere investigación antes de atribuirla a un usuario.

Revisa el volumen de respuestas 429 y 503 junto con latencia y utilización antes de cambiar los límites. No realices pruebas de saturación en la agenda compartida. Estos controles reducen el trabajo realizado por la aplicación. La mitigación de ataques volumétricos en el perímetro requiere una evaluación aparte de balanceador, Cloud Armor, orígenes permitidos y presupuesto, incluyendo el acceso directo a Cloud Run.

## Contactos y pagos en QA

El correo para los avisos solo está en el estado del titular y en sus copias de mensajes. Cambiarlo o quitarlo afecta los avisos futuros. No acredita propiedad del buzón ni sirve para recuperar la cuenta. Usa datos ficticios y trata los archivos EML como copias privadas. La [cola de QA](supabase/migrations/20261231193405_sengo_qa_019_avisos_programados.sql) solo procesa contactos de `@example.test`. Guarda identificación del aviso, huella, fechas y resultado. Un aviso alterado queda rechazado. La cola y las funciones tienen los permisos revocados para los roles de API, y la tarea de pg_cron no envía mensajes.

El emulador permite simular una aprobación desde el navegador. Nunca debe usarse para acreditar fondos reales. La integración opcional de Checkout Pro exige credenciales de prueba y una consulta del servidor para validar la orden. El acceso a Secret Manager debe limitarse a los secretos concretos del servicio. Evita colocar credenciales en scripts, variables del compilador, trazas y parámetros de URL. Antes de producción hay que retirar las vías simuladas y exigir confirmación financiera persistente del lado servidor, junto con conciliación, webhooks verificados y reembolsos. La clave de idempotencia externa se deriva en el servidor por cuenta, perfil e intento. La referencia firmada distingue además las condiciones de la reserva. El verificador previo solo admite lecturas del vendedor y de los medios de pago. No acredita al comprador ni confirma una compra.

## Identidad y recuperación sin buzón en QA

- Los alias usan internamente el dominio reservado `piloto.atempo.invalid`. No representan direcciones comprobadas. La aplicación no acepta un correo externo como destino de alta o recuperación. La confirmación de seis caracteres verifica la copia del código en la interfaz. No acredita identidad. 
- La web genera un código aleatorio de 16 bytes con Web Crypto. El servidor de Supabase conserva un resumen SHA-256 asociado al alias, separado de los perfiles. El código se intercambia mediante una actualización condicional atómica. Ni el código ni la clave se escriben en almacenamiento local. Usa un gestor de contraseñas. Un código perdido no puede volver a mostrarse.
- La función atempo-access usa la API administrativa de Auth dentro de Supabase exclusivamente para crear identidades sintéticas y cambiar contraseñas con respaldo válido. No acepta un UUID del navegador. El servicio de reservas usa la sesión del usuario. Las cuentas previas y las administrativas quedan fuera de la recuperación por alias.
- Tras un cambio de clave se verifica la generación del token y la vigencia de la sesión en cada operación de agenda. La sustitución del código y la actualización de Auth involucran dos servicios. Ante un corte conserva ambos códigos hasta comprobar la nueva clave. Si el alta queda sin respaldo, revisa la vinculación en Supabase con el titular. Nunca pidas el código al usuario.
- La ficha admite una fotografía JPEG recortada y recodificada por la interfaz. PostgreSQL limita tamaño y marcadores, sin análisis antivirus. El servicio, la comuna y la jornada limitan la asignación de solicitudes. La visualización exige ser el propietario o un cliente asociado por una reserva aceptada o completada.

## Administración y documentos en QA

- La selección de perfil está deshabilitada por defecto. Solo el propietario de la base puede vincular perfiles a un UUID de Auth y habilitar el selector. Las cabeceras `X-Atempo-Profile` y `X-Atempo-Role` indican el titular esperado y el rol solicitado. La RPC `atempo_as` verifica la sesión en las mismas funciones de lectura y escritura del piloto. PostgreSQL comprueba `qa_switch` y obtiene el identificador de perfil por `auth.uid()` y rol. Cada solicitud vuelve a comprobar el vínculo. La preferencia de la pestaña no concede permisos.
- Los perfiles adicionales comparten un titular de Auth y no tienen credenciales propias. Las reglas de negocio se aplican al perfil activo. La contraseña corresponde siempre al titular y la recuperación por código se bloquea si cualquiera de sus perfiles es administrativo. Limita esta función al piloto con datos ficticios, donde una persona puede representar a ambos lados de una reserva y revisar solicitudes de prueba.

- El cambio de contraseña desde el panel verifica sesión, origen, identificador de perfil y rol en el servidor. Usa el token del titular para actualizar su propia cuenta. El alta pública no habilita el rol de administrador. Antes de producción hay que incorporar reautenticación y MFA.
- Las muestras se recodifican a JPEG en el navegador. La base valida tamaño, codificación y marcadores. Estos controles no certifican el contenido ni permiten usar documentación real. Usa la opción de muestra ficticia.
- La respuesta habitual solo incluye metadatos. El acceso a la imagen requiere una consulta de administración sobre una solicitud pendiente. La decisión exige una vista previa registrada por el mismo administrador en los últimos veinte minutos. El expediente conserva el dictamen, fecha, autor y motivo de observaciones. El campo de imagen se pone a NULL al resolver. Las copias de respaldo y los expedientes pendientes requieren su propia política de retención.
- La disponibilidad se calcula por bloques en hora de Santiago. Las reservas pendientes aún no ocupan un turno de prestador. La primera aceptación válida lo ocupa. La búsqueda de reemplazo excluye a quienes renunciaron a ese encargo. Los exportables de operación omiten datos de contacto e imágenes.

## Actividad de uso en QA

- El acceso a `atempo_private.activity_log` es indirecto. La función `atempo_activity` comprueba la sesión y el perfil administrativo, incluido cualquier titular habilitado para seleccionar Administración en QA. La vista de Administración de la demo no permite consultar el registro. Los usuarios de la aplicación no pueden editar ni borrar eventos.
- El navegador indica pantallas e interacciones mediante códigos predefinidos. La demo web envía también acciones simuladas sin cookies y utiliza un UUID aleatorio de sesión, sin vincularlo a la cuenta. Cada lote admite hasta 12 eventos y 4 KiB. Hay límites de frecuencia en la pasarela y en PostgreSQL. Estas señales pueden faltar, llegar desordenadas o ser simuladas por el cliente. No acreditan la identidad de una persona ni sirven como prueba de una autenticación.
- En el piloto, la base resuelve la cuenta y el perfil, deriva el código de sesión y registra las operaciones de `atempo_act` dentro de la transacción. Incluye la referencia de reserva cuando corresponde. El alias se consulta al leer el historial. La tabla excluye contraseñas, tokens, direcciones IP, contactos, imágenes, texto de formularios y cuerpos de solicitudes. Los registros técnicos de la infraestructura tienen sus propias políticas.
- Se muestran hasta 90 días. Cada inserción elimina como máximo 1000 filas vencidas. Si no llegan eventos, la limpieza queda pendiente. Antes de ofrecer un plazo estricto de eliminación, programa una purga independiente y define cómo se gestionan copias de respaldo y accesos de soporte.

## Demostración y desarrollo local

`npm start` sirve SQLite solo en 127.0.0.1 y rechaza cabeceras de proxy. No arranca con `NODE_ENV=production` ni en Cloud Run. El selector comparte perfiles ficticios y datos en este equipo. Por minuto admite 180 lecturas y 120 escrituras de la API local, con hasta 40 escrituras por perfil. El contenedor de QA no distribuye la API de SQLite ni su base.

- `server/http.mjs` limita los archivos servidos, el tamaño de las solicitudes y los orígenes admitidos. Las escrituras usan JSON y exigen el origen local exacto. La política de contenido limita recursos a la aplicación. No se solicitan permisos de cámara, micrófono ni ubicación.
- `server/actions.mjs` comprueba el rol indicado, las relaciones con cada reserva, la edad del prestador, su aprobación, los precios de catálogo y los estados permitidos. El cliente no define la comisión.
- `server/store.mjs` y `server/schema.sql` combinan transacciones, consultas parametrizadas e índices únicos para evitar asignaciones simultáneas y pagos duplicados en la simulación local.
- La interfaz presenta el texto de los usuarios como texto de React. Los enlaces de contacto se dirigen a WhatsApp tras una vista previa y una acción explícita. Se usan tarjetas de prueba predefinidas.
- El archivo portátil autoriza los scripts y estilos generados mediante una política de contenido con hashes. No requiere conexión para reservar. El enlace opcional a WhatsApp abre un servicio externo.

## Mural y liquidación simulada

- Las tablas de avisos, ofertas y comprobantes permanecen en el esquema privado. Las propuestas se muestran solo al titular, al prestador del aviso y a administración. Se filtran formatos habituales de teléfonos, correos y enlaces en las publicaciones. El texto libre requiere moderación antes de abrir el servicio a público general.
- Las funciones revisan identidad, estado, disponibilidad y valor pactado. La confirmación bloquea la oferta y asigna una única reserva. La comisión y los plazos se fijan al crearla. La base valida los plazos incluso si la pestaña quedó desactualizada.
- Solo el propietario de la base ejecuta la tarea semanal. El registro de cada pago simulado es único por reserva. La tarea no accede a credenciales de pago ni invoca servicios de transferencias. El selector de perfiles y el simulador de débito siguen limitados a pruebas.
- Los eventos de interacción del mural no contienen el texto de los avisos ni los valores ofertados. El escenario de lanzamiento opcional se guarda en el almacenamiento local del navegador por cuenta administradora. Usar solo cifras de prueba.

## Antes de atender a personas reales

| Prioridad | Límite observado | Criterio para producción |
| --- | --- | --- |
| Bloqueante | Las versiones local y portátil conservan los datos de prueba en el equipo. El almacenamiento del navegador se puede modificar. | Acordar qué datos son necesarios, cuándo se eliminan, quién accede y cómo se respaldan. No importar registros del prototipo. |
| Bloqueante | Pagos, verificaciones, avisos y transferencias son simulaciones. | Integrar verificación de identidad, pagos alojados por un proveedor y mensajería transaccional. Verificar eventos del proveedor, conciliación, reintentos e idempotencia antes de procesar dinero. |
| Alta | Faltan controles operacionales para abrir el registro al público. | Validar correo, recuperación de cuenta, MFA administrativo, límites compartidos, auditoría, monitoreo, respaldo y restauración. Validar accesibilidad y compatibilidad en equipos reales. |

La aprobación en *Personas* solo cambia el estado de la cuenta de prueba. No certifica la identidad ni comprueba documentos. El sistema no constituye una auditoría de seguridad ni una validación de cumplimiento.

Referencias de implementación de OWASP sobre [autorización](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) y [políticas de contenido](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html).
