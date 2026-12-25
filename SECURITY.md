# Sengo · Seguridad del piloto

La ruta principal del dominio de QA es multiusuario. La demo pública en `/demo` y el servidor local son independientes. Solo se admiten datos ficticios en esta etapa.

## Piloto compartido

- El navegador envía solicitudes POST JSON al origen configurado. La pasarela exige ese origen, limita el tamaño de la solicitud y restringe los intentos por dirección de correo y por instancia. Este último control es complementario y no sustituye un límite distribuido. El registro por alias en QA se activa con `ATEMPO_SIGNUP=open`. La función de cuentas tiene su propio límite compartido por minuto. Para cerrar el registro hay que restringir también esa función.
- Las sesiones de Supabase se transportan en cookies de host con Secure, HttpOnly y SameSite=Strict. La aplicación no entrega tokens en JSON ni guarda contraseñas en la base de negocio. El contenedor usa una clave publicable y la sesión del usuario. Nunca necesita la clave de servicio.
- Las tablas de `atempo_private` tienen RLS activado y no conceden acceso directo a los roles de la API. Las funciones públicas delegan en funciones privadas con ruta de búsqueda fija. Las reglas se aplican en PostgreSQL incluso si se llama directamente a la API de datos.
- El rol se resuelve con `auth.uid()`. La aplicación solo da de alta clientes o prestadores. Estos requieren aprobación manual. No se deduce acceso administrativo del correo. No se confía en el rol que declare el navegador.
- Las reservas pendientes ocultan al cliente ante prestadores. Solo las partes asignadas ven el número de contacto mientras hay una reserva aceptada. Administración puede ver los perfiles y reservas. Una calificación puede aparecer en el perfil del prestador sin identificar al autor. Evita información privada en comentarios.
- La base valida el precio y la disponibilidad, registra la comisión al reservar, bloquea la fila al asignar y aplica índices únicos por horario. Los avisos internos y el cambio de estado se escriben en la misma transacción. La campana no envía correos.

## Identidad y recuperación sin buzón en QA

- Los alias usan internamente el dominio reservado `piloto.atempo.invalid`. No representan direcciones comprobadas. La aplicación no acepta un correo externo como destino de alta o recuperación. La confirmación de seis caracteres verifica la copia del código en la interfaz. No acredita identidad. 
- La web genera un código aleatorio de 16 bytes con Web Crypto. El servidor de Supabase conserva un resumen SHA-256 asociado al alias, separado de los perfiles. El código se intercambia mediante una actualización condicional atómica. Ni el código ni la clave se escriben en almacenamiento local. Usa un gestor de contraseñas. Un código perdido no puede volver a mostrarse.
- La función atempo-access usa la API administrativa de Auth dentro de Supabase exclusivamente para crear identidades sintéticas y cambiar contraseñas con respaldo válido. No acepta un UUID del navegador. El servicio de reservas usa la sesión del usuario. Las cuentas previas y las administrativas quedan fuera de la recuperación por alias.
- Tras un cambio de clave se verifica la generación del token y la vigencia de la sesión en cada operación de agenda. La sustitución del código y la actualización de Auth involucran dos servicios. Ante un corte conserva ambos códigos hasta comprobar la nueva clave. Si el alta queda sin respaldo, revisa la vinculación en Supabase con el titular. Nunca pidas el código al usuario.
- La ficha admite una fotografía JPEG recortada y recodificada por la interfaz. PostgreSQL limita tamaño y marcadores, sin análisis antivirus. El servicio, la comuna y la jornada limitan la asignación de solicitudes. La visualización exige ser el propietario o un cliente asociado por una reserva aceptada o completada.

## Administración y documentos en QA

- El cambio de contraseña desde el panel verifica sesión, origen, identificador de perfil y rol en el servidor. Usa el token del titular para actualizar su propia cuenta. El alta pública no habilita el rol de administrador. Antes de producción hay que incorporar reautenticación y MFA.
- Las muestras se recodifican a JPEG en el navegador. La base valida tamaño, codificación y marcadores. Estos controles no certifican el contenido ni permiten usar documentación real. Usa la opción de muestra ficticia.
- La respuesta habitual solo incluye metadatos. El acceso a la imagen requiere una consulta de administración sobre una solicitud pendiente. La decisión exige una vista previa registrada por el mismo administrador en los últimos veinte minutos. El expediente conserva el dictamen, fecha, autor y motivo de observaciones. El campo de imagen se pone a NULL al resolver. Las copias de respaldo y los expedientes pendientes requieren su propia política de retención.
- La disponibilidad se calcula por bloques en hora de Santiago. Las reservas pendientes aún no ocupan un turno de prestador. La primera aceptación válida lo ocupa. La búsqueda de reemplazo excluye a quienes renunciaron a ese encargo. Los exportables de operación omiten datos de contacto e imágenes.

## Demostración y desarrollo local

`npm start` sirve SQLite en la interfaz local. El selector permite suplantar perfiles ficticios. No publiques esta API mediante un túnel, proxy o servidor público. El contenedor de QA no distribuye la API de SQLite ni su base.

- `server/http.mjs` limita los archivos servidos, el tamaño de las solicitudes y los orígenes admitidos. Las escrituras usan JSON y exigen el origen local exacto. La política de contenido limita recursos a la aplicación. No se solicitan permisos de cámara, micrófono ni ubicación.
- `server/actions.mjs` comprueba el rol indicado, las relaciones con cada reserva, la edad del prestador, su aprobación, los precios de catálogo y los estados permitidos. El cliente no define la comisión.
- `server/store.mjs` y `server/schema.sql` combinan transacciones, consultas parametrizadas e índices únicos para evitar asignaciones simultáneas y pagos duplicados en la simulación local.
- La interfaz presenta el texto de los usuarios como texto de React. Los enlaces de contacto se dirigen a WhatsApp tras una vista previa y una acción explícita. Se usan tarjetas de prueba predefinidas.
- El archivo portátil autoriza los scripts y estilos generados mediante una política de contenido con hashes. No requiere conexión para reservar. El enlace opcional a WhatsApp abre un servicio externo.

## Antes de atender a personas reales

| Prioridad | Límite observado | Criterio para producción |
| --- | --- | --- |
| Bloqueante | Las versiones local y portátil conservan los datos de prueba en el equipo. El almacenamiento del navegador se puede modificar. | Acordar qué datos son necesarios, cuándo se eliminan, quién accede y cómo se respaldan. No importar registros del prototipo. |
| Bloqueante | Pagos, verificaciones, avisos y transferencias son simulaciones. | Integrar verificación de identidad, pagos alojados por un proveedor y mensajería transaccional. Verificar eventos del proveedor, conciliación, reintentos e idempotencia antes de procesar dinero. |
| Alta | Faltan controles operacionales para abrir el registro al público. | Validar correo, recuperación de cuenta, MFA administrativo, límites compartidos, auditoría, monitoreo, respaldo y restauración. Validar accesibilidad y compatibilidad en equipos reales. |

La aprobación en *Personas* solo cambia el estado de la cuenta de prueba. No certifica la identidad ni comprueba documentos. El sistema no constituye una auditoría de seguridad ni una validación de cumplimiento.

Referencias de implementación de OWASP sobre [autorización](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) y [políticas de contenido](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html).
