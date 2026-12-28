# Borrado automático de datos antiguos: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que COREXA cumpla sola los plazos que promete su política de privacidad, y que el superadmin pueda borrar a pedido los datos de una cuenta del panel.

**Architecture:** funciones de la base con el plazo escrito adentro (`SECURITY DEFINER`, sin parámetros), como `purgar_papelera_socios()`. La tarea diaria y el servidor las llaman una tras otra; si una falla, las demás siguen y el registro dice cuál. Una función interna borra una cuenta y la usan tanto la purga como el botón.

**Tech Stack:** el del repositorio. Sin dependencias ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-27-borrado-automatico-design.md` (aprobada el 2026-12-27, con sus cinco decisiones).

**Ramas:** `borrado-automatico` (etapa 1, tareas 1 a 3) y `borrar-cuenta` (etapa 2, tareas 4 y 5), que parte de `main` con la etapa 1 ya publicada. Un PR por etapa.

## Precisiones respecto del diseño (aprobadas el 2026-12-27)

1. **El botón también aparece si el gimnasio está cerrado.** El diseño lo mostraba solo en cuentas desactivadas, pero en un gimnasio cancelado ya nadie puede entrar a desactivarlas, y la solicitud quedaría sin salida.
2. **El correo del administrador queda anotado en un lugar más:** al editar los datos del gimnasio (`gimnasio.editar`). También se quita.
3. **El botón "Eliminar" que ya existe** (staff o entrenador sin actividad) hoy deja el correo en la bitácora, y falla si la persona activó los avisos en su celular. Se corrigen las dos cosas. En una cuenta desactivada lo reemplaza "Eliminar sus datos".
4. **El último ingreso de la cuenta también se borra,** porque el diseño dice que queda solo el nombre.
5. **Las purgas corren una tras otra,** no a la vez: tres tocan la bitácora y podrían trabarse entre ellas.

## Global Constraints

- Plazos: sesiones e IP de la bitácora **6 meses**; bitácora **2 años**; cuentas **2 años** desde `suscripciones.cancelada_en`; correo del cobro automático **90 días** desde `suscripciones_cobro.cancelada_en`. Todos vencen **una hora antes**, como las purgas actuales, porque el servidor pasa cada hora.
- Nunca se borran de la bitácora `cobro_automatico.activar` ni `cobro_automatico.monto`.
- Funciones: `SECURITY DEFINER`, `SET search_path = pg_catalog, public`, tablas con `public.`, `REVOKE ALL ... FROM PUBLIC`. `GRANT EXECUTE ... TO corexa_aplicacion` en todas menos las internas (nombre con `_` inicial).
- La aplicación no recibe ningún permiso nuevo de `DELETE` ni de `UPDATE`.
- Correo de una cuenta borrada: `<id>@eliminado.invalid`. Clave: `!`, que no es un hash válido. La API nunca devuelve ese correo: devuelve texto vacío y `datosEliminados: true`.
- Los registros del servidor llevan cantidades, nunca ids, nombres ni correos. La auditoría de una cuenta borrada lleva `datos: {}`.
- Nunca se toca a un superadmin ni a un usuario de soporte (`soporte_de` no nulo).
- No se cambian los textos legales ni `VERSION_TERMINOS`. Repositorio público: solo datos ficticios. Las pruebas envejecen filas con el rol de migraciones; no dependen de la hora real.
- Commits en español, uno por tarea, con la línea `Co-Authored-By` vigente.

## Review Focus

1. **El dueño canceló hace dos años y volvió ayer:** su cuenta y las de su equipo siguen intactas (Task 2).
2. **Borran al único administrador y después editan el gimnasio:** no se le pone un correo nuevo a la cuenta borrada; la API pide crear otro administrador (Task 4).
3. **La misma persona vuelve a trabajar en un gimnasio:** su correo queda libre para una cuenta nueva (Task 4).
4. **El administrador del gimnasio intenta reactivar una cuenta borrada:** no puede, y la pantalla no le ofrece el botón (Tasks 4 y 5).
5. **El correo se escribió en la bitácora en varios momentos** (alta, dos cambios de correo, cambio de rol, reenvío del acceso): no queda en ninguno (Task 2).

## Preparación

- Instalar dependencias en la carpeta de trabajo (`pnpm install --frozen-lockfile`).
- Las pruebas de integración necesitan `corexa_test`. **Borrarla y recrearla requiere la autorización del usuario;** sin ella, corren solo en el CI.

---

## Etapa 1: las purgas

### Task 1: Sesiones, IP, bitácora y correo del cobro

**Files:** Create `apps/api/prisma/migrations/20261230000000_borrado_automatico/migration.sql`, `apps/api/tests/integracion/seguridad/purgas.test.ts`. Modify `apps/api/prisma/schema.prisma`, `apps/api/src/lib/db/sin-contexto.ts`.

**Produces:**
- Índices `sesiones_creado_en_idx` y `auditoria_creado_en_idx` (con su `@@index([creadoEn])` en el esquema) y el parcial `auditoria_con_ip_idx` en `auditoria (creado_en) WHERE datos ? 'ip'`, solo en SQL.
- `purgar_sesiones_antiguas() RETURNS TABLE (sesiones integer, ips integer)`: borra en **una sola instrucción** las sesiones vencidas, salvo las vigentes (`revocada_en IS NULL AND expira_en > now()`), y quita la clave `ip` de `auditoria.datos`.
- `purgar_auditoria_antigua() RETURNS integer`.
- `purgar_correos_cobro() RETURNS integer`: `correo_pagador = ''` donde `estado = 'cancelada'` y no estaba vacío. No toca ninguna otra columna.
- En `sin-contexto.ts`: `purgarSesionesAntiguas(prisma): Promise<{ sesiones: number; ips: number }>`, `purgarAuditoriaAntigua(prisma): Promise<number>`, `purgarCorreosCobro(prisma): Promise<number>`.

- [ ] **Step 1: pruebas que fallan** en `purgas.test.ts`, ejecutando siempre con `conectarComoApp()`:
  - sesión de 6 meses menos un día queda; de 6 meses más un día se borra;
  - sesión de 7 meses sin revocar y con `expira_en` futuro queda;
  - cadena A → B → C con las tres vencidas: se borran sin error; con C vigente, quedan solo C y su ingreso: después de la purga, renovar con el token de C responde 200;
  - `auth.login_fallido_repetido`, `auth.reuso_refresh` y `usuario.restablecer_password` de más de 6 meses pierden `ip` y conservan el resto de `datos`; las de menos la conservan;
  - bitácora de 2 años menos un día queda; de 2 años más un día se borra, en dos gimnasios y con `gimnasio_id` nulo;
  - `cobro_automatico.activar` y `cobro_automatico.monto` de 3 años quedan, y `activadasAlgunaVez` devuelve lo mismo antes y después;
  - correo del cobro: cancelada hace 89 días queda; hace 91 se vacía; una activa y una pausada antiguas quedan; `monto`, `motivo_cancelacion` y `actualizado_en` no cambian;
  - la segunda pasada devuelve 0 en todo;
  - `DELETE` directo de la aplicación en `sesiones`, `auditoria` y `usuarios` → `SIN_PERMISO`; `PUBLIC` no ejecuta ninguna función nueva (como en `datos-socio-aislamiento.test.ts`).
- [ ] **Step 2:** `pnpm --filter @corexa/api test:integracion purgas` → FAIL, la función no existe.
- [ ] **Step 3:** migración, esquema y funciones de `sin-contexto.ts`.
- [ ] **Step 4:** la misma prueba, `invariantes`, `auth*` y `pnpm db:drift` → PASS, sin diferencias.
- [ ] **Step 5:** commit `feat(datos): purgar sesiones, bitácora y correos de cobro antiguos`.

### Task 2: Cuentas de gimnasios que dejaron COREXA

**Files:** Modify la migración de la Task 1 (aún sin publicar), `apps/api/src/lib/db/sin-contexto.ts`, `packages/shared/src/auditoria.ts`. Create `apps/api/tests/integracion/seguridad/purga-cuentas.test.ts`, `apps/api/tests/apoyo/buscar-texto.ts`.

**Produces:**
- `ACCIONES_AUDITORIA.USUARIO_DATOS_ELIMINADOS = 'usuario.datos_eliminados'`.
- `_quitar_correo_de_auditoria(p_usuario uuid) RETURNS void`, interna: quita `email` de las filas con `entidad = 'usuario'` y `entidad_id = p_usuario`; y, si la cuenta es administradora o alguna vez lo fue (`usuario.cambiar_rol` con `rol.antes = 'admin'`), quita `admin` y `adminEmail` de las filas `gimnasio.crear` y `gimnasio.editar` de su gimnasio.
- `_eliminar_datos_cuenta(p_usuario uuid) RETURNS text`, interna: `'borrada'` o `'solo_nombre'`. Bloquea la fila; falla (`RAISE`) con un superadmin o soporte; limpia la bitácora; borra `sesiones`, `tokens_recuperacion` y `suscripciones_push`; intenta borrar al usuario en un bloque propio y, ante `restrict_violation` o `foreign_key_violation`, deja el nombre y el rol y pone el correo y la clave de las Global Constraints, `activo = false`, `ultimo_login` y `bloqueado_hasta` nulos e `intentos_fallidos = 0`.
- `purgar_cuentas_canceladas() RETURNS integer`: cuentas de gimnasios con `cancelada_en` vencido, sin contar soporte ni las ya borradas. Bloquea la suscripción (`FOR SHARE`) antes de decidir. Por cada cuenta inserta la auditoría nueva con `usuario_id` nulo y `datos` `{}`. En TypeScript, `purgarCuentasCanceladas(prisma): Promise<number>`.
- `buscarTexto(prisma, texto): Promise<string[]>` en las pruebas: recorre todas las columnas de texto y JSON de `public` y devuelve `tabla.columna` donde aparece.

- [ ] **Step 1: pruebas que fallan:**
  - cancelado hace 2 años menos un día: nada cambia; más un día: se purga;
  - cancelado hace 3 años y reactivado (`cancelada_en` nulo), suspendido hace 3 años y gimnasio sin suscripción: nada cambia;
  - cuenta con un pago: queda con su nombre, y el pago sigue mostrando quién lo recibió; `activo` es falso aunque estaba activa;
  - cuenta sin nada: la fila no existe;
  - una cuenta con sesiones, un enlace de recuperación y un aparato con avisos no deja ninguno de los tres;
  - con el correo escrito en alta, dos ediciones, cambio de rol, reenvío del acceso y en `gimnasio.crear` y `gimnasio.editar`: `buscarTexto` no encuentra ninguno de sus correos, y los registros conservan sus otros datos;
  - ingresar con el correo anterior responde igual que una cuenta inexistente, y pedir recuperar la clave no envía nada;
  - el superadmin y el usuario de soporte del mismo gimnasio quedan intactos;
  - la segunda pasada devuelve 0 y no agrega auditoría;
  - la aplicación no puede ejecutar las dos funciones internas.
- [ ] **Step 2:** FAIL. **Step 3:** funciones y constante. **Step 4:** esa prueba, `purgas`, `eliminar-usuario` y `db:drift` → PASS.
- [ ] **Step 5:** commit `feat(datos): purgar las cuentas de gimnasios cancelados hace dos años`.

### Task 3: Que corran solas y digan cuál falló

**Files:** Create `apps/api/src/modules/purgas/purgar.ts`. Delete `apps/api/src/modules/socios/purga.ts`. Modify `apps/api/src/server.ts`, `apps/api/src/jobs/recordatorios.ts`, `tests/integracion/gestion/socios-papelera-purga.test.ts`, `tests/integracion/seguridad/datos-socio-aislamiento.test.ts`, `README.md`, `CLAUDE.md` (solo "Estado del proyecto").

**Produces:**

```ts
export type NombrePurga =
  | 'papelera_socios' | 'envios_datos' | 'sesiones' | 'auditoria' | 'cuentas' | 'correos_cobro';
