# COREXA Gym — Reglas permanentes

> Este archivo contiene las reglas que aplican a TODAS las sesiones de desarrollo.
> El alcance de cada sprint está en `docs/sprints/`. Claude Code solo puede modificar la sección **"Estado del proyecto"** al final de este archivo; cualquier cambio a las reglas requiere aprobación explícita.
>
> **Documento rector (desde 2026-11-27, decisión del usuario):** `docs/actualizacion.md` (transformación a ERP SaaS comercial) es la regla del proyecto. Donde contradiga a este archivo, manda ese documento, con dos excepciones: las reglas de seguridad y aislamiento (§6, §7, §11) se mantienen, y la política de deuda (§9) sigue vigente hasta diseñar un registro de cuotas que respalde "pagos pendientes" o "deuda acumulada". La auditoría inicial está en `docs/auditoria-2026-11-27.md`.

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
13. **Modelo por tipo de tarea** (regla fijada el 2026-12-06): **Haiku** para leer (explorar, buscar, revisar archivos o logs largos), **Sonnet** para programar (implementar, tests, arreglos) y **Opus** para diseñar (specs, planes, decisiones de arquitectura). Al delegar en un subagente, indica el modelo explícitamente según la tarea.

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

**Refresh token:** rotación en cada uso, hash guardado en base de datos, cookie `HttpOnly`, `Secure` en producción, `SameSite` adecuado, expiración, revocación al cerrar sesión, y detección de reutilización (si se reutiliza un token revocado, se revoca toda la familia de sesiones, salvo el margen de 30 segundos de `docs/superpowers/specs/2026-12-29-margen-renovar-sesion-design.md`).

**Seguridad:** Argon2; nunca contraseñas en texto plano; rate limiting en login y rutas sensibles; validación Zod de toda entrada; CSRF según el modelo de cookies; CORS restringido a orígenes configurados; cabeceras de seguridad (helmet o equivalente); nada de tokens en `localStorage`; sin stack traces al usuario en producción; nunca registrar contraseñas, cookies, tokens ni secretos en logs; respuestas de login que no permitan enumerar cuentas; roles validados en backend (el frontend no es un control de seguridad).

**Roles:**

| Acción | superadmin | admin | staff | entrenador |
| --- | --- | --- | --- | --- |
| Crear gimnasios y su admin inicial | Sí | No | No | No |
| Gestionar usuarios de su gimnasio | Auditado | Sí | No | No |
| Socios: crear, editar, buscar, desactivar | Auditado | Sí | Sí | Sí |
| Planes: crear, editar, activar, desactivar | Auditado | Sí | Sí | Solo ver |
| Membresías: crear y renovar | Auditado | Sí | Sí | Sí |
| Registrar pagos | Auditado | Sí | Sí | Sí |
| Anular pagos | Auditado | Sí | Sí | No |
| Importar Excel | Auditado | Sí | Sí | No |
| Reportes e ingresos | Auditado | Sí | Sí | No |
| Configuración del gimnasio | Auditado | Sí | Sí | No |

> Cambio del 2026-12-04, pedido por el usuario: el rol **staff** pasó a tener los mismos permisos que el admin en lo del gimnasio (salvo gestionar usuarios y la suscripción a COREXA), y se agregó el rol **entrenador**, que hace lo operativo pero no ve lo contable. Cada usuario nuevo recibe un correo para crear su propia contraseña. El detalle está en `README.md` → _Roles del gimnasio_.

Los permisos se definen en un solo lugar y se documentan.

**Ciclo de vida de usuarios:**
- El admin crea usuarios staff con contraseña temporal; el sistema obliga a cambiarla en el primer inicio de sesión.
- Recuperación de contraseña por correo con token de un solo uso, con hash y expiración corta (se implementa cuando exista Resend, ver sprints).
- Un usuario desactivado no puede iniciar sesión y sus sesiones quedan revocadas.

---

## 8. Modelo de datos del MVP

Base funcional; puedes proponer mejoras justificadas antes de implementar. Todos los `id` son UUID. Todas las tablas tienen `creado_en`.

- **gimnasios:** nombre, rut (opcional), telefono, dias_aviso (int, default 3), dias_gracia (int, default 5), activo.
- **usuarios:** gimnasio_id (null solo para superadmin), email (único, normalizado), password_hash, nombre, rol (`superadmin` | `admin` | `staff` | `entrenador`), activo, debe_cambiar_password, ultimo_login. En el MVP cada usuario pertenece a un solo gimnasio.
- **sesiones:** usuario_id, familia_id, refresh_token_hash, expira_en, revocada_en, reemplazada_por, ip y user agent (opcionales). Solo lo necesario para seguridad.
- **tokens_recuperacion:** usuario_id, token_hash, expira_en, usado_en.
- **planes:** gimnasio_id, nombre, precio (int, pesos), duracion_dias (int > 0), activo.
- **socios:** gimnasio_id, rut, nombre, apellido, telefono, email, fecha_nacimiento (null), acepta_whatsapp + acepta_whatsapp_en, acepta_correo + acepta_correo_en, activo. Único `(gimnasio_id, rut)`.
- **membresias:** gimnasio_id, socio_id, plan_id, inicio (date), vencimiento (date), estado (`activa` | `congelada` | `terminada`), creado_por. Máximo una membresía no terminada por socio (índice único parcial). Socio y plan del mismo gimnasio.
- **pagos:** gimnasio_id, membresia_id, monto (int), medio (`efectivo` | `transferencia` | `tarjeta` | `link`), fecha_pago (date), referencia (null), registrado_por (null solo con medio `link`: pago en línea confirmado por Mercado Pago), vencimiento_anterior (date), vencimiento_nuevo (date), anulado, motivo_anulacion, anulado_por, anulado_en.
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

- No hay libro contable de deuda: no se perdonan meses ni se pagan en desorden.
- El "monto pendiente" es lo que el socio paga al renovar (su **precio especial**, si tiene uno, o el precio vigente del plan) y la interfaz dice "Renovación pendiente: $25.000". El precio especial lo pone solo el administrador, con motivo y auditado (cambio aprobado por el usuario el 2026-11-28).
- **Meses atrasados (cambio aprobado por el usuario el 2026-12-04, `docs/superpowers/specs/2026-12-04-cuotas-atrasadas.md`):** en los planes por meses se cobra todo lo atrasado, en orden. Cada periodo que ya empezó sin pagarse se debe ("Debe 3 meses: $75.000"), sin tabla de cuotas: se calcula del vencimiento. Un **moroso pierde su precio especial** (debe a precio normal) y, al pagar, se le quita con auditoría; solo el administrador lo vuelve a asignar. Los planes por días no acumulan.

### Registrar un pago (siempre completo)

- Estado `al_dia` o `por_vencer`: el nuevo vencimiento = vencimiento anterior + `duracion_dias`.
- Estado `vencido` o `moroso`: el nuevo vencimiento = fecha local del pago + `duracion_dias`.
- **Planes por meses** (cambio aprobado por el usuario el 2026-11-29, `docs/superpowers/specs/2026-11-29-planes-por-mes-design.md`): vencen el mismo día del mes (`membresias.dia_pago`; si el mes no lo tiene, su último día). Cada pago suma uno o más periodos (meses) **al vencimiento actual, nunca desde la fecha del pago** (cambio del 2026-12-04): quien debe 3 meses puede pagar 1, 2 o 3, en orden, y un pago parcial lo deja atrasado por el resto. No se pueden pagar más periodos de los que debe (o uno, si está al día). Las dos reglas anteriores valen para los planes por días.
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

## 19. Alcance (actualizado el 2026-11-27)

La lista anterior de "fuera del MVP" quedó reemplazada por `docs/actualizacion.md`: caja, asistencia, control de acceso y QR, clases y reservas, multisucursal, roles nuevos, congelamiento, retención, reportes y suscripciones SaaS entran al roadmap por fases. Cada módulo nuevo se diseña antes de implementarlo (Opus) y se aprueba con el usuario. Siguen fuera hasta nueva decisión: cobros reales de la suscripción, integraciones bancarias, inventario y contabilidad completa.

---

## 20. Gestión de cambios y decisiones

Si una decisión de este documento puede generar vulnerabilidades, problemas multi-tenant, corrupción de datos, errores financieros, pagos o recordatorios duplicados, membresías inconsistentes, problemas de escala o costos innecesarios, detente y presenta: el problema, por qué ocurre, alternativas, tu recomendación, el impacto en el MVP y si cambia el modelo de datos. Espera mi aprobación. Las decisiones de arquitectura nunca son unilaterales.

---

## Estado del proyecto

> Sección mantenida por Claude Code al cerrar cada etapa o sprint.

- **Sprint 1A: terminado el 2026-11-27.** Todos los criterios de aceptación se cumplen (ver etapas). Al cerrarlo, el usuario autorizó seguir con el Sprint 1B sin esperar la aprobación de la propuesta visual: las decisiones visuales y de negocio del 1B quedan registradas como provisorias.
  - Etapa 0 (documentación): terminada.
  - Etapa 1 (monorepo e infraestructura): terminada. Formato, lint, typecheck, tests y build pasan en local y en el CI de GitHub; `docker compose up -d` levanta PostgreSQL 18.7 sano en 127.0.0.1:5433.
  - Etapa 2 (utilidades compartidas): terminada. RUT, teléfono, moneda y fechas en `packages/shared`, con esquemas Zod de campos comunes y 128 tests.
  - Etapa 3 (base de datos y RLS): terminada. Prisma 7.10.1 con 8 tablas, 3 migraciones, roles, RLS en todas las tablas, permisos mínimos y `enContexto`. 41 tests de integración contra PostgreSQL real (invariantes, aislamiento y concurrencia). Se comprobó que detectan fallas: con el RLS de `socios` desactivado fallan 13.
  - Etapa 4 (seed): terminada. `pnpm db:seed` crea 2 gimnasios ficticios, 1 superadmin, admin y staff por gimnasio, 3 planes y 20 socios por gimnasio con todos los estados de cobranza y sus bordes. Es reproducible y se autoverifica. 8 tests de integración (49 en total).
  - Etapa 5 (autenticación): terminada. Login, refresh con rotación y detección de reutilización, logout, cambio de contraseña obligatorio, bloqueo por cuenta, límites por IP, plugins de autenticación y permisos, CORS, helmet y verificación del rol al arrancar. 27 tests de integración; con dos protecciones saboteadas a propósito, los tests fallan.
  - Etapa 6 (tests de seguridad): terminada. Rutas de prueba con los plugins reales: el gimnasio sale del token (body, query y URL no pueden cambiarlo) y los permisos por rol se respetan. 9 tests. En total: 184 unitarios y 85 de integración contra PostgreSQL real.
- **Sprint 1B: terminado el 2026-11-27. Decisiones aprobadas por el usuario el 2026-11-27.**
  - Backend: gestión de gimnasios (superadmin con contexto explícito y auditado), usuarios staff (desactivar revoca sesiones), planes (admin edita, staff ve) y socios (alta con membresía inicial, búsqueda por nombre, RUT y teléfono, filtros, ficha, edición con consentimientos). Vista `v_estado_socios` (security_invoker) y dashboard. 104 tests de integración.
  - Panel: login, cambio de contraseña obligatorio, menú por rol, dashboard, socios, planes, usuarios y gimnasios. Mobile-first, con estados de carga, vacío y error, avisos y confirmación para desactivar.
  - E2E (Playwright, escritorio y celular): login, crear plan, crear socio y buscarlo; contraseña temporal; errores de formulario.
  - Pendientes del 1B: logotipos oficiales (`brand/*.svg`) y, con ellos, los íconos de la PWA; aprobar la propuesta visual (sección 9 de docs/marca.md).
- **Módulos terminados:** utilidades compartidas (`packages/shared`); capa de base de datos con RLS (`apps/api/src/lib/db`); seed de desarrollo; autenticación (`apps/api/src/modules/auth`, `apps/api/src/plugins`); gestión de gimnasios, usuarios, planes y socios, pagos, importaciones, mensajería, recordatorios, morosos y configuración (`apps/api/src/modules`); tarea programada (`apps/api/src/jobs`); panel de administración (`apps/admin`).
- **Decisiones tomadas (2026-11-26, al aprobar el plan del Sprint 1A):**
  - Versiones: Node 24 LTS; pnpm 12; TypeScript 6.0.x (no 7: typescript-eslint solo soporta < 6.1); Prisma 7.10.1 fijo (el tag `latest` del CLI es un release candidate); PostgreSQL 18 en dev, CI y Render.
  - Docker Desktop para desarrollo; el contenedor de PostgreSQL usa el puerto 5433 (el 5432 lo ocupa un PostgreSQL local).
  - Documentación dividida sin cambios de texto en `CLAUDE.md`, `docs/marca.md` y `docs/sprints/`. El archivo único original queda en el historial de git.
  - Producción con dominio propio y subdominios del mismo sitio (por ejemplo `app.` y `api.`), porque `onrender.com` está en la Public Suffix List y la cookie de refresh no viajaría entre servicios. Dominio por definir antes del Sprint 1B.
  - Refresh token estricto en backend (toda reutilización revoca la familia); el panel serializa la renovación entre pestañas (Sprint 1B).
  - Bloqueo de 15 minutos tras 5 intentos fallidos por cuenta, auditado; respuesta genérica sin revelar si la cuenta existe.
  - En cada request se verifica en base de datos que el usuario, el gimnasio y la familia de sesión sigan activos.
  - Socios: teléfono obligatorio, correo opcional.
  - Planes: precio mayor que 0 y nombre único por gimnasio.
  - Los tests de cambio de tenant por body o URL usan rutas de prueba en el 1A y se repiten sobre los endpoints reales en el 1B.
  - Modelo: `actualizado_en` en tablas editables; `usuarios.intentos_fallidos` y `bloqueado_hasta`; `sesiones.motivo_revocacion`; `membresias.creado_por` como FK simple validada en el servicio; `auditoria.accion` como texto con constantes tipadas.
  - Base de datos: ids con `uuidv7()`; rol de grupo `corexa_aplicacion` que recibe los permisos; la app no puede actualizar `gimnasio_id` (permisos por columna) ni borrar filas de negocio; `auditoria` solo admite INSERT y SELECT; login y refresh usan dos funciones `SECURITY DEFINER` mínimas; la API no arranca si su rol puede saltarse RLS.
