# Correo principal y WhatsApp como refuerzo, etapa A: plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** los avisos del plan y el comprobante salen siempre por correo, con un enlace para dejar de recibirlos, y WhatsApp automático manda a lo más dos recordatorios distintos por vencimiento.

**Architecture:** cada tipo de aviso tiene un canal fijo y desaparece el respaldo entre canales. La regla de fechas vive en `packages/shared` y se aplica dos veces, al crear el aviso y justo antes de enviarlo. La baja usa un código por socio, una función `SECURITY DEFINER` para encontrarlo y una página pública, igual que Mi carnet.

**Tech Stack:** el del repositorio (Fastify, Prisma 7, PostgreSQL 18 con RLS, Next.js, Zod, Vitest, Playwright, Resend).

**Spec:** `docs/superpowers/specs/2026-12-28-correo-principal-whatsapp-refuerzo-design.md` (solo la etapa A).

## Global Constraints

- **La etapa B no se programa:** nada sale a quien no dio su permiso, no existe `correo_a_todos` y no se tocan los términos ni `VERSION_TERMINOS`.
- WhatsApp sigue apagado: no cambian `WHATSAPP_MODO`, `render.yaml` ni los planes comerciales. No se llama a Meta ni a Resend, tampoco en pruebas.
- Repositorio público: solo datos ficticios (`example.com`), ningún secreto ni `.env`.
- Interfaz, comentarios y mensajes en español de Chile, simples. Comentarios solo donde el código no se explica.
- Al socio nunca se le escribe "moroso".
- Toda función nueva de la base: `SECURITY DEFINER`, `SET search_path = pg_catalog, public`, `REVOKE ALL ... FROM PUBLIC` y `GRANT EXECUTE` a `corexa_aplicacion`. Las migraciones publicadas no se editan.
- El código de baja no va en registros, auditoría ni respuestas del panel. La ruta lo recibe como `:codigo`, que `urlParaRegistro` ya oculta.
- Límite de cobranza, en los dos sentidos y para correo y WhatsApp: al menos 3 días de calendario desde el aviso de deuda anterior y no más de 2 en 7 días. Nunca dos avisos el mismo día, salvo el comprobante de pago.
- TypeScript estricto, sin `any`; SonarCloud en 0 (props `Readonly`, sin ternarios anidados, funciones cortas).
- Tras cambiar `packages/shared`: `pnpm --filter @corexa/shared build`.
- Nadie recrea bases sin autorización: las pruebas de integración corren con la configuración que no la recrea (la entrega la sesión principal) y las migraciones nuevas se aplican a `corexa_test` con `migrate deploy`. Los agentes no hacen commits.

## Review Focus

- Un antivirus abre el enlace del correo: el socio sigue recibiendo sus avisos (Tarea 1).
- Recepción tiene la ficha abierta cuando el socio se da de baja y guarda después: no se reactiva sola, pide confirmar (Tarea 1).
- El socio aceptó el correo justo después de un WhatsApp de cobranza: el aviso repuesto espera hasta cumplir los 3 días (Tarea 4).
- Resend sin cupo varios días: al volver, no salen el mismo día el correo atrasado y el WhatsApp (Tareas 3 y 4).
- Un gimnasio sin WhatsApp: no se crea ninguna fila de refuerzo y "Último aviso" muestra lo mismo que hoy (Tarea 4).

---

### Task 1: Dejar de recibir correos (base y API)

