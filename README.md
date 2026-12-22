# Atempo

Agenda web para solicitar un servicio de precio fijo y asignarlo al primer prestador verificado que acepte. Incluye vistas de cliente, prestador y administración para presentar el flujo completo en una reunión.

**Solo demostración.** Todos los perfiles son intercambiables. Usa datos ficticios. No ingreses datos bancarios ni documentos de identidad.

## Cómo abrirla

Con Node.js 24 y npm, ejecuta estos comandos desde la raíz del proyecto.

```sh
npm ci
npm test
npm start
```

Abre [Atempo en este equipo](http://127.0.0.1:4173/). El servidor escucha únicamente en la interfaz local. Para reconstruir e iniciar en un solo paso, usa `npm run demo`. Puedes cambiar el puerto con la variable `PORT`.

| Versión | Cómo usarla | Dónde guarda los cambios |
| --- | --- | --- |
| Web con API | Inicia el servidor y abre la dirección local. Puedes usar dos pestañas con perfiles distintos. | SQLite en `data/atempo.sqlite`. Cada pestaña recuerda su perfil y consulta los cambios cada cinco segundos. |
| Portátil | Abre con doble clic `dist/Atempo.html` después de compilar. Puedes llevar solo ese archivo a la reunión. | Una pestaña, con almacenamiento local del navegador cuando está disponible. Si se bloquea, los cambios duran hasta recargar o cerrar. |

Las versiones son independientes. El archivo portátil se genera con datos sintéticos y nunca incorpora la base local. La fecha de la muestra se actualiza al abrir una copia nueva o restaurar la demo.

## QA en Cloud Run

La dirección de la demo es [atempo-qa.stepsapp.cl](https://atempo-qa.stepsapp.cl/). El [enlace directo de Cloud Run](https://atempo-qa-438967441895.us-central1.run.app/) sirve la misma aplicación. Los navegadores guardan los datos por separado para cada dirección.

El contenedor publica la versión portátil. Cada navegador guarda su propio recorrido. Para mostrar una reserva a ambos lados, cambia de perfil en la misma pestaña. Usa siempre datos ficticios.

Con las dependencias instaladas y una sesión activa de Google Cloud CLI, ejecuta desde la raíz del repositorio el siguiente comando. En Windows, `gcloud.cmd` debe estar en el `PATH`.

```sh
npm run deploy:qa
```

El comando compila y ejecuta las pruebas. Si pasan, publica una revisión de acceso público de `atempo-qa` en `stepsconsulting`, región `us-central1`, con la cuenta de servicio de QA. Puedes revisar los archivos que se enviarán con `gcloud meta list-files-for-upload .` antes de publicar.

La identidad del contenedor no necesita roles de proyecto para servir el HTML. Para publicar desde tu equipo usa tu sesión personal de `gcloud auth login`. Mantén las credenciales de Google fuera del repositorio y de la imagen. El mapeo del dominio se conserva al actualizar el mismo servicio.

Comprueba que la URL HTTPS devuelva 200 en `/` y 404 en `/api/state`. El servidor de QA se puede probar en local con `node deploy/server.mjs` tras compilar. El puerto predeterminado es 8080.

## Demostración de tres minutos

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
- Precio y comisión se fijan al solicitar. El pago simulado se registra al crear la solicitud. Una cancelación antes de finalizar revierte el total. Deben acordarse el momento del cobro, las penalidades y el plazo de devolución.
- La recaudación se muestra por semana del cargo descontando sus devoluciones. La transferencia se calcula por semana de finalización, de lunes a domingo. El panel registra la transferencia simulada manualmente.
- La verificación de identidad es una aprobación administrativa de prueba. Los correos se ven en la campana y no salen del equipo.

## Desarrollo

React 19 y TypeScript componen la interfaz. La API usa Node.js y SQLite. El empaquetado con esbuild genera la web y la copia de una sola página. La fuente Geist se sirve desde el proyecto y el paisaje de Santiago se dibuja en SVG.

- `src/Reserve.tsx`, `src/Santiago.tsx`, `src/Bookings.tsx` y `src/Admin.tsx` implementan las vistas.
- `src/types.ts` define el contrato. `src/offline.ts` implementa la variante portátil para una pestaña.
- `server/actions.mjs`, `server/store.mjs` y `server/schema.sql` contienen las reglas, las transacciones y las restricciones de persistencia.
- `npm test` comprueba tipos, compila y ejecuta las pruebas de API, persistencia e interacción con React mediante jsdom. Estas últimas no comprueban la apariencia en un navegador real.

Para el piloto multiusuario recomiendo conservar React y la API modular, pasar a PostgreSQL, separar los datos por sesión y reemplazar las simulaciones por integraciones con proveedores. Consulta los [límites de seguridad](SECURITY.md) antes de preparar un entorno compartido.