- **Decisiones de la etapa 1 (2026-11-26):**
  - No se agregan excepciones a la regla de antigüedad mínima de pnpm 12: se usan versiones ya maduras (Expo 58.0.26 y expo-router 58.0.32 en vez de las publicadas el mismo día).
  - ESLint 10 se mantiene. eslint-plugin-react 7.37 falla al autodetectar la versión de React, así que la config compartida le pasa la versión instalada en cada app. pnpm avisa que los plugins react, import y jsx-a11y no declaran soporte para ESLint 10; el lint corre completo.
  - Lint con `--max-warnings 0`; acciones de CI fijadas por SHA de commit; PostgreSQL de Docker publicado solo en 127.0.0.1.
- **Decisiones de la etapa 2 (2026-11-26):**
  - Fechas de negocio como texto `AAAA-MM-DD` (tipo `FechaISO`), calculadas en UTC para que los cambios de horario no corran un día. "Hoy" se calcula siempre en `America/Santiago`, y los tests corren con el servidor en UTC+14 para probarlo.
  - Rango de fechas aceptado: 1900 a 2100.
  - Teléfono: solo números chilenos de 9 dígitos (celulares con 9; fijos con 2 a 7). Se rechazan los números especiales (600, 800) y el formato antiguo de 8 dígitos. `esCelular` no implica que el número tenga WhatsApp ni reemplaza el consentimiento.
  - RUT: se aceptan puntos, espacios, un solo guion justo antes del dígito verificador y ceros a la izquierda; se guarda como `12345678-5`.
  - Montos: enteros entre 0 y 2.147.483.647 (lo que cabe en un `integer` de PostgreSQL). Al leer un monto escrito, el punto solo separa miles y no se aceptan decimales.
  - Formato de miles propio, sin `Intl`, para que backend y navegador muestren exactamente lo mismo.
- **Decisiones de la etapa 3 (2026-11-26):**
  - `pnpm db:preparar` (script en Node, repetible) crea los roles y las bases `corexa`, `corexa_test` y `corexa_shadow`. Reemplaza el `roles.sql` del plan, porque funciona igual en Docker, en el CI y en Render.
  - Índice único parcial de membresías y restricciones CHECK en SQL dentro de la migración, sin la función en vista previa `partialIndexes`; `prisma migrate diff` confirma que Prisma no intenta borrarlos (CI: `pnpm db:drift`).
  - Claves foráneas con `ON UPDATE RESTRICT` (Prisma pone `CASCADE` por defecto) para que nada cambie de gimnasio en cascada.
  - Políticas `FOR ALL` con USING y WITH CHECK; los permisos (GRANT) se conceden solo para lo que se usa hoy y cada sprint agrega los suyos. En el 1A la app no puede insertar usuarios ni modificar gimnasios.
  - Migración aparte `uso_del_esquema` que concede `USAGE` sobre `public`: `prisma migrate reset` recrea el esquema sin ese permiso.
  - WhatsApp solo con celular (`+569…`), exigido por un CHECK en `socios`.
  - Se movieron a la etapa 5 (autenticación), donde se usan y se prueban: las funciones `SECURITY DEFINER` de login y refresh, conectar la API a la base y llamar a `verificarRolSeguro` al arrancar, y `/salud/lista`.
  - Prisma 7 bloquea `migrate reset` cuando lo ejecuta un agente de IA. El usuario autorizó resetear `corexa_test` al correr los tests de integración en la sesión del 2026-11-26. Turbo deja pasar las variables de detección para no desactivar esa protección. El reset se niega a correr si la base no tiene "test" en el nombre.
- **Decisiones de la etapa 4 (2026-11-26):**
  - `calcularEstadoCobranza` (sección 9) se adelantó a `packages/shared`, con tests en todos los bordes, para que el seed verifique sus propios casos. La vista `v_estado_socios` del Sprint 1B debe dar el mismo resultado (proponer un test que compare ambas).
  - Contraseñas con Argon2id (parámetros mínimos de OWASP) en `apps/api/src/lib/password.ts`, también adelantado desde la etapa 5 porque el seed lo necesita.
  - El seed usa el rol de migraciones, identificadores fijos y una semilla fija para los nombres y RUT. Borra y recrea solo sus propios datos. El superadmin se actualiza en vez de borrarse, y sus sesiones anteriores se revocan.
  - Segundo gimnasio: "Gimnasio Demo Norte" (5 días de aviso, 3 de gracia). El staff de Cosmos queda con contraseña temporal, para probar el cambio obligatorio.
  - Protecciones del seed: se niega con `NODE_ENV=production` y contra hosts no locales (salvo `SEED_PERMITIR_HOST_REMOTO=si`), y exige `SEED_PASSWORD` de al menos 12 caracteres.
- **Decisiones de las etapas 5 y 6 (2026-11-27):**
  - JWT con `@fastify/jwt` (HS256 fijo, emisor `corexa-api`, audiencia `corexa-admin`); claims `sub`, `gid`, `rol`, `fam`.
  - Solo la reutilización de un token revocado por **rotación** dispara la alarma (revocar la familia y auditar). Un token de una sesión cerrada (logout, cambio de contraseña, desactivación) solo responde 401, para no generar alertas falsas.
  - Accesos sin contexto concentrados en `src/lib/db/sin-contexto.ts` (las dos funciones SECURITY DEFINER).
  - Validación y serialización con Zod en Fastify: las respuestas pasan por su esquema, así que nunca sale un campo que no esté declarado.
  - App en dos capas: `construirAppBase` (sin base de datos, para tests unitarios) y `construirApp`.
  - Límites por IP: 300/min general; login 10 cada 15 min; refresh 60/min; cambio de contraseña 10 cada 15 min. En memoria (una instancia).
- **Decisiones del Sprint 1B (aprobadas por el usuario el 2026-11-27):**
  - Visuales: paleta de docs/marca.md, más estos colores de cobranza (texto sobre fondo): al día #15803D/#DCFCE7, por vencer #854D0E/#FEF9C3, vencido #C2410C/#FFEDD5, moroso #B91C1C/#FEE2E2, congelado o inactivo #475569/#E2E8F0. Todos cumplen 4,5:1. Inter para la interfaz y Manrope para títulos. `text-muted` solo sobre blanco (sobre `surface` da 4,34:1). Tokens y componentes en `apps/admin` (no se creó `packages/ui`, porque hoy hay un solo consumidor). Sin logotipos (marca en texto) hasta tener `brand/*.svg`.
  - Negocio: al crear un socio la membresía inicial es obligatoria (plan activo y fecha de inicio; vencimiento = inicio + duración). La búsqueda no ignoraba tildes (desde el 2026-12-24 sí). "Renovación pendiente" (precio vigente del plan) se muestra para por vencer, vencido y moroso. El admin solo edita y desactiva usuarios staff, no puede desactivarse a sí mismo y no cambia roles. Los usuarios nuevos se crean como staff. Un gimnasio nuevo parte con 3 días de aviso y 5 de gracia.
  - Seguridad: superadmin con la variable de contexto `app.superadmin` (solo en sus rutas) más el gimnasio explícito para crear y cambiar estado. Funciones `revocar_sesiones_de_usuario` y `revocar_sesiones_del_gimnasio`, acotadas al gimnasio del contexto. El panel solo recibe variables `NEXT_PUBLIC_`.
  - Los E2E no resetean `corexa_test`: aplican migraciones y el seed, que es idempotente.
- **Sprint 3: terminado el 2026-11-27, pendiente de la aprobación del usuario.** Diseño aprobado en `docs/superpowers/specs/2026-11-27-sprint-3-diseno.md`, plan en `docs/superpowers/plans/2026-11-27-sprint-3.md`. El usuario autorizó commit y push de cada paso probado durante el Sprint 3.
  - Entregado: mensajería por canal (Resend, WhatsApp Cloud API y simulada), tarea de recordatorios sin duplicados, aviso de pago recibido, recuperación de contraseña, lista de morosos y configuración de días de aviso y gracia.
  - Verificado en local: lint, typecheck, build, 385 tests unitarios, 322 de integración (migraciones desde cero), 8 E2E (escritorio y celular, repetidos dos veces seguidas) y `db:drift` sin diferencias. `format:check` solo falla en `apps/socios/tsconfig.json`, modificado en local antes de este sprint y sin commitear. La tarea se ejecutó a mano en `corexa` en modo fake: la primera corrida del día generó 22 avisos y las siguientes ninguno; la versión compilada (`dist/jobs/recordatorios.js`) también corre. CI y SonarCloud en verde (093503d) y desplegado en la demo el 2026-11-27 (12 migraciones). En la demo el correo sigue en modo fake hasta que el usuario ponga las variables de Resend en Render.
  - No probado: envío real por Resend ni por Meta, el Cron Job en Render y un lector de pantalla real.
  - En la demo: la tarea queda sin activar y sin Cron Job en `render.yaml`; WhatsApp apagado; el correo queda simulado hasta que el usuario ponga `CORREO_MODO=real`, `RESEND_API_KEY` y `CORREO_SOLO_A` en Render a mano (README → Configurar Resend).
- **Correcciones de la revisión final del Sprint 3 (2026-11-27):**
  - La lista de morosos muestra el correo del socio (enlace `mailto:`), como pide el §4 del sprint.
  - README: en Render, `WHATSAPP_MODO=real` se cambia en `render.yaml`, que fija el valor; no en el panel de Render.
  - E2E independientes de los límites por IP: `FACTOR_LIMITES_AUTH` (por defecto 1) multiplica los de login y recuperación, y la API no arranca si se define distinto de 1 sin `NODE_ENV=test`. Los límites de producción no cambian.
  - La paginación de socios y morosos tiene tope (`MAXIMO_PAGINA` = 100.000): una página enorme responde 400 y no 500, y el panel de morosos muestra la primera.
  - El canal simulado guarda solo los últimos 100 envíos de cada tipo, para que los correos con enlaces de recuperación no se acumulen en memoria.
- **Revisar antes de activar el Cron Job o `WHATSAPP_MODO=real` (de la revisión final, sin corregir):**
  - Un aviso `pago_recibido` pendiente no vence nunca.
  - Si WhatsApp responde 429 y el correo falla en forma definitiva, el aviso se pierde.
  - Una `ejecuciones_job` puede quedar `en_curso` para siempre.
  - El envío no se espacia según los límites de Resend.
  - `generarAvisos` carga todo el historial.
  - El respaldo por correo no vuelve a revisar la ventana horaria.
  - Antes de depender del correo real, comprobar qué `req.ip` ve la API detrás del proxy de Render.
- **Decisiones del Sprint 3:**
  - Un modo por canal (`CORREO_MODO`, `WHATSAPP_MODO`) en vez de `MENSAJERIA_MODO`. `APP_URL`, si falta, es el primer origen de `CORS_ORIGINS`.
  - Un aviso moroso con resultado incierto (sin respuesta, 5xx o envío abandonado) cuenta dentro de los 3 del ciclo: pudo haber llegado.
  - Con el cron de 11:00 a 15:00 UTC y el plazo de 23 horas hay en la práctica un solo reintento. Se acepta.
  - Si WhatsApp queda incierto y se envía el respaldo por correo, el socio puede recibir el aviso dos veces (lo pide §12.6).
  - Con `CORREO_MODO=fake` los avisos se registran como enviados y gastan los límites del ciclo. La API lo advierte en el log en producción, igual que `real` sin `CORREO_SOLO_A` (vacía = sin protección).
  - La configuración del gimnasio se guarda con una función `SECURITY DEFINER` limitada a `dias_aviso` y `dias_gracia` del gimnasio del contexto; el rol admin lo exige la API.
  - Los enlaces de recuperación dejan de servir si se pide otro o si cambian la contraseña, el correo o el estado de la cuenta o del gimnasio.
  - Restablecer la contraseña está limitado a 10 intentos cada 15 minutos por IP; pedir el enlace, a 3 por hora por IP y por correo (un tercero puede agotar las de otra persona durante una hora). El superadmin también puede recuperar.
  - La lista de morosos excluye a los socios inactivos y muestra el último aviso de cualquier tipo y estado.
  - Las plantillas de Meta deben estar aprobadas antes de `WHATSAPP_MODO=real`: el sistema no lo verifica.
  - El E2E de recuperación crea el enlace en `corexa_test` con la función de la base; no hay rutas de prueba en la API.
- **Sprint 2: terminado el 2026-11-27.** Política de importación, reglas de pago y estrategia de anulación aprobadas por el usuario: `docs/superpowers/specs/2026-11-27-sprint-2-politicas.md`. Plan en `docs/superpowers/plans/2026-11-27-sprint-2.md`. Aprobado por el usuario el 2026-11-27.
  - Entregado: importación de socios desde Excel (plantilla, vista previa, confirmación, solo admin), tablas `pagos` e `importaciones` con RLS, registro, historial y anulación de pagos, listado de socios ampliado y WhatsApp manual en la ficha.
  - Verificado en local: lint, typecheck, build, 280 tests unitarios, 186 de integración (migraciones desde cero), 6 E2E (escritorio y celular) y `db:drift` sin diferencias. CI y Quality Gate de SonarCloud en verde; publicado en la demo el 2026-11-27 con un despliegue manual. El proyecto de SonarCloud es privado (estaba público y el usuario lo cerró); `.sonarcloud.properties` declara las pruebas y excluye las migraciones, y el CI genera sus claves al azar. Render (`checksPass`) no despliega si falla cualquier check del commit. Quedan 37 avisos de SonarCloud sin revisar.
  - No probado: un Excel real del gimnasio, 2.000 filas en el navegador y un lector de pantalla real.
  - Corregido al cerrar: el seed no borraba `pagos` ni `importaciones`, así que `pnpm db:seed` fallaba después de un pago o una importación en un gimnasio del seed.
