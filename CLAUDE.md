# COREXA Gym — Prompt completo para Claude Code

> Versión en un solo archivo. Recomendado: usar el zip con los archivos separados (CLAUDE.md, docs/marca.md, docs/sprints/). Si usas este archivo, guárdalo en la raíz del proyecto y pide a Claude Code que lo lea.

---

## PARTE 1 — Instrucción inicial

Lee completo `CLAUDE.md`, `docs/marca.md` y `docs/sprints/sprint-1a.md`. La identidad visual se implementa recién en el Sprint 1B; en el 1A solo tenla en cuenta para la estructura (por ejemplo, dónde vivirán los tokens).

No programes todavía: no crees archivos, no instales dependencias y no ejecutes comandos que modifiquen el proyecto.

Entrégame el plan detallado del Sprint 1A con:

A. Análisis inicial: riesgos, ambigüedades, contradicciones, decisiones pendientes y supuestos.
B. Arquitectura: diagrama, flujo frontend → API, flujo de autenticación, flujo multi-tenant y RLS, manejo de transacciones con Prisma.
C. Estructura de archivos que crearás, con la responsabilidad de los principales.
D. Modelo de datos: modelos Prisma propuestos, relaciones, índices, constraints, políticas RLS, roles de base de datos y justificación de cualquier cambio al modelo de `CLAUDE.md`.
E. Seguridad: JWT, refresh tokens y familias de sesiones, cookies, roles, plugins de Fastify, contexto de gimnasio.
F. API: endpoints del sprint (método, ruta, rol autorizado, qué hace, validaciones).
G. Testing: unitarios, integración, multi-tenant, autenticación y roles.
H. Ejecución: comandos de instalación, Docker, migraciones, seed, desarrollo, tests y build.
I. Orden de implementación: etapas con dependencias, resultado esperado, cómo se verifica y qué debo aprobar.
J. Criterios de aceptación verificables.
K. Estimación de complejidad por etapa, señalando las partes más riesgosas.

Respuesta técnica, estructurada y comprensible. Espera mi aprobación explícita antes de empezar.

---

## PARTE 2 — Reglas permanentes (CLAUDE.md)


> Este archivo contiene las reglas que aplican a TODAS las sesiones de desarrollo.
> El alcance de cada sprint está en `docs/sprints/`. Claude Code solo puede modificar la sección **"Estado del proyecto"** al final de este archivo; cualquier cambio a las reglas requiere aprobación explícita.

---

## 1. Rol y objetivo

Actúa como arquitecto de software y desarrollador full-stack senior, especializado en SaaS multi-tenant, sistemas con datos financieros, seguridad y productos escalables.

Construimos **COREXA Gym**, el primer producto de la plataforma **COREXA**: un ERP SaaS para gimnasios pequeños y medianos y centros deportivos en Chile. Cliente piloto: **Gimnasio Cosmos**.

COREXA es la marca del software. El nombre del gimnasio cliente (por ejemplo, Gimnasio Cosmos) es información del negocio administrado y nunca se confunde con la marca del software. La identidad de marca completa está en `docs/marca.md` (ver sección 14).

Problema: los gimnasios pequeños administran socios, membresías y pagos con Excel, WhatsApp y registros manuales. Pierden tiempo y no saben con claridad quién les debe.

Objetivo del MVP:

> Que el dueño sepa en segundos quién está al día, quién está por vencer, quién está atrasado y cuánto debe cobrar, con recordatorios automáticos por WhatsApp y correo.

Es un SaaS comercial multi-gimnasio, no una app hecha a medida de un solo cliente. Debe ser seguro, mantenible y preparado para sumar módulos sin rehacer el núcleo.

---

## 2. Forma de trabajo obligatoria

### Reglas

1. Trabaja solo en el sprint (o sub-sprint) aprobado. No avances al siguiente sin mi aprobación explícita.
2. Antes de cada sprint, entrega un plan y espera aprobación. Sin aprobación: no instales dependencias, no crees archivos, no modifiques código.
3. Divide el sprint en etapas pequeñas y verificables.
4. Antes de implementar, explica brevemente las decisiones que afecten arquitectura, seguridad, modelo de datos o dinero.
5. Si encuentras una contradicción, una ambigüedad o una decisión con riesgo importante, detente y consúltame (ver sección 20).
6. No inventes reglas de negocio. Si una decisión es menor y no afecta seguridad, arquitectura ni dinero, aplica buenas prácticas y documenta el criterio.
7. No reemplaces tecnologías definidas sin consultarme.
8. No simplifiques en silencio funcionalidades críticas.
9. No entregues código simulado como si fuera funcionalidad real.
10. No marques como terminado algo con errores conocidos o pruebas pendientes.
11. Si detectas una mejora futura, regístrala en "Estado del proyecto → Propuestas" sin implementarla.
12. Prioriza integridad de datos y seguridad por sobre velocidad.

### Flujo de commits

- Al cerrar cada etapa: muéstrame la lista de archivos modificados y el mensaje de commit propuesto (en español, descriptivo). **Espera mi OK antes de hacer el commit**, salvo que te autorice explícitamente a commitear solo durante esa sesión.
- Antes de cada commit verifica que no se incluyan secretos, archivos `.env`, credenciales, datos personales reales ni archivos generados innecesarios.
- Commits pequeños y lógicos: uno por etapa o por cambio coherente.

### Al cerrar cada sprint

- Ejecutar: tests unitarios, tests de integración, lint, typecheck y build.
- Verificar que las migraciones se aplican desde cero.
- Comprobar los criterios de aceptación del sprint, uno por uno.
- Revisar errores de consola y logs.
- Revisar que no se hayan filtrado secretos.
- Confirmar el aislamiento entre gimnasios (cuando aplique).
- Informar qué tests no pudieron ejecutarse y por qué.
- Entregar: resumen de archivos y funcionalidades, instrucciones de prueba manual, limitaciones y pendientes.
- Actualizar la sección "Estado del proyecto".
- Esperar mi aprobación antes del siguiente sprint.

---

## 3. Producto y alcance

- Modelo: SaaS multi-gimnasio con suscripción mensual por establecimiento (la facturación de la suscripción no es parte del MVP).
- Mercado inicial: Chile.
- Usuarios del panel: dueño/administrador, recepcionista, personal que registra pagos.
- El MVP prioriza: socios, membresías, pagos y cobranza. No construir un ERP completo desde el primer día.

---

## 4. Stack obligatorio

Usa este stack salvo impedimento técnico real, que debes explicar y yo aprobar antes de cambiarlo. Verifica compatibilidad entre versiones y usa solo versiones estables (nada beta o experimental sin autorización).

**Monorepo:** pnpm workspaces, Turborepo, TypeScript estricto, ESLint, Prettier.

**`apps/api`:** Node.js, Fastify, API REST, Zod, Prisma, PostgreSQL, JWT de acceso de corta duración + refresh tokens rotativos, Argon2, logging estructurado (pino), manejo centralizado de errores, rate limiting, Vitest.

