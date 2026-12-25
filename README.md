# Sengo · piloto web

Agenda web para solicitar un servicio de precio fijo y asignarlo al primer prestador verificado que acepte. Incluye vistas de cliente, prestador y administración para presentar el flujo completo en una reunión.

**[Piloto con cuenta](https://sengo-qa.stepsapp.cl/)** · **[Demo sin cuenta](https://sengo-qa.stepsapp.cl/demo)**

El piloto comparte una agenda persistente en PostgreSQL. Las reservas, los avisos y los cambios de estado se guardan de verdad. Usa información ficticia. Evita documentos de identidad, datos bancarios y teléfonos de terceros. El pago, el reembolso y la transferencia son simulaciones.

## Probar el piloto sin correo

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

1. Ejecuta una vez las migraciones de [supabase/migrations](supabase/migrations) en orden numérico como propietario. En una base existente, aplica únicamente las pendientes. Instala 004 y 005 juntas antes de probar el nuevo panel. Después de 005 ejecuta [documents.sql](supabase/tests/documents.sql) y [availability.sql](supabase/tests/availability.sql) en QA. Ambas pruebas revierten sus datos de muestra. Las pruebas pilot.sql y professional.sql documentan el contrato previo de 001 y 002, respectivamente.
2. Configura el servicio con `ATEMPO_ORIGIN` (la URL HTTPS canónica sin barra final), `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY`. Utiliza solo la clave publicable. Sin las tres variables el servidor solo ofrece la demo si todas están ausentes. Una configuración parcial impide el arranque.
3. Despliega [atempo-access](supabase/functions/atempo-access/index.ts) en el mismo proyecto Supabase. La función usa los permisos de servidor que proporciona el entorno de Supabase. No copies esos secretos a Cloud Run. Habilita la interfaz de registro y recuperación con `ATEMPO_SIGNUP=open` en QA. Limita también la función de Supabase si necesitas cerrar las altas. El ajuste de la interfaz por sí solo no la despublica.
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

### Publicación de cambios

Desde una copia limpia, con Node 24 o posterior, instala las dependencias y ejecuta `npm test`. Revisa `gcloud meta list-files-for-upload .`. La configuración de QA se conserva al actualizar el servicio existente. Para validar una revisión sin dirigirle tráfico ejecuta lo siguiente.

```sh
gcloud run deploy atempo-qa --source=. --region=us-central1 --project=stepsconsulting --no-traffic --tag=pilot
```

Usa la URL etiquetada para verificar GET / y /demo (200), GET /api/state (404) y POST /pilot/state con JSON vacío, origen canónico y sin cookies (401). Consulta la revisión anterior y la candidata antes de cambiar el tráfico. Reemplaza el marcador por el identificador de revisión comprobado.

```sh
gcloud run services describe atempo-qa --region=us-central1 --project=stepsconsulting --format="yaml(status.traffic,status.latestReadyRevisionName)"
gcloud run services update-traffic atempo-qa --region=us-central1 --project=stepsconsulting --to-revisions=REVISION=100
```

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

- Marca y catálogo provisionales. Las tres comunas de ejemplo son Providencia, Ñuñoa y San Miguel. No se pide GPS.
- Bloques de una hora de 08:00 a 19:00, con hasta 90 días de anticipación en hora de Santiago. Se reserva sin elegir prestador. Falta definir cómo se acuerda el lugar exacto y qué ocurre si nadie acepta a tiempo.
- Precio y comisión se fijan al solicitar. El pago simulado se registra al crear la solicitud. En el piloto, si el prestador cancela antes de la hora, se busca reemplazo sin generar un segundo cobro ni una multa. La cancelación del cliente revierte el total simulado. Deben acordarse el momento del cobro, las penalidades y el plazo de devolución.
- La recaudación se muestra por semana del cargo descontando sus devoluciones. La transferencia se calcula por semana de finalización, de lunes a domingo. El panel registra la transferencia simulada manualmente.
- La verificación de identidad es una aprobación administrativa de prueba. Los correos se ven en la campana y no salen del equipo.

## Desarrollo

React 19 y TypeScript componen la interfaz. Cloud Run usa Node.js con Supabase Auth y PostgreSQL. La API local usa SQLite. El empaquetado con esbuild genera la web y la copia de una sola página. La fuente Geist se sirve desde el proyecto y el paisaje de Santiago se dibuja en SVG.

- `src/Reserve.tsx`, `src/Santiago.tsx`, `src/Bookings.tsx` y `src/Admin.tsx` implementan las vistas.
- `src/types.ts` define el contrato. `src/offline.ts` implementa la variante portátil para una pestaña.
- `server/actions.mjs`, `server/store.mjs` y `server/schema.sql` contienen las reglas, las transacciones y las restricciones de persistencia.
- `npm test` comprueba tipos, compila y ejecuta las pruebas de API, persistencia e interacción con React mediante jsdom. Estas últimas no comprueban la apariencia en un navegador real.

`deploy/server.mjs` sirve la interfaz, administra las cookies y llama las funciones SQL con la identidad del usuario. Consulta los [límites de seguridad](SECURITY.md) antes de ampliar el piloto.