- **Decisiones del Sprint 2:**
  - Aprobadas por el usuario: los socios existentes se omiten sin modificarlos; se importan solo las filas válidas, en una sola transacción; solo se anula el último pago válido.
  - Para Excel se usan `read-excel-file` y `write-excel-file`, no SheetJS: la versión de npm está abandonada y tiene CVE-2023-30533 y CVE-2024-22363.
  - El Excel se lee en un hilo aparte (`worker_threads`) con memoria y tiempo limitados, uno a la vez (429 si hay otro en curso), con topes de tamaño descomprimido, filas, columnas y largo de texto.
  - Al confirmar una importación, el panel envía los conteos que mostró (válidas, errores y existentes). Si al volver a validar no coinciden, la API responde 409 y no guarda nada (corregido en la revisión final). La auditoría de la importación guarda los ids de los socios creados, sin datos personales.
  - Tomadas durante la implementación (revisables): se puede registrar un pago a un socio inactivo con membresía no terminada; aviso de pago con la misma fecha (aprobado por el usuario el 2026-11-27): si el socio ya tiene un pago no anulado con esa fecha de pago, la API responde 409 `PAGO_REPETIDO` y no registra nada, salvo que llegue `confirmarPagoRepetido: true`, y la auditoría lo anota (el panel además impide el doble envío y, tras un error de resultado incierto, pide revisar el historial); el botón de WhatsApp solo aparece en la ficha de socios activos, vencidos o morosos, con celular y consentimiento; "Renovación pendiente" se muestra también en socios inactivos.
  - Diferencia conocida: la importación exige nombre y apellido de al menos 2 caracteres (política aprobada) y el alta manual acepta 1.
- **Demo en Render (2026-11-27, adelantada del Sprint 4 a pedido del usuario): publicada.** Diseño en `docs/superpowers/specs/2026-11-27-render-demo-design.md`, plan en `docs/superpowers/plans/2026-11-27-render-demo.md`.
  - Plan gratis, región `virginia`, PostgreSQL 18. Panel en `corexa.devquad.cl` y API en `api.corexa.devquad.cl` (mismo sitio, para la cookie de refresh). Blueprint en `render.yaml`; despliegue solo con el CI en verde.
  - La base parte vacía, sin seed: el arranque crea un superadmin con `SUPERADMIN_EMAIL` (lo escribe el usuario en Render) y `SUPERADMIN_PASSWORD_INICIAL` (la genera Render), solo si no existe ninguno, con cambio de contraseña obligatorio.
  - El arranque (`apps/api/scripts/render/arrancar.sh`) crea o actualiza `corexa_aplicacion` y `corexa_app` con el usuario dueño de Render. Con un dueño no superusuario, PostgreSQL 16+ no permite volver a fijar NOSUPERUSER, NOBYPASSRLS, etc.: si el rol existe, se exige que no tenga privilegios peligrosos y solo se cambia la clave. Sin `CREATEROLE`, el arranque se detiene.
  - La API deriva `DATABASE_URL` desde `DATABASE_MIGRATION_URL` con `corexa_app` y `DATABASE_APP_PASSWORD`, y después borra de su `process.env` la URL del dueño y las claves de arranque (`limpiarSecretosDeArranque`; hallazgo de la revisión final). El script termina con `exec`, así que el servidor recibe directo el SIGTERM, y no usa pnpm al arrancar.
  - Verificado en local, en un PostgreSQL 18 aparte, con un dueño con CREATEROLE que no es superusuario: primer arranque, login con cambio obligatorio, segundo arranque idempotente y rechazo sin CREATEROLE o con un rol peligroso.
  - Publicada el 2026-11-27: Blueprint `corexa-demo` en el workspace "Corexa" de Render. Hosts: `corexa-admin.onrender.com` y `corexa-api-v1wv.onrender.com` (el nombre `corexa-api` ya estaba tomado). CNAME DNS only en Cloudflare: `corexa` y `api.corexa`. El usuario de Render Postgres **sí tiene CREATEROLE**: el arranque creó `corexa_app` y la API atiende con él. Verificado: HTTPS en ambos dominios, preflight CORS con credenciales y login con respuesta genérica.
  - Pendiente de verificar en la demo: qué `req.ip` ve la API detrás del proxy de Render y Cloudflare (`TRUST_PROXY=1`). Si fuera la IP del proxy, el límite de login por IP sería compartido.
  - `pnpm dev`: la API usa `node --watch --import tsx`, porque en Windows `tsx watch` se colgaba con Prisma 7 al leer stdin.