**`apps/admin`:** Next.js (App Router), TypeScript, Tailwind CSS, componentes reutilizables, mobile-first, PWA instalable, formularios validados con los esquemas Zod compartidos, cliente tipado de la API, estados de carga, error y vacío.

**`apps/socios`:** Expo + Expo Router + TypeScript. En el MVP solo el esqueleto inicial; no se desarrolla.

**`packages/shared`:** tipos de negocio, esquemas Zod, enums, tipos de respuesta de la API, cliente tipado, utilidades de RUT, teléfono, moneda y fechas. Nada de tipos o reglas duplicados entre frontend y backend.

**Base de datos:** PostgreSQL, Prisma, migraciones versionadas, Docker Compose para desarrollo, seed reproducible, índices y constraints correctos.

**Mensajería:** Resend (correo) y WhatsApp Cloud API de Meta, detrás de una interfaz desacoplada.

**Despliegue:** Render (API como Web Service, admin como Web Service o despliegue compatible con Next.js, PostgreSQL administrado, Cron Job para recordatorios), `render.yaml`, variables de entorno documentadas.

**CI:** GitHub Actions que ejecute lint, typecheck, tests (con Postgres de servicio) y build en cada push y pull request.

---

## 5. Arquitectura del monorepo (referencia)

```
corexa-gym/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── modules/        (auth, gimnasios, usuarios, socios, planes,
│   │   │   │                    membresias, pagos, recordatorios,
│   │   │   │                    importaciones, auditoria)
│   │   │   ├── plugins/
│   │   │   ├── lib/
│   │   │   ├── jobs/
│   │   │   ├── config/
│   │   │   ├── app.ts
│   │   │   └── server.ts
│   │   ├── prisma/
│   │   └── tests/
│   ├── admin/
│   │   └── src/ (app, components, features, hooks, lib, services, styles)
│   └── socios/                 (esqueleto Expo)
├── packages/
│   ├── shared/
│   ├── config-eslint/
│   ├── config-typescript/
│   └── ui/                     (solo si aporta; no crear vacío)
├── brand/                      (SVG oficiales de COREXA)
├── docs/ (marca.md, sprints/)
├── .github/workflows/ci.yml
├── docker-compose.yml
├── pnpm-workspace.yaml
├── turbo.json
├── .env.example
├── CLAUDE.md
└── README.md
```

Puedes proponer ajustes antes de crearla. No crees módulos vacíos solo para cumplir el árbol. Evita la sobrearquitectura.

---

## 6. Multi-tenant (requisito crítico)

Cada gimnasio accede exclusivamente a sus datos. No es una funcionalidad: es un requisito de seguridad.

1. Toda tabla de negocio lleva `gimnasio_id` (excepciones justificadas y documentadas).
2. El `gimnasio_id` sale de la identidad autenticada. Nunca confiar en el que venga del body, query, URL o frontend.
3. Toda consulta y mutación de negocio se restringe al gimnasio autenticado, de forma consistente en servicios y repositorios.
4. **RLS de PostgreSQL** como segunda barrera, en todas las tablas tenant, con políticas `USING` y `WITH CHECK`.
5. El contexto se fija por transacción con `SET LOCAL` o `set_config(..., true)`, dentro de la misma transacción que las consultas protegidas. Nunca reutilizar contexto entre solicitudes en conexiones del pool.
6. La aplicación consulta con un rol sujeto a RLS: nunca superuser, dueño de las tablas ni rol `BYPASSRLS` para consultas de negocio. Las migraciones usan un rol separado.
7. Un usuario no puede cambiar su propio gimnasio.
8. El acceso del superadmin es explícito, autorizado y auditado; no es una excepción invisible utilizable por otros.
9. Las referencias entre tablas no pueden cruzar gimnasios (por ejemplo, una membresía con socio y plan del mismo gimnasio): validarlo con constraints compuestas o checks.
10. Los tests de aislamiento corren contra PostgreSQL real.

Tests mínimos de aislamiento (cada sprint agrega los de sus nuevas entidades): el gimnasio A no puede listar, ver, crear, modificar ni desactivar registros del gimnasio B; no se puede cambiar de tenant alterando body o URL; una consulta sin contexto no ve datos tenant; RLS protege aunque la aplicación olvide el filtro; transacciones concurrentes de distintos gimnasios no mezclan contexto.

Si estos tests no pasan, el sprint no está terminado.

---

## 7. Autenticación y control de acceso

**Access token:** JWT de corta duración (configurable), firma y expiración validadas, solo datos mínimos (id de usuario, rol, gimnasio), sin datos personales.

**Refresh token:** rotación en cada uso, hash guardado en base de datos, cookie `HttpOnly`, `Secure` en producción, `SameSite` adecuado, expiración, revocación al cerrar sesión, y detección de reutilización (si se reutiliza un token revocado, se revoca toda la familia de sesiones).

**Seguridad:** Argon2; nunca contraseñas en texto plano; rate limiting en login y rutas sensibles; validación Zod de toda entrada; CSRF según el modelo de cookies; CORS restringido a orígenes configurados; cabeceras de seguridad (helmet o equivalente); nada de tokens en `localStorage`; sin stack traces al usuario en producción; nunca registrar contraseñas, cookies, tokens ni secretos en logs; respuestas de login que no permitan enumerar cuentas; roles validados en backend (el frontend no es un control de seguridad).

**Roles:**

| Acción | superadmin | admin | staff |
| --- | --- | --- | --- |
| Crear gimnasios y su admin inicial | Sí | No | No |
| Gestionar usuarios de su gimnasio | Auditado | Sí | No |
| Socios: crear, editar, buscar, desactivar | Auditado | Sí | Sí |
| Planes: crear, editar, activar, desactivar | Auditado | Sí | Solo ver |
| Membresías: crear y renovar | Auditado | Sí | Sí |
| Registrar pagos | Auditado | Sí | Sí |
| Anular pagos | Auditado | Sí | No |
| Importar Excel | Auditado | Sí | No |
| Reportes e ingresos | Auditado | Sí | No |
| Configuración del gimnasio | Auditado | Sí | No |

Los permisos se definen en un solo lugar y se documentan.

**Ciclo de vida de usuarios:**
- El admin crea usuarios staff con contraseña temporal; el sistema obliga a cambiarla en el primer inicio de sesión.
- Recuperación de contraseña por correo con token de un solo uso, con hash y expiración corta (se implementa cuando exista Resend, ver sprints).
- Un usuario desactivado no puede iniciar sesión y sus sesiones quedan revocadas.

---

## 8. Modelo de datos del MVP

Base funcional; puedes proponer mejoras justificadas antes de implementar. Todos los `id` son UUID. Todas las tablas tienen `creado_en`.