export interface FallaPurga { purga: NombrePurga; error: string } // error: tipoDeError()
/** Nunca lanza. Corre las seis en ese orden, de a una (`cadaUnoEnSerie`). */
export function purgarYRegistrar(prisma: ClienteBD, registrar: RegistrarPurga): Promise<FallaPurga[]>;
```

- Eventos, solo si hubo algo: `papelera_purgada` y `envios_datos_purgados` (sin cambios), `sesiones_purgadas` (`cantidad`, `ips`), `auditoria_purgada`, `cuentas_purgadas`, `correos_cobro_purgados` (`cantidad`).
- La tarea registra `{ evento: 'purga_fallida', purga, error }` por cada falla y termina con código 1 (reemplaza a `papelera_purga_fallida`). El servidor deja un `error` por cada una.

- [ ] **Step 1: pruebas que fallan:** ajustar las existentes al nuevo retorno (antes un número o una excepción); con `sinFuncion` de `datos-socio-aislamiento.test.ts`, para cada una de las seis: las otras cinco corren y el retorno es `[{ purga, error }]` con su nombre; dos fallas a la vez devuelven las dos; el mensaje del error no aparece en lo registrado.
- [ ] **Step 2:** FAIL. **Step 3:** código y los dos lugares que la llaman. **Step 4:** esas pruebas → PASS.
- [ ] **Step 5: documentación:** README, sección "Borrado automático" (tabla de plazos, las dos excepciones, qué dice el registro, y que tras restaurar un respaldo se vuelve a purgar solo). En CLAUDE.md, la entrada de la etapa y retirar de "Propuestas" lo resuelto (plazo de sesiones y auditoría; nombre de la purga que falla).
- [ ] **Step 6:** formato, lint, tipos, unitarias, integración completa, build y `db:drift` → PASS. Commit `feat(datos): correr todas las purgas y registrar cuál falla`.

**Antes de fusionar:** contar en producción, solo leyendo, lo que borraría cada función. Las cuatro cuentas tienen que dar **0**; si alguna no, o si la consulta no se puede hacer sin abrir la base, detenerse y consultar.

```sql
SELECT
  (SELECT count(*) FROM sesiones WHERE creado_en <= now() - interval '6 months'
     AND NOT (revocada_en IS NULL AND expira_en > now())) AS sesiones,
  (SELECT count(*) FROM auditoria WHERE creado_en <= now() - interval '6 months'
     AND (datos ? 'ip' OR creado_en <= now() - interval '2 years')) AS auditoria,
  (SELECT count(*) FROM suscripciones WHERE cancelada_en <= now() - interval '2 years') AS gimnasios,
  (SELECT count(*) FROM suscripciones_cobro WHERE estado = 'cancelada'
     AND cancelada_en <= now() - interval '90 days') AS correos;
