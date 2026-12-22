# Límites de la prueba de concepto

**El prototipo está pensado para una presentación individual con información ficticia.** La API de desarrollo escucha en 127.0.0.1. No se debe exponer mediante un túnel, un proxy ni un servidor público.

La demo pública de QA admite visitas sin autenticación. El contenedor final incluye únicamente el servidor estático y el HTML de demostración. Solo acepta GET y HEAD en la raíz. La política de contenido limita los scripts y estilos a los generados en la compilación y bloquea el uso en marcos. Se solicita a los buscadores que excluyan la página. Cualquier persona con la URL puede ver los perfiles ficticios y simular sus acciones en su propio navegador.

## Controles implementados

- `server/http.mjs` limita los archivos servidos, el tamaño de las solicitudes y los orígenes admitidos. Las escrituras usan JSON y exigen el origen local exacto. La política de contenido limita recursos a la aplicación. No se solicitan permisos de cámara, micrófono ni ubicación.
- `server/actions.mjs` comprueba el rol indicado, las relaciones con cada reserva, la edad del prestador, su aprobación, los precios de catálogo y los estados permitidos. El cliente no define la comisión.
- `server/store.mjs` y `server/schema.sql` combinan transacciones, consultas parametrizadas e índices únicos para evitar asignaciones simultáneas y pagos duplicados en la simulación local.
- La interfaz presenta el texto de los usuarios como texto de React. Los enlaces de contacto se dirigen a WhatsApp tras una vista previa y una acción explícita. Se usan tarjetas de prueba predefinidas.
- El archivo portátil autoriza los scripts y estilos generados mediante una política de contenido con hashes. No requiere conexión para reservar. El enlace opcional a WhatsApp abre un servicio externo.

## Antes de atender a personas reales

| Prioridad | Límite observado | Criterio para el piloto |
| --- | --- | --- |
| Bloqueante | El selector controla el identificador de usuario y la API devuelve el estado completo para cambiar de perfil. | Eliminar el selector y el reinicio de demostración. Autenticar, derivar el usuario de la sesión en el servidor y devolver solo los datos autorizados por operación. Comprobar aislamiento entre cuentas. |
| Bloqueante | Las versiones local y portátil conservan los datos de prueba en el equipo. El almacenamiento del navegador se puede modificar. | Acordar qué datos son necesarios, cuándo se eliminan, quién accede y cómo se respaldan. No importar registros del prototipo. |
| Bloqueante | Pagos, verificaciones, avisos y transferencias son simulaciones. | Integrar verificación de identidad, pagos alojados por un proveedor y mensajería transaccional. Verificar eventos del proveedor, conciliación, reintentos e idempotencia antes de procesar dinero. |
| Alta | No hay controles operacionales de un sistema público. | Preparar HTTPS, sesiones seguras, límites de uso, gestión de secretos, auditoría, monitoreo, recuperación y revisión de dependencias. Validar accesibilidad y compatibilidad en equipos reales. |

La aprobación en *Personas* solo cambia el estado de la cuenta de prueba. No certifica la identidad ni comprueba documentos. El sistema no constituye una auditoría de seguridad ni una validación de cumplimiento.

Referencias de implementación de OWASP sobre [autorización](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) y [políticas de contenido](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html).