**Files:**
- Create: `apps/api/prisma/migrations/20270101000000_baja_de_correo/migration.sql`
- Create: `apps/api/src/modules/avisos-correo/rutas-publicas.ts`, `apps/api/src/modules/avisos-correo/baja.ts`
- Create: `packages/shared/src/esquemas/avisos-correo.ts`
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/lib/db/sin-contexto.ts`, `apps/api/src/app.ts`, `apps/api/src/lib/errores.ts`
- Modify: `apps/api/src/modules/socios/{rutas,detalle}.ts`, `apps/api/src/modules/datos-socio/revision.ts`
- Modify: `packages/shared/src/{auditoria,datos-socio,index}.ts`, `packages/shared/src/esquemas/gestion.ts`, `packages/shared/src/api/errores.ts`
- Test: `apps/api/tests/integracion/gestion/baja-correo.test.ts`, `apps/api/tests/integracion/seguridad/baja-correo-aislamiento.test.ts`, `socios-eliminar-datos-bd.test.ts`, `datos-socio-revision.test.ts`, `seguridad/rutas.test.ts`, `packages/shared/src/datos-socio.test.ts`

**Interfaces:**
- Produces (base): `socios.correo_baja_en TIMESTAMPTZ(6)`, `socios.codigo_avisos VARCHAR(22)`; en Prisma `correoBajaEn`, `codigoAvisos`.
- Produces (API): `buscarSocioPorCodigoAvisos(prisma, codigo): Promise<{ gimnasioId: string; socioId: string; gimnasio: string } | null>`; `darDeBajaCorreo(prisma, codigo: string, ahora: Date): Promise<void>`.
- Produces (shared): `esquemaAvisosCorreo` = `z.object({ gimnasio: z.string().nullable() })`; `SocioDetalle.correoBajaEn` (`string | null`, por defecto `null`); `confirmarPermisoCorreo: z.boolean().default(false)` en `esquemaEditarSocio`; `CODIGOS_ERROR.SOCIO_PIDIO_BAJA_CORREO`; `ACCIONES_AUDITORIA.SOCIO_BAJA_CORREO = 'socio.baja_correo'`.

- [ ] **Pruebas primero** (`baja-correo.test.ts`):
  - "abrir el enlace no da de baja a nadie": `GET /v1/avisos-correo/:codigo` responde `{ gimnasio }` y el socio conserva `aceptaCorreo: true`.
  - "el botón da de baja": `POST /:codigo/baja` responde 200 `{ listo: true }`; queda `aceptaCorreo: false`, `aceptaCorreoEn: null`, `correoBajaEn` con fecha; una fila de auditoría `socio.baja_correo` con `usuarioId: null` y sin datos personales.
  - "repetirla no cambia la fecha ni audita dos veces".
  - "acepta el clic de Gmail": sin `Origin`, sin sesión y con cuerpo `List-Unsubscribe=One-Click`, tanto `application/x-www-form-urlencoded` como `multipart/form-data`: 200 y sin redirección.
  - "abrir la dirección del clic lleva a la página": `GET /:codigo/baja` responde 302 a `${APP_URL}/avisos-correo/<codigo>` y no da de baja.
  - "un código inexistente responde igual": `POST` 200 `{ listo: true }`; `GET /:codigo` 200 `{ gimnasio: null }`; un código con forma inválida, lo mismo.
  - "vale con el gimnasio inactivo"; "un socio eliminado no se encuentra".
  - "no toca al socio de otro gimnasio" con el mismo correo (en `baja-correo-aislamiento.test.ts`, además: el rol de la aplicación no puede cambiar `codigo_avisos`).
  - Ficha: reactivar tras la baja sin confirmar → 409 `SOCIO_PIDIO_BAJA_CORREO` con "El socio pidió no recibir correos el dd-mm-aaaa. Vuelve a marcar el correo solo si te lo pidió."; con `confirmarPermisoCorreo: true` → 200, `correoBajaEn: null` y `permisoCorreoConfirmado: true` en la auditoría.
  - Ficha: recepción desmarca el permiso y el correo sigue en la ficha → queda `correoBajaEn`; si en la misma edición se borra el correo → no queda baja.
  - "Actualiza tus datos": un envío anterior o igual a la baja no reactiva; uno posterior sí, y borra `correoBajaEn` (mismo criterio de `anteriorALaBaja`).
  - Eliminar y restaurar conserva `correoBajaEn` y `codigoAvisos`, con y sin historial; una papelera sin la clave `codigo_avisos` se restaura con un código nuevo.
- [ ] Correrlas y ver que fallan.
- [ ] **Migración:**
  - Las dos columnas. `codigo_avisos` `NOT NULL DEFAULT generar_codigo_acceso()`, con el mismo `CHECK` de formato y el índice único de `codigo_carnet`. `GRANT UPDATE ("correo_baja_en")` a la aplicación; `codigo_avisos`, sin permiso de cambio.
  - Baja de quien ya había retirado su permiso: `correo_baja_en` = la última `auditoria.creado_en` con `accion = 'socio.editar'`, `entidad_id` del socio y `datos -> 'aceptaCorreo'` igual a `{"antes": true, "despues": false}`, solo si hoy `NOT acepta_correo AND email IS NOT NULL AND eliminado_en IS NULL`.
  - Después, `CONSTRAINT "socios_correo_baja_check" CHECK (NOT "acepta_correo" OR "correo_baja_en" IS NULL)`.
  - `socio_por_codigo_avisos(p_codigo text) RETURNS TABLE (gimnasio_id uuid, socio_id uuid, gimnasio text)`, `STABLE`, sin exigir gimnasio activo y con `eliminado_en IS NULL`.
  - `CREATE OR REPLACE FUNCTION restaurar_socio`: la vigente (`20261228000000_mi_carnet`) más `'codigo_avisos', coalesce(v_p.socio ->> 'codigo_avisos', public.generar_codigo_acceso())` en el `INSERT` de los borrados. `eliminar_datos_socio` no cambia.
- [ ] Prueba de la migración: en `baja-correo.test.ts`, ejecutar la misma consulta de la baja inicial sobre tres socios: quien retiró su permiso queda con la fecha; quien nunca lo dio y quien lo retiró y volvió a darlo, no.
- [ ] **`darDeBajaCorreo`:** busca por el código y, con `contextoDeSistema`, un solo `updateMany` condicionado a `id`, `codigoAvisos` y `correoBajaEn: null`; audita solo si cambió una fila. Si el código no existe, no hace nada.
- [ ] **Rutas** en `/v1/avisos-correo`: `publica: true`, `rateLimit` de 300 cada 15 minutos por el factor de los E2E, `cache-control: no-store` y `aceptarCualquierContenido` (de `cobro-en-linea/rutas-avisos.ts`). `GET /:codigo` exige `verificarOrigen`; las dos de `/baja`, no: el código es la llave y no usan cookies.
- [ ] **Ficha:** en el `PUT`, con la fila ya tomada, primero se revisa la BAJA de WhatsApp y después la del correo. `permisosNuevos` recibe `correoBajaEn` en `fichaFinal`.
- [ ] Correr las pruebas de esta tarea, `carnet`, `socios-*`, `datos-socio-*`, `pnpm turbo run lint typecheck` y `db:drift`.
- [ ] Commit (sesión principal): `feat(avisos): enlace para dejar de recibir correos`

### Task 2: El enlace en los correos

**Files:**
- Create: `apps/api/src/modules/avisos-correo/enlace.ts`
- Modify: `apps/api/src/modules/mensajeria/{canal,diseno,plantillas-correo,resend}.ts`
- Modify: `apps/api/src/modules/recordatorios/{enviar,ejecutar}.ts`, `apps/api/src/jobs/recordatorios.ts`, `apps/api/src/modules/pagos/rutas.ts`, `apps/api/src/app.ts`
- Modify: `apps/api/src/modules/asistencia/{qr,rutas-codigo}.ts`, `apps/api/src/modules/socios/{bienvenida,rutas}.ts`, `apps/api/src/modules/cobro-automatico/{correos,avisos,invitacion}.ts`
- Test: `apps/api/tests/unit/{mensajeria,diseno-correo,aviso-correo,correo-qr,bienvenida}.test.ts`, `job-recordatorios.test.ts`, `pago-recibido.test.ts`, `cobro-automatico-avisos.test.ts`

**Interfaces:**
- Consumes: `codigoAvisos` (Tarea 1).
- Produces: `interface BajaCorreo { gimnasio: string; pagina: string; unClic?: string }` en `mensajeria/canal.ts`; `bajaDeCorreo(config: Pick<Config, 'APP_URL' | 'API_URL'>, p: { gimnasio: string; codigoAvisos: string }): BajaCorreo`; campo opcional `baja?: BajaCorreo` en `MensajeSaliente` y `CorreoSimple`; `paginaCorreo(encabezado, cuerpo, baja?)`; `DependenciasEnvio.enlaces` y `OpcionesJob.enlaces`, obligatorios, de tipo `Pick<Config, 'APP_URL' | 'API_URL'>`.

- [ ] **Pruebas primero:**
  - `bajaDeCorreo` da `pagina: https://app.ejemplo.cl/avisos-correo/<codigo>` y `unClic: https://api.ejemplo.cl/v1/avisos-correo/<codigo>/baja`; con `API_URL` en `http://`, sin `unClic`.
  - Resend recibe `headers: { 'List-Unsubscribe': '<…/baja>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }`; sin `unClic` no van, y sin `baja` el cuerpo es el de hoy.
  - HTML: al pie, "Te llega este correo porque tienes un plan en Gimnasio Ejemplo." y el enlace "No quiero recibir estos avisos"; el nombre del gimnasio va escapado. Texto plano: la misma frase y "No quiero recibir estos avisos: <página>", antes del pie de DevQuad.
  - Llevan el enlace: los tres avisos del plan, el comprobante, la bienvenida, el QR o carnet, la invitación al cobro automático y la de volver a inscribirse. **No** lo llevan: el cambio de monto del cobro automático ni los correos a administradores.