- **SonarCloud (2026-11-27):** se resolvieron los 53 avisos de calidad (30fc42c) sin cambiar comportamiento. Convención: los recorridos que deben ir de a uno usan `enSerie` (`apps/api/src/lib/serie.ts`), no `await` dentro de un ciclo. Los avisos se pueden leer con el secreto `SONAR_TOKEN` de GitHub Actions desde una rama temporal.
- **Alta y baja de gimnasios (2026-11-27, pedido del usuario):** el administrador nuevo recibe la contraseña temporal por correo (se sigue mostrando al superadmin). El superadmin puede eliminar un gimnasio sin socios, mediante `eliminar_gimnasio_vacio()` (SECURITY DEFINER; la aplicación sigue sin permiso de DELETE). Para ello `auditoria` dejó de tener llaves foráneas a gimnasios y usuarios: se conserva íntegra, con los ids como referencia histórica. El usuario descartó el borrado de socios. Los usuarios staff nuevos no reciben correo.
- **Bienvenida al socio (2026-11-27, aprobada por el usuario):** correo al inscribir a mano a quien aceptó correo; no al importar. No es un aviso de cobranza: no se registra en `recordatorios` ni usa las plantillas de §13, y no se reintenta.
- **Transformación a ERP SaaS (2026-11-27):** el usuario adoptó `docs/actualizacion.md` como regla del proyecto. Fase 1 (auditoría) hecha: `docs/auditoria-2026-11-27.md`. Pendiente de la reunión con el dueño de Cosmos (2026-11-28): si habrá varias sucursales (cambio de arquitectura que debe decidirse antes de asistencia, caja y reportes), y si se pasa la base a un plan de pago con respaldos.
- **Etapa 1 de la transformación (2026-11-27), parte sin dependencia de la reunión:** el panel envía cabeceras de seguridad (CSP `frame-ancestors`, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`; sin `script-src`, que requiere nonces) y `pnpm dev` ya no arranca `apps/socios`. Pendientes de la etapa: base con respaldos (decisión del usuario) y verificar qué IP ve la API detrás del proxy.
- **Dashboard ejecutivo (2026-11-27, boceto aprobado):** indicadores y gráfico con datos reales, fórmulas en `docs/superpowers/specs/2026-11-27-dashboard-ejecutivo.md`; el dinero ingresado solo lo envía la API a quien tiene `reportes.ver`. Menú agrupado con iconos. Falta la asistencia (módulo no construido). Decisiones del implementador (el usuario delegó): renovaciones pendientes visibles también para staff (ya las ve por socio); "registrados este mes" incluye importados; sin pagos se muestra un mensaje en vez del gráfico.
- **Mejoras cortas (2026-11-28, aprobadas por el usuario):** diseño en `docs/superpowers/specs/2026-11-28-mejoras-cortas.md`. El usuario autorizó commit y push de cada una.
  - Descarga de socios y pagos en Excel (permiso `reportes.ver`), auditada solo con cantidades.
  - El superadmin edita nombre, teléfono y RUT del gimnasio, y nombre y correo del administrador. Si cambia el correo se reemplaza la contraseña, se cierran las sesiones y se envía la bienvenida.
  - Pagos idempotentes con `claveEnvio` (columna `pagos.clave_envio`, única por gimnasio): el reenvío responde 200 con el mismo pago. La clave es opcional en la API.
  - Verificado en local: lint, typecheck, 408 tests unitarios, 347 de integración, 11 E2E y `db:drift` sin diferencias.
  - Sin hacer: logotipo (faltan los SVG en `brand/`).
- **Control de asistencia (2026-11-28, pedido por el dueño de Cosmos; diseño y plan aprobados por el usuario):** `docs/superpowers/specs/2026-11-28-asistencia-design.md`.
  - Entregado: QR por socio, tablet de entrada (`/tablet`) con cookie HttpOnly revocable, registro manual, alertas, reportes, Excel, Dashboard y envío del código por correo.
  - Verificado en local: lint, typecheck, build, 427 tests unitarios, 386 de integración, 12 E2E (incluye leer un QR con una cámara simulada) y `db:drift` sin diferencias.
  - No probado: una tablet real, un iPad, un QR impreso ni el envío real del correo con la imagen por Resend.
  - Librerías: `qrcode` (generar) y `barcode-detector` + `zxing-wasm` (leer; el `.wasm` lo sirve el panel).
  - Decisiones al implementar: el límite de 60/min de la tablet es por IP, no por dispositivo (una tablet por gimnasio, y así no se esquiva cambiando la cookie); el envío masivo no se reanuda si la API se reinicia (se vuelve a pulsar y solo envía a quien falta).
  - Pendiente: precio del módulo con el cliente; plazo de conservación de los registros; anular un ingreso mal hecho.
- **Marca (2026-11-28):** el usuario entregó el logotipo (morado) y delegó la decisión: la interfaz pasó de azul a morado (`docs/marca.md`).
- **Acceso de soporte (2026-11-28, diseño aprobado):** `docs/superpowers/specs/2026-11-28-acceso-soporte-design.md`. El superadmin entra a un gimnasio con un usuario "Soporte COREXA" ligado a él (`usuarios.soporte_de`), con permisos de administrador, auditado, máximo 8 horas y visible para el dueño. Pendiente recomendado: segundo factor para el superadmin; incluir el acceso en el acuerdo con cada gimnasio.
- **Mejoras (2026-11-28, aprobadas por el usuario):** anular ingresos de asistencia (sin borrar; recepción solo los del día); congelar y reactivar membresías (solo admin; al reactivar el vencimiento se corre; mientras tanto no hay pagos ni anulaciones); avisos listos para encender: se detienen sin gastar intentos al agotar el cupo, se espacian, el aviso de pago vence a las 72 h y las ejecuciones colgadas se cierran. El Cron Job no está creado (README → Encender los avisos). Siguen sin corregir, solo relevantes con WhatsApp: respaldo por correo tras 429 y ventana horaria del respaldo. La caja diaria quedó para después.
- **Elevación visual del panel (2026-11-29, pedida por el usuario):** `docs/superpowers/specs/2026-11-29-elevacion-visual.md`. Cuadro de mando con barra de cartera, gráfico con eje y detalle, últimas llegadas, menú lateral fijo, menú de cuenta en el encabezado, franja de soporte y aviso de instalar compactos, listas en un panel. Sin cambios en backend, reglas ni permisos. **Aprobada y publicada el 2026-11-29** (5c42961): CI en verde, SonarCloud con 0 avisos nuevos y 0 % de duplicación, panel desplegado en Render y sin errores en los registros. No probado: lector de pantalla real ni iPad.
- **Producción (2026-11-29, aviso del usuario):** `corexa.devquad.cl` ya se usa como producción, no como demo, aunque sigue en el plan gratis de Render (sin respaldos) hasta el pago del martes 2026-12-01. Todo push a `main` que cambie la aplicación llega a producción: se prueba en una rama y se pide el OK antes de publicar.
- **Cartel de ingreso con QR (2026-11-29, pedido y aprobado por el usuario):** diseño y plan en `docs/superpowers/` (`2026-11-29-asistencia-cartel*`). El socio escanea el cartel con su celular y escribe solo su RUT; respuesta única que no dice si es socio. Tabla `carteles_asistencia`, origen `cartel` en `asistencias`, rutas públicas `/v1/asistencia/cartel`, página `/marcar/<codigo>`. **Publicado el 2026-11-29** (4c58ba6) sin esperar el pago de Render, a pedido del usuario. La revisión final obligó a comprobar la IP en producción: la API veía la del intermediario (los límites, también los de login, se compartían entre usuarios); se corrige con `IP_CLIENTE_CABECERA=cf-connecting-ip` y quedó **verificado en producción**: un solo contador que baja de a uno, y Cloudflare rechaza (403) una cabecera falsificada. Ojo: un cambio en `render.yaml` se despliega por *Blueprint sync* **sin esperar el CI**, y el panel no se desplegó solo (se lanzó a mano). Verificado en local: lint, typecheck, build, unitarios, integración, 25 E2E y `db:drift`. No probado: un celular real ni un cartel impreso.
- **Correos con diseño (2026-11-29, aprobado por el usuario):** `docs/superpowers/specs/2026-11-29-correos-diseno.md`. El administrador nuevo ya no recibe la contraseña por correo sino un botón de 72 horas (función `recuperacion_crear_invitacion`). El usuario pidió publicarlo sin esperar otra aprobación; **publicado el 2026-11-29** (4f69174) con CI y SonarCloud en 0 y API y panel desplegados (el panel hubo que lanzarlo a mano). No probado: cómo lo muestran Gmail y Outlook con envíos reales, ni si deja de caer en no deseado.
- **Planes por mes y visitas por semana (2026-11-29, pedido del dueño de Cosmos, aprobado):** los planes duran días o meses y pueden tener un máximo de visitas por semana; el reporte "Excedieron su plan" muestra quién lo pasó (no avisa ni bloquea). `membresias.dia_pago` es opcional para no romper el despliegue. Los planes existentes siguen por días hasta editarlos. **Publicado en producción el 2026-11-30** (f2535f4), con los arreglos de la revisión final: un pago de un plan por meses exige la fecha que mostró la pantalla; pasar un plan de días a meses toma el día de cada vencimiento. Falta: que el dueño edite sus planes a meses y confirme que entiende que pagar un día antes de su día de pago (estando vencido) cubre solo hasta ese día.
- **Rediseño "Mezcla", etapa 1 (2026-11-30, diseño aprobado y publicación autorizada por el usuario):** `docs/superpowers/specs/2026-11-30-rediseno-mezcla.md`. Letra IBM Plex Sans, estados con color lleno, Inicio con pestañas "Por cobrar", Socios con filtros de color, ficha con el cobro fijo al costado (en celular, ventana), buscador en el encabezado y barra inferior en el celular. Sin cambios en reglas, API de negocio ni datos. Falta la etapa 2: montos por estado, lista "Por cobrar" combinada, visitas de la semana y filtro por plan en Socios, filtros y total en Morosos.
- **Proyección del mes y etapa 2 del rediseño (2026-12-01, aprobado y publicado a pedido del usuario):** `docs/superpowers/specs/2026-11-30-proyeccion-y-etapa-2.md`. Inicio muestra lo esperado del mes (estimación, con lo atrasado aparte; sin proyección del mes siguiente porque engañaría) y una lista "Por cobrar" única con montos y WhatsApp; Socios filtra por plan y muestra las visitas de la semana; la ficha tiene las últimas 8 semanas; Morosos filtra por atraso y suma montos; el menú cuenta los morosos. Sin cambios en la base de datos. Falta, a futuro: proyectar según la historia de renovaciones.
- **Planes de pago de Render y Cron Job de recordatorios (2026-12-02, publicado a pedido del usuario; los avisos ya estaban acordados con el dueño de Cosmos y dentro de lo pagado):** el usuario pasó la base (`0.1c-256mb`, 1 GB) y los dos servicios (`0.5c-512mb`) a plan de pago en el panel de Render, y `render.yaml` los refleja con los mismos nombres (verificado: la sincronización del Blueprint no los cambió). Se creó el Cron Job `corexa-recordatorios` (`0 11-15 * * *`, se reconstruye solo con cambios de la API). **No envía nada todavía:** su comando exige `CORREO_MODO=real`, que el usuario debe copiar a mano desde `corexa-api` junto con `RESEND_API_KEY` (Render no comparte variables). Hallazgo al preparar la prueba: con `CORREO_SOLO_A` los avisos de los demás socios quedan `omitido` y el preventivo y el vencido no se vuelven a crear en ese ciclo, así que **no se ensaya con socios reales usando esa variable**; el job no la lleva. Prueba segura: "Trigger run" después de las 21:00 de Chile (fuera de la ventana solo registra `ventana_cerrada`). Procedimiento en README → Encender los avisos en Render. Falta: que el usuario copie las dos variables y confirme que los respaldos de la base quedaron activos (Recovery) con una exportación manual semanal.
- **Plataforma comercial del superadmin (2026-12-02, pedida y aprobada por el usuario; etapas 1, 2 y 3 **publicadas en producción el 2026-12-02** (API primero, con sus dos migraciones, y después el panel; Render no desplegó solo el último commit y hubo que lanzarlo a mano). SonarCloud frenó el primer intento por un `reduce` sin valor inicial (S6959) y quedan 2 avisos menores por revisar):** `docs/superpowers/specs/2026-12-02-plataforma-comercial.md`. Planes comerciales, suscripción por gimnasio con estado calculado, pagos por transferencia que registra el superadmin (a tiempo suman; atrasado cuenta desde el pago; se anula solo el último), suspender, cancelar y reactivar (cierra el acceso, no borra datos), y un panel con lo que pagan los gimnasios, lo que falta por cobrar, alertas y seis pasos de puesta en marcha. El uso de cada gimnasio sale solo como cantidades, desde una función de la base que únicamente responde al superadmin: nunca datos de socios ni el dinero que cobran los gimnasios. Tablas globales sin `gimnasio_id` (`planes_comerciales`) por excepción de §6.1. Un gimnasio con pagos a la plataforma ya no se puede eliminar. Verificado en local: lint, typecheck, unitarios, 530 de integración y E2E de la plataforma y de "Mi suscripción". Etapa 3 hecha: "Mi suscripción" para el administrador del gimnasio (su plan, vigencia, historial y cómo pagar), el aviso "Ya transferí" que el superadmin confirma (se registra el pago) o rechaza con motivo, y los datos para transferir como ajuste editable en el panel (no en una variable de entorno). Pendiente para después: el cobro automático, los límites que bloqueen, un correo al superadmin cuando llega un aviso, un aviso dentro del panel del gimnasio cuando su mensualidad vence y la paginación de la lista.
- **Salir del soporte vuelve al superadmin (2026-12-02, pedido del usuario; opción A aprobada; publicado en producción en `17cc631`, API y panel en vivo, sin errores):** la sesión de soporte va en su propia cookie (`corexa_rt_soporte`) y la del superadmin se conserva; `POST /v1/auth/soporte/salir` cierra solo la de soporte y el panel recarga en Gimnasios. Se descartó devolver una sesión de superadmin desde la de soporte (una sesión robada pasaría a ser superadmin). Detalle y seguridad en `docs/superpowers/specs/2026-11-28-acceso-soporte-design.md`. Cerrar sesión cierra las dos.
- **Bloqueo del ingreso con deuda (2026-12-03, pedido del dueño de Cosmos; **publicado en producción el 2026-12-03 en `3f1f91f`**, PR #4, API y panel en vivo, migración `20261205000000` aplicada, sin errores; el interruptor nace **apagado** en todos los gimnasios):** `docs/superpowers/specs/2026-12-03-bloqueo-ingreso-con-deuda.md`. Interruptor por gimnasio (`bloquear_ingreso_con_deuda`, **apagado por defecto**, solo admin, auditado) que hace que el cartel QR y el registro manual **no registren** el ingreso de un socio vencido, moroso, sin plan o inactivo (no hay control físico de la puerta). Decisión de seguridad: el cartel solo pide el RUT (el usuario descartó un segundo dato), así que **deuda, sin plan, inactivo y RUT desconocido reciben el mismo mensaje**, sin nombre ni monto; queda como riesgo aceptado que "Ingreso registrado" delata un socio habilitado. En recepción el motivo se explica y solo el administrador autoriza (`asistencia.autorizar`, motivo obligatorio, auditado). La tablet **no** aplica el bloqueo todavía. Encenderlo en Cosmos solo tras cargar los socios y revisar Morosos.
- **Dominio propio `corexa.cl` (2026-12-03, comprado por el usuario en NIC Chile; para vender COREXA a otros gimnasios; Cosmos aún no lo usa hasta la capacitación del viernes 2026-12-04):** zona en Cloudflare con servidores `celine`/`ricardo`, CNAME `app` (panel) y `api` (API) a Render, sin proxy. **Publicado el 2026-12-03** (PR #5, `3ee50b8`): `render.yaml` y README pasan a `app.corexa.cl` y `api.corexa.cl`. El primer despliegue de la API falló solo porque la base de datos se reiniciaba justo al arrancar (`ECONNREFUSED`); un nuevo despliegue lo resolvió (si pasa de nuevo, relanzar, no es del código). Panel y API deben compartir dominio (cookie `SameSite=Strict`), por eso `corexa.devquad.cl` **no** puede seguir sirviendo el panel contra la API nueva: se retira. Los dominios viejos `*.devquad.cl` quedaron asignados en Render pero ya no sirven para iniciar sesión; `corexa.cl` quedó verificado en Resend (2026-12-03, DKIM + `rsend` + `send` creados con "Auto configure") y el remitente pasa a `COREXA Gym <avisos@corexa.cl>`.
- **Términos de uso, acuerdo de tratamiento de datos y aviso de privacidad (2026-12-03, pedido y aprobado por el usuario: "ambos", "yo como persona natural, hazlo altiro en producción no más y después lo vamos mejorando"):** `docs/superpowers/specs/2026-12-03-terminos-y-privacidad.md`. El gimnasio es el responsable de los datos de sus socios y COREXA su encargado (Ley 21.719, en vigor desde 2026-12-01 según BCN y Cámara; hay un proyecto para aplazarla, sin confirmar). El administrador acepta los términos al entrar (`/aceptar-terminos`, una vez por gimnasio y versión, registrado en `aceptaciones_terminos` y en la auditoría); los socios ven un aviso de privacidad público en `/privacidad/<código del cartel>`. El proveedor es el usuario como persona natural y sus datos son un ajuste que edita el superadmin (`datos_proveedor`, sin datos personales en el código); mientras esté vacío nadie queda bloqueado. Textos en `apps/admin/src/legal/`; cambiarlos exige subir `VERSION_TERMINOS`. **Primera versión sin revisión legal** (la hará la esposa del usuario): los plazos (72 h, 30 días, 12 meses) y la limitación de responsabilidad son propuestas mías. Pendiente: completar los datos del proveedor en el panel antes de que Cosmos entre (el viernes 2026-12-04), eliminación de datos manual, contacto del gimnasio para derechos, páginas públicas de los términos.
- **Página de presentación `corexa.cl` (2026-12-03, pedida y aprobada por el usuario: "ya tienes todas mis aprobaciones para hacer los ajustes y pensarlo comercialmente, y después puedes subirlo a producción"; publicada el mismo día):** sitio estático en `apps/sitio/publico/` (HTML y CSS planos, sin JavaScript ni dependencias, fuera de Turborepo), Worker de Cloudflare `corexa-sitio` en `corexa.cl` y `www.corexa.cl`; `www` redirige con 301 por una regla de zona. Se publica con `cd apps/sitio && cf deploy publico` (no se despliega con el push a `main`). Contacto por WhatsApp (+56 9 3774 2898, número personal del usuario, decisión suya), sin agenda todavía. Gimnasio Cosmos autorizó que se nombre. Capturas reales del panel con datos ficticios. Diseño en `docs/superpowers/specs/2026-12-03-pagina-corexa-cl.md`.
- **Eliminar los datos de un socio (2026-12-03, pedido por el usuario por la Ley 21.719; diseño y plan aprobados, con papelera de 7 días):** `docs/superpowers/specs/2026-12-03-eliminar-datos-socio.md`. El administrador elimina los datos personales desde la ficha (confirma con el RUT). Con pagos o ingresos el socio queda anonimizado y sin historial se borra; los datos reales pasan 7 días a `socios_papelera`, que la aplicación no puede leer, y solo los desarrolladores restauran (`restaurar_socio`, README). También se limpian la auditoría y los textos libres, y las membresías vigentes terminan. Una purga a los 7 días corre en la tarea de recordatorios y cada hora en el servidor. **Revisión legal aprobada por la esposa del usuario (2026-12-03): se subió `VERSION_TERMINOS` a `2026-12-03.2`** y todos los administradores vuelven a aceptar; el aviso de privacidad ya menciona la papelera. Pendiente: confirmar la retención de los respaldos de Render.
- **Rediseño sobrio de Inicio, Morosos y Socios (2026-12-03, pedido del usuario con referencias de 21st.dev; elegida la variante "color afinado" y publicación autorizada: "tienes todos los permisos para subirlos a producción"):** solo estilos, sin cambios de datos, permisos ni textos. Tarjetas de estado con fondo suave, borde y número del color del estado (en vez de bloques llenos), etiquetas de estado y plazo suaves con borde, variante de botón `suave` para las acciones repetidas en filas (`components/ui/boton.tsx`) y Morosos como tabla con encabezados de columna. Verificado: lint, typecheck, 37 E2E y capturas en escritorio y celular emulado (360, 390 y 412 px, sin desbordes). No probado: un celular real ni un lector de pantalla. No se instaló ninguna dependencia: de 21st.dev solo se tomó la idea visual. Quedan sin rediseñar: ficha del socio, Asistencia, Planes, login y menú lateral.
- **Retoque de `corexa.cl` (2026-12-03, pedido del usuario con ideas de 21st.dev; "hazlo" tras ver la comparación y el mockup; publicado con `cf deploy publico`):** solo HTML y CSS planos, sin dependencias. Beneficios en cuadrícula de tamaños mezclados (tarjeta de cobro oscura con las etiquetas de estado), preguntas en dos columnas con enlace a WhatsApp y pasos unidos por una línea. Sin desbordes a 1280 y 390 px; no probado en un celular real. Quedan sin tocar: el hero (la captura del panel se ve chica; habría que recapturarla con recorte) y la sección de Cosmos (necesita una cita real del dueño).
- **Hero y capturas de `corexa.cl` (2026-12-03, pedido del usuario: "recaptura… después publica el hero"; Cosmos queda para el fin de semana):** las capturas del sitio mostraban el panel anterior al rediseño sobrio. Se recapturaron con el panel real de "Gimnasio Demo Norte" (datos del seed, base de pruebas) a doble densidad: hero (sin el menú lateral, más ancho: el texto del panel pasa de ~7 a ~12 px), morosos de escritorio, inicio y morosos de celular, y la imagen para compartir (`compartir.png`). También se corrigió un desborde horizontal de 48 px a ~1000 px de ancho (margen negativo del hero). Sin cambios de texto salvo el alt de morosos. Siguen sin recapturar `cartel-registrado` y `cartel-no-habilitado` (el cartel no cambió con el rediseño).
- **Meses atrasados que se cobran (2026-12-04, pedido por el dueño de Cosmos; opción A aprobada y publicación autorizada por el usuario):** `docs/superpowers/specs/2026-12-04-cuotas-atrasadas.md`. En los planes por meses un socio que debe varios meses los paga todos, en orden, sin perdonar ni saltar ninguno. Sin tabla nueva ni migración: la deuda se calcula del vencimiento (`periodosAdeudados`, `deudaDeMembresia` en `packages/shared/src/pagos.ts`). Cada pago suma uno o más meses al vencimiento actual (nunca desde la fecha del pago) y `periodos` viaja en el pago; no se pueden pagar más meses de los que debe. Un **moroso pierde su precio especial** (debe a precio del plan) y al pagar se le quita, con auditoría; el vencido lo conserva; anular un pago no lo devuelve. Los planes por días no acumulan. Ficha, Morosos, Inicio y la lista de socios muestran "Debe N meses: $X". Verificado en local: lint, typecheck, build, 353 unitarios en `shared` y 204 en `api`, 623 de integración (9 nuevos) y 38 E2E (uno nuevo: pago parcial y luego total). Riesgo asumido: un panel abierto antes de publicar recibe un 409 al pagar un plan por meses y pide recargar. Pagar en dos partes el mismo día activa el aviso de "pago con la misma fecha" (hay que confirmarlo). Pendiente: que el dueño de Cosmos confirme el cálculo con un socio real que deba varios meses.
- **Eliminar un usuario staff sin actividad (2026-12-04, pedido y aprobado por el usuario: "aplica todo"):** el superadmin puede borrar de verdad a un usuario staff que se creó en el gimnasio equivocado, desde la página del gimnasio (confirmando con su correo). Función `eliminar_usuario_sin_actividad()` (SECURITY DEFINER, migración `20261208000000`): la aplicación sigue sin permiso de DELETE; si cualquier tabla lo guarda como autor, las llaves `RESTRICT` lo impiden y no cambia nada (409, se desactiva); si no, se borran sus sesiones y enlaces de recuperación. Solo staff, nunca administradores, soporte ni superadmin; el administrador del gimnasio no puede. Rutas `GET /v1/gimnasios/:id/usuarios` y `DELETE /v1/gimnasios/:id/usuarios/:usuarioId`, auditado (`usuario.eliminar`). No mueve usuarios entre gimnasios: para eso se elimina y se vuelve a crear. Verificado en local: 9 tests de integración nuevos y un E2E.
- **Roles administrador, staff y entrenador, y correo a cada usuario nuevo (2026-12-04, pedido por el usuario para Cosmos; opciones elegidas por él: staff igual que el administrador en lo del gimnasio, entrenador sin lo contable = "solo ingresos y reportes", y solo el administrador crea usuarios):** el staff pasó a tener todos los permisos del administrador del gimnasio salvo gestionar usuarios, la suscripción a COREXA y aceptar los términos. El nuevo rol `entrenador` hace lo que el staff hacía antes (socios, membresías, registrar pagos, ver planes, asistencia, Morosos) pero no ve ingresos del mes, gráfico ni proyección, reportes ni Excel (`reportes.ver`), y tampoco anula pagos, edita planes, importa, configura, autoriza ingresos, gestiona tablets ni elimina datos de socios. El administrador crea usuarios con cualquiera de los tres roles y a cada uno le llega un correo con el botón de 72 horas para crear su contraseña (misma función de invitación del administrador); la temporal queda de respaldo y hay "Reenviar acceso". Puede editar y desactivar a cualquier usuario del gimnasio menos a sí mismo y al acceso de soporte (campo nuevo `esSoporte` en el usuario). Migraciones `20261209000000` (valor `entrenador` del enum) y `20261209000001` (`eliminar_usuario_sin_actividad` acepta también al entrenador). §7 de este archivo y `README.md` → _Roles del gimnasio_ actualizados. El superadmin, desde la página del gimnasio, también crea usuarios con rol, reenvía accesos y **cambia el rol de los usuarios existentes** (migración `20261210000000`, función `cambiar_rol_usuario()`: nunca al superadmin ni al soporte, y deja siempre un administrador activo); el administrador del gimnasio no cambia roles. Ya publicado en producción. Verificado en local: lint, typecheck, unitarios y la integración completa (tests de restricciones del staff pasaron al entrenador); falta el E2E nuevo y la prueba real del correo en producción.
- **Aprobaciones del administrador y avisos al celular (2026-12-05, pedido por el usuario para Cosmos; diseño y plan de la etapa 1 aprobados, ejecución nativa; "rol de recepción fuera no más"):** `docs/superpowers/specs/2026-12-05-aprobaciones-y-avisos.md` y `docs/superpowers/plans/2026-12-05-aprobaciones-etapa-1.md`. **Etapa 1 publicada en producción el 2026-12-05 (PR #22, `4b389e0`; API y panel en vivo, migraciones `20261211000000` y `20261211000001` aplicadas, sin errores):** cola `solicitudes_aprobacion` (migraciones `20261211000000` y `20261211000001`, que redacta el texto libre al eliminar datos de un socio), módulo `apps/api/src/modules/solicitudes`, bandeja "Solicitudes" con contador en el menú, botones "Pedir anulación" y "Pedir autorización" del entrenador, permisos `solicitudes.crear` (entrenador) y `solicitudes.resolver` (administrador y staff). Tipos: anular pago (vence a las 24 h) y autorizar ingreso (10 min, exige el bloqueo encendido). El seed de desarrollo y de E2E ahora borra las solicitudes antes que usuarios y gimnasios (llaves RESTRICT). **Etapa 2 (avisos al celular) lista para publicar, pendiente de activar a mano:** Web Push con service worker mínimo (`/sw.js`, sin caché ni `fetch`), tabla `suscripciones_push` (migración `20261212000000`, RLS, sin DELETE, el aparato solo se liga a un usuario del mismo gimnasio), canal `CanalPush` (`web-push`, simulado y apagado), `PUSH_MODO` y claves VAPID solo por variables de entorno en Render (`pnpm --filter @corexa/api push:claves`), aviso fijo sin datos de socios, un push por aparato activo de quien resuelve, correo genérico de respaldo solo al anular un pago y solo a quien no tiene aparato, baja del aparato al cerrar sesión. Un aviso caído nunca bloquea la solicitud. Producción queda con `PUSH_MODO` sin definir (`apagado`): el correo de respaldo ya sirve, el push espera a que el usuario cargue las claves y pruebe con el iPhone del administrador de Cosmos (iOS 16.4 o superior y la app instalada). **Etapa 3 hecha y verificada el 2026-12-06 (plan `docs/superpowers/plans/2026-12-06-aprobaciones-etapa-3.md`, ejecución nativa; el usuario decidió que el entrenador pide crear un plan y cambiar precio o duración, pero no activar ni desactivar, y que reactivar cuenta los días hasta la aprobación):** el entrenador pide crear plan, editar plan, precio especial (poner, cambiar, quitar), congelar y reactivar; al pedir se ensaya la acción y se deshace; la solicitud guarda una huella (`datos`: versión del plan o `membresiaId`) y si cambió queda "no aplicable"; migración `20261213000000` (columna `datos` y tipos nuevos); el aprobador ve el resumen con los datos de hoy; el correo de respaldo sale para todo menos el ingreso. Se verificó con tests unitarios, de integración y E2E (escritorio y celular); **no** se probó con un celular real. Falta la etapa 4 (eliminar datos de un socio con el RUT reescrito por el aprobador), con su propio plan. Detalle en `README.md` → _Roles del gimnasio_ → _Solicitudes de aprobación_.
- **RUT pendiente al importar (2026-12-06, pedido por Cosmos: 327 socios sin RUT; diseño y plan en `docs/superpowers/`, `2026-12-06-rut-pendiente*`):** la importación acepta la celda RUT vacía; el socio queda con `rut_pendiente` y un RUT provisorio inválido que no sale de la base, y se completa desde Socios o la ficha (`PUT /v1/socios/:id/rut`). Sin RUT, un socio ya existe si coinciden nombre, apellido y teléfono (la ñ cuenta como n). "Nuevo socio" sigue exigiendo RUT. Mientras falte no puede marcar en el cartel (sí con QR o en recepción). Migración `20261214000000`. Detalle en `README.md` → _Importación desde Excel_.
- **Importación flexible (2026-12-06, pedido por el usuario para Cosmos; diseño y plan en `docs/superpowers/`, `2026-12-06-importacion-flexible*`):** al importar solo el nombre es obligatorio. Apellido (texto vacío), teléfono (`NULL`) y plan con vencimiento (juntos) pueden faltar; "Nuevo socio" los sigue exigiendo y al editar no se borran los que existen. Los repetidos sin RUT se reconocen comparando personas (`esLaMismaPersona`). "Asignar plan" pide el "Inicio del periodo pagado" y muestra vencimiento y deuda antes de guardar. Migración `20261215000000`. Una vez que haya socios sin teléfono, la API no se puede volver a una versión anterior. Con el archivo real de Cosmos: 323 de 327 filas válidas (4 son 2 personas repetidas). **Publicada en producción el 2026-12-06** (PR #27, `0ed696d`).
- **Cambiar plan desde la ficha (2026-12-06, entrega 2 del mismo diseño; plan `docs/superpowers/plans/2026-12-06-cambiar-plan.md`, ejecución nativa):** administrador y staff cambian el plan o el inicio de la membresía vigente (`PUT /v1/socios/:id/membresia`, permiso `membresias.cambiar`). Con pagos el vencimiento no se mueve y, si está vencido, primero paga lo atrasado; cambiar de plan **conserva el precio especial** (decisión del usuario del 2026-12-07; si cambia la duración se confirma el monto). Sin migración. Detalle en `README.md` → _Cambiar el plan de un socio_. **Publicación autorizada por el usuario el 2026-12-07.**
- **Mayúscula inicial en nombres, apellidos y planes (2026-12-07, pedida y aprobada por el usuario; **publicada en producción el 2026-12-07**, PR #31, `b9fd572`, con el OK explícito del usuario):** `docs/superpowers/specs/2026-12-07-nombres-con-mayuscula-inicial.md`. Se aplica al guardar y la migración `20261216000000` corrigió una sola vez lo ya guardado en todos los gimnasios (solo mayúsculas y espacios, auditado con ids).
- **Avisos que no salieron por falta de canal (2026-12-11, pedido por el usuario tras el primer cron real con socios nuevos de Cosmos; publicado con el PR #37, `5778412`):** de 13 avisos de ese día, 8 se omitieron por "sin canal autorizado": socios sin correo y socios con correo pero con "Acepta correo" vacío en el Excel (la importación lo toma como "No"). Dos cambios, sin migración: al aceptar un canal que antes no aceptaba, el último aviso omitido por ese motivo del ciclo vigente vuelve a `pendiente` y sale en el siguiente cron (`recordatorios/reponer.ts`; uno por membresía, nunca pago recibido), y la lista de Morosos dice por qué no salió un aviso (`motivoOmision` en `ultimoRecordatorio`). Sin cambios en las reglas de consentimiento. Detalle en `README.md` → _Recordatorios y mensajería_.
- **Landing 3D de `corexa.cl` (2026-12-07, pedida por el usuario; diseño aprobado, opción A; **publicada el 2026-12-07**, PR #29, `d260066`, versión `02e385b6` de `corexa-sitio`; la anterior es `ae694830`):** `docs/superpowers/specs/2026-12-07-landing-3d.md`. Escena 3D (Three.js sin React, compilada con esbuild) que sigue el desplazamiento por la portada y tres capítulos; debajo quedan morosos, ingreso con QR, cuatro preguntas y el cierre (el usuario la sintió saturada y aprobó quitar cuatro bloques), formulario de demo que abre WhatsApp (no guarda nada) y fuentes autohospedadas. `apps/sitio` pasa a ser el paquete `@corexa/sitio`, dentro de lint, tipos, tests y build. Verificado en local: formato, lint, typecheck, unitarios y build de todo el proyecto, ensayo de publicación (`cf deploy publico --dry-run`) y capturas en Chromium en varios tamaños, con movimiento reducido y sin WebGL. La escena se dibuja en un hilo aparte (`OffscreenCanvas`), con respaldo en el de la página. Lighthouse en celular: 99 de rendimiento y 100 en el resto. No probado: un celular real ni un lector de pantalla. Se publica solo con `pnpm --filter @corexa/sitio publicar` y con el OK del usuario. En producción: Lighthouse en celular 95 de rendimiento, 100 en accesibilidad y SEO y 93 en buenas prácticas (Cloudflare inyecta su script de estadísticas y la CSP lo bloquea). API, panel y recordatorios redesplegados sin errores.
- **`corexa.cl` como página de venta (2026-12-07, pedido del usuario; **PUBLICADO** en corexa.cl desde la rama `landing-saas` (PR #30 sin fusionar; versión `f7c44423`, la anterior es `02e385b6` para volver atrás)):** `docs/superpowers/specs/2026-12-07-sitio-comercial.md`. Titular "Cobra sin pasar vergüenza" (sin captura en la portada, a pedido del usuario), sistema en pestañas, comparación con planilla, seguridad, más preguntas, formulario al final, menú en celular, página 404, datos estructurados e imagen para compartir nueva. La escena 3D se conserva. Verificado en local: formato, lint, typecheck, build, 44 tests del sitio, flujos en Chromium (celular y escritorio, sin JavaScript, sin WebGL) y ensayo de publicación. No medido con Lighthouse ni probado en un celular real o lector de pantalla. **Precios publicados el 2026-12-27** (pedido del usuario): Básico $39.990 y Pro $59.990 al mes, valores netos, en la pregunta "¿Cuánto cuesta?", y la respuesta sobre el cobro automático distingue Básico de Pro; versión `324f331c` (la de antes de los precios es `f7c44423`). El PR #30 se cerró sin fusionar aunque estaba publicado: su contenido entra a `main` con este cambio.
- **Eliminar planes (2026-12-09, pedido por el usuario al ordenar los 15 planes de Cosmos; diseño y plan en `docs/superpowers/`, `2026-12-09-eliminar-planes*`; publicado con el PR #32, `322e95c`):** administrador y staff eliminan un plan que **nunca tuvo membresías** (ni terminadas); con historial responde 409 y se desactiva. Función `eliminar_plan_sin_membresias()` (migración `20261217000000`; la aplicación sigue sin DELETE), `DELETE /v1/planes/:id`, auditoría `plan.eliminar`, botón con confirmación en Planes y sección plegable "Desactivados". Detalle en `README.md` → _Eliminar un plan_.
- **Alta de socio con su primer pago (2026-12-09, pedido por el dueño de Cosmos: el vencimiento salía a 2 meses; diseño aprobado por el usuario; **publicado en producción el 2026-12-09**, PR #33, `364a30b`, sin migración):** el alta daba el primer periodo por pagado sin anotar ningún pago, y el cobro de recepción sumaba otro. Ahora "Nuevo socio" trae marcada "El socio paga ahora": pide monto, medio y referencia, la membresía parte sin periodo pagado y el primer pago (de hoy) la cubre por la misma regla de todos los pagos, todo en una transacción; el ingreso queda en el Dashboard, el historial y el Excel, y deja el aviso de pago recibido. Sin la casilla ("ya venía con el periodo pagado") se mantiene lo anterior y no se anota pago; "Asignar plan" avisa que ese periodo ya cuenta como pagado. `membresia.primerPago` es opcional en `POST /v1/socios`, sin migración. Los socios existentes no cambian. La carga masiva por Excel queda aparte (el usuario la dejó de lado). Detalle en `README.md` → _Alta de un socio con su primer pago_.
- **Seguridad de dependencias (2026-12-09, pedida por el usuario tras ver CodeQL en GitHub; publicada con el PR #35, `ece1dcf`, y el ajuste de Dependabot con el PR #36, `48629c0`):** el repositorio **es público** desde el 2026-11-27 y **sigue público por decisión del usuario (2026-12-09)**: CodeQL solo es gratis en repositorios públicos. Se activó Dependabot (alertas y actualizaciones de seguridad), se corrigieron con `overrides` `cross-spawn` (1 crítico, 2 altos; solo Windows, vía eslint y Expo) y `effect` (1 alto; lo trae Prisma) y se agregó `.github/workflows/auditoria.yml` (`pnpm audit --audit-level=high` en cada PR y los lunes; no en los push a `main`). Los 3 avisos de `minimatch` (2 moderados y 1 bajo, en herramientas de desarrollo) se corrigieron el 2026-12-24 fijando la 11.0.12. CodeQL (configuración por defecto) lo activó el usuario en GitHub; sus funciones de IA (que consumen créditos) deben quedar apagadas y GitHub no ofrece API para eso: se apagan a mano en Settings → Advanced Security. Se agregó `.github/dependabot.yml` que ignora `minimatch` (el trabajo de Dependabot fallaba al querer subirla a la 11.x) y deja apagadas las actualizaciones de versión. Detalle en `README.md` → _Seguridad de dependencias_.
- **Cobro en línea con Mercado Pago y plan Pro (2026-12-14; diseño aprobado el 2026-12-13; publicado a producción el 2026-12-14 con el PR #39, `f91a50d`, y encendido con `PAGOS_MODO=real` en el PR #40, `8810f4e`):** `docs/superpowers/specs/2026-12-13-pago-en-linea-design.md`, plan `docs/superpowers/plans/2026-12-13-pago-en-linea.md`. Construido: funciones extra por plan comercial (`cobro_en_linea`), conexión de la cuenta de Mercado Pago de cada gimnasio (OAuth, tokens cifrados), enlace de pago por socio (`/pagar/<código>`), confirmación consultando siempre a Mercado Pago y aplicada con `registrarPago`, lista "Cobros en línea" por revisar y botón de pago en los avisos y el WhatsApp manual. Migraciones `20261218000000` a `20261218000500`; desde el primer pago en línea la API no se puede volver a una versión anterior. `fake` no arranca en producción. Probado de punta a punta en producción con un gimnasio de prueba: se conectó una cuenta de Mercado Pago, un pago real de $500 se registró solo y una devolución quedó detectada como "por revisar" (el pago en Corexa se anula a mano, por diseño). **Pendiente, en manos del usuario:** confirmar en la documentación de Mercado Pago los puntos de la §8 del diseño (ninguno está confirmado), crear la aplicación a nombre de la SpA, revisión legal del texto de términos propuesto (§13, sin subir `VERSION_TERMINOS`) y confirmar con el dueño del gimnasio que absorbe la comisión. Pasos en `README.md` → _Cobro en línea_.
- **Día de cobro común y pedir el plan Pro (2026-12-14; publicado a producción el 2026-12-14 con el PR #41, `71993bf`; la tarjeta "Lo que incluye tu plan Pro" en "Mi suscripción", con el PR #42, `0dbdccf`):** diseños `docs/superpowers/specs/2026-12-14-dia-de-cobro-design.md` y `docs/superpowers/specs/2026-12-14-pedir-pro-design.md`, plan `docs/superpowers/plans/2026-12-14-pedir-pro.md`. Los gimnasios le pagan a COREXA el mismo día del mes (ajuste de la plataforma, por defecto 25; cada suscripción guarda su `inicio` y su `dia_cobro`); el primer pago es proporcional (`precio × días / 30`, y un mes completo más si faltan menos de 7 días), y **un pago ya no cambia el día de cobro** (antes un pago atrasado lo movía); un gimnasio sin cambios sigue pagando como antes. En "Mi suscripción" el administrador compara Básico y Pro y pide el Pro pagando por transferencia solo la diferencia por lo que le queda pagado (monto fijado al pedir, tabla `solicitudes_plan`); el superadmin confirma (con monto y precio ajustables) o rechaza con motivo. La diferencia queda como pago de tipo `cambio_plan`, que no mueve la vigencia; anular ese pago devuelve plan y precio. Volver a Básico es a mano con "Editar suscripción", sin devolución. **La oferta solo aparece con el cobro en línea encendido** (`PAGOS_MODO` distinto de `apagado` y `MP_CLAVE_CIFRADO`). Migraciones `20261219000000_dia_de_cobro`, `20261219000100_solicitudes_plan` y `20261219000200_gimnasio_lee_plan_pedido` (el gimnasio lee el plan comercial de su propia solicitud). Pasos en `README.md` → _Día de cobro_ y _Pasar a Pro_. **Pendiente:** mover a mano los gimnasios existentes al día 25 si se quiere.
- **Cobro automático mensual a los socios con Mercado Pago (2026-12-20; **publicado apagado** el 2026-12-24, PR #44; diseño aprobado el 2026-12-15):** `docs/superpowers/specs/2026-12-15-cobro-automatico-design.md` (la §12 lista dónde lo construido se aparta del diseño y la §13 trae el texto legal propuesto), plan `docs/superpowers/plans/2026-12-15-cobro-automatico.md`. Construido: función de plan `cobro_automatico` (separada de `cobro_en_linea`) e interruptor por gimnasio apagado por defecto; suscripción de Mercado Pago por membresía (`preapproval` sin plan ni tarjeta; la tarjeta nunca pasa por Corexa) con su estado deseado en `suscripciones_cobro` y una sincronización fuera de transacción; cada cargo aprobado se aplica con `registrarPago` (un periodo) y lo que no cuadra queda "por revisar" con motivo propio, nunca anulado solo; subida de monto con aviso por correo y regla de 7 días, baja inmediata, moroso sin precio especial; congelar, cambiar vencimiento o plan, bajas, paso a Básico y apagar cancelan la suscripción (Mercado Pago no mueve la fecha del próximo cargo); página del socio (`/pagar/<código>`, inscribir, cancelar y estado `solo_cancelar`), ficha, filtro, avisos del superadmin e invitación por correo desde recepción (una por socio al día). Migraciones `20261220000000_cobro_automatico` y `20261220000100_aviso_subida`. Verificado en local al cerrar la última tarea (invitación): 1398 de 1399 tests de integración (la falla es el flake conocido de `aislamiento` > sesiones, ajeno), 441 unitarios en la API y 517 en `shared`, 23 E2E de la invitación y 28 de cobro automático, cobro en línea, suscripción y pedir Pro (escritorio y celular), `db:drift` sin diferencias, lint, typecheck y build. **No probado:** un cargo real de Mercado Pago (el formato de los cargos viene de su documentación y es provisional, `leerCargo` y `pagoDelCargo`), un celular real ni el envío real de los correos. **Pendiente, en manos del usuario:** (1) la prueba real pequeña antes de abrirlo a un gimnasio real: inscribir su propia tarjeta en el gimnasio de prueba con un plan mensual de $950, dejar pasar dos cargos, devolver uno (debe quedar "por revisar") y cancelar (**en curso desde el 2026-12-30**: dos inscripciones activas con débito, primer cargo el 31-12-2026; lo visto está en la §8 del diseño, y la página de pago ya explica el "prueba gratis" de Mercado Pago); hasta entonces `cobro_automatico` no se agrega al plan Pro de producción; (2) crear la aplicación de Mercado Pago a nombre de la SpA y ver si el producto debe incluir "Suscripciones"; (3) la revisión legal del texto propuesto para términos y privacidad (sin aplicar: no se tocaron `apps/admin/src/legal/*` ni `VERSION_TERMINOS`). **Corregido tras la revisión final de la rama:** suspender, cancelar o desactivar a un gimnasio responde 409 mientras tenga cobros automáticos activos o cancelaciones sin confirmar en Mercado Pago (hay que pasarlo antes a un plan sin la función y esperar a que las cancelaciones lleguen); conectar otra cuenta de Mercado Pago distinta responde 409 con cobros automáticos pendientes; `proximo_cargo` se actualiza con la fecha de Mercado Pago en cada lectura; anular un pago cuyo vencimiento anterior es el próximo cargo ya no cancela la suscripción; la tarea no vuelve a pedir los pagos ya anotados sin aplicar, mira las canceladas sin confirmar desde el día en que se cancelaron y registra cuánto tarda por gimnasio. Publicar API y panel juntos. Pasos en `README.md` → _Cobro automático_.
- **Botón para pagar COREXA (2026-12-24; diseño aprobado el mismo día; **publicado apagado** ese día, PR #48 y #49; sin probar con dinero real):** `docs/superpowers/specs/2026-12-24-boton-pagar-corexa-design.md` (la §9 lista lo que quedó distinto), plan `docs/superpowers/plans/2026-12-24-boton-pagar-corexa.md`, README "Pagar COREXA en línea". El administrador paga un mes de COREXA desde "Mi suscripción" con Mercado Pago y el pago se registra solo (vuelta, aviso o tarea de recordatorios); el superadmin conecta la cuenta de la plataforma, enciende el interruptor (nace apagado) y resuelve los pagos "Por revisar" en Planes comerciales. Módulo `pago-corexa`, contexto de base `app.corexa`, migración `20261224000000`. **Pendiente antes de encenderlo:** conectar la cuenta, un pago real con su devolución, revisar los requisitos tributarios y los términos.
- **Arreglos cortos (2026-12-24, pedidos por el usuario):** la búsqueda de socios no distingue tildes ni eñes, en los dos sentidos ("munoz" encuentra "Muñoz" y al revés). Se compara dentro de la consulta (`normalize` y `regexp_replace`), sin extensión, columna ni migración: 7 ms con 2.000 socios y 55 ms con 20.000. Y `pnpm audit` quedó sin avisos (`minimatch` 11.0.12). El PR #13 (copias de seguridad en el aviso de privacidad) sigue esperando la revisión legal.
- **Avisos de COREXA (2026-12-24, pedidos por el usuario; diseño y plan aprobados el mismo día; **publicados apagados**, PR #51):** `docs/superpowers/specs/2026-12-24-avisos-de-corexa-design.md` (la §11 lista lo que quedó distinto), plan `docs/superpowers/plans/2026-12-24-avisos-de-corexa.md`, README "Avisos de COREXA". Correo a los administradores de cada gimnasio antes de que venza su mensualidad de COREXA (5 días antes, el día que vence y 3 días antes de terminar la prueba), y al superadmin un resumen diario de lo que falló o espera su respuesta, los errores 500 de la API y el aviso de que la tarea diaria no corre. Módulo `avisos-corexa`, tabla `avisos_corexa`, migración `20261224000100`, dos ajustes en Planes comerciales (el interruptor nace apagado y el correo, vacío), sin variables de entorno. Además, quien abre el enlace de un correo sin sesión llega a esa página después de entrar. **Pendiente antes de encenderlos, en manos del usuario:** "Only failure notifications" en Render, guardar el correo para alertas y pedir la muestra, y probar con el gimnasio de prueba.
- **Arreglos cortos, segunda tanda (2026-12-25, pedidos por el usuario):** los cinco puntos encontrados al construir los avisos de COREXA. Los registros de la API anotan el patrón de la ruta (`/pagar/:codigo`), sin lo que va después del `?` ni los códigos; solo se conservan los UUID, y una dirección desconocida queda como `desconocida`. Un gimnasio vacío con avisos al celular o solicitudes ya se puede eliminar (migración `20261225000000`). Una falla pasajera al renovar la sesión (sin conexión, 429, error 5xx) ya no manda al ingreso: el panel avisa y reintenta cada 15 segundos, y la API solo borra la cookie si la sesión de verdad no sirve. El rechazo de Mercado Pago al renovar la cuenta de un gimnasio se audita una vez por conexión (y otra si vuelven a encender el cobro). La prueba que comparaba relojes tiene un segundo de holgura.
- **Lista de rescate (2026-12-25, pedida por el usuario; diseño y plan aprobados el mismo día; nace apagada en todos los gimnasios):** `docs/superpowers/specs/2026-12-25-lista-de-rescate-design.md` (la §10 lista las precisiones), plan `docs/superpowers/plans/2026-12-25-lista-de-rescate.md`, README "Lista de rescate". Pestaña Asistencia → Rescate, también para entrenadores: socios con plan que llevan 7 días o más sin venir, WhatsApp con el mensaje listo solo para quien lo aceptó, "Ya lo contacté" y quién volvió. Módulo `rescate`, tabla `contactos_rescate`, `membresias.reactivada_el`, interruptor `gimnasios.lista_rescate` que solo maneja el superadmin, migración `20261226000000`, sin variables de entorno. **Pendiente antes de encenderla, en manos del usuario:** la revisión legal de la frase para el aviso de privacidad (no se tocaron los textos legales ni `VERSION_TERMINOS`).
- **Actualiza tus datos (2026-12-25, pedida por el usuario porque a Cosmos le cuesta completar las fichas importadas; diseño y plan aprobados el mismo día; **publicada apagada** ese día, PR #54, `82df131`):** `docs/superpowers/specs/2026-12-25-actualiza-tus-datos-design.md` (las §11 y §12 listan las precisiones), plan `docs/superpowers/plans/2026-12-25-actualiza-tus-datos.md`, README "Actualiza tus datos". El socio envía sus datos desde un QR o enlace propio del gimnasio (`/mis-datos/<código>`) y recepción, también los entrenadores, los aprueba o descarta en Socios → Datos por aprobar; nada se aprueba solo ni registra pagos. Módulo `datos-socio`, tablas `codigos_datos` y `envios_datos` (la única con datos de personas en que la aplicación puede borrar), interruptor `gimnasios.actualizar_datos` que solo maneja el superadmin, migración `20261227000000`, sin variables de entorno. La revisión legal quedó resuelta el 2026-12-28 (ver "Actualiza tus datos: 14 años y permisos").
- **Mi carnet (2026-12-25, pedido por el usuario; diseño y plan aprobados el mismo día; **publicado apagado** ese día, PR #55, `e7d82e0`):** `docs/superpowers/specs/2026-12-25-mi-carnet-design.md` (las §12 y §13 listan las precisiones), plan `docs/superpowers/plans/2026-12-25-mi-carnet.md`, README "Mi carnet". El socio abre su QR de ingreso en `/carnet/<código>` y lo agrega a la pantalla de inicio; recepción manda el enlace por WhatsApp, por correo o copiándolo. "Cambiar código" cambia juntos el QR y el enlace. Módulo `carnet`, columnas `socios.codigo_carnet` y `carnet_enviado_en`, interruptor `gimnasios.carnet_socio` que solo maneja el superadmin, migración `20261228000000`, sin variables de entorno. **Pendiente antes de encenderlo, en manos del usuario:** confirmar que el gimnasio usa la tablet de entrada (el cartel no lee el QR del socio), y probar a mano la tablet leyendo un celular y el ícono en un iPhone y un Android reales.
- **WhatsApp automático (2026-12-26, pedido por el usuario; diseño y plan aprobados el 2026-12-25; construido **apagado**, `WHATSAPP_MODO=apagado`):** `docs/superpowers/specs/2026-12-25-whatsapp-automatico-design.md` (la §16 lista las precisiones y lo que falta confirmar con Meta), plan `docs/superpowers/plans/2026-12-25-whatsapp-automatico.md`, README "WhatsApp automático". Los avisos de cobranza salen desde un número propio de cada gimnasio, que le paga a Meta directo; si no se puede, por correo. Meta avisa si cada mensaje llegó, y quien responde BAJA deja de recibirlos. Función de plan `whatsapp_automatico` (sin agregar al Pro), módulo `whatsapp`, tablas `cuentas_whatsapp` y `mensajes_whatsapp`, migración `20261229000000`, página aparte `apps/conectar` (`conectar.corexa.cl`, **sin publicar**). **Se eliminaron `WHATSAPP_TOKEN` y `WHATSAPP_PHONE_NUMBER_ID`**, que la §16 de este archivo todavía nombra, y los textos de WhatsApp ya no son los de la §13. Resuelve lo anotado en el Sprint 3 sobre el 429 de WhatsApp. Se partirá con un número aparte, solo para avisos (decisión del usuario). Nunca se probó contra Meta. **Pendiente antes de encenderlo, en manos del usuario:** el trámite con Meta, la revisión legal (§9 del diseño; no se tocaron los textos legales ni `VERSION_TERMINOS`), publicar `conectar.corexa.cl`, cargar las variables en Render y probar con un número propio en el gimnasio de prueba.
- **Separación entre avisos de cobranza (2026-12-27, pedida por el usuario tras preparar la revisión legal):** entre el aviso de plan vencido y el primero de moroso quedan al menos dos días completos (Ley 21.320). Antes podían salir en días seguidos con 0 o 1 día de gracia, o si el de vencido salía atrasado. La regla está en `avisoQueCorresponde` (`packages/shared`), sin migración; el resto de la frecuencia no cambia. Precisa la tabla de la §12: "el primer día en estado moroso" puede correrse hasta 3 días después del aviso de vencido.
- **Textos legales 2026-12-27 (pedidos y dados por aprobados por el usuario ese día):** el aviso de privacidad y los términos incorporan pago en línea, cobro automático, avisos por WhatsApp, lista de rescate, "Actualiza tus datos", copias de seguridad (reemplaza al PR #13), menores de 14 años, reglas de cobranza, autorización de proveedores y eliminación de datos al terminar el servicio, y dejan de ofrecer un reclamo ante una Agencia que aún no funciona (la Ley 21.719 rige desde el 2027-10-15 por la Ley 21.855). `VERSION_TERMINOS` pasa a `2026-12-27`: los administradores vuelven a aceptar. **Falta programar lo que las respuestas aprobadas piden, cada cosa con su diseño:** contacto del gimnasio en su aviso; enlace al aviso en la página de pago; pedir permiso de nuevo a los socios actuales antes de encender la lista de rescate (la casilla de 14 años y el texto nuevo de WhatsApp ya están, 2026-12-28); que el socio acepte una subida de monto (antes de encender el cobro automático) y borrar ese correo a los 90 días de cancelar; no avisar deuda en domingos ni feriados; registrar los mensajes de cobro enviados a mano; borrar sesiones a los 6 meses y bitácora a los 2 años (esto y el correo de los 90 días: ver "Borrado automático, etapa 1"). Las páginas públicas ya están publicadas. Al terminar un gimnasio hay que dejarle acceso 30 días para exportar y después borrar a mano.
- **Páginas públicas legales (2026-12-27):** `corexa.cl/privacidad`, `/terminos` y `/eliminar-datos`, que Meta exige. Se generan al construir el sitio; los términos son los mismos del panel. El nombre de quien presta el servicio y el correo de contacto entran por variables al publicar y nunca van en el repositorio (README, "Páginas legales"). **Publicadas el 2026-12-27** (PR #60, `5f6fb7b`; versión `8460674d` de `corexa-sitio`, la anterior es `324f331c`). Prometen plazos de borrado (sesiones a los 6 meses, bitácora a los 2 años, cuentas 2 años después de dejar COREXA); ningún dato los cumple antes de mayo de 2027.
- **Borrado automático, etapa 1 (2026-12-27; diseño y plan aprobados; publicada con el PR #61, `872aa8c`, fusionado el 2026-12-28):** `docs/superpowers/specs/2026-12-27-borrado-automatico-design.md` (la §12 precisa lo construido), plan `docs/superpowers/plans/2026-12-27-borrado-automatico.md`, README "Borrado automático". Las sesiones y la IP de la bitácora se borran a los 6 meses, la bitácora a los 2 años (salvo la activación y los montos del cobro automático), el correo del cobro automático a los 90 días de cancelado y las cuentas del panel a los 2 años de cancelada la suscripción del gimnasio (de quien registró algo queda el nombre). Funciones `SECURITY DEFINER` sin parámetros, migración `20261230000000`, módulo `purgas`; si una purga falla, las demás siguen y el registro la nombra. Un gimnasio cancelado al que le abrieron el acceso sin reactivarlo no pierde sus cuentas; al volver a cerrarlo, los 2 años parten de nuevo (decisión del usuario del 2026-12-28). El conteo previo en producción no se pudo hacer (la base no admite conexiones de fuera); con la base creada el 2026-11-27 y fechas que pone el sistema, ningún dato puede haber cumplido el plazo más corto, de 90 días.
- **Borrado automático, etapa 2 (2026-12-28; PR #62):** el botón del superadmin "Eliminar sus datos" en los usuarios del gimnasio, para cuentas desactivadas o de un gimnasio cerrado, escribiendo el nombre (migración `20261230000100`). De quien registró algo queda solo el nombre y la lista muestra "Datos eliminados". README "Eliminar los datos de una cuenta del panel".
- **Detalles del borrado automático (2026-12-28, pedidos y aprobados por el usuario; PR #63):** doce arreglos menores, diseño en `docs/superpowers/specs/2026-12-28-detalles-borrado-design.md`, plan en `docs/superpowers/plans/2026-12-28-detalles-borrado.md`. La bitácora del gimnasio guarda qué cuenta es la del administrador (`adminId`) y nunca su nombre ni su correo, y al cambiar el correo se olvidan los datos anteriores; un aviso de COREXA ya no impide borrar entera una cuenta; el correo de una inscripción de cobro sin terminar se vacía a los 90 días; si una cuenta falla al purgarse, las demás se borran igual; se puede editar un gimnasio sin administrador; los bloqueos mutuos se reintentan (`reintentarBloqueo`) y dentro de una transacción las consultas van de a una (`pg` lo exigirá). Migración `20261231000000`, que solo cambia funciones. El aviso de privacidad tiene su propia versión (`VERSION_AVISO_PRIVACIDAD`): los términos no cambian y nadie vuelve a aceptarlos. **No se debe volver a una versión de la API anterior a `5422dbb`:** mostraría las cuentas eliminadas con un correo inventado.
- **Actualiza tus datos: 14 años y permisos (2026-12-28, pedido y aprobado por el usuario para mostrarla a Cosmos ese día):** casilla obligatoria "Tengo 14 años o más, o soy su mamá, papá o representante" (la API también la exige; la edad no se pide ni se guarda, y la auditoría de la aprobación anota `declaroEdad`); aviso de que los permisos ya dados llegan al número y correo nuevos; y texto nuevo del permiso de WhatsApp, "sobre mi plan y mis pagos, y si dejo de venir", también en "Nuevo socio" y "Editar socio". Sin migración ni cambios en los textos legales. Diseño: §13 de `docs/superpowers/specs/2026-12-25-actualiza-tus-datos-design.md`. Sigue apagada: la enciende el usuario en la página de cada gimnasio. Los permisos de WhatsApp dados con el texto anterior no distinguen a quién se le puede escribir por dejar de venir; hay que resolverlo antes de encender la lista de rescate.
- **La tablet rechaza a quien tiene deuda (2026-12-28, pedido por el dueño de Cosmos; diseño aprobado por el usuario el mismo día):** `docs/superpowers/specs/2026-12-28-tablet-bloqueo-con-deuda-design.md`. La casilla de Configuración "No registrar el ingreso de quien tiene deuda o no está inscrito" vale también para la tablet: vencido (también dentro de los días de gracia), moroso, sin plan o inactivo ven una pantalla roja sin nombre ni motivo y no quedan registrados. Sin migración ni permisos nuevos (el usuario decidió dejarlos como están: el administrador y el staff autorizan, el entrenador lo pide). Después de publicar hay que recargar la página en las tablets que ya estén abiertas. **Pendiente, en manos del usuario:** probarla con una tablet y un celular reales.
- **Correo obligatorio en "Actualiza tus datos" (2026-12-28, pedido y aprobado por el usuario):** la página del QR exige el correo y la casilla "Acepto recibir por correo los avisos de mi plan y mis pagos"; WhatsApp queda opcional. "Nuevo socio", "Editar socio" y la importación no cambian, y los envíos anteriores sin correo se aprueban igual. El WhatsApp que se manda a mano deja de repetir el texto del correo: uno solo para vencidos y morosos, con lo que la §13 ("usan el mismo texto") ya no vale para él. Sin migración ni cambios en los textos legales. Diseño: §14 de `docs/superpowers/specs/2026-12-25-actualiza-tus-datos-design.md`.
- **El límite de cobranza entre vencimientos (2026-12-29, aprobado por el usuario):** la separación entre avisos de deuda (al menos 3 días y no más de 2 en 7 días) cuenta lo que el socio recibió por cualquier vencimiento o membresía. Antes partía sin historial cuando el vencimiento cambiaba y el socio seguía debiendo (pago parcial, pago anulado o inicio corregido) y podía salir otro aviso al día siguiente. Los contadores siguen partiendo de cero con cada vencimiento (§9). Se aplica al crear el aviso; revisarlo otra vez al enviar llega con "Correo principal y WhatsApp como refuerzo" (PR #69). Sin migraciones ni variables de entorno.
- **Rescate solo con el permiso nuevo (2026-12-29, aprobado por el usuario):** el botón de WhatsApp de la lista de rescate aparece solo si el socio aceptó WhatsApp desde el 2026-12-28 a las 11:44 de Chile, cuando el permiso empezó a decir "y si dejo de venir" (`PERMISO_RESCATE_DESDE`). Los demás siguen en la lista con "Falta el permiso nuevo". Aceptar de nuevo en "Actualiza tus datos" renueva la fecha del permiso de WhatsApp (la del correo no cambia) y la auditoría lo anota. Resuelve lo pendiente de "Actualiza tus datos: 14 años y permisos". Un "Sí" importado de un Excel cuenta como permiso nuevo. Sin migración. Diseño: §11 de `docs/superpowers/specs/2026-12-25-lista-de-rescate-design.md`.
- **Margen de 30 segundos al renovar la sesión (2026-12-29, aprobado por el usuario; cambia el §7):** recargar justo cuando el panel renovaba la sesión, o un corte breve, hacía que la API tomara el token anterior por robado y mandara al ingreso. Ahora un refresh token rotado hace 30 segundos o menos se acepta otra vez si su reemplazo no se ha usado: ese reemplazo se revoca y se entrega otro, así nunca quedan dos vigentes. La detección de robo se mantiene, pero la alarma salta en la próxima renovación de la persona y no al instante. Dos renovaciones simultáneas ya no cierran la sesión. Sin migración ni cambios en el panel. Diseño: `docs/superpowers/specs/2026-12-29-margen-renovar-sesion-design.md`.
- **Mi carnet: cambiar solo el QR (2026-12-29, pedido y aprobado por el usuario):** "Cambiar código" ofrece dos acciones. "Cambiar solo el QR" conserva el enlace, así que el ícono del socio muestra el QR nuevo sin que haga nada; "Cambiar QR y enlace" es para cuando el enlace se filtró o perdió el celular, y ahí sí debe agregar el ícono otra vez. Ninguna viene elegida. `POST /v1/socios/:id/codigo/regenerar` recibe un `alcance` opcional; sin él, o con Mi carnet apagado, cambian los dos como antes. Sin migración ni permisos nuevos. Diseño: §14 de `docs/superpowers/specs/2026-12-25-mi-carnet-design.md`.
- **Tablet de entrada: activar con un código y pantalla completa (2026-12-29, pedido por el usuario; diseño y plan aprobados el mismo día):** `docs/superpowers/specs/2026-12-29-tablet-activar-y-pantalla-completa-design.md` (la §11 lista las precisiones), plan `docs/superpowers/plans/2026-12-29-tablet-activar-y-pantalla-completa.md`, README "Control de asistencia". La tablet ya no necesita que alguien inicie sesión en ella: un administrador o staff crea en Asistencia → Tablets y códigos un código de un solo uso que vence a los 10 minutos, y la tablet lo lee con su cámara o se escribe. El ícono "Ingreso" abre `/tablet` a pantalla completa, la pantalla no se apaga, la cámara vuelve sola y la página se recarga sola para tomar lo publicado. "Usar este mismo equipo" sigue existiendo y las tablets activas no cambian. Bloquear los botones del equipo lo hace la tablet ("Fijar aplicación" o "Acceso guiado"). Tabla `activaciones_tablet` (guarda solo el hash; sus llaves borran en cascada, a diferencia de las demás), función `activacion_por_codigo`, rutas `POST /v1/asistencia/dispositivos/codigo` y la pública `POST /v1/asistencia/tablet/activar`, migración `20270102000000`, sin variables de entorno ni permisos nuevos. Publicada con el PR #74 (`cbc8f0f`) y probada por el usuario en una tablet Android ese mismo día; en iPad falta confirmar lo de la §9 del diseño.
- **Logo del gimnasio en Mi carnet (2026-12-29, pedido por el usuario; diseño y plan aprobados el mismo día):** `docs/superpowers/specs/2026-12-29-logo-del-gimnasio-design.md` (la §8 lista las precisiones), plan `docs/superpowers/plans/2026-12-29-logo-del-gimnasio.md`, README "Morosos y configuración" y "Mi carnet". El administrador o el staff suben el logo en Configuración, y pasa a ser el ícono de Mi carnet y la imagen de arriba del carnet; sin logo, el ícono sigue siendo el de COREXA. El navegador arma dos PNG (192 y 512 píxeles) y la API los revisa y les quita lo que no dibuja. Tabla `logos_gimnasio`, rutas `/v1/configuracion/logo` y la pública `GET /v1/carnet/:codigo/icono/:lado`, migración `20270103000000`, sin variables de entorno, permisos ni dependencias nuevas. Conviene subirlo antes de enviar los enlaces: el iPhone guarda el dibujo del día en que se agrega el ícono.
- **Ícono de Mi carnet más grande en Android (2026-12-29, pedido por el usuario; diseño y plan aprobados el mismo día):** `docs/superpowers/specs/2026-12-29-icono-grande-android-design.md`, plan `docs/superpowers/plans/2026-12-29-icono-grande-android.md`, README "Morosos y configuración" y "Mi carnet". Android encerraba el logo en un círculo blanco, a la mitad de su tamaño, y sus letras apenas se leían. Ahora el PNG de 512 se dibuja aparte: el navegador mide la parte visible del logo y la ajusta al 61 % central, y el manifiesto del carnet lo declara `maskable`. Configuración muestra las dos vistas previas, iPhone y Android. Sin logo, el de 512 que entrega la API es el mismo ícono de COREXA sobre blanco, también más grande. No cambian el iPhone, el carnet, la tabla ni las rutas; sin migración. **Los logos guardados antes hay que subirlos de nuevo.** **Pendiente, en manos del usuario:** verlo en un Android y un iPhone reales antes de enviar los enlaces.
- **Correo principal y WhatsApp como refuerzo, etapa A (2026-12-28, pedida y aprobada por el usuario; construida el 2026-12-29; textos aprobados por la revisión legal y publicación autorizada por el usuario el 2026-12-30):** `docs/superpowers/specs/2026-12-28-correo-principal-whatsapp-refuerzo-design.md` (la §10 lista las precisiones), plan `docs/superpowers/plans/2026-12-28-correo-principal-whatsapp-refuerzo.md`, README "Recordatorios y mensajería". Los avisos del plan y el comprobante salen siempre por correo, y WhatsApp automático (que sigue apagado) manda a lo más dos recordatorios propios por vencimiento: el día en que vence y uno entre el primer y el segundo correo de moroso. **Precisa los pasos 2 y 6 del "Proceso de envío" de la §12:** ya no se elige canal ni hay respaldo en el otro. El límite de cobranza vale para los dos canales juntos: 3 días entre avisos de deuda y no más de 2 en 7 días. Cada correo que depende del permiso trae un enlace para dejar de recibirlos (`/avisos-correo/<código>`) y el botón de baja de Gmail; volver a activarlo pide confirmar. Los siete mensajes de Meta pasan a ser cuatro. Módulo `avisos-correo`, columnas `socios.correo_baja_en` y `codigo_avisos`, tipos de aviso `refuerzo_vence_hoy` y `refuerzo_pendiente`, migraciones `20270101000000` (anota además la baja de quien ya había retirado su permiso) y `20270101000100`, sin variables de entorno. Cambia el aviso de privacidad (`VERSION_AVISO_PRIVACIDAD`), no los términos. **Pendiente:** antes de encender WhatsApp hay que cambiar la frase del §7 de los términos que promete pasar a correo. **La etapa B (avisos también a quien no dio permiso) no está construida:** necesita el OK del usuario.
- **Tabla Básico y Pro en "Mi suscripción" (2026-12-29, pedida y aprobada por el usuario):** la lista de lo que incluye el Pro era del 2026-12-14 y le faltaba lo nuevo. Ahora el gimnasio ve una tabla con los dos planes lado a lado; quien ya está en Pro la ve sin precios. "Actualiza tus datos", Mi carnet y la lista de rescate van en los dos planes, con la nota "La activamos en tu gimnasio cuando la pidas". La fila del cobro automático se agregó el 2026-12-30, a pedido del usuario, con el asterisco de "La activamos en tu gimnasio cuando la pidas": no se activa en ningún gimnasio real hasta que resulte la prueba real de $950. El WhatsApp automático no aparece hasta que se encienda: ese día hay que agregarlo en `comparar-planes.tsx`. Sin cambios en la API, los precios ni la base.
- **Informe del mes en Excel (2026-12-29, pedido por el usuario; diseño y plan aprobados el mismo día):** `docs/superpowers/specs/2026-12-29-informe-del-mes-design.md`, plan `docs/superpowers/plans/2026-12-29-informe-del-mes.md`, README "Reportes". Página nueva **Reportes** (administrador y staff): se elige el mes y se descarga un Excel con resumen y gráficos, pagos, quién debe y asistencia. Socios activos, morosos y deuda son siempre los de hoy, porque COREXA no guarda cómo estaban antes, y el Excel lo dice. Los Excel de socios y de asistencia ahora traen fechas que se ordenan, montos en pesos, filtros y encabezado fijo, con las mismas columnas. Ruta `GET /v1/exportaciones/informe`, acción de auditoría `exportacion.informe` (solo cantidades); sin migración, permisos, dependencias ni variables nuevas. Los gráficos se escriben en XML propio sobre `write-excel-file`: si se actualiza esa librería hay que abrir un informe en Excel y ver que no pida reparar. Probado en Excel 16 de Windows; **sin probar** en LibreOffice, Google Sheets ni celular.
- **Dashboard de Reportes (2026-12-29, pedido por el usuario; diseño con maqueta aprobado el mismo día):** `docs/superpowers/specs/2026-12-29-dashboard-reportes-design.md`, plan `docs/superpowers/plans/2026-12-29-dashboard-reportes.md`, README "Reportes". La página Reportes muestra en pantalla lo mismo que el Excel del mes: cobrado y su comparación, seis meses, por plan, por medio de pago, a qué hora y qué días vienen; y aparte, cómo está el gimnasio hoy. El mes va en la dirección. Ruta `GET /v1/reportes/mes` (permiso `reportes.ver`, solo totales, sin auditoría), sobre `datosDelInforme`: los dos números salen del mismo cálculo. Los gráficos son CSS y comparten piezas con Inicio (`components/dashboard/columna.tsx` y `comparacion.tsx`). Sin migración, permisos, dependencias ni variables nuevas.
- **Crear socio desde el QR, entrega 1 (2026-12-30, pedido por el dueño de Cosmos; diseño y plan aprobados por el usuario el mismo día):** `docs/superpowers/specs/2026-12-30-socio-nuevo-y-extranjeros-design.md` (la §13 lista las precisiones), plan `docs/superpowers/plans/2026-12-30-socio-nuevo-desde-qr.md`, README "Actualiza tus datos" y "Alta de un socio con su primer pago". En Datos por aprobar, quien no está en Socios se inscribe con "Crear como socio nuevo", con sus datos ya puestos; si se parece a alguien (nombre y apellido, teléfono o correo), se pregunta antes, también en "Nuevo socio" a mano, y nunca se impide crear. Se aceptan RUT de 9 cifras (provisorios) con su dígito verificador correcto. No cambia los textos legales. La entrega 2 ("No tengo RUT") tiene diseño y textos legales aprobados, sin plan todavía.
- **Errores conocidos:** —
- **Propuestas (sin implementar):**
  - Para producción (plan de pago): mover la preparación de roles y las migraciones a `preDeployCommand` y sacar la URL del dueño del entorno del servidor.
  - Si la API escala a más de una instancia, mover el rate limiting a un almacén compartido.
  - Duración máxima absoluta de una familia de sesiones (hoy el refresh dura 7 días sin uso, sin tope total).
  - Íconos de la PWA y logotipo en el panel cuando lleguen los SVG oficiales.
  - Asistente digital para el dueño: primero un resumen del día sin IA; después, preguntas en lenguaje natural con IA. Pedido por el usuario el 2026-11-27. Fuera del MVP (§19).
  - Probar la importación con el Excel real de Cosmos, porque puede chocar con los límites: fila 20.000, columna 100 y 10 MB descomprimidos (valen para todas las hojas y para rangos con formato), y celdas de hasta 1.000 caracteres (solo en las filas que se leen, las de la primera hoja).
  - Trigger en la base que impida revertir una anulación (hoy lo impide solo la API).
  - Cron Job de recordatorios (creado el 2026-12-02): encendido; en los registros del 2026-12-06 corre con correo real y termina sin errores (ese día no había avisos que enviar).
  - Verificar en Meta el estado de las plantillas antes de enviar y probar la integración real de WhatsApp.
  - Avisos: si WhatsApp responde 429 y el correo falla en forma definitiva, el aviso se pierde; el respaldo no vuelve a revisar la ventana horaria; `pago_recibido` pendiente no vence.
  - Cerrar como fallida una `ejecuciones_job` que quedó `en_curso` porque el proceso murió, y limpiar las ejecuciones antiguas.
  - Panel: foco y anuncio al restablecer y al paginar morosos; mensaje propio para el staff que abre `/configuracion` (hoy ve un 403 con "Reintentar"); tests de las pantallas nuevas más allá del E2E.
  - Revisar los avisos de SonarCloud pendientes.
  - Retención y crecimiento (el dueño de Cosmos quiere poder evaluarlo a futuro; comentado el 2026-12-13, sin fecha ni aprobación para construir): (1) Descuento por entrenar en horario valle: antes, mirar en el reporte por hora si las horas punta se llenan. (2) Mensualidad gratis por traer 3 amigos activos: hoy no se registra quién trae a quién.
  - Lista de rescate: tras un cierre del gimnasio (vacaciones, falla de la tablet), el primer ingreso vuelve a dar por confiable la lista y aparecen como ausentes todos los que aún no marcan. Opción: exigir ingresos en varios días distintos o descontar los días en que nadie marcó.
  - Encontrados en los arreglos cortos del 2026-12-25: el resumen diario de fallas cuenta solo el primer rechazo de Mercado Pago desde que se conectó la cuenta, así que no avisa de un segundo si volvieron a encender el cobro; y una respuesta 401 que llegue tarde podría borrar la cookie de una sesión recién iniciada (ventana muy corta).
  - Encontrados al construir "Actualiza tus datos" (2026-12-25): "Debe N meses" en el resto del panel cuenta periodos, así que en un plan trimestral diría 1 mes por 3. Y si alguien llena la lista con envíos falsos (500), recepción tiene que descartarlos uno por uno: falta un "Descartar todos" para el administrador.
  - Encontrados al construir Mi carnet (2026-12-25): tocar un aviso al celular puede llevar a `/solicitudes` la ventana donde un trabajador tiene abierto su propio carnet (`sw.js` debería ignorar `/carnet/`); y las búsquedas por código de `carteles_asistencia`, `enlaces_pago` y `codigos_datos` comparan un `CHAR(22)` con un `text`, así que probablemente no usan su índice (hoy son tablas chicas; falta confirmarlo con `EXPLAIN`).
  - Encontrados al construir WhatsApp automático (2026-12-26): al acabarse el cupo diario de correos se detiene también el WhatsApp de los gimnasios que faltan; un "aprobado" de Meta que llegue tarde, después de un "deshabilitado", reactivaría ese mensaje; al desconectar solo se mira si otro gimnasio **activo** usa la misma cuenta de Meta; y una BAJA que llegue mientras los datos del socio están en la papelera se pierde si después se restauran.
  - Revisar con la asesoría legal lo que falta de la frecuencia de los avisos de cobranza (Ley 21.320): domingos y feriados, y los WhatsApp enviados a mano, que no quedan registrados.
  - Encontrados al corregir los detalles del borrado (2026-12-28): si "Editar datos" cambia al administrador por otra persona, lo que registró la anterior queda a nombre de la nueva (la pantalla lo advierte; lo correcto es crearle su propio usuario); y el correo antes y después de editar un usuario desde el gimnasio (`usuario.editar`) sigue en la bitácora hasta los 2 años, como dice la política publicada. Además, al cambiar el correo del administrador se cierran sus sesiones pero sus aparatos siguen recibiendo los avisos al celular, que son genéricos (faltaría llamar a `desactivarAvisosDeUsuario`; quien solo corrija un error de tipeo tendría que activarlos de nuevo). Queda por decidir la limpieza única de los correos antiguos de la bitácora (no se puede deshacer).
  - Cerrar sesión, cambiar la contraseña o desactivar a alguien en el mismo instante en que su sesión se renueva podría dejar vigente la sesión recién creada, porque la revocación no la alcanza a ver. Viene de antes del margen de 30 segundos; encontrado leyendo el código el 2026-12-29, sin reproducir. Arreglo: tomar un bloqueo por familia de sesiones al rotar y al revocar.
  - Agente que responda los WhatsApp de los socios (pedido por el usuario el 2026-12-28, sin aprobar): primero probar el que ofrece Meta en la aplicación WhatsApp Business. Uno propio sabría el vencimiento y mandaría el enlace de pago, pero exige el trámite con Meta, cambia la decisión de usar un número solo para avisos y obliga a leer conversaciones, que hoy COREXA no guarda (cambian los textos legales).
  - Los E2E fallan si el CI cruza la medianoche de Chile, porque los datos se cargan un día y se revisan al siguiente (`sprint-3.spec.ts`, "4 socios morosos", y `cartel.spec.ts`, "Hoy"). Encontrado el 2026-12-28. Mientras tanto, se repite la corrida.
  - Una ficha abierta desde antes puede pisar un permiso dado mientras tanto: si alguien guarda "Editar socio" con la pantalla vieja después de aprobar "Actualiza tus datos", el permiso de correo se quita y queda anotado como baja del socio. Que la API responda 409 si la ficha cambió desde que se abrió. Encontrado el 2026-12-29.
  - Antes de encender WhatsApp: si una ficha que ya aceptaba WhatsApp cambia a un número que respondió BAJA en otra ficha, su permiso sigue vigente (regla actual al cambiar de número) y ese número volvería a recibir avisos. Decidir si la BAJA del número debe pesar más. Encontrado en la revisión del 2026-12-30.
  - Datos por aprobar compara cada envío con todos los socios. Medido el 2026-12-30 solo con la comparación de nombres y 1.000 socios: 47 ms con 50 envíos y 442 ms con 500, el tope. Arreglo: normalizar los nombres de los socios una sola vez.
- **Próximos pasos:** el usuario revisa y aprueba el Sprint 3, y configura Resend en Render. No iniciar el Sprint 4 sin su aprobación.
