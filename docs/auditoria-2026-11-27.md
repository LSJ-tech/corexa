# Auditoría de COREXA GYM (Fase 1)

Fecha: 2026-11-27. Hecha con Claude Opus según `docs/actualizacion.md` §27, sin modificar código.
Base revisada: commit `b97b764` (Sprints 1A, 1B, 2 y 3 terminados y desplegados en la demo).

## 1. Resumen ejecutivo

COREXA GYM no es un prototipo: tiene cerca de 12.800 líneas de producto y 8.700 de pruebas (226 + 178
unitarias, 333 de integración contra PostgreSQL real y 9 de punta a punta), CI en verde y SonarCloud
con 0 avisos. Sus fortalezas son el aislamiento entre gimnasios en la base de datos (RLS), la sesión y
la auditoría, y la cobranza: pagos, anulación, importación desde Excel y recordatorios sin
duplicados.

Para ser comercial le faltan los indicadores de dinero y los gráficos, los reportes y exportaciones, la
asistencia, una identidad visual cerrada y la operación real (respaldos, base permanente y la tarea
diaria activa).

El documento de transformación (`docs/actualizacion.md`) contradecía reglas del CLAUDE.md (§19 fuera
del MVP, §9 política de deuda, roles). El usuario decidió el 2026-11-27 que ese documento pasa a ser la
regla del proyecto.

## 2. Tecnologías y arquitectura

| Capa | Tecnología |
|---|---|
| Monorepo | pnpm 12 + Turborepo, TypeScript 6 estricto, Node 24 |
| API | Fastify 5 + Zod 4, Prisma 7, PostgreSQL 18 |
| Datos | RLS por gimnasio; la aplicación no tiene DELETE; funciones `SECURITY DEFINER` acotadas |
| Sesión | Access token en memoria; refresh `HttpOnly` con rotación y detección de reúso; Argon2id |
| Panel | Next.js 16 + React 19 + Tailwind 4, sin librería de componentes ni de gráficos |
| Mensajería | Resend (correo real) y WhatsApp Cloud API (apagado), detrás de `CanalMensajeria` |
| Despliegue | Render gratis (`render.yaml`), dominios en Cloudflare |
| Calidad | Vitest, Playwright, GitHub Actions, SonarCloud |

## 3. Estructura

- `apps/api`: 13 módulos (auth, gimnasios, usuarios, planes, socios, pagos, importaciones, morosos,
  configuración, recordatorios, mensajería, auditoría, salud), 13 migraciones y 12 tablas.
- `apps/admin`: 14 pantallas.
- `packages/shared`: reglas y validaciones compartidas.
- `apps/socios`: esqueleto de la app móvil, sin funciones.

## 4. Módulos y nivel de funcionamiento

| Módulo | Estado |
|---|---|
| Login, recuperación de contraseña y cambio obligatorio | Completo, probado y desplegado |
| Gimnasios (superadmin): crear, activar/desactivar, eliminar vacío, correo de bienvenida | Completo; no se pueden editar sus datos |
| Usuarios staff | Completo; solo 3 roles fijos |
| Planes | Precio y duración; sin beneficios ni restricciones |
| Socios: alta, edición, búsqueda, filtros, inactivos, bienvenida | Completo; faltan dirección, foto y observaciones |
| Pagos: registro, anulación, aviso de pago repetido | Completo; sin descuentos explícitos ni reembolsos |
| Importación desde Excel | Completa y endurecida; sin probar con el Excel real de Cosmos |
| Morosos y configuración de días | Completo |
| Recordatorios automáticos | Probados; la tarea diaria no está activa (Render de pago) |
| Dashboard | Solo cantidades por estado; sin dinero ni gráficos |
| Reportes, exportaciones, asistencia, caja, retención, sucursales, suscripciones | No existen |

## 5. Funcionalidades que deben conservarse

RLS y la ausencia de DELETE en la aplicación, la sesión, la auditoría inmutable, el estado de cobranza
calculado (nunca guardado a mano), el pago que se anula pero no se borra, la mensajería sin duplicados
y con consentimiento, la importación endurecida, las pruebas y el CI. Todo lo nuevo se monta sobre
estas piezas.

## 6. Hallazgos

Clasificación: CRÍTICO, ALTO, MEDIO, BAJO, FUTURO.