- [ ] Correrlas y ver que fallan; implementar. `htmlDePlantilla` recibe la baja como último parámetro.
- [ ] Correr las pruebas de la tarea, `pnpm turbo run lint typecheck` y la unitaria completa de la API.
- [ ] Commit: `feat(correo): los avisos traen cómo dejar de recibirlos`

### Task 3: La regla de fechas

**Files:**
- Modify: `packages/shared/src/recordatorios.ts`
- Test: `packages/shared/src/recordatorios.test.ts`

**Interfaces:**
- Produces:
  - `TIPOS_REFUERZO = ['refuerzo_vence_hoy', 'refuerzo_pendiente'] as const`, `type TipoRefuerzo`, `esRefuerzo(tipo: string): tipo is TipoRefuerzo`.
  - `AvisoEnviado.tipo: TipoAviso | TipoRefuerzo`; `interface AvisoDelCiclo extends AvisoEnviado { llego: boolean }` (le llegó o pudo llegarle).
  - `respetaSeparacion(hoy: FechaISO, enviados: readonly AvisoEnviado[]): boolean`.
  - `refuerzoQueCorresponde(p: { vencimiento; hoy; diasAviso; diasGracia; avisos: readonly AvisoDelCiclo[] }): TipoRefuerzo | null`.

- [ ] **Pruebas primero:** un simulador que recorre del día −10 al 60 y, cada día, pide primero `avisoQueCorresponde` y solo si es `null` pide `refuerzoQueCorresponde`.
  - Con 3 días de aviso, el calendario exacto (V = vencido, M = moroso, W = WhatsApp de deuda): gracia 0 a 3 → `V+1 M+4 W+8 M+11 M+18`; 4 → `V+1 M+5 W+8 M+12 M+19`; 5 → `V+1 M+6 W+9 M+13 M+20`; 6, 7, 8 y 30 → `V+1 M(g+1) W(g+4) M(g+8) M(g+15)`; siempre `refuerzo_vence_hoy` el día 0 y nunca otro día.
  - Con gracia 0 a 30 y sin tarea en cada uno de los días −3 a 12: nunca dos avisos el mismo día, nunca menos de 3 días entre avisos de deuda, nunca más de 2 en 7 días, a lo más un refuerzo de cada tipo.
  - Sin ningún WhatsApp, los correos caen los mismos días que hoy (las pruebas actuales de `avisoQueCorresponde` no se cambian).
  - Con `diasAviso: 0`, el día 0 sale el correo y no el WhatsApp.
  - Un WhatsApp atrasado al día +12 (gracia 5) mueve el segundo correo de moroso del +13 al +15.
  - Con dos avisos de moroso, o ninguno, no hay refuerzo; un correo de moroso que no salió (`llego: false`) sí abre el turno del WhatsApp.
