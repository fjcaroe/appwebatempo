# Calidad y despliegue de Sengo

La definición está en [quality.yml](../.github/workflows/quality.yml). La publicación en QA se solicita desde **Actions → Calidad y despliegue de Sengo → Run workflow → develop**. Se verifica el mismo SHA durante las tres etapas. Al iniciar la publicación, una ejecución antigua falla si `develop` ya avanzó.

| Evento | Compilar y probar | SonarQube | Publicar |
| --- | --- | --- | --- |
| Pull request interno o push a `develop` o `main` | Sí | Al configurar el análisis | Nunca |
| Pull request desde un fork o de Dependabot | Sí | Se omite para proteger el token | Nunca |
| Ejecución manual en `develop` | Sí | Obligatorio | Solo con ambas etapas aprobadas y el entorno `qa` habilitado |
| Ejecución manual en otra referencia | Sí | Se omite | Nunca |

## Reproducir la verificación local

Usar Node 24 y ejecutar desde la raíz del repositorio.

```sh
npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
npm run check
npm audit --audit-level=high
```

La auditoría consulta el registro npm. Un hallazgo alto o crítico, o un error al consultar el registro, impide avanzar en CI. Revisar las dependencias y el cambio del lockfile antes de aplicar una actualización.

El flujo guarda exclusivamente `coverage/lcov.info` por siete días. El informe mide las fuentes ejecutadas directamente por Node. Las pruebas que ejercitan la interfaz compilada verifican el comportamiento, pero su cobertura no se atribuye al TSX original. Los archivos de aplicación conservan su lugar en el análisis aunque falte cobertura. Las pruebas SQL de Supabase requieren una instancia de prueba y quedan fuera de este flujo.

## Activar SonarQube

Crear o enlazar el proyecto en el servicio de análisis autorizado y habilitar el análisis desde CI. Para SonarQube Cloud, desactivar el análisis automático duplicado. Configurar la rama principal y elegir una edición que admita los análisis de ramas y pull requests usados por el equipo.

| Configuración de GitHub | Alcance | Valor |
| --- | --- | --- |
| `SONAR_HOST_URL` | Variable del repositorio | URL HTTPS del servidor accesible al runner |
| `SONAR_PROJECT_KEY` | Variable del repositorio | Clave exacta asignada al proyecto |
| `SONAR_ORGANIZATION` | Variable del repositorio | Organización de SonarQube Cloud. Omitir en Server |
| `SONAR_TOKEN` | Secreto del repositorio | Token de análisis limitado a este proyecto |

En CI, definir la URL o la clave activa la validación de la configuración completa. Una ejecución manual en `develop` exige la configuración incluso si las variables están vacías. El scanner espera hasta 420 segundos por el Quality Gate. Un resultado negativo, un error de análisis o el vencimiento del plazo bloquean el despliegue. El umbral de cobertura y los criterios de duplicación, seguridad y mantenibilidad se fijan en el servidor. Revisar la línea base real antes de exigir porcentajes sobre código nuevo.

## Preparar el entorno qa

1. Proteger `develop`, exigir revisión del código y de los workflows y marcar la compilación y pruebas como control obligatorio. Configurar en GitHub el entorno `qa`, restringirlo a `develop` y definir revisores de despliegue.
2. Configurar la federación de identidades de Google Cloud con GitHub Actions. Limitar la confianza a los identificadores numéricos de propietario y repositorio, a `refs/heads/develop`, al workflow `.github/workflows/quality.yml`, al evento manual y al entorno `qa`. Verificar la asignación de los atributos usados en las condiciones.
3. Autorizar la suplantación de una cuenta de despliegue dedicada mediante la federación. Limitar sus permisos al despliegue desde fuentes, la lectura del estado y gestión del tráfico de QA y el uso de la cuenta de ejecución correspondiente. Separar las identidades del despliegue, la compilación y el servicio.
4. Definir en el entorno `qa` la variable `GCP_WORKLOAD_IDENTITY_PROVIDER` con la ruta completa del proveedor y `GCP_QA_DEPLOYER` con el correo de la cuenta de despliegue. La autenticación usa OIDC y credenciales temporales. Solo la etapa de publicación solicita `id-token: write`.
5. Solicitar la ejecución manual. Revisar los resultados de pruebas, auditoría y Sonar antes de aprobar el entorno. La etapa ejecuta `npm run deploy:qa` contra `stepsconsulting / us-central1 / atempo-qa`. Evitar despliegues locales simultáneos mientras cambia el tráfico.

El control de GitHub solo cubre publicaciones desde el workflow. Para exigirlo en todas las publicaciones, limitar en IAM quién puede desplegar directamente y mantener un procedimiento de emergencia auditado. Si se interrumpe una publicación, verificar la revisión y el tráfico en Cloud Run antes de reintentar. El flujo no ejecuta migraciones ni apunta a producción.

## Mantenimiento

Las acciones se fijan a commits completos. Al actualizar una versión, comprobar el SHA en el repositorio del proveedor y revisar sus cambios, entradas y permisos. Consultar las guías de [cobertura de JavaScript y TypeScript](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/test-coverage/javascript-typescript-test-coverage), [Quality Gate](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/analysis-parameters/parameters-not-settable-in-ui), [OIDC en GitHub](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-google-cloud-platform) y [federación en Google Cloud](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines).
