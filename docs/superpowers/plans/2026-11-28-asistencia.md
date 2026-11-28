# Control y reporte de asistencia — plan de implementación

> Ejecución en la misma sesión, etapa por etapa, con TDD (prueba primero, verla fallar, código,
> verla pasar). Sin subagentes de implementación.

**Meta:** que los socios marquen su ingreso solos con un QR en una tablet, con respaldo manual,
alertas al dueño y reportes.

**Diseño:** `docs/superpowers/specs/2026-11-28-asistencia-design.md`. Manda sobre este plan.

**Restricciones:** las del §5 del diseño y las reglas §6, §7 y §11 del CLAUDE.md. Migración escrita
a mano. Textos en español de Chile; nunca "moroso" en la tablet. Un commit y push por etapa, solo
con lint, typecheck, unitarios e integración en verde.

**Dependencias nuevas (se aprueban con este plan):**

| Paquete | Dónde | Para qué |
|---|---|---|
| `qrcode` (+ `@types/qrcode`) | api y admin | PNG del correo y QR de la ficha y la tarjeta |
| `barcode-detector` | admin | Leer el QR con la cámara también en iPad (usa `zxing-wasm`). El `.wasm` se sirve desde el propio panel, sin CDN |

## Puntos de revisión

1. Código QR de otro gimnasio, o de un socio cuyo código se regeneró: "no reconocido", sin fila.
2. Dos lecturas simultáneas del mismo socio: una sola fila.
3. Ingreso a las 23:59 y a las 00:01 de Chile, y días de cambio de horario: fecha y hora correctas.
4. Tablet revocada, gimnasio desactivado, cookie ausente u Origin ajeno: no registra.
5. La respuesta de la tablet nunca incluye apellido, RUT, montos ni ids del socio.

## Etapa 1 — Reglas compartidas y base de datos

**Archivos:** `packages/shared/src/{asistencia.ts,permisos.ts,auditoria.ts}`,
`packages/shared/src/esquemas/asistencia.ts`,
`apps/api/prisma/migrations/20261129000000_asistencia/migration.sql`, `schema.prisma`,
`apps/api/tests/apoyo/fabricas.ts`,
`apps/api/tests/integracion/seguridad/asistencia-aislamiento.test.ts`.

**Produce:**
- `PREFIJO_QR = 'CXA1:'`; `contenidoQr(codigo: string): string`;
  `codigoDeQr(texto: string): string | null` (22 caracteres base64url).
- `alertaDeIngreso(p: { estadoCobranza: EstadoCobranza | null; activo: boolean }):
  'con_deuda' | 'congelado' | 'sin_plan' | 'inactivo' | null` (`inactivo` prevalece).
- `MINUTOS_ANTIRREBOTE = 10`; `DIAS_SIN_VENIR = 15`.
- Permisos `asistencia.registrar`, `asistencia.ver` (admin, staff) y `asistencia.dispositivos`
  (admin).
- Migración: columnas de `socios`, tablas `dispositivos_asistencia` y `asistencias` con RLS y
  permisos mínimos, función `dispositivo_por_token(text)` y `eliminar_gimnasio_vacio()` que borra
  las tablets.

**Pruebas:** `codigoDeQr` rechaza otro prefijo y otro largo; `alertaDeIngreso` en los 7 casos;
el gimnasio A no ve ni inserta asistencias ni tablets de B; la app no puede UPDATE ni DELETE en
`asistencias`; los socios existentes quedan con código único con el formato; eliminar un gimnasio
sin socios y con una tablet funciona.

## Etapa 2 — Registro manual, hoy e historial

**Archivos:** `apps/api/src/modules/asistencia/{servicio.ts,rutas.ts}`, `app.ts`,
`apps/api/tests/integracion/gestion/asistencia.test.ts`.

**Produce:**
- `registrarIngreso(tx, p: { gimnasioId; socioId; origen: 'tablet' | 'recepcion';
  dispositivoId?; usuarioId?; ahora: Date }): Promise<{ asistencia; repetido: boolean }>` con
  `pg_advisory_xact_lock` por socio y antirrebote.
- `POST /v1/socios/:id/asistencias` `{ confirmarInactivo?: boolean }` (201; 200 si es repetido;
  409 `SOCIO_INACTIVO` sin confirmación). Auditado.
- `GET /v1/asistencia/hoy?alerta=si` y `GET /v1/socios/:id/asistencias` (mes actual, mes anterior
  y últimos 20).