- [ ] Correrlas y ver que fallan; implementar:

```ts
const DE_DEUDA: ReadonlySet<string> = new Set(['vencido', 'moroso', 'refuerzo_pendiente']);

export function respetaSeparacion(hoy: FechaISO, enviados: readonly AvisoEnviado[]): boolean {
  const dias = enviados
    .filter((aviso) => DE_DEUDA.has(aviso.tipo))
    .map((aviso) => diferenciaEnDias(hoy, aviso.fecha));
  const enLaSemana = dias.filter((d) => d < 7).length;
  return dias.every((d) => d >= DIAS_ENTRE_AVISOS_DE_DEUDA) && enLaSemana < 2;
}
```

  `avisoQueCorresponde` usa `respetaSeparacion` en los dos avisos de deuda y conserva los 7 días entre correos de moroso. `refuerzoQueCorresponde`: `null` si algún aviso con `llego` es de hoy o si ese refuerzo ya está; `refuerzo_vence_hoy` solo si `hoy === vencimiento`; `refuerzo_pendiente` solo en estado `moroso`, con exactamente un aviso `moroso` en el ciclo, de hace 3 días o más, y con `respetaSeparacion` sobre los que tienen `llego`.
- [ ] `cd packages/shared && pnpm exec vitest run`; build; `pnpm turbo run lint typecheck`.
- [ ] Commit: `feat(shared): calendario de los refuerzos por WhatsApp`

