# Detalles del borrado automático: plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** corregir los doce detalles de `docs/superpowers/specs/2026-12-28-detalles-borrado-design.md` en un solo PR.

**Architecture:** una migración nueva con `CREATE OR REPLACE` de las funciones del borrado y dos funciones nuevas; un reintento acotado en la capa de base de datos; el arranque de los borrados sale a un módulo que se puede probar.

**Tech Stack:** el del repositorio (Fastify, Prisma 7, PostgreSQL 18, Next.js, Zod, Vitest, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-28-detalles-borrado-design.md`

## Global Constraints

- Repositorio público: solo datos ficticios (`example.com`, `ejemplo.cl`), ningún secreto ni `.env`.
- Interfaz, comentarios y mensajes en español de Chile, simples. Comentarios solo donde el código no se explica.
- Las migraciones `20261230000000` y `20261230000100` ya están publicadas: **no se editan**.
- Toda función nueva: `SECURITY DEFINER`, `SET search_path = pg_catalog, public`, `REVOKE ALL ... FROM PUBLIC`, y `GRANT EXECUTE` a `corexa_aplicacion` solo si la aplicación la llama.
- Los registros y las fallas nunca llevan nombres, correos ni ids de personas: solo cantidades y códigos de error.
- No se toca `VERSION_TERMINOS` ni el texto de los términos.
- TypeScript estricto, sin `any`; SonarCloud en 0 (props `Readonly`, sin ternarios anidados, funciones cortas).
- Nadie resetea bases ni corre integración o E2E sin la autorización que entregue la sesión principal. Los agentes no hacen commits.

## Review Focus

- Un panel anterior que siga mandando `admin` al editar un gimnasio con administrador: sigue funcionando igual.
- Cambiar el correo del administrador a uno ya usado: 409, y la bitácora no pierde nada (todo se deshace).
- Una cuenta que falla al borrarse entre otras dos: las otras se borran, y la pasada siguiente la reintenta.
- Una inscripción pendiente de 89 días no se toca; una activa o pausada, tampoco, tenga la edad que tenga.
- Un bloqueo mutuo repetido: tras los reintentos se lanza el error original, no se queda esperando.

---

### Task 1: Pantallas, textos legales y gimnasio sin administrador

**Files:**
- Modify: `packages/shared/src/esquemas/gestion.ts`, `packages/shared/src/legal.ts`
- Modify: `apps/api/src/modules/gimnasios/rutas.ts` (solo `editarGimnasio` y su ruta)
- Create: `apps/admin/src/components/ui/confirmar-escribiendo.tsx`
- Modify: `apps/admin/src/components/gimnasios/{eliminar-datos-usuario,usuarios-gimnasio,editar-gimnasio}.tsx`
- Modify: `apps/admin/src/legal/aviso-privacidad.ts`, `apps/sitio/legal/textos.ts`
- Test: `apps/api/tests/integracion/gestion/eliminar-datos-usuario.test.ts` (describe "un gimnasio sin administrador"), `apps/sitio/pruebas/legales.test.js`, `apps/admin/e2e/gimnasios.spec.ts`

**Interfaces:**
- Produces: `esquemaEditarGimnasio.admin` opcional ("Sin él, no cambia"); `esquemaGimnasioEditado.admin` nullable; `VERSION_AVISO_PRIVACIDAD`; `ConfirmarEscribiendo` en `@/components/ui/confirmar-escribiendo`.

- [ ] `esquemaEditarGimnasio.admin` opcional. API: sin `admin` se editan solo los datos del gimnasio y el administrador no cambia, exista o no (la respuesta trae el actual o `null`, `passwordTemporal: null`, `correo: null`). Con `admin` y sin administrador sigue el 409 de hoy y no cambia nada.
- [ ] Prueba de integración: gimnasio cerrado y sin administrador; `PATCH` sin `admin` responde 200, cambia nombre y teléfono, devuelve `admin: null` y audita sin datos de administrador. Conservar los casos actuales con `admin`.
- [ ] Panel, editar gimnasio: sin administrador no se muestran sus campos ni se envía `admin`; en su lugar: "Este gimnasio no tiene administrador. Puedes corregir sus datos igual; para crear uno, ve a Usuarios." Al cambiar el correo, el aviso actual agrega: "Si ahora es otra persona, mejor créale su propio usuario en Usuarios: así lo que registró la anterior no queda a su nombre."
- [ ] `ConfirmarEscribiendo` se mueve sin cambios de comportamiento a `components/ui/confirmar-escribiendo.tsx`; se actualizan los dos usos.
- [ ] Usuarios del gimnasio: en pantallas angostas cada fila va en columna (datos arriba, botones abajo a la izquierda) y desde `sm` como hoy; ningún texto de botón se parte (`whitespace-nowrap`). Sin desborde horizontal a 320 px con los tres botones.
- [ ] `VERSION_AVISO_PRIVACIDAD = '2026-12-28'` en `packages/shared/src/legal.ts`, con su comentario; la usa `avisoDePrivacidad`. En su párrafo del cobro automático, la última frase pasa a: "Puedes cancelar el cobro automático cuando quieras desde tu enlace de pago. Ese correo se borra 90 días después de que se cancele, o antes si pides eliminar tus datos."
- [ ] `apps/sitio/legal/textos.ts`: en "Cuánto tiempo se guardan", después de los socios: "El correo que un socio escribe para el cobro automático: hasta 90 días después de que se cancele." `VERSION_PAGINAS = '2026-12-28'`.
- [ ] Verificar: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`.

### Task 2: Migración y bitácora sin correos

**Files:**
- Create: `apps/api/prisma/migrations/20261231000000_detalles_borrado/migration.sql`
- Modify: `apps/api/src/modules/gimnasios/rutas.ts`, `apps/api/src/lib/db/sin-contexto.ts`, `apps/api/src/modules/purgas/purgar.ts`
- Test: `apps/api/tests/integracion/seguridad/{purga-cuentas,purgas}.test.ts`, `apps/api/tests/integracion/gestion/eliminar-datos-usuario.test.ts`, `apps/api/tests/unit/purgas.test.ts`

**Interfaces:**
- Produces (SQL): `olvidar_administrador_anterior(p_usuario uuid) RETURNS void`; `purgar_cuentas_vencidas(OUT eliminadas integer, OUT fallidas integer, OUT codigo text)`.
- Produces (TS): `purgarCuentasVencidas(prisma): Promise<{ eliminadas: number; fallidas: number; codigo: string | null }>`, que reemplaza a `purgarCuentasCanceladas`.

- [ ] `purgar_correos_cobro()`: además, `estado = 'pendiente' AND creado_en <= now() - (interval '90 days' - interval '1 hour')`. Prueba: pendiente un día antes no, un día después sí; activa y pausada de 200 días, no.
- [ ] `_quitar_correo_de_auditoria(p_usuario)`: a los registros `gimnasio.crear`/`gimnasio.editar` del gimnasio con `adminId = p_usuario` les quita `adminNombre`; a los que **no** tienen `adminId`, lo de hoy, solo si `creado_en >= usuarios.creado_en - interval '1 minute'` (también en la parte recursiva). Pruebas: el correo de una cuenta creada después no limpia registros anteriores a ella; un registro con el `adminId` de otra cuenta no se toca.
- [ ] `olvidar_administrador_anterior`: exige `app_es_superadmin()` (`insufficient_privilege`) y que la cuenta sea del gimnasio del contexto (`no_data_found`); llama a `_quitar_correo_de_auditoria` y quita `nombre` de los registros `entidad = 'usuario'` de esa cuenta. Permiso para la aplicación.
- [ ] Bitácora desde la API: `gimnasio.crear` guarda `adminId` en vez de `admin`; `gimnasio.editar` guarda `adminId`, `adminNombre` (antes y después, solo si no cambió el correo) y `cambioElCorreo` solo cuando es `true`. Nunca un correo. Si cambia el correo se llama a `olvidar_administrador_anterior` **antes** de actualizar la cuenta.
- [ ] Prueba: tras reemplazar al administrador por la API, `buscarTexto` no encuentra ni el nombre ni el correo anteriores en ninguna tabla, y la bitácora conserva las filas con quién y cuándo. Con el correo ocupado: 409 y la bitácora igual que antes.
- [ ] `_eliminar_datos_cuenta` y `eliminar_usuario_sin_actividad`: borran `avisos_corexa` de la cuenta dentro del bloque que se deshace si no se puede borrar entera. Prueba: un administrador que solo recibió un aviso se borra entero; uno con aviso y un pago queda con su nombre y conserva el aviso.
- [ ] `purgar_cuentas_vencidas()`: el recorrido de hoy con un bloque por cuenta; `WHEN deadlock_detected THEN RAISE`, `WHEN OTHERS` suma a `fallidas` y guarda el primer `SQLSTATE` en `codigo`. `purgar_cuentas_canceladas()` queda como envoltura que devuelve `eliminadas`, para la versión anterior de la API. Prueba: con un disparador temporal que falla para una de tres cuentas, se borran dos, `fallidas = 1` con su código, y sin el disparador la pasada siguiente borra la tercera.
- [ ] `purgar.ts`: una purga puede borrar algo y además tener fallas; con `fallidas > 0` devuelve `{ purga: 'cuentas', error: '<n> sin borrar <codigo>' }` y registra igual las eliminadas.

### Task 3: Reintento, arranque y consultas de a una

**Files:**
- Create: `apps/api/src/lib/db/reintento.ts`, `apps/api/src/lib/tareas-horarias.ts`
- Modify: `apps/api/src/lib/db/{errores-bd,index}.ts`, `apps/api/src/server.ts`, `apps/api/src/jobs/recordatorios.ts`, `apps/api/src/modules/purgas/purgar.ts`, `apps/api/src/modules/gimnasios/{rutas,rutas-usuarios}.ts`
- Modify (consultas de a una): `planes/rutas.ts:34`, `terminos/estado.ts:13`, `datos-socio/revision.ts:38,68`, `socios/detalle.ts:86`, `solicitudes/detalle.ts:197`, `solicitudes/servicio.ts:63`, `cobro-automatico/avisos.ts:287`, `cobro-automatico/sincronizar.ts:134`
- Test: `apps/api/tests/unit/{reintento,tareas-horarias,purgas}.test.ts`, `apps/api/tests/integracion/seguridad/concurrencia.test.ts`, `apps/api/tests/integracion/gestion/eliminar-datos-usuario.test.ts`

**Interfaces:**
- Produces: `esBloqueoMutuo(error: unknown): boolean`; `reintentarBloqueo<T>(operacion: () => Promise<T>): Promise<T>` (2 reintentos con espera corta al azar; el último error se lanza tal cual); `crearTareasHorarias({ purgar, revisarAlertas, registro }): { iniciar(): void; correr(): Promise<void>; detener(): void }`; `purgarEnTarea(prisma, registrar): Promise<boolean>` en `purgar.ts` (anota `purga_fallida` por cada falla; `true` si no hubo).

- [ ] `reintentarBloqueo` envuelve cada purga y las rutas "Eliminar sus datos", eliminar gimnasio y cambiar su estado (la transacción entera). Unitaria: reintenta solo ante bloqueo mutuo y se rinde a la tercera. Integración: un bloqueo mutuo **real** entre dos transacciones lo reconoce `esBloqueoMutuo`, venga de un modelo o de `$queryRaw`.
- [ ] `server.ts` usa `crearTareasHorarias` y `recordatorios.ts` usa `purgarEnTarea`, sin cambiar lo que hacen. Unitarias con reloj falso: corre al partir y cada hora, anota cada falla como error, una falla no impide las alertas, `detener` la detiene.
- [ ] Integración de los dos casos de `ed973bb`, con `hastaQueEspere`: "Eliminar" espera a quien está eliminando los datos de la misma cuenta y responde según lo que quedó; cerrar el acceso mientras se reactiva la suscripción no le pone fecha de cancelación.
- [ ] Confirmar el aviso de `pg` con `--trace-deprecation` antes y después. Las consultas de una misma transacción se esperan de a una; en `planes/rutas.ts` se usa `enSerie`. Si queda alguno que nace dentro de Prisma, se anota en el informe, no se fuerza.
- [ ] README: tabla de "Borrado automático" (inscripción sin terminar), fallas de cuentas, gimnasio sin administrador (ya se puede editar), cambio de administrador, y "No vuelvas la API a una versión anterior a `5422dbb`: mostraría las cuentas eliminadas como si tuvieran correo".