**Pruebas:** alerta según estado; antirrebote (9 y 11 minutos); dos en paralelo; inactivo; permisos;
socio de otro gimnasio 404; borde de medianoche de Chile.

## Etapa 3 — Tablet

**Archivos:** `apps/api/src/modules/asistencia/{dispositivos.ts,rutas-tablet.ts,cookie.ts}`,
`apps/api/src/lib/db/sin-contexto.ts`,
`apps/api/tests/integracion/gestion/asistencia-tablet.test.ts`.

**Produce:**
- `POST /v1/asistencia/dispositivos` `{ nombre }` → crea y fija la cookie `corexa_tablet`;
  `GET` lista; `PATCH /:id/revocar`. Auditados.
- `GET /v1/asistencia/tablet/estado` → `{ gimnasio }`; `POST /v1/asistencia/tablet/ingresos`
  `{ codigo }` → `{ resultado: 'registrado' | 'no_registrado', tono: 'verde' | 'ambar' | 'gris',
  mensaje, repetido }`. Cookie + `verificarOrigen`; 60/min por dispositivo.
- `buscarDispositivoPorHash(prisma, hash)` en `sin-contexto.ts`.

**Pruebas:** los cuatro casos del punto 4; los textos de la tabla §4.3 y el punto 5; código de otro
gimnasio; el access token no sirve en las rutas de la tablet ni la cookie en las demás; la tablet
sigue funcionando si se desactiva al admin que la activó.

## Etapa 4 — Entrega del QR

**Archivos:** `apps/api/src/modules/asistencia/{qr.ts,envio.ts}`, `mensajeria/{canal,resend,fake}.ts`,
`socios/{rutas,bienvenida}.ts`, pruebas en `asistencia-qr.test.ts` y `resend.test.ts`.

**Produce:**
- `CorreoSimple.adjuntos?: { nombre: string; contenidoBase64: string; tipo: string }[]`.
- `GET /v1/socios/:id/codigo` → `{ contenido }`; `POST .../codigo/regenerar`;
  `POST .../codigo/enviar`; `POST /v1/asistencia/enviar-codigos` → `{ encolados }`, en segundo
  plano, de a uno y espaciado a 2 por segundo (la espera se inyecta en las pruebas).
- El correo de bienvenida lleva el QR.

**Pruebas:** regenerar invalida el anterior; sin consentimiento no se envía; el masivo no reenvía a
quien ya lo recibió y marca solo los envíos exitosos; permisos; el código no aparece en logs ni
auditoría.

## Etapa 5 — Reportes, exportación y Dashboard (API)

**Archivos:** `apps/api/src/modules/asistencia/{reportes.ts,libro.ts}`,
`modules/dashboard/consultas.ts`, `packages/shared/src/esquemas/{asistencia,gestion}.ts`,
`asistencia-reportes.test.ts`, `dashboard.test.ts`.

**Produce:**
- `GET /v1/asistencia/reportes?desde&hasta` (máximo 366 días) → `{ porDia, porHora, frecuencia,
  sinVenir, conAlerta }`; `GET /v1/exportaciones/asistencia?desde&hasta`.
- `esquemaResumenDashboard.asistencia: { hoy: number | null; conDeudaHoy: number }` (`null` si el
  gimnasio nunca registró).

**Pruebas:** fórmulas del §4.7 con datos fijos, incluido "sin venir" para un socio nuevo y para el
primer día de uso; borde de hora en Chile; staff sin acceso a reportes; aislamiento.

## Etapa 6 — Panel

**Archivos:** `app/tablet/page.tsx` y `components/tablet/*`; `app/(panel)/asistencia/*` y
`components/asistencia/*`; ficha del socio (código QR, tarjeta, registrar ingreso, historial);
`components/dashboard/*`; `lib/navegacion.ts`; `next.config.ts` (`camera=(self)` solo en
`/tablet`).

**Produce:** las pantallas del §4.4 al §4.7. La tablet usa su propio `fetch` con
`credentials: 'include'` y sin sesión del panel.

**Verificación:** lint, typecheck, build, y capturas de tablet, Asistencia y ficha en escritorio y
celular.

## Etapa 7 — Cierre

E2E `apps/admin/e2e/asistencia.spec.ts` (activar la tablet, enviar un código por la ruta de la
tablet, verlo en Hoy y en el Dashboard; la cámara real se prueba a mano), README (activar y fijar
la tablet), CLAUDE.md "Estado del proyecto", push, CI, SonarCloud y despliegue.

**Prueba manual pendiente para el usuario:** leer un QR impreso y uno en pantalla de celular con la
tablet real.