### Task 4: Un canal por tipo de aviso

**Files:**
- Create: `apps/api/prisma/migrations/20270101000100_avisos_de_refuerzo/migration.sql` (solo los dos `ALTER TYPE "tipo_aviso" ADD VALUE`)
- Modify: `apps/api/prisma/schema.prisma`, `packages/shared/src/recordatorios.ts` (`TIPOS_AVISO` suma los refuerzos), `packages/shared/src/plantillas-whatsapp.ts`, `packages/shared/src/esquemas/whatsapp.ts` (comentario de `promocion`)
- Modify: `apps/api/src/modules/recordatorios/{generar,enviar,ejecutar,reponer,ultimo,plantillas}.ts`, `apps/api/src/modules/morosos/consultas.ts`
- Modify: `apps/api/src/modules/whatsapp/{aviso,canal-gimnasio,cuenta,entregas,mensajes,problema,prueba}.ts`
- Modify: `apps/api/src/modules/{pagos,socios}/rutas.ts`, `apps/api/src/modules/datos-socio/revision.ts`, `apps/api/src/app.ts`
- Modify: `apps/admin/src/components/recordatorios/ultimo-aviso.tsx` (los dos tipos nuevos)
- Test: `packages/shared/src/plantillas-whatsapp.test.ts`, `apps/api/tests/unit/whatsapp-*.test.ts`, `apps/api/tests/apoyo/whatsapp.ts`, `whatsapp-envio`, `whatsapp-avisos`, `whatsapp-cuenta`, `job-recordatorios`, `recordatorios-cupo`, `avisos-reponer`, `pago-recibido`, `morosos` (integración)