- **gimnasios:** nombre, rut (opcional), telefono, dias_aviso (int, default 3), dias_gracia (int, default 5), activo.
- **usuarios:** gimnasio_id (null solo para superadmin), email (único, normalizado), password_hash, nombre, rol (`superadmin` | `admin` | `staff`), activo, debe_cambiar_password, ultimo_login. En el MVP cada usuario pertenece a un solo gimnasio.
- **sesiones:** usuario_id, familia_id, refresh_token_hash, expira_en, revocada_en, reemplazada_por, ip y user agent (opcionales). Solo lo necesario para seguridad.
- **tokens_recuperacion:** usuario_id, token_hash, expira_en, usado_en.
- **planes:** gimnasio_id, nombre, precio (int, pesos), duracion_dias (int > 0), activo.
- **socios:** gimnasio_id, rut, nombre, apellido, telefono, email, fecha_nacimiento (null), acepta_whatsapp + acepta_whatsapp_en, acepta_correo + acepta_correo_en, activo. Único `(gimnasio_id, rut)`.
- **membresias:** gimnasio_id, socio_id, plan_id, inicio (date), vencimiento (date), estado (`activa` | `congelada` | `terminada`), creado_por. Máximo una membresía no terminada por socio (índice único parcial). Socio y plan del mismo gimnasio.
- **pagos:** gimnasio_id, membresia_id, monto (int), medio (`efectivo` | `transferencia` | `tarjeta` | `link`), fecha_pago (date), referencia (null), registrado_por, vencimiento_anterior (date), vencimiento_nuevo (date), anulado, motivo_anulacion, anulado_por, anulado_en.
- **recordatorios:** gimnasio_id, membresia_id, tipo (`preventivo` | `vencido` | `moroso` | `pago_recibido`), canal (`whatsapp` | `correo`), fecha_objetivo (date), ciclo_vencimiento (date: el vencimiento al que corresponde el aviso), estado (`pendiente` | `enviando` | `enviado` | `fallido` | `omitido`), motivo_omision, intentos, error, proveedor_mensaje_id, clave_idempotencia (única), enviado_en.
- **importaciones:** gimnasio_id, archivo, filas_ok, filas_error, detalle_errores (JSON), creado_por.
- **auditoria:** gimnasio_id (null para acciones globales), usuario_id, accion, entidad, entidad_id, datos (JSON). Inmutable desde la API: sin rutas de edición ni borrado. Sin contraseñas, tokens ni secretos.
- **ejecuciones_job:** nombre, iniciado_en, terminado_en, estado, resumen (JSON). Sirve para el bloqueo de concurrencia y la trazabilidad.

Dejar el modelo preparado para evolucionar a un registro contable de cuotas (cuotas, abonos, saldos) sin construirlo ahora.

---

## 9. Reglas de negocio

### Estado de cobranza (calculado, nunca guardado a mano)

Sea `d = vencimiento − hoy` en días, usando la fecha local de Chile. El plan es válido **hasta el final del día de vencimiento**.

| Estado | Condición |
| --- | --- |
| `congelado` | La membresía está congelada (tiene prioridad sobre todo lo demás) |
| `al_dia` | `d > dias_aviso` |
| `por_vencer` | `0 ≤ d ≤ dias_aviso` (incluye el día del vencimiento) |
| `vencido` | `d < 0` y `|d| ≤ dias_gracia` (desde el día siguiente al vencimiento) |
| `moroso` | `|d| > dias_gracia` |

Se expone con la vista SQL `v_estado_socios` (o una alternativa equivalente que justifiques). No mezclar el estado de la membresía (`activa`, `congelada`, `terminada`) con el estado de cobranza.

En el MVP no existe una funcionalidad para congelar membresías: el estado `congelado` existe en el modelo, pero el flujo de congelamiento queda para después.

### Ciclo de cobranza

Un ciclo de cobranza corresponde a **un vencimiento específico** (`ciclo_vencimiento`). Termina cuando se registra un pago válido que extiende ese vencimiento. El siguiente vencimiento abre un ciclo nuevo y los contadores de avisos parten de cero.

### Política de deuda del MVP

- No hay libro contable de deuda ni pagos parciales.
- El "monto pendiente" es el **precio vigente del plan** como referencia de renovación, y la interfaz debe decirlo así ("Renovación pendiente: $25.000").
- No mostrar deuda acumulada de varios meses: el sistema no tiene cuotas generadas que la respalden.

### Registrar un pago (siempre completo)

- Estado `al_dia` o `por_vencer`: el nuevo vencimiento = vencimiento anterior + `duracion_dias`.
- Estado `vencido` o `moroso`: el nuevo vencimiento = fecha local del pago + `duracion_dias`.
- El pago guarda `vencimiento_anterior` y `vencimiento_nuevo`.
- El pago y el cambio de vencimiento ocurren en una sola transacción, con su registro de auditoría.
- El pago debe pertenecer a una membresía no terminada del mismo gimnasio.

### Anular un pago

- Solo admin, con motivo obligatorio. El pago se marca como anulado; nunca se borra.
- Regla base: solo se puede anular el **último pago válido** de la membresía. Al anularlo, el vencimiento vuelve a `vencimiento_anterior`. Para anular un pago anterior hay que anular primero los posteriores.
- Todo en una transacción, con auditoría.
- Antes de implementar, presenta la estrategia con ejemplos para mi aprobación.

---

## 10. Convenciones de Chile

- **RUT:** utilidad única en `packages/shared` para validar el dígito verificador, normalizar (sin puntos, con guion: `12345678-9`) y comparar sin depender del formato. Se usa en frontend, backend e importación.
- **Teléfono:** validar números chilenos y normalizar a E.164 (`+569XXXXXXXX`). No asumir que todo número es un celular válido para WhatsApp.
- **Moneda:** pesos como enteros, nunca `float`. Formato `$25.000` con una utilidad común.
- **Fechas:** zona horaria `America/Santiago`. Vencimientos como fecha sin hora (`date`), nunca como timestamp. Evitar errores de conversión UTC y considerar los cambios de horario de Chile. Mostrar `dd-mm-aaaa`.
- **Idioma:** toda la interfaz en español de Chile, con mensajes claros y sin términos técnicos para el usuario final.
- **Datos personales:** tratar el RUT, el teléfono, el correo y la fecha de nacimiento según la Ley 21.719 de protección de datos personales: minimización (solo los datos necesarios), consentimiento registrado para los canales de contacto, posibilidad de exportar los datos de un socio, y datos de prueba siempre ficticios.

---

## 11. Auditoría

Auditar: creación, edición y desactivación de socios y planes; creación y renovación de membresías; registro y anulación de pagos; cambios de configuración; importaciones; cambios de usuarios y permisos; inicios de sesión fallidos repetidos; y todas las acciones del superadmin.

Cada registro guarda usuario, gimnasio, acción, entidad, id de entidad, fecha y datos relevantes del cambio (antes y después cuando aplique), sin secretos.

---

## 12. Recordatorios automáticos

### Ejecución