```

**Después de publicar:** ver en los registros una pasada de la tarea y una del servidor sin `purga_fallida`.

---

## Etapa 2: el botón

### Task 4: API para eliminar los datos de una cuenta

**Files:** Create `apps/api/prisma/migrations/20261230000100_eliminar_datos_usuario/migration.sql`, `apps/api/tests/integracion/gestion/eliminar-datos-usuario.test.ts`. Modify `modules/gimnasios/rutas-usuarios.ts`, `modules/gimnasios/rutas.ts`, `modules/plataforma/rutas.ts`, `modules/usuarios/mapeo.ts`, `modules/usuarios/rutas.ts`, `packages/shared/src/esquemas/gestion.ts`, `tests/integracion/gestion/eliminar-usuario.test.ts`.

**Consumes:** `_eliminar_datos_cuenta` y `_quitar_correo_de_auditoria` (Task 2).

**Produces:**
- `eliminar_datos_usuario(p_usuario uuid) RETURNS text`: exige `app_es_superadmin()` (`insufficient_privilege`) y el gimnasio del contexto. Devuelve `no_existe`, `no_permitida` (superadmin o soporte), `activa` (cuenta activa **y** gimnasio activo), `ya_eliminada`, `borrada` o `solo_nombre`.
- `eliminar_usuario_sin_actividad`: la vigente (`20261209000001`) más borrar `suscripciones_push` y llamar a `_quitar_correo_de_auditoria`, dentro del bloque que se deshace.
- `POST /v1/gimnasios/:id/usuarios/:usuarioId/eliminar-datos`, solo superadmin, cuerpo `{ nombre }` (`esquemaEliminarDatosUsuario`), respuesta `{ resultado: 'borrada' | 'solo_nombre' }`. Errores: 404 si no existe; 409 `Escribe el nombre tal como aparece.`, `Desactiva la cuenta antes de eliminar sus datos.`, `Los datos de esta cuenta ya se eliminaron.` o `Esta cuenta no se puede eliminar.` Audita `USUARIO_DATOS_ELIMINADOS` con `datos: {}`.
- `esquemaUsuario.datosEliminados: z.boolean().default(false)`; `aUsuario` lo calcula del correo y entonces devuelve `email: ''`.
- `esCuentaEliminada(fila: { id; email })` y `SIN_CUENTAS_ELIMINADAS` (filtro de Prisma) en `mapeo.ts`. `administradorDe()` y la ficha de la plataforma excluyen las cuentas eliminadas. Sin administrador, editar el gimnasio responde 409 `Este gimnasio no tiene administrador. Crea uno en Usuarios.`
- Editar una cuenta eliminada (`PATCH /v1/usuarios/:id`) y cambiarle el rol responden 409 `Los datos de esta cuenta se eliminaron y no se puede volver a usar.`
- `usuario.eliminar` audita solo `{ nombre }`.
- **El plazo parte de nuevo al cerrar el acceso** (decisión del usuario, 2026-12-28): en `PATCH /v1/gimnasios/:id/estado`, al pasar de abierto a cerrado con la suscripción cancelada, `suscripciones.cancelada_en` pasa a la hora del cierre, y `gimnasio.cambiar_estado` audita `canceladaEn: { antes, despues }`. Abrir, o cerrar uno ya cerrado, no mueve la fecha.
- **Una cuenta borrada entera no deja su nombre:** `_eliminar_datos_cuenta`, cuando devuelve `borrada`, quita `nombre` e `ip` de los registros de la bitácora sobre ella misma; `_quitar_correo_de_auditoria` quita también `adminNombre` donde quita `adminEmail`.

- [ ] **Step 1: pruebas que fallan:** cada resultado y cada error de arriba; cuenta activa en un gimnasio cerrado se puede; el administrador, el staff y el soporte reciben 403; con un usuario de otro gimnasio responde 404 y no cambia nada; la función sin contexto de superadmin falla; `buscarTexto` no encuentra el correo; ese correo sirve para crear otra cuenta; la lista trae `datosEliminados: true` y `email: ''`, y ninguna respuesta contiene `eliminado.invalid`; borrar al único administrador y editar el gimnasio responde 409, y al crear otro se puede; "Eliminar" borra a un entrenador que solo tenía avisos en su celular y no deja su correo, y si responde 409 la bitácora no cambió; un gimnasio cancelado hace 3 años, abierto y cerrado hoy no pierde sus cuentas, y cerrarlo otra vez no mueve la fecha; de una cuenta borrada entera, `buscarTexto` tampoco encuentra el nombre.
- [ ] **Step 2:** FAIL. **Step 3:** migración y código. **Step 4:** esas pruebas, `gimnasios*`, `usuarios*`, `plataforma*`, `purga-cuentas` y `db:drift` → PASS.
- [ ] **Step 5:** commit `feat(usuarios): eliminar a pedido los datos de una cuenta`.

### Task 5: El botón en el panel

**Files:** Modify `apps/admin/src/components/gimnasios/usuarios-gimnasio.tsx`, `apps/admin/src/app/(panel)/gimnasios/[id]/page.tsx` (pasa `gimnasioActivo`), `apps/admin/src/app/(panel)/usuarios/page.tsx`, `apps/admin/e2e/gimnasios.spec.ts`, `README.md`, `CLAUDE.md` (solo "Estado del proyecto").

**Consumes:** la ruta y `datosEliminados` (Task 4).

**Produces:**
- "Eliminar sus datos" en cada cuenta desactivada, o en todas si el gimnasio está cerrado; ahí reemplaza a "Eliminar".
- Ventana `¿Eliminar los datos de esta cuenta?`: "Se borran su correo, su clave y sus accesos. Si registró pagos u otras acciones, su nombre queda en ellas. **No se puede deshacer.**" Campo "Escribe su nombre para confirmar"; botón `Eliminar sus datos` (variante `peligro`), apagado hasta que coincida.
- Al terminar: `Se eliminaron los datos de <nombre>.`
- En las dos listas de usuarios, una cuenta eliminada muestra su nombre y "Datos eliminados", sin correo ni botones.

- [ ] **Step 1: prueba E2E que falla** (escritorio y celular): el superadmin crea un gimnasio y un usuario staff, cierra el acceso del gimnasio, abre la ventana, comprueba que el botón está apagado con otro nombre, confirma, y el usuario desaparece de la lista porque no había hecho nada. Una segunda: con una cuenta que creó un socio, la lista muestra "Datos eliminados" y ningún botón.
- [ ] **Step 2:** FAIL. **Step 3:** pantallas. **Step 4:** E2E de `gimnasios.spec.ts` → PASS; captura en 1280 y 390 px sin desbordes.
- [ ] **Step 5: documentación:** README, "Eliminar los datos de una cuenta del panel": quién lo pide, cómo comprobar que es esa persona, cómo desactivarla antes si el gimnasio sigue activo, el plazo de 30 días, y que tras restaurar un respaldo hay que repetir lo borrado con el botón después de ese punto. Entrada en CLAUDE.md.
- [ ] **Step 6:** formato, lint, tipos, unitarias, integración completa, build → PASS. Commit `feat(panel): botón para eliminar los datos de una cuenta`.