**Interfaces:**
- Consumes: Tarea 3; `enlaces` (Tarea 2).
- Produces: `type TipoAvisoCorreo = Exclude<TipoAviso, TipoRefuerzo>`; `PLANTILLA_DE: Record<TipoAvisoCorreo, NombrePlantilla>`; `MensajeWhatsapp.tipo: TipoRefuerzo`; `mensajePara(tipo: TipoRefuerzo, …)`; `MENSAJES_NECESARIOS: readonly string[]` (los dos sin botón); `celularDeWhatsapp(socio): string | null` y `refuerzosDisponibles(tx, whatsapp, gimnasioId): Promise<ReadonlySet<TipoRefuerzo>>` en `canal-gimnasio.ts`; `generarAvisos(prisma, gimnasioId, ahora, whatsapp: EnvioWhatsapp | null = null)`; `cerrarNoEntregados` reemplaza a `reencolarNoEntregados`.

- [ ] **Mensajes** (prueba y código). Cuatro, con los textos exactos y el pie de siempre; variables: nombre y gimnasio.

| Nombre | Cuerpo |
| --- | --- |
| `corexa_vence_hoy_v1`, `corexa_vence_hoy_pago_v1` | `Hola {{1}}, tu plan en {{2}} vence hoy. Si ya lo renovaste, ignora este mensaje. Este número no recibe consultas.` |
| `corexa_pendiente_v1`, `corexa_pendiente_pago_v1` | `Hola {{1}}, la renovación de tu plan en {{2}} sigue pendiente. Si ya pagaste, ignora este mensaje. Este número no recibe consultas.` |

- [ ] **Crear** (`generar.ts`), pruebas en `job-recordatorios` y `whatsapp-envio`:
  - Sin WhatsApp en la instalación, sin la función en el plan, apagado en el gimnasio o sin el mensaje aprobado como `UTILITY`: no se crea ninguna fila de refuerzo.
  - Tampoco a quien no aceptó WhatsApp o no tiene celular; ni `refuerzo_vence_hoy` a quien tiene el cobro automático `activa`; ni mientras un correo del ciclo siga en curso (`sigueEnCurso`).
  - A lo más un aviso por membresía y corrida: primero el correo.
  - Clave: `<membresía>:<tipo>:<vencimiento>:1`.
- [ ] **Enviar** (`enviar.ts`): el tipo decide el canal. Se eliminan `elegirDestinos`, `pasarARespaldo`, `paraManana` y `sinRespaldo`; `despachar` hace un solo envío. Pruebas:
  - Los avisos del plan y el comprobante salen por correo aunque el socio acepte WhatsApp y el gimnasio lo tenga encendido.
  - Un refuerzo sale por WhatsApp desde el número del gimnasio, con botón si hay cobro en línea y está aprobado, y nunca pasa a correo si falla.
  - Justo antes de enviar se vuelven a leer los demás avisos del ciclo. Un refuerzo que ya no corresponde queda `omitido` ("ya no corresponde"): pagó, cambió el día, ya existe el segundo aviso de moroso o salió otro aviso hoy.
  - Un correo del plan espera si hoy ya salió otro aviso, y uno de deuda, además, si no cumple `respetaSeparacion`: vuelve a `pendiente` sin gastar el intento, el resultado es `sin_cambios` y sale el día que corresponde. Si ya tenía un intento anterior no espera: se cierra como hoy con "ya no corresponde", para no duplicarlo. El comprobante nunca espera.
  - Caso completo: solo WhatsApp hasta el +9, acepta el correo el +10, el correo repuesto sale el +12.
  - Sin cupo de correo del +6 al +9 (gracia 5): el +9 sale el correo y no el WhatsApp.
  - Quien solo aceptó WhatsApp recibe los dos refuerzos y nada más; quien solo aceptó correo, los correos de siempre.
  - Tarjeta rechazada, tope de 200 o ritmo: el refuerzo espera sin gastar el intento y al día siguiente se descarta si pasó su turno. Los correos no se ven afectados.