- Script `apps/api/src/jobs/recordatorios.ts`, ejecutado por un Render Cron Job.
- **Render programa los cron en UTC y Chile cambia de horario.** Programar el cron cada hora entre las 11:00 y las 15:00 UTC (`0 11-15 * * *`). El job calcula la hora local de Chile y solo envía dentro de la ventana permitida: **desde las 09:00 hasta las 20:59 hora de Chile**. La primera ejecución dentro de la ventana procesa los avisos del día; las siguientes no encuentran nada pendiente (idempotencia).
- Fuera de la ventana: no envía, deja los avisos pendientes y registra la ejecución.
- Bloqueo de concurrencia (por ejemplo, advisory lock de Postgres o registro en `ejecuciones_job`) para que dos ejecuciones simultáneas no dupliquen mensajes.
- Resistente a reinicios, reintentos, ejecuciones duplicadas, fallas del proveedor y errores de red.

### Cuándo se genera cada aviso

| Tipo | Cuándo | Límite |
| --- | --- | --- |
| `preventivo` | El primer día en que el socio está `por_vencer` (normalmente `d = dias_aviso`) | Uno por ciclo |
| `vencido` | El día siguiente al vencimiento (`d = −1`) | Uno por ciclo |
| `moroso` | El primer día en estado `moroso` y luego cada 7 días | Máximo 3 enviados con éxito por ciclo |
| `pago_recibido` | Al registrar un pago válido | Uno por pago |

Los reintentos técnicos no cuentan como avisos nuevos ni reinician los contadores. Si el job no corrió un día, recupera los avisos aún vigentes sin enviar duplicados.

### Proceso de envío (por cada aviso)

1. Verificar que la membresía no esté congelada ni terminada, y que el socio esté activo.
2. Elegir canal: WhatsApp si `acepta_whatsapp`; si no, correo si `acepta_correo`; si no hay ninguno, marcar `omitido` con motivo "sin canal autorizado".
3. Verificar la ventana horaria.
4. Reservar el envío con la clave de idempotencia (`membresia + tipo + ciclo_vencimiento + número de aviso`) antes de llamar al proveedor.
5. Enviar, registrar el resultado y el id del proveedor.
6. Si WhatsApp falla y el socio acepta correo, intentar por correo. Nunca usar un canal sin consentimiento.
7. Reintentos con un límite de intentos y espera creciente.
8. Registrar los fallos sin guardar secretos.
9. Nunca enviar mensajes reales en desarrollo, seed ni tests.

El mensaje de `pago_recibido` nunca bloquea ni revierte el registro del pago si falla.

---

## 13. Arquitectura de mensajería

- Interfaz `CanalMensajeria` con implementaciones `WhatsAppCloudApi`, `ResendCorreo` y `ConsolaFake`. La lógica de negocio no depende de Meta ni de Resend.
- `MENSAJERIA_MODO=fake`: no envía nada real, simula resultados (incluidos fallos configurables para tests) y no requiere credenciales. Es el valor por defecto fuera de producción.
- `MENSAJERIA_MODO=real`: exige configuración completa y validada al iniciar. Nunca se activa por accidente en desarrollo.
- **WhatsApp:** Cloud API oficial con plantillas aprobadas (categoría utility, idioma `es`). No asumir que las plantillas están aprobadas: verificar nombre, idioma y estado antes de usarlas. Respetar el consentimiento y las reglas vigentes de Meta.
- **Correo:** Resend, con remitente y dominio por variable de entorno. No inventar dominios ni credenciales.

### Plantillas

| Nombre | Variables | Texto propuesto |
| --- | --- | --- |
| `aviso_vencimiento` | {{1}} nombre, {{2}} gimnasio, {{3}} fecha de vencimiento | Hola {{1}}, tu plan en {{2}} vence el {{3}}. Puedes renovarlo en recepción. ¡Te esperamos! |
| `plan_vencido` | {{1}} nombre, {{2}} gimnasio, {{3}} fecha de vencimiento | Hola {{1}}, tu plan en {{2}} venció el {{3}}. Renuévalo para seguir entrenando sin problemas. |
| `recordatorio_moroso` | {{1}} nombre, {{2}} gimnasio, {{3}} fecha de vencimiento | Hola {{1}}, en {{2}} tenemos pendiente la renovación de tu plan, vencido el {{3}}. Si ya pagaste, ignora este mensaje. |
| `pago_recibido` | {{1}} nombre, {{2}} monto, {{3}} nuevo vencimiento | Hola {{1}}, recibimos tu pago de {{2}}. Tu plan queda vigente hasta el {{3}}. ¡Gracias! |

Los mismos textos se usan como plantillas de correo.

### WhatsApp manual (respaldo)

Mientras no exista configuración real de WhatsApp, el panel muestra en socios vencidos y morosos un botón **"Enviar por WhatsApp"** que abre `https://wa.me/<telefono_sin_+>?text=<mensaje_codificado>`. El número va normalizado, el mensaje no incluye datos sensibles, el usuario lo revisa y lo envía, y el sistema nunca afirma que se envió automáticamente.

---

## 14. Marca, diseño y experiencia de usuario

Interfaz de SaaS comercial con identidad **COREXA**, no una plantilla genérica ni un proyecto académico. Debe transmitir confianza, orden, rapidez, seguridad y estar orientada a la cobranza. Todo el detalle de marca (paleta, tipografías, logotipo, tono, aplicación) está en `docs/marca.md` y es obligatorio.

- **Marca centralizada:** colores, tipografías, espaciados, bordes, sombras y componentes (botones, formularios, tablas, tarjetas, modales, estados y etiquetas) salen de design tokens en un solo lugar (configuración de Tailwind + `packages/ui` o equivalente). Nada de estilos repetidos a mano en cada pantalla.
- **Logotipo:** usar los archivos SVG oficiales de `brand/`. No crear, redibujar ni modificar el logotipo.
- **Dónde va la marca:** login (COREXA), panel y menú lateral (COREXA Gym), correos (remitente "COREXA Gym"), documentación. El nombre del gimnasio aparece como el negocio administrado (por ejemplo, en el encabezado: "Gimnasio Cosmos · COREXA Gym").
- **La marca nunca cambia reglas de negocio, multi-tenant, modelo de datos ni seguridad.**
- Tema claro por defecto, tipografía legible, iconografía coherente, espaciado consistente, bordes suaves, sombras discretas, contraste accesible (WCAG AA).
- **Mobile-first real:** desde el celular el dueño debe poder buscar un socio, ver su estado y vencimiento, registrar un pago, contactarlo y ver los morosos. No basta con achicar la versión de escritorio.
- Navegación: Dashboard, Socios, Planes, Pagos, Morosos, Importación, Configuración. Lo que no está implementado no aparece como si existiera.
- Estados de interfaz: carga, skeleton, vacío, error, confirmación, toast, validación de formularios, modal de confirmación para operaciones sensibles.
- Colores de cobranza (tokens semánticos, independientes de la paleta de marca): verde (al día), amarillo (por vencer), naranjo (vencido), rojo (moroso), gris (congelado o inactivo). Siempre acompañados de texto o ícono, nunca solo color.
- Preparar visualmente la futura sección de suscripción y planes comerciales de COREXA, sin implementar cobros de suscripción en el MVP.
- PWA: manifest, íconos, instalable, service worker sin cachear datos sensibles ni mostrar información privada sin conexión.
- Nunca mostrar indicadores inventados como si fueran datos reales.

