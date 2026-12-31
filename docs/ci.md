# Calidad y despliegue de Sengo

El [flujo de GitHub Actions](../.github/workflows/quality.yml) publica automáticamente cada cambio aprobado de **develop** en [QA](https://sengo-qa.stepsapp.cl/). Para repetirlo sobre la punta actual, usar Actions → Calidad y despliegue de Sengo → Run workflow → develop.

| Evento | Pruebas y auditoría | SonarQube | Despliegue |
| --- | --- | --- | --- |
| Pull request, incluido uno de un fork | Sí | Aislado | Nunca |
| Push a develop | Sí | Obligatorio | Automático en QA |
| Push a main | Sí | Obligatorio | Nunca |
| Manual | Sí | Obligatorio | Solo develop |

## Verificación reproducible

Con Node 24 en la raíz del proyecto ejecutar

```sh
npm run security:git
npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
npm run check
npm audit --audit-level=high
```

La primera comprobación usa Git y Node sin instalar paquetes. Ejecuta Git desde `/usr/bin/git` en Linux y macOS o `C:/Program Files/Git/cmd/git.exe` en Windows para evitar binarios del proyecto en el PATH de npm. Examina las rutas de trabajo sin ignorar, los archivos versionados y los objetos de las referencias locales. En CI se descarga el historial completo. El [detector](../scripts/credentials.mjs) busca formatos conocidos, archivos de configuración y asignaciones de claves. Informa familia y ubicación sin imprimir valores. No cubre ramas eliminadas sin referencias, secretos de formatos desconocidos ni el contenido privado de los servicios. Una alerta exige revisión. Ante una exposición confirmada, rota o revoca primero la credencial y revisa los usos antes de limpiar el historial.

Se comprueban los límites entre capas, TypeScript, builds de demo y piloto, pruebas de dominio, HTTP y componentes, y contratos de PostgreSQL. Si el registro npm falla o devuelve alertas altas o críticas, el flujo se detiene.

- En la segunda compilación de prueba, Istanbul instrumenta el TS y TSX original antes de esbuild. Los contadores de cada proceso y JSDOM se reúnen con la cobertura del servidor de Node. El código instrumentado se genera en un directorio temporal separado de dist.
- El informe incluye cada archivo fuente y falla si algún TSX ejecutable queda sin probar. Los mínimos globales de TSX son 90 % de líneas, 85 % de funciones y 80 % de ramas. El informe LCOV se guarda siete días. El porcentaje de Sonar se calcula sobre su propio alcance y puede diferir.
- Para probar únicamente SQL ejecutar `npm run test:sql`. PGlite arranca en memoria, emula las funciones de Auth y el registro de tareas cron. Los contratos de alta y perfil se prueban sobre sus versiones de esquema y los demás al final de las migraciones. Las cuentas son ficticias. El planificador real, la entrega de correos y la configuración de Auth requieren verificación en un ambiente integrado.
- Para la prueba de aceptación simultánea del catálogo ejecuta `bash scripts/test-concurrency.sh` desde Linux o WSL con `initdb`, `pg_ctl` y `psql` en el PATH, con usuario sin privilegios. El script crea y retira un clúster temporal sin TCP, instala las migraciones y prueba también sesiones y cancelación del mural. Exige que PostgreSQL observe una conexión esperando a la otra. Se usa el [doble de Auth y cron](../scripts/fixtures/supabase.sql) exclusivamente en bases efímeras. No cargues ese archivo en Supabase.
- Para medir la agenda usa [`node scripts/measure-capacity.mjs`](../scripts/measure-capacity.mjs). Prepara 50 y 200 reservas ficticias en PGlite, mide latencia y tamaño JSON por rol y abre una segunda base desde un volcado comprimido en memoria. Añade `--diagnose` para comparar al mismo cliente con y sin publicaciones de mural activas. Los cambios de la comparación se revierten. La medición secuencial incluye la decodificación local. La red, la concurrencia, el costo y la recuperación de los servicios gestionados se evalúan aparte.
- Las pruebas de publicación sustituyen Google Cloud y las respuestas de red. Ejercitan el rechazo de imágenes ajenas, la promoción, la recuperación y los cambios concurrentes.

## Mural y avisos

- `node scripts/measure-capacity.mjs --compare` aplica hasta 017 en una base PGlite en memoria, crea 200 reservas, toma 40 lecturas por rol y aplica 018 sin cambiar los datos. Compara el JSON del mural de cuentas de referencia a una hora fija. Con `--diagnose` puedes aislar el costo conjunto de las publicaciones. No uses estos tiempos como latencia de red.
- `bash scripts/measure-board-postgres.sh` compara 017 y 018 en un clúster PostgreSQL temporal sin TCP. Requiere Linux o WSL, los binarios de PostgreSQL en PATH, `auto_explain` y Python 3. Tras cinco lecturas de calentamiento por versión mide 40 llamadas a la función de estado del mismo cliente. El plan se recoge en una conexión posterior. Compara el mural de 101 perfiles a las 08:00 de Santiago.
- Para añadir cuatro conexiones persistentes ejecuta `bash scripts/measure-board-postgres.sh --concurrent`. Cada titular tiene una reserva y ve los 20 avisos. Cada sesión calienta con cinco lecturas y ejecuta diez más. Los percentiles miden la función SQL, las lecturas por segundo incluyen la espera de los cuatro procesos locales de psql. Se excluyen la conexión, el calentamiento y la transferencia del JSON al navegador. Una respuesta incompleta o un error de consulta impiden dar la prueba por buena.
- [El contrato de horarios](../supabase/tests/board_hours.sql) contrasta el listado con la función puntual. Una oferta vigente debe conservar su hora aunque haya 60 bloques anteriores. Sin horario disponible el aviso histórico sigue visible a su titular.
- La [migración 018](../supabase/migrations/20261231191444_sengo_qa_018_horarios_mural.sql) cambia únicamente `atempo_private.board_state`. Antes de aplicarla comprueba la versión de la función, conserva su definición con `pg_get_functiondef` y compara la proyección candidata sin guardar datos de usuarios. Para revertir una regresión reinstala esa definición de 017 con una nueva migración. Mantén los privilegios revocados y verifica el resultado por rol. Las tablas y las escrituras son compatibles con ambas versiones.
- `node scripts/simulate-notices.mjs --demo` procesa dos avisos ficticios en memoria, simula un fallo temporal y vuelve a ejecutar el lote para comprobar idempotencia. `--once` procesa una sola pasada local con registro en `data/notice-simulation.sqlite`. Se puede programar cada minuto. No instala tareas, lee cuentas de QA ni envía correos.

### Dos cuentas en Chrome

El [ejecutor de interfaz](../scripts/qa-board-ui.mjs) necesita Node 24 con `import.meta.main`, Chrome y `playwright-core` (probado con 1.66.1). Instala el paquete en una carpeta temporal fuera del repositorio. Desde la raíz ejecuta `node scripts/qa-board-ui.mjs --qa <ruta-absoluta-al-paquete-playwright-core>`. El argumento apunta al directorio del paquete en node_modules. El destino es exclusivamente el dominio canónico de QA. La ejecución crea dos cuentas ficticias, una publicación y hasta dos reservas con pago simulado. Hazlo solo en un ensayo autorizado. Mantén abierta la consola y espera la confirmación de cada comando.

1. Usa `info` para identificar las cuentas del ensayo y `start` para completar ambas fichas. `locked` verifica que el prestador pendiente no puede publicar. Habilita únicamente su ficha de prueba en QA antes de continuar.
2. Ejecuta `publish`, `offer`, `accept` y `decline`. La simulación pendiente termina rechazada y no debe crear una reserva. Con `pay` simula la aprobación. `relog` cierra y vuelve a abrir ambas sesiones. `observe` contrasta la referencia, la hora, el contacto y los avisos.
3. Ejecuta `cancel` y `verify`. Para cubrir otro bloque del mismo día, usa `second` y repite desde `offer` hasta `verify`. El ejecutor distingue las ofertas por hora y comprueba el aviso de devolución por referencia. Al terminar, ejecuta `close`, retira la habilitación temporal y usa `exit` para salir de ambas cuentas y cerrar el navegador. Comprueba el estado final sin registrar alias, datos de contacto ni credenciales.
4. Ante un fallo revisa la etapa indicada. El contador de ofertas forma parte del nombre accesible de Mural. Si cambia un selector, corrígelo en el ejecutor local, usa `reload` para conservar los dos contextos y repite solo el paso pendiente. Verifica el estado antes de repetir una escritura.

## SonarQube

Por defecto se crea una instancia Community Build en la interfaz local del runner, se rota la contraseña inicial, se crea un proyecto privado y se emite un token de análisis. La imagen y las acciones están fijadas por digest o commit. El scanner importa el mismo LCOV y espera el Quality Gate hasta 420 segundos. Se comprueban además las vulnerabilidades y bloqueantes de todo el proyecto. Si no se pueden obtener las métricas o alguno de esos conteos supera cero, la entrega se detiene.

El resumen de cada ejecución queda en Actions. La instancia se destruye con el trabajo. Sin un servidor persistente no existe historial de incidencias ni una comparación fiable de código nuevo entre ejecuciones. Para activar ese historial, vincular un servidor con el proyecto y la rama principal develop, configurar el Quality Gate y habilitar el análisis desde CI. En SonarQube Cloud, evitar análisis automáticos duplicados.

| Configuración de GitHub | Alcance | Valor |
| --- | --- | --- |
| `SONAR_HOST_URL` | Variable del repositorio | URL HTTPS del servidor accesible al runner |
| `SONAR_PROJECT_KEY` | Variable del repositorio | Clave exacta asignada al proyecto |
| `SONAR_ORGANIZATION` | Variable del repositorio | Organización de SonarQube Cloud. Omitir en Server |
| `SONAR_TOKEN` | Secreto del repositorio | Token de análisis limitado a este proyecto |

Si se define la URL o la clave, se valida la configuración completa en los pushes y ejecuciones manuales. Los pull requests y Dependabot emplean la instancia aislada sin usar el secreto del servidor.

## Entrega a Google Cloud

1. Solo el job de publicación tiene permiso para solicitar un token OIDC. El proveedor del pool sengo-qa valida el repositorio y propietario por nombre e ID, la referencia develop, el workflow exacto, el entorno qa y el evento push o manual.
2. La cuenta sengo-qa-deploy tiene permiso de escritura en el repositorio de imágenes sengo-qa, uso de la cuenta de ejecución atempo-qa y un rol específico para actualizar el servicio atempo-qa en us-central1, proyecto stepsconsulting. No se guardan claves de Google en GitHub.
3. El flujo comprueba el SHA actual de develop antes de construir y justo antes de publicar. Construye el contenedor antes de autenticarse, publica la imagen y despliega por digest. Los nombres de las cuentas y del proveedor identifican recursos públicos de configuración.
4. El script crea una revisión con etiqueta temporal y sin tráfico. Comprueba los recursos del piloto, la separación de la demo y el rechazo de peticiones anónimas. Vuelve a verificar el tráfico antes de promover la revisión, comprueba el dominio público y restaura la revisión anterior si la nueva quedó activa y falló la verificación.
5. Los despliegues se serializan sin cancelar una promoción en curso. Si se interrumpe una ejecución, revisar tráfico y etiquetas antes de reintentar. Evitar publicaciones locales simultáneas. Los cambios SQL se aplican por separado. No hay destino de producción. Para 017 y la función de acceso sigue el [orden de entrega](../SECURITY.md#configuración-de-acceso-en-qa). Si el registro está abierto, prepara la clave compartida antes de publicar la revisión de Cloud Run. La promoción del contenedor por sí sola no actualiza la base ni la función.

Para mantener el control de los cambios, restringir quién puede escribir en develop y revisar los cambios en workflows, Dockerfile y scripts de publicación. Los permisos directos en IAM se administran fuera de GitHub.

## Mantenimiento

Las acciones se fijan a commits completos. Al actualizar una versión, comprobar el SHA en el repositorio del proveedor y revisar sus cambios, entradas y permisos. Consultar las guías de [cobertura de JavaScript y TypeScript](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/test-coverage/javascript-typescript-test-coverage), [Quality Gate](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/analysis-parameters/parameters-not-settable-in-ui), [OIDC en GitHub](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-google-cloud-platform) y [federación en Google Cloud](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines).