- [ ] `topeLleno` cuenta como WhatsApp incierto solo lo que tiene `canal = 'whatsapp'`.
- [ ] `cerrarNoEntregados`: lo que Meta no pudo entregar queda `fallido` ("No se pudo entregar por WhatsApp"), no reintentable y sin correo.
- [ ] `reponerAvisoOmitido` se llama solo cuando el permiso nuevo es el del correo (`socios/rutas.ts` y `datos-socio/revision.ts`).
- [ ] "Último aviso" (ficha y Morosos): se ignoran los refuerzos `omitido`. Etiquetas: `refuerzo_vence_hoy` "Vence hoy", `refuerzo_pendiente` "Renovación pendiente".
- [ ] `contarMensajes` cuenta solo `MENSAJES_NECESARIOS`: `total` es 2 y con esos dos aprobados se puede encender. `revisarMensajes` sigue creando los cuatro. La prueba y `TIPO_DE_LA_PRUEBA` usan `corexa_vence_hoy_v1`.
- [ ] `rutasPagos` y `rutasSocios` dejan de recibir `whatsapp`: el comprobante ya no lo usa.
- [ ] Textos de `problema.ts`: donde dice que "los avisos salen por correo", pasa a "los recordatorios por WhatsApp no salen; los correos siguen igual".
- [ ] Correr toda la integración de `gestion` y `seguridad`, las unitarias, lint, tipos y `db:drift`.
- [ ] Commits: `feat(whatsapp): dos recordatorios propios en vez de repetir el correo` y, aparte, los cambios de `morosos` y último aviso.

### Task 5: Pantallas

**Files:**
- Create: `apps/admin/src/app/avisos-correo/[codigo]/page.tsx`, `apps/admin/src/components/avisos-correo/baja.tsx`
- Modify: `apps/admin/next.config.ts`, `apps/admin/src/app/(panel)/socios/[id]/page.tsx`, `apps/admin/src/components/formulario-socio.tsx`, `apps/admin/src/components/datos-socio/diferencias.tsx`, `apps/admin/src/components/whatsapp/{explicacion,pasos,tarjeta-configuracion}.tsx`
- Test: `apps/admin/e2e/baja-correo.spec.ts`, `whatsapp.spec.ts`, `datos-socio.spec.ts`

**Interfaces:**
- Consumes: `esquemaAvisosCorreo`, `correoBajaEn`, `confirmarPermisoCorreo`, `SOCIO_PIDIO_BAJA_CORREO` (Tarea 1); `mensajes.total = 2` (Tarea 4).

- [ ] **Página de baja**, con `PaginaPublica` y las cabeceras de Mi carnet (`no-store`, `no-referrer`, `noindex`):
  - Título "Avisos de Gimnasio Ejemplo"; "Si no quieres recibir más correos sobre tu plan y tus pagos, toca el botón."; botón "No recibir más avisos".
  - Al terminar: "Listo. No te enviaremos más correos de avisos." y "Si cambias de opinión, pídelo en recepción."
  - Código no válido: "Este enlace no está disponible. Pide en recepción que dejen de enviarte correos."
  - Sin conexión: el error de siempre y el botón sigue ahí.