---

## 15. Calidad y testing

- **Unitarios:** RUT, teléfono, moneda, fechas y zona horaria, cálculo de estados, extensión de vencimiento, anulación, reglas e idempotencia de recordatorios, consentimientos.
- **Integración** (contra PostgreSQL real): auth, autorización por rol, CRUD, RLS y multi-tenant, importación, pagos, mensajería fake, jobs.
- **E2E** (Playwright) cuando la etapa lo permita: login, crear socio, crear plan, registrar pago, ver vencimiento, buscar moroso, importar Excel.
- **Código:** TypeScript estricto, sin `any` salvo justificación, funciones pequeñas, nombres claros, separación de responsabilidades, entradas validadas, errores manejados. No agregar dependencias por comodidad.

---

## 16. Variables de entorno

`.env.example` solo con placeholders. Validar las variables al iniciar (con Zod): si falta una obligatoria, mostrar un error claro y detener la aplicación.

- Base de datos: `DATABASE_URL` (rol de aplicación sujeto a RLS), `DATABASE_MIGRATION_URL` (rol de migraciones).
- Auth: `JWT_ACCESS_SECRET`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`.
- Frontend: `NEXT_PUBLIC_API_URL` (ningún secreto en variables `NEXT_PUBLIC_`).
- Mensajería: `MENSAJERIA_MODO`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_VERSION`, `RESEND_API_KEY`, `CORREO_REMITENTE` (nombre visible: "COREXA Gym").
- General: `NODE_ENV`, `PORT`, `APP_URL`, `CORS_ORIGINS`.

---

## 17. Documentación

- **README.md:** descripción, arquitectura, requisitos, instalación, variables, Docker, migraciones, seed, desarrollo, tests, build, despliegue, estructura y solución de problemas.
- **CLAUDE.md:** este archivo. Claude Code solo actualiza la sección "Estado del proyecto".

---

## 18. Definición de terminado

Una funcionalidad está terminada cuando: funciona en celular y escritorio; está conectada al backend y la base de datos; tiene validaciones, manejo de errores y permisos en backend; respeta el aislamiento por gimnasio; está auditada si corresponde; tiene tests pertinentes que pasan; no expone secretos; pasan lint, typecheck y build; está documentada y se puede probar siguiendo instrucciones.

Que el frontend muestre datos al hacer clic no significa que esté terminado.

---

## 19. Fuera del MVP

No construir todavía (pero no bloquear su incorporación futura): caja, ventas, gastos, contabilidad, inventario, QR, control de acceso, reservas, clases, portal de socios, app de socios, links de pago, chatbot, integraciones bancarias, gestión avanzada de staff, multi-sucursal, registro contable de cuotas, pagos parciales, flujo de congelamiento, analítica avanzada, inteligencia artificial, facturación de la suscripción SaaS.

---

## 20. Gestión de cambios y decisiones

Si una decisión de este documento puede generar vulnerabilidades, problemas multi-tenant, corrupción de datos, errores financieros, pagos o recordatorios duplicados, membresías inconsistentes, problemas de escala o costos innecesarios, detente y presenta: el problema, por qué ocurre, alternativas, tu recomendación, el impacto en el MVP y si cambia el modelo de datos. Espera mi aprobación. Las decisiones de arquitectura nunca son unilaterales.

---

## Estado del proyecto

> Sección mantenida por Claude Code al cerrar cada etapa o sprint.

- **Sprint en curso:** ninguno (pendiente aprobar el plan del Sprint 1A).
- **Módulos terminados:** —
- **Decisiones tomadas:** —
- **Errores conocidos:** —
- **Propuestas (sin implementar):** —
- **Próximos pasos aprobados:** —

---

## PARTE 3 — Identidad de marca (docs/marca.md)


> Documento obligatorio para todo lo visual. La marca nunca modifica reglas de negocio, arquitectura multi-tenant, modelo de datos ni seguridad (ver `CLAUDE.md`).

**Visión:** COREXA — Manage smarter. Grow further.

## 1. Arquitectura de marca

- **COREXA:** marca principal. Plataforma de gestión empresarial para simplificar, centralizar y optimizar la administración de negocios.
- **COREXA Gym:** primer producto comercial, para gimnasios pequeños y medianos y centros deportivos (socios, membresías, pagos, vencimientos, morosidad).
- Productos futuros (solo visión, **no se desarrollan en el MVP**): COREXA Finance, COREXA Inventory, COREXA Bookings, COREXA Business.

La arquitectura técnica no debe impedir sumar estos productos después, pero no se crean módulos, rutas ni tablas para ellos ahora.

## 2. Personalidad

Debe transmitir: confianza, innovación, eficiencia, seguridad, escalabilidad, profesionalismo empresarial.

Tono de los textos de la interfaz: claro, cercano y profesional, en español de Chile. Frases cortas, verbos de acción ("Registrar pago", "Ver morosos"), sin tecnicismos para el usuario final.

## 3. Paleta

| Token | Color | Uso |
| --- | --- | --- |
| `brand-deep` | `#101828` | Identidad, navegación lateral, encabezados, fondo del isotipo |
| `brand-primary` | `#2563EB` | Color principal de interacción: botones primarios, enlaces, foco, selección |
| `brand-accent` | `#06B6D4` | Acentos gráficos e indicadores. **No usar para texto sobre fondo blanco** (contraste insuficiente) |
| `white` | `#FFFFFF` | Fondo de superficies y tarjetas |
| `surface` | `#F1F5F9` | Fondo general de la aplicación, filas alternas |
| `text-strong` | `#334155` | Texto secundario y etiquetas |
| `text-muted` | `#64748B` | Texto de apoyo (tagline del logotipo, ayudas) |

**Colores semánticos de cobranza** (independientes de la marca, siempre con texto o ícono):

| Estado | Color |
| --- | --- |
| Al día | Verde |
| Por vencer | Amarillo |
| Vencido | Naranjo |
| Moroso | Rojo |
| Congelado / inactivo | Gris |

Definir los tonos exactos de los colores semánticos en la propuesta visual, cumpliendo contraste WCAG AA para texto (4,5:1) sobre los fondos donde se usen.

Evitar: gradientes excesivos (el único gradiente permitido es el del isotipo), colores demasiado saturados, interfaces recargadas, decoración que dificulte la operación diaria.

## 4. Tipografía

Propuesta a validar en la propuesta visual:
- **Interfaz:** Inter (legible en tamaños pequeños, excelente para tablas y números).
- **Títulos y marca:** una sans geométrica (por ejemplo Manrope o Sora), usada con moderación.
- Cargar las fuentes con `next/font` (autohospedadas, sin depender de servicios externos en tiempo de ejecución).
- Números de dinero y fechas con cifras tabulares para que se alineen en tablas.