| # | Prioridad | Hallazgo | Ubicación | Impacto | Solución | Quién |
|---|---|---|---|---|---|---|
| 1 | CRÍTICO | Base gratis sin respaldos; expira el 2026-12-27 | Render `corexa-demo-db` | Pérdida total de datos | Plan de pago con respaldos antes de datos reales; guía de restauración probada | Usuario decide; Sonnet documenta |
| 2 | ALTO | El panel no envía cabeceras de seguridad | `apps/admin/next.config.ts` | Clickjacking; sin barrera ante código inyectado | `frame-ancestors`, `X-Frame-Options`, `Referrer-Policy`, `nosniff`, `Permissions-Policy` | Sonnet |
| 3 | ALTO | Sin verificar la IP que ve la API detrás de Render y Cloudflare | `TRUST_PROXY` | El límite de login podría ser compartido por todos | Medir en la demo y ajustar | Sonnet |
| 4 | ALTO | `apps/socios` (Expo) corre en `pnpm dev` | `package.json` raíz | ~45 % de CPU y reescribe su `tsconfig.json` | Excluirlo de `pnpm dev` | Sonnet |
| 5 | ALTO | Sin logotipo ni íconos de la PWA | `brand/` | Imagen poco profesional | Fase 2 | Opus diseña, Sonnet implementa |
| 6 | ALTO | Listas en tarjetas apiladas, sin tablas en escritorio | Pantallas de listas | Menos información y aspecto menos profesional | Componente de tabla responsive | Sonnet tras Fase 2 |
| 7 | MEDIO | Pagos sin idempotencia técnica | `modules/pagos` | Dos envíos confirmados crean dos pagos | Clave por envío | Sonnet |
| 8 | MEDIO | No se editan los datos de un gimnasio ni de su administrador | `modules/gimnasios` | Errores de alta sin corrección | Edición auditada | Sonnet |
| 9 | MEDIO | Sesiones, auditoría, recordatorios y ejecuciones crecen sin límite | Base de datos | Crecimiento de la base | Limpieza en la tarea diaria | Sonnet |
| 10 | MEDIO | Búsqueda con `LIKE '%texto%'` | `socios/consultas.ts` | Lento con miles de socios | `pg_trgm` cuando haga falta | Sonnet |
| 11 | MEDIO | Límites de intentos en memoria | `plugins/seguridad.ts` | No sirven con varias instancias | Almacén compartido al escalar | FUTURO |
| 12 | MEDIO | Familias de sesión sin duración máxima | `modules/auth` | Sesiones eternas si se usan seguido | Tope absoluto | Sonnet |
| 13 | MEDIO | Plan gratis de Render (512 MB, 0,1 CPU, se duerme) | `render.yaml` | No apto para un cliente que paga | Plan de pago | Usuario decide |
| 14 | MEDIO | Paleta: el cian #21C7E8 propuesto no sirve para texto sobre blanco | `docs/marca.md` | Contraste insuficiente | Definir en Fase 2 | Opus |
| 15 | BAJO | Morosos busca el último aviso de todos antes de paginar | `morosos/consultas.ts` | Rendimiento con muchos morosos | Paginar primero | Sonnet |
| 16 | BAJO | Clases de botones repetidas | Panel | Inconsistencia | Componentes de la Fase 2 | Sonnet |

## 7. Base de datos y escalabilidad

El modelo es sólido: ids `uuidv7`, llaves foráneas compuestas por gimnasio, restricciones de
integridad, índices en las consultas principales y migraciones escritas a mano sin diferencias con el
esquema. Falta lo que pide el documento: asistencias, sucursales, caja, organizaciones y
suscripciones, y más campos del socio. La membresía ya admite el estado `congelada`.

El gimnasio es hoy la unidad de aislamiento. **Agregar sucursales es un cambio de arquitectura** que
debe decidirse antes de construir asistencia, caja y reportes, porque todos dependen de él.

## 8. Riesgos de los cambios propuestos

1. **Sucursales después:** obligarían a rehacer asistencia, caja y reportes.
2. **"Deuda acumulada" y "pagos pendientes":** sin un registro de cuotas serían números inventados. La
   política de deuda del CLAUDE.md §9 sigue vigente hasta diseñar ese registro.
3. **Roles nuevos** (propietario, recepcionista, entrenador): migrar permisos y revisar rutas y pruebas.
4. **Rediseño visual:** puede romper las pruebas de punta a punta; hacerlo con componentes compartidos.
5. **Retención antes de la asistencia:** serían predicciones sin datos.

## 9. Oportunidades de diferenciación

- Retención basada en asistencia y pagos, con reglas transparentes.
- Cobranza automática con consentimiento (Ley 21.719): ya existe, falta activarla.
- Importación desde Excel con vista previa para el onboarding.
- Resumen del día para el dueño, sin IA al comienzo.

## 10. Roadmap

| Etapa | Qué | Quién |
|---|---|---|
| 0 · Decisiones | El documento manda (decidido); sucursales y política de deuda tras la reunión con Cosmos | Usuario, con Opus |
| 1 · Crítico operativo | Base con respaldos, IP real, cabeceras del panel, `apps/socios` fuera de `pnpm dev` | Sonnet; Opus revisa respaldos |
| 2 · Sistema visual | Paleta, tipografía, logotipo, tablas, iconos, navegación agrupada | Opus diseña, Sonnet implementa |
| 3 · Dashboard ejecutivo y reportes | Ingresos reales, comparación, gráficos, alertas, acciones rápidas, Excel | Opus define fórmulas, Sonnet implementa |
| 4 · Ficha 360 | Campos nuevos, historial unificado, editar gimnasio | Sonnet |
| 5 · Asistencia | Registro manual, validación de membresía, historial, estadísticas | Opus diseña, Sonnet implementa |
| 6 · Membresías avanzadas y caja | Congelar, cambiar plan, descuentos, caja | Opus diseña, Sonnet implementa |
| 7 · Retención y BI | Riesgo bajo, medio y alto con reglas visibles | Opus diseña, Sonnet implementa |
| 8 · SaaS comercial | Roles, sucursales, suscripciones, onboarding | Opus diseña |
| 9 · Lanzamiento | Seguridad, rendimiento, respaldo probado, Cron activo | Opus revisa, Sonnet corrige |