- [ ] **Ficha:** "Avisos por correo" muestra "Autorizado el …", "Pidió no recibir correos el dd-mm-aaaa" o "No autorizado".
- [ ] **Editar socio:** al desmarcar un correo que estaba aceptado, la casilla dice "Al guardar queda anotado que pidió no recibir correos.". El 409 abre el diálogo "El socio pidió la baja" con el mensaje de la API y los botones "Sí, me lo pidió" y "Guardar sin correo" ("Guardar sin WhatsApp" en el otro caso). Si vienen las dos bajas, se preguntan una después de otra sin perder la primera respuesta.
- [ ] **Datos por aprobar:** el permiso de correo anterior a la baja muestra "El permiso de correo no se anotará, porque el socio pidió no recibir correos después de enviar estos datos."
- [ ] **Configuración → WhatsApp:**
  - Explicación, primer punto: "Tus avisos siguen saliendo por correo. WhatsApp los refuerza con dos recordatorios: el día en que vence el plan y unos días después, si sigue sin renovar."
  - Rechazados: "Meta rechazó 1 mensaje: ese recordatorio no sale por WhatsApp. Los correos siguen igual."
  - Promoción: "Meta cobra como promoción 1 mensaje: no se envía, para no cobrarte de más. Los correos siguen igual."
  - Apagado: "Apagados: tus avisos salen solo por correo. …" · Encendido: "Encendidos: tus socios reciben también los recordatorios desde tu número." · Con problema: "Encendidos, pero mientras haya un problema no salen. Los correos siguen igual."
  - Desconectar: "Los recordatorios por WhatsApp dejarán de salir y Corexa borrará la conexión con tu número. Los avisos por correo siguen igual. Para volver a usarlo tendrás que conectarlo otra vez."
  - No disponible: "Los recordatorios por WhatsApp no están disponibles por ahora: tus avisos salen por correo."
- [ ] **E2E** (celular y escritorio): abrir el enlace no cambia la ficha; tocar el botón sí, y la ficha lo muestra; reactivar pide confirmar; código no válido. Sin desborde a 320 px. Capturas de la página y de la ficha para la revisión.
- [ ] Commit: `feat(panel): página de baja y permisos de correo en la ficha`

### Task 6: Textos legales, documentación y cierre

**Files:**
- Modify: `apps/admin/src/legal/aviso-privacidad.ts`, `packages/shared/src/legal.ts`, `README.md`, `CLAUDE.md` (solo "Estado del proyecto"), el diseño (sección "Lo construido")

- [ ] **Aviso de privacidad:** los tres textos de la etapa A del §6 del diseño, literales, y `VERSION_AVISO_PRIVACIDAD` con la fecha en que se publique. **Si la revisión legal corrige alguno, se usa el corregido.** `VERSION_TERMINOS` no cambia.
- [ ] **README:** "Recordatorios y mensajería" (tabla con los dos refuerzos y su canal, separación entre avisos de deuda, cómo darse de baja, qué pasa al aceptar el correo después), "WhatsApp automático" (dos recordatorios, cuatro mensajes, bastan dos para encender, tabla de fallas sin respaldo por correo) y "Diseño de los correos" (el pie con el enlace).
- [ ] **CLAUDE.md, Estado del proyecto:** qué se construyó, que precisa los pasos 2 y 6 del "Proceso de envío" de la §12 (ya no se elige canal ni hay respaldo), que la etapa B espera la revisión legal y que la frase del §7 de los términos se cambia antes de encender WhatsApp.
- [ ] Verificación completa: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, integración completa, E2E `baja-correo`, `whatsapp`, `datos-socio`, `sprint-3` y `carnet`, `db:drift` y `pnpm audit --audit-level=high`.
- [ ] Revisión final de la rama completa y commit: `docs: correo principal y WhatsApp como refuerzo`

## Al publicar

- Los socios que ya reciben avisos verán el enlace desde el correo siguiente. No cambian las fechas ni sale nada nuevo.
- Comprobar con un correo real del gimnasio de prueba: en Gmail, "Mostrar original" debe decir `DKIM: PASS` e incluir `list-unsubscribe` y `list-unsubscribe-post` entre los campos firmados; la norma de la baja con un clic (RFC 8058) lo exige. El enlace del pie funciona igual aunque no estuvieran.
- Los cuatro mensajes nuevos se crean en la cuenta de prueba de Meta, y los siete anteriores se borran, solo con el OK del usuario.
- El cambio del §7 de los términos va con la próxima versión y antes de encender WhatsApp.