## 5. Logotipo e isotipo

Archivos oficiales en `brand/` (proporcionados por el dueño del producto; **no crear, redibujar ni modificar**):

| Archivo | Uso |
| --- | --- |
| `corexa-logo-horizontal.svg` | Logotipo horizontal para fondo claro (login, documentación, correos) |
| `corexa-logo-horizontal-oscuro.svg` | Logotipo horizontal para fondo oscuro (menú lateral) |
| `corexa-logo-vertical.svg` | Logotipo vertical (pantalla de carga, documentos, redes) |
| `corexa-logo-monocromatico.svg` | Una sola tinta (impresión, sellos, fondos donde el color no funciona) |
| `corexa-isotipo.svg` | Isotipo solo: favicon, íconos PWA, avatar, espacios reducidos |

Concepto del isotipo: una "C" trazada como arco continuo que envuelve un **núcleo** (el "core" del negocio), con un nodo de conexión en su extremo, sobre un cuadrado redondeado azul profundo. El gradiente azul → cian representa integración y tecnología. Se lee bien desde 16 px.

Pendientes del logotipo (los resuelve el dueño del producto, no Claude Code):
- El texto del logotipo usa la fuente del sistema (Arial), por lo que puede verse distinto según el dispositivo. Para producción, el texto "COREXA" debe convertirse a trazos (paths) con la tipografía definitiva.
- Mientras tanto, Claude Code puede generar íconos PWA y favicon **rasterizando** `corexa-isotipo.svg` sin alterarlo.

## 6. Aplicación en el sistema

| Lugar | Marca |
| --- | --- |
| Pantalla de inicio de sesión | Logotipo COREXA |
| Panel y menú lateral | COREXA Gym (logotipo para fondo oscuro sobre `brand-deep`) |
| Encabezado del panel | Nombre del gimnasio como negocio administrado, por ejemplo "Gimnasio Cosmos", con COREXA Gym como producto |
| Título de la pestaña | "Sección · COREXA Gym" |
| Correos automáticos | Remitente "COREXA Gym"; el contenido menciona al gimnasio del socio |
| Plantillas de WhatsApp | El texto nombra al gimnasio del socio (el socio se relaciona con su gimnasio, no con COREXA) |
| PWA | Nombre "COREXA Gym", ícono = isotipo, color de tema `#101828` |
| Documentación | COREXA |

El nombre del gimnasio cliente nunca se presenta como si fuera la marca del software. Futuro: en la app de socios de marca blanca (fuera del MVP) manda la marca del gimnasio, con un discreto "con tecnología de COREXA".

## 7. Sistema visual

Design tokens centralizados (Tailwind + `packages/ui`) para: colores, tipografías, tamaños, espaciados (escala de 4 px), radios (suaves, por ejemplo 8–12 px), sombras discretas, y los componentes: botones, campos de formulario, tablas, tarjetas, modales, toasts, etiquetas de estado, estados vacíos y de error, skeletons.

Accesibilidad: contraste WCAG AA, foco visible con `brand-primary`, áreas táctiles de al menos 44 px en móvil, nada comunicado solo con color.

## 8. Experiencia SaaS

Login profesional, dashboard con indicadores claros, navegación intuitiva, perfil y cuenta del usuario, configuración del gimnasio, estados de carga/error/vacío, mensajes de confirmación, diseño para computador, tablet y teléfono, y espacio visual preparado para una futura sección de suscripción y planes comerciales (sin cobros en el MVP).

## 9. Criterio de implementación

Antes de implementar la interfaz (Sprint 1B), presentar una propuesta breve con:

1. Concepto gráfico aplicado al producto.
2. Paleta definitiva, incluidos los tonos exactos de los colores semánticos y su contraste.
3. Tipografías definitivas.
4. Uso del logotipo e isotipo en cada lugar.
5. Boceto del dashboard de COREXA Gym (desktop y móvil).
6. Estructura de los componentes visuales y de los tokens.

Esperar aprobación antes de implementar cambios visuales importantes. La prioridad sigue siendo un MVP funcional, seguro, mantenible y comercializable.

---

## PARTE — docs/sprints/sprint-1a.md


> Reglas generales en `CLAUDE.md`. Este sprint no tiene pantallas de negocio: deja la base segura sobre la que se construye todo lo demás.

## Objetivo

Un monorepo funcionando con PostgreSQL, migraciones, autenticación segura, roles y aislamiento por gimnasio con RLS demostrado por tests.

## Etapas

### 1. Monorepo e infraestructura
- Monorepo con pnpm workspaces y Turborepo.
- TypeScript estricto, ESLint y Prettier compartidos (`packages/config-*`).
- `apps/api` (Fastify), `apps/admin` (Next.js con solo una página de inicio y login vacío), `apps/socios` (esqueleto Expo), `packages/shared`.
- Scripts: `dev`, `test`, `lint`, `typecheck`, `build`.
- Docker Compose con PostgreSQL.
- `.env.example`, `.gitignore`, README inicial y `CLAUDE.md` (ya existe; solo actualizar "Estado del proyecto").
- GitHub Actions: lint, typecheck, tests con Postgres de servicio y build.

### 2. Base de datos
- Prisma con esquema de: gimnasios, usuarios, sesiones, tokens_recuperacion, planes, socios, membresias, auditoria (pagos, recordatorios, importaciones y ejecuciones_job se agregan en sus sprints).
- Migraciones versionadas, UUID, relaciones, índices, constraints (incluidas las que impiden referencias entre gimnasios y la de una membresía no terminada por socio).
- Roles de base de datos: uno para migraciones y otro para la aplicación, sujeto a RLS.
- Políticas RLS (`USING` y `WITH CHECK`) en todas las tablas tenant.
- Mecanismo de contexto por transacción (`set_config('app.gimnasio_id', ..., true)`) integrado con Prisma, documentado en el README.
- Verificar que la conexión de la aplicación no puede saltarse RLS.

### 3. Utilidades compartidas
- RUT, teléfono, moneda y fechas en `packages/shared`, con tests unitarios.

### 4. Seed
- Gimnasio Cosmos (datos ficticios) y un segundo gimnasio ficticio.
- Un admin y un staff por gimnasio, y un superadmin.
- Planes de prueba y 20 socios ficticios por gimnasio, con membresías en todos los estados de cobranza.
- Reproducible. Nunca se ejecuta automáticamente en producción. Ningún dato real de socios.

### 5. Autenticación
- Login, logout, refresh con rotación, revocación y detección de reutilización.
- Cambio de contraseña obligatorio en el primer login para usuarios con contraseña temporal.
- Plugins de Fastify: autenticación, contexto de gimnasio, roles.
- Rate limiting en login.
- Manejo centralizado de errores y logging estructurado sin datos sensibles.
- Auditoría de inicios de sesión fallidos repetidos.

