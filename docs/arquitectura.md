# Arquitectura de Sengo

La aplicación web comparte las mismas pantallas entre el piloto de Cloud Run, la API de desarrollo y la demostración portátil. Cada entrada elige los servicios que necesita al arrancar. El servidor de QA y el de desarrollo siguen teniendo persistencia y credenciales independientes.

## Dónde hacer un cambio

| Carpeta | Responsabilidad | Ejemplos |
| --- | --- | --- |
| `src/domain` | Modelos, cálculos y reglas sin React, red ni almacenamiento del navegador | Anticipación de reservas, cierre semanal, crecimiento, presupuesto de nube |
| `src/application` | Contratos de servicios y errores que comparten las pantallas y los adaptadores | `Agenda`, `Http`, `KeyValueStore`, `SessionError` |
| `src/infrastructure` | Adaptadores para recursos externos | HTTP del piloto, pausas por ruta, telemetría, descargas y demo sin conexión |
| `src/shared` | Componentes, contratos de pantalla y contexto de servicios | Modal, avisos, `ScreenProps`, `useServices` |
| `src/features` | Funcionalidades con componentes y estilos propios | Reservas, prestadores, pagos, mural, administración y simulador |
| `src/app` | Composición, navegación y ciclo de vida de la sesión | `main.tsx`, `pilot.tsx`, `App.tsx` |
| `deploy` | Servidor de Cloud Run y adaptadores de pago | Sesión, origen, límites de uso y llamadas a Supabase |
| `server` | API local y datos de ejemplo | SQLite, semilla de la demostración y pruebas |
| `supabase` | Funciones, políticas y migraciones de PostgreSQL | Reservas, liquidaciones, auditoría y permisos del simulador |

## Inyección y ciclo de vida

Se usan fábricas tipadas y un proveedor React por raíz. Las dependencias que requiere cada adaptador se pasan por parámetros. En las pantallas se accede al contrato desde `useServices()`. Un proveedor ausente produce un error explícito. La construcción es síncrona y no necesita decoradores, reflexión ni identificadores de servicio globales.

- `pilot.tsx` crea los servicios del piloto e inyecta el simulador como componente del resumen. El cliente de sesión, los formularios y la agenda comparten la pausa de HTTP de esa raíz.
- `main.tsx` crea los servicios de demostración. La versión local usa la API de desarrollo y la portátil guarda la agenda de ejemplo en el navegador.
- Una operación rechazada por sobrecarga no se vuelve a enviar automáticamente. Al actualizar la agenda se valida que la respuesta corresponda al titular y al perfil de la sesión.
- La preferencia de rol de QA se considera una sugerencia. Los permisos los decide el servidor. La telemetría de navegación conserva el ciclo de vida de la pestaña y se limpia al cerrar sesión.

Si se necesita otra implementación de agenda, agregar el adaptador en `infrastructure`, implementar `Agenda` y elegirlo en la entrada correspondiente. Sustituir HTTP en pruebas mediante `createHttp(request)`. Los ejemplos de cambios de rol, errores y aislamiento entre instancias están en [services.test.mjs](../tests/services.test.mjs).

## Cómo añadir una funcionalidad

1. Definir la regla de negocio y probar sus casos límite directamente en Node. Colocar los contratos compartidos en `application`.
2. Implementar los adaptadores y conectarlos en `app`. Mantener el dominio independiente de recursos externos.
3. Añadir la pantalla y sus estilos en `features/<funcionalidad>`. Reutilizar los controles de `shared`. No acceder directamente a la red ni al almacenamiento de la pestaña desde las pantallas.
4. Revisar permisos en el servidor y en PostgreSQL, incluidas pruebas de denegación. El ocultamiento de controles solo afecta a la presentación.
5. Ejecutar `npm run check` y `npm audit --audit-level=high`. Si se cambia la estructura de carpetas, comprobar también `gcloud meta list-files-for-upload .`. El despliegue contrasta cada ruta con `scripts/upload.mjs`.

## Límites automáticos

El control de arquitectura analiza importaciones de TypeScript, detecta ciclos, referencias que rompen las capas, archivos fuera de las carpetas admitidas y módulos sin uso. El empaquetado revisa el grafo de esbuild y falla si aparece código o CSS del simulador privado en una demo, o persistencia portátil en el piloto. El análisis de importaciones no sustituye a la revisión de seguridad ni al análisis de SonarQube.

El código de la interfaz del piloto se puede descargar antes de iniciar sesión. Por eso el simulador no incluye titulares autorizados, importes privados ni secretos dentro del paquete. Los supuestos solo se reciben con el estado autorizado en PostgreSQL. Los cambios del simulador privado se descartan al salir. El simulador de lanzamiento general es independiente y admite guardar valores locales por cuenta.

## Evolución de la infraestructura

Conservar PostgreSQL como fuente de verdad para reservas, cobros y liquidaciones. Antes de una campaña, medir tiempos p95, errores, uso de conexiones, CPU y memoria bajo carga representativa. Optimizar consultas y paginar el mural antes de ampliar el plan. Evaluar Redis para consultas públicas repetidas con caducidad e invalidación. Evitar información de cuentas, reservas privadas y saldos en esa caché.

Cloud SQL para PostgreSQL permite conservar el motor. Una migración requiere inventariar Auth, permisos, funciones, almacenamiento y llamadas RPC dependientes de Supabase. Probar la restauración y la conciliación en un entorno aislado, medir costos completos y preparar reversión antes de cambiar tráfico. Para lectura en vivo o sin conexión se puede evaluar una copia de lectura del mural en Firestore. La proyección de lecturas por documento no incluye el costo de mantener ambas bases sincronizadas.

El panel compara presupuestos orientativos. Distingue usuarios activos de clientes que reservan y permite modificar la conversión, el uso del mural y los costos adicionales. Sus cambios de plan son hipótesis de gasto. La capacidad real se valida por separado.
