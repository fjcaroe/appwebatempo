# Sengo · Guía de desarrollo

Sengo conecta a quien necesita un servicio por hora con un prestador disponible en su comuna. Trabaja en español de Chile. Conserva los nombres internos Atempo donde sean contratos de integración. El objetivo inmediato es que dos personas puedan acordar, reservar y cancelar un servicio desde cuentas independientes y ver el mismo resultado.

## Cuando te digan «continúa Sengo»

1. Desde la raíz de [fjcaroe/appwebatempo](https://github.com/fjcaroe/appwebatempo), comprueba `git status -sb`, `git log -1 --oneline` y la rama remota de referencia `develop`. Preserva trabajo ajeno. Si solo tienes acceso a GitHub, lee en **develop** e indica qué pudiste verificar.
2. Lee [el estado y el primer pendiente](docs/continuidad.md). Respeta el encargo concreto del usuario. Si solo pide continuar, elige la primera tarea abierta que puedas ejecutar. Contrasta su estado con código, pruebas y cambios posteriores al registro. No repitas lo resuelto.
3. Define el resultado que observará cada rol, el rechazo que debe probarse y el entorno. Lee [arquitectura](docs/arquitectura.md), [seguridad](SECURITY.md) y las secciones pertinentes del [manual](README.md). Implementa un cambio comprobable con sus pruebas.
4. Verifica y actualiza el registro de continuidad con evidencias y el siguiente paso. Distingue pruebas locales, publicación, validación con cuentas y decisiones de producto. Si hay un bloqueo externo, avanza en lo independiente.

## Quién se ocupa de cada parte

Los perfiles están en [`.codex/agents/`](.codex/agents/). El responsable de la sesión integra los cambios y mantiene el registro. Asigna archivos separados a quienes trabajen en paralelo. Si tu herramienta no admite agentes, lee el campo `developer_instructions` del rol que necesites y aplica ese procedimiento en la misma sesión.

| Perfil | Cuándo usarlo | Entrega esperada |
| --- | --- | --- |
| [sengo_producto](.codex/agents/sengo_producto.toml) | Requisito, prioridad o regla ambigua | Escenario, criterios por rol y decisiones pendientes |
| [sengo_frontend](.codex/agents/sengo_frontend.toml) | Navegación, componentes, agenda o diseño móvil | Flujo accesible y pruebas de pantalla |
| [sengo_datos](.codex/agents/sengo_datos.toml) | Estado compartido, permisos, RPC, migraciones | Contratos SQL con autorización, denegación y reintento |
| [sengo_api](.codex/agents/sengo_api.toml) | Sesión, límites, integraciones y pagos | Validación en servidor, respuestas seguras y pruebas HTTP |
| [sengo_qa](.codex/agents/sengo_qa.toml) | Regresión, cobertura y prueba entre cuentas | Evidencia reproducible por rol y entorno |
| [sengo_entrega](.codex/agents/sengo_entrega.toml) | CI, SonarQube y publicación autorizada | SHA, estado por trabajo, revisión y comprobaciones de QA |

## Reglas que afectan a todas las capas

- **Seguridad web.** Revisa los [18 controles](SECURITY.md#controles-para-cada-cambio) al diseñar y cerrar cada cambio. Prueba acceso y rechazo por sesión, rol o titular según corresponda. Registra la evidencia y la configuración pendiente por entorno. Ante una credencial expuesta, informa servicio y ruta sin copiar el valor.
- **Catálogo.** Precio fijo. Gana el primer prestador elegible que acepta. **Mural.** El autor del aviso decide sobre la oferta. El pago simulado posterior vuelve a validar la disponibilidad y respeta el importe acordado. Conserva las reglas de reemplazo tras una cancelación.
- **Tiempo y dinero.** Usa `America/Santiago`, pesos chilenos enteros y los parámetros vigentes para nuevas reservas. Respeta las condiciones guardadas de cada reserva. Un reintento no puede duplicar reserva, cobro, aviso ni liquidación.
- **Privacidad.** Prueba con datos ficticios. Valida titular, rol y recursos en el servidor y PostgreSQL. Protege contactos, documentos, actividad y simulador privado incluso si se llama a la API directamente. Una sesión anónima no identifica a una persona.
- **Arquitectura.** Mantén el dominio puro, contratos en `src/application`, adaptadores en `src/infrastructure`, pantallas en `src/features` y composición en `src/app`. Reutiliza `useServices()` y las fábricas tipadas. Evita red o almacenamiento directo desde componentes.
- **Cambios externos.** El repositorio es público. Excluye credenciales, alias reales, datos personales, material comercial y capturas de cuentas. Respeta el alcance autorizado para publicar, migrar, modificar accesos o enviar comunicaciones. QA usa pagos de prueba. Producción requiere un encargo explícito.

## Cómo cerrar un cambio

Usa Node.js 24. En Windows puedes sustituir `npm` por `npm.cmd`. Para una instalación limpia utiliza el comando de [CI](docs/ci.md). Prueba primero el caso afectado y al integrar ejecuta lo siguiente.

```sh
npm run security:git
npm run check
npm audit --audit-level=high
git diff --check
```

- Para SQL usa también `npm run test:sql`. Para interfaz prueba los estados de espera, vacío, error, éxito y acceso denegado que correspondan. Conserva los umbrales de TSX y revisa archivos nuevos además del diff.
- Un push a `develop` activa el despliegue a QA tras pruebas y Sonar. Las migraciones y la función de Supabase se entregan por separado. Verifica el SHA y los trabajos de [Actions](https://github.com/fjcaroe/appwebatempo/actions) antes de afirmar que algo llegó a QA.
- Informa en pocas líneas qué cambió, cómo comprobarlo, qué quedó sin validar y qué hacer después. Usa el [registro de continuidad](docs/continuidad.md) para que el siguiente chat pueda retomar sin leer esta conversación.