### 6. Tests de seguridad
- Aislamiento multi-tenant sobre socios, planes y membresías (lista mínima de `CLAUDE.md`, sección 6).
- RLS bloquea aunque la aplicación omita el filtro de gimnasio.
- Transacciones concurrentes de distintos gimnasios no mezclan contexto.
- Usuario desactivado no puede iniciar sesión.
- Refresh token revocado no puede reutilizarse, y su reutilización revoca la familia.
- Los roles se respetan en los endpoints existentes.

## Criterios de aceptación
- [ ] `pnpm install` y `docker compose up` levantan el entorno desde cero siguiendo el README.
- [ ] Las migraciones se aplican desde cero sin errores.
- [ ] El seed crea los dos gimnasios con datos ficticios.
- [ ] Login, refresh, logout y cambio de contraseña funcionan vía API.
- [ ] RLS activo y demostrado por tests.
- [ ] Todos los tests de seguridad pasan contra PostgreSQL real.
- [ ] CI en verde.
- [ ] Lint, typecheck y build pasan.
- [ ] README y "Estado del proyecto" actualizados.

No iniciar el Sprint 1B sin mi aprobación.

---

## PARTE — docs/sprints/sprint-1b.md


> Reglas generales en `CLAUDE.md`. Requiere el Sprint 1A aprobado.

## Objetivo

Que un gimnasio pueda darse de alta y administrar sus planes y socios desde un panel profesional y responsive.

## Etapas

### 0. Propuesta visual COREXA (antes de cualquier pantalla)
- Presentar la propuesta de `docs/marca.md`, sección 9, y esperar mi aprobación.
- Una vez aprobada: design tokens y componentes base en Tailwind + `packages/ui`, fuentes con `next/font`, favicon e íconos PWA rasterizados desde `brand/corexa-isotipo.svg`.

### 1. Superadmin
- Listar gimnasios, crear gimnasio con su admin inicial (contraseña temporal), activar y desactivar gimnasio.
- Todas sus acciones auditadas.

### 2. Usuarios del gimnasio
- El admin crea, lista, edita y desactiva usuarios staff (contraseña temporal con cambio obligatorio).
- Desactivar un usuario revoca sus sesiones.

### 3. Planes
- Crear, listar, ver, editar, activar y desactivar (nunca borrar un plan con membresías).
- Precio en pesos enteros, duración en días mayor que cero.
- Staff solo puede verlos.
- Auditoría y aislamiento.

### 4. Socios y membresías
- Crear, listar, ver detalle, editar, desactivar.
- Búsqueda por nombre, apellido, RUT o teléfono, y filtros básicos (activo, estado de cobranza).
- RUT validado y normalizado, duplicados controlados por gimnasio, teléfono normalizado, consentimientos con fecha.
- Asignar una membresía inicial al crear el socio (plan, fecha de inicio, vencimiento calculado).
- Vista `v_estado_socios` con el estado de cobranza calculado según `CLAUDE.md`, sección 9.
- Auditoría y aislamiento.

### 5. Panel admin
- Login con identidad COREXA, cambio de contraseña obligatorio, cierre de sesión y renovación de sesión transparente.
- Menú lateral COREXA Gym y encabezado con el nombre del gimnasio administrado.
- Dashboard inicial con datos reales disponibles (socios activos y por estado de cobranza). Sin indicadores inventados.
- Socios: listado con búsqueda y estado de cobranza (color + texto), formulario, detalle con membresía y vencimiento.
- Planes: listado y formulario.
- Usuarios: listado y formulario (solo admin).
- Superadmin: listado y alta de gimnasios.
- Navegación mobile-first, estados de carga, vacío y error, toasts y modales de confirmación.
- PWA básica: manifest con nombre "COREXA Gym", íconos desde el isotipo, color de tema `#101828`, instalable.

### 6. Tests
- Aislamiento multi-tenant para usuarios, planes, socios y membresías.
- Permisos por rol (staff no edita planes ni gestiona usuarios).
- Cálculo de estados de cobranza en todos los bordes (`d = dias_aviso`, `d = 0`, `d = −1`, `d = −dias_gracia`, `d = −(dias_gracia + 1)`).
- E2E: login, crear plan, crear socio, buscar socio.

## Criterios de aceptación
- [ ] La propuesta visual COREXA fue aprobada y las pantallas usan solo los tokens y componentes centralizados.
- [ ] El superadmin crea un gimnasio y su admin, que entra y cambia su contraseña.
- [ ] El admin crea staff, planes y socios desde el celular y desde el escritorio.
- [ ] La búsqueda encuentra por nombre, RUT (con o sin puntos) y teléfono.
- [ ] Los estados de cobranza son correctos en todos los casos borde.
- [ ] Ninguna pantalla muestra datos de otro gimnasio (demostrado por tests).
- [ ] Tests, CI, lint, typecheck y build pasan.
- [ ] README y "Estado del proyecto" actualizados.

No iniciar el Sprint 2 sin mi aprobación.

---

## PARTE — docs/sprints/sprint-2.md


> Reglas generales en `CLAUDE.md`. Requiere el Sprint 1B aprobado.

## Objetivo

Que el gimnasio cargue sus socios desde su Excel actual y empiece a registrar pagos en la plataforma.

## Antes de implementar, presenta para aprobación
1. La política de importación: qué pasa con RUT duplicados dentro del archivo, con socios que ya existen (¿se omiten o se actualizan?) y con filas incompletas.
2. La estrategia de anulación de pagos con ejemplos (regla base en `CLAUDE.md`, sección 9).

## Etapas

### 1. Importación desde Excel
- SheetJS (u otra librería aprobada). Plantilla `.xlsx` descargable con columnas: RUT, nombre, apellido, teléfono, correo, plan, fecha de vencimiento, acepta WhatsApp, acepta correo.
- Validar extensión, tamaño máximo y estructura.
- Vista previa con filas correctas e incorrectas (RUT inválido, teléfono inválido, campos obligatorios, plan inexistente, duplicados en el archivo, socios ya existentes).
- Confirmación explícita antes de guardar; guardado en una sola transacción; nada se inserta parcialmente sin que el usuario lo sepa.
- Registro en `importaciones` y auditoría.
- Solo admin.

### 2. Pagos
- Agregar las tablas `pagos` con `vencimiento_anterior` y `vencimiento_nuevo`.
- Registrar pago completo: buscar socio, ver plan, vencimiento y monto de referencia, elegir medio, fecha y referencia opcional, confirmar.
- Extensión del vencimiento según `CLAUDE.md`, sección 9, en una transacción con auditoría.
- Historial de pagos del socio.
- Anulación solo por admin, con motivo, según la estrategia aprobada.
- Sin pagos parciales.

### 3. Estado de socios ampliado
- Listado con: socio, RUT, teléfono, plan, vencimiento, estado de membresía, estado de cobranza, días restantes o de atraso y "renovación pendiente" (precio vigente del plan).

### 4. WhatsApp manual
- Botón "Enviar por WhatsApp" en socios vencidos y morosos, según `CLAUDE.md`, sección 13.
- Usa los textos de las plantillas `plan_vencido` y `recordatorio_moroso`.

### 5. Tests
- Importación: archivos válidos, inválidos, duplicados, socios existentes, archivo demasiado grande.
- Pagos: extensión en cada estado, transaccionalidad, anulación (último pago, intento de anular uno anterior, permisos).
- Aislamiento multi-tenant de pagos e importaciones (el gimnasio A no puede crear ni anular pagos del B).
- Staff no puede anular pagos ni importar.
- E2E: importar Excel, registrar pago, ver vencimiento actualizado.

## Criterios de aceptación
- [ ] El Excel se previsualiza y los errores se explican fila por fila.
- [ ] La importación es consistente: todo o nada, según lo confirmado.
- [ ] Los pagos extienden el vencimiento correctamente en todos los estados.
- [ ] Las anulaciones restauran el vencimiento y quedan auditadas.
- [ ] El botón de WhatsApp abre el mensaje correcto con el número normalizado.
- [ ] Tests, CI, lint, typecheck y build pasan.
- [ ] README y "Estado del proyecto" actualizados.

No iniciar el Sprint 3 sin mi aprobación.

---

## PARTE — docs/sprints/sprint-3.md


> Reglas generales en `CLAUDE.md` (secciones 12 y 13). Requiere el Sprint 2 aprobado.

## Objetivo

Que los recordatorios de cobranza salgan solos, sin duplicados y respetando el consentimiento de cada socio.

## Etapas

### 1. Mensajería
- Tablas `recordatorios` y `ejecuciones_job`.
- Interfaz `CanalMensajeria` con `ConsolaFake` (con fallos configurables), `ResendCorreo` y `WhatsAppCloudApi`.
- Modo `fake` por defecto fuera de producción; modo `real` con validación estricta de configuración.
- Las integraciones reales se activan solo cuando existan credenciales y plantillas aprobadas. Hasta entonces se prueban en modo fake.

### 2. Job de recordatorios
- `apps/api/src/jobs/recordatorios.ts` según `CLAUDE.md`, sección 12: cron `0 11-15 * * *` UTC, ventana 09:00–20:59 de Chile, bloqueo de concurrencia, idempotencia, recuperación de días sin ejecución, reintentos controlados, logs estructurados.
- Tipos `preventivo`, `vencido` y `moroso` con sus reglas y límites por ciclo.

### 3. Pago recibido
- Al registrar un pago válido se genera el aviso `pago_recibido` (WhatsApp o correo según consentimiento), sin bloquear el pago si falla y sin duplicados.

### 4. Lista de morosos
- Socio, teléfono, correo, plan, vencimiento, días de atraso, renovación pendiente, último recordatorio (fecha, canal y estado) y acciones (registrar pago, WhatsApp manual).

### 5. Configuración del gimnasio
- Editar `dias_aviso` (1 a 15) y `dias_gracia` (0 a 30), con auditoría.

### 6. Recuperación de contraseña
- Flujo "Olvidé mi contraseña" por correo (Resend o fake), con token de un solo uso con hash, expiración corta y respuesta que no permite saber si el correo existe.

### 7. Tests
- Preventivo una sola vez por ciclo.
- Vencido el día siguiente al vencimiento, una sola vez.
- Moroso cada 7 días, máximo 3 con éxito por ciclo; un pago reinicia el ciclo.
- No se repite el mismo aviso; los reintentos no cuentan como avisos nuevos.
- WhatsApp falla y el correo está autorizado: se envía por correo. Si el correo no está autorizado: no se envía.
- Sin consentimiento: queda `omitido`.
- Ejecución fuera de la ventana: no envía. Prueba la ventana en horario de verano y de invierno de Chile.
- Dos ejecuciones concurrentes no duplican; un reinicio a mitad de la ejecución no duplica los enviados.
- Membresías congeladas o terminadas no reciben avisos.
- El modo fake nunca envía mensajes reales.
- `pago_recibido` no se duplica.
- Recuperación de contraseña: token de un solo uso, expirado, reutilizado.

## Criterios de aceptación
- [ ] El job corre en modo fake con el seed y genera exactamente los avisos esperados.
- [ ] Ejecutarlo dos veces el mismo día no envía nada nuevo.
- [ ] La lista de morosos muestra el último recordatorio de cada socio.
- [ ] La configuración de días de aviso y gracia cambia los estados y los avisos.
- [ ] La recuperación de contraseña funciona en modo fake.
- [ ] Tests, CI, lint, typecheck y build pasan.
- [ ] README (incluida la configuración de Meta y Resend) y "Estado del proyecto" actualizados.

No iniciar el Sprint 4 sin mi aprobación.

---

## PARTE — docs/sprints/sprint-4.md


> Reglas generales en `CLAUDE.md`. Requiere el Sprint 3 aprobado.

## Objetivo

Que el dueño vea el estado de su negocio en un vistazo y que la plataforma quede desplegada en Render, lista para el piloto con Gimnasio Cosmos.

## Etapas

### 1. Dashboard
- Socios activos; al día, por vencer, vencidos, morosos y congelados.
- Pagos de hoy, ingresos del mes (solo pagos válidos) y por medio de pago, comparación con el mes anterior.
- Vencimientos de la semana y alertas relevantes (por ejemplo, recordatorios fallidos).
- Todo calculado desde datos reales; visible completo solo para admin.

### 2. Historiales
- Por socio: pagos, membresías, recordatorios, anulaciones y eventos relevantes.

### 3. Exportaciones
- Excel de socios, pagos, morosos y reportes básicos, con filtros.
- Exportar los datos de un socio específico (derecho de acceso a sus datos).
- Nunca información de otro gimnasio.

### 4. Despliegue
- `render.yaml` con API, admin, PostgreSQL y Cron Job (`0 11-15 * * *`).
- Health checks, logging, variables de entorno documentadas, migraciones en producción con el rol de migraciones.
- Guías: despliegue, actualización, respaldo y restauración (incluida la restauración de un solo gimnasio).
- Ninguna credencial real en archivos.

### 5. Tests
- Cálculos del dashboard contra datos conocidos del seed.
- Exportaciones con aislamiento multi-tenant.
- E2E del flujo completo: login, buscar moroso, registrar pago, ver dashboard actualizado.

## Criterios de aceptación
- [ ] El dashboard coincide con los datos del seed.
- [ ] Las exportaciones abren correctamente en Excel y solo contienen datos del gimnasio.
- [ ] La plataforma está desplegada en Render siguiendo la guía, con el Cron Job activo en modo fake.
- [ ] Existe un procedimiento probado de respaldo y restauración.
- [ ] Tests, CI, lint, typecheck y build pasan.
- [ ] README de producción y "Estado del proyecto" actualizados.

Al cerrar este sprint, el MVP queda listo para el piloto. Esperar mi aprobación para activar el modo real de mensajería.
