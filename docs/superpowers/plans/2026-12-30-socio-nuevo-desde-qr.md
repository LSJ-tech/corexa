# Crear socio desde el QR (entrega 1): plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que recepción inscriba a quien llenó "Actualiza tus datos" sin volver a escribir sus datos, con RUT de hasta 9 cifras y un aviso si ya hay alguien parecido.

**Architecture:** una función del servidor busca socios parecidos y la usan la lista de envíos y el alta. `POST /v1/socios` acepta el envío de origen y, en la misma transacción, crea al socio y borra el envío. El panel reutiliza "Nuevo socio", con los datos ya puestos.

**Tech Stack:** el del repositorio. Sin dependencias ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-30-socio-nuevo-y-extranjeros-design.md` (aprobada el 2026-12-30). Este plan cubre solo la **entrega 1** de su §3.

**Rama:** `socio-nuevo-desde-qr`, desde `main` con el PR #81.

## Precisiones respecto del diseño

1. **`parecidos` se envía para todo envío cuyo RUT no es de ningún socio**, también si hay una propuesta por nombre o teléfono. Así, al tocar "Es otra persona" sobre la propuesta también se puede crear. La lista que se muestra omite la ficha recién descartada.
2. **Primero el RUT repetido y después los parecidos.** Si el RUT ya es de un socio, la respuesta sigue siendo "Ya existe un socio con ese RUT en este gimnasio.", sin preguntar si es otra persona.
3. **Si recepción ya respondió "Es otra persona"** en Datos por aprobar, "Nuevo socio" no vuelve a preguntar, salvo que cambie el nombre, el apellido, el teléfono o el correo.
4. **La nota de las 9 cifras** va donde el RUT se guarda en una ficha: "Nuevo socio", "Editar socio", "Completar RUT" y la página del QR. El cartel de ingreso no la lleva, porque no guarda nada.
5. **Los parecidos se buscan en memoria** con `normalizarNombre`, la misma regla de la importación, y no con SQL aparte.

## Global Constraints

- RUT: de 1 a **9** cifras más el dígito verificador correcto; en la base, `VARCHAR(11)` y `^[1-9][0-9]{0,8}-[0-9K]$` en `socios`, `envios_datos` y `gimnasios`. `socios_rut_pendiente_check`, `generar_ruts_pendientes` y `_socio_rut_de_reemplazo` no cambian.
- Parecido: mismo nombre **y** apellido (`normalizarNombre`), mismo teléfono o mismo correo, entre los socios del gimnasio con `eliminado_en` nulo, activos o no. Máximo **5**: primero los que más coinciden, después los activos, después por nombre y apellido.
- Nunca impide crear. La importación desde Excel no cambia.
- Permisos: `socios.gestionar` para crear y, si viene un envío, además `datos_socio.revisar`. Ninguno nuevo.
- La página pública sigue sin consultar socios y con una sola respuesta: "Listo. El gimnasio revisará tus datos.".
- El RUT provisorio interno nunca sale de la base: un parecido con RUT pendiente lleva `rut: null`.
- La auditoría del alta desde un envío agrega solo ids y banderas: `envioId`, `declaroEdad: true` y, si se confirmó, `parecidos` (ids). Nunca teléfonos ni correos.
- No se cambian los textos legales, `VERSION_TERMINOS` ni `VERSION_AVISO_PRIVACIDAD`. Nada de documentos extranjeros: eso es la entrega 2.
- Repositorio público: solo datos ficticios.

**Textos exactos**

| Dónde | Texto |
| --- | --- |
| Página del QR, bajo el título | ¿Todavía no eres socio? Llénalo igual: recepción terminará tu inscripción. |
| Página del QR, bajo el RUT | Si tienes un RUT provisorio, escríbelo aquí. |
| Bajo un RUT de 9 cifras | Tiene 9 cifras: revisa que esté bien escrito. |
| Datos por aprobar, sin parecidos | No hay ningún socio con ese RUT. |
| Datos por aprobar, con parecidos | No hay ningún socio con ese RUT. ¿Es alguna de estas personas? |
| Botones | Es esta persona · Crear como socio nuevo · Es otra persona: crear como socio nuevo |
| "Nuevo socio" desde un envío | Con los datos que envió Juan Ejemplo. Revísalos y elige su plan. |
| Error 409 `SOCIO_PARECIDO` | Ya hay un socio parecido: Juan Ejemplo (mismo teléfono). Si es otra persona, confírmalo. |
| Lo mismo, con varios | Ya hay socios parecidos: Juan Ejemplo (mismo teléfono), Ana Ejemplo (mismo correo). Si es otra persona, confírmalo. |
| Ventana de confirmación | Título: ¿Es otra persona? · Botones: Volver · Es otra persona, crear |

## Review Focus

1. **Hermanos con el mismo teléfono o un correo familiar:** se avisa y se puede crear con un toque más (Task 2 y Task 4).
2. **Dos personas de recepción crean desde el mismo envío, o el socio reenvía mientras se llena el formulario:** se crea uno solo y a la otra se le dice por qué (Task 3).
3. **El primer pago falla al crear desde un envío:** no queda socio, ni pago, y el envío sigue en la lista (Task 3).
4. **Un RUT mal digitado que gana una cifra y justo es válido:** la nota lo advierte antes de guardar (Task 1).
5. **La API nueva con un panel abierto de antes, o al revés, durante el despliegue:** aprobar, descartar e inscribir siguen funcionando; `parecidos` tiene valor por defecto (Task 3).

---

### Task 1: RUT de 9 cifras

**Files:** Create `apps/api/prisma/migrations/20270104000000_rut_de_nueve_cifras/migration.sql`. Modify `packages/shared/src/rut.ts`, `packages/shared/src/rut.test.ts`, `apps/api/prisma/schema.prisma`, `apps/admin/src/components/formulario-socio.tsx`, `apps/admin/src/components/socios/completar-rut.tsx`, `apps/admin/src/components/datos-socio/formulario.tsx`, `apps/api/tests/unit/importacion-validar.test.ts`, `apps/api/tests/integracion/seguridad/datos-socio-aislamiento.test.ts`, `apps/api/tests/integracion/gestion/gestion.test.ts`, `apps/api/tests/integracion/gestion/socios-rut-pendiente.test.ts`.

**Produces:**
- `normalizarRut` acepta 9 cifras. `formatearRut('100123456-7')` da `100.123.456-7`.
- `avisoDeRutLargo(valor: string): string | undefined` en `rut.ts`: el texto de la tabla si es un RUT válido de 9 cifras; si no, `undefined`.
- Migración: las tres columnas a `VARCHAR(11)` y sus tres CHECK recreados con el mismo nombre. Sin reescribir tablas ni tocar índices, funciones o permisos.
- Los tres formularios pasan `avisoDeRutLargo` como `ayuda` del campo RUT. En la página del QR, sin aviso, la ayuda es "Si tienes un RUT provisorio, escríbelo aquí.".

- [ ] **Step 1: pruebas que fallan.** `rut.test.ts`: `100.123.456-7` y `200123456-3` se normalizan y se formatean; `100.123.456-8` da `null`; "demasiado largo" pasa a `1.234.567.890-3`, que tiene el dígito correcto y 10 cifras; `avisoDeRutLargo` con 8 cifras, 9 cifras, 9 con dígito malo y vacío. Importación: una fila con RUT de 9 cifras es válida. Integración: crear, editar y completar con 9 cifras; buscarlo con y sin puntos; el CHECK rechaza 10 cifras en las tres tablas; un socio con 9 cifras se elimina y se restaura con su RUT.
- [ ] **Step 2:** FAIL. **Step 3:** código y migración. **Step 4:** esas pruebas, `socios-eliminar-datos*`, `importaciones*` y `db:drift` → PASS.
- [ ] **Step 5:** commit `feat(socios): aceptar RUT provisorios de 9 cifras`.

### Task 2: Aviso de socio parecido en el alta

**Files:** Create `packages/shared/src/parecidos.ts`, `packages/shared/src/parecidos.test.ts`, `apps/api/src/modules/socios/parecidos.ts`, `apps/api/tests/integracion/gestion/socios-parecidos.test.ts`. Modify `packages/shared/src/index.ts`, `packages/shared/src/api/errores.ts`, `packages/shared/src/esquemas/gestion.ts`, `apps/api/src/lib/errores.ts`, `apps/api/src/modules/socios/rutas.ts` y las pruebas de integración que crean por la API a varias personas con el mismo teléfono en un gimnasio.

**Produces:**
- `parecidos.ts` (shared): `COINCIDENCIAS = ['nombre', 'telefono', 'correo'] as const`; `coincidenciasEntre(a: DatosDePersona, b: DatosDePersona): Coincidencia[]`, con `DatosDePersona = { nombre: string; apellido: string; telefono: string | null; email: string | null }`; `textoCoincidencias(c: Coincidencia[]): string` ("mismo nombre, teléfono y correo"); `mensajeParecidos(p: Pick<SocioParecido, 'nombre' | 'apellido' | 'coincide'>[]): string`, con los textos de la tabla.
- `esquemaSocioParecido` y `SocioParecido` en `gestion.ts`: `{ id, nombre, apellido, rut: string | null, activo: boolean, plan: string | null, coincide: Coincidencia[] }`. `plan` es el nombre del plan de su membresía no terminada.
- `esquemaCrearSocio` suma `confirmaNuevo: z.boolean().optional()`. No llega a la tabla.
- `CODIGOS_ERROR.SOCIO_PARECIDO` y `socioParecido(mensaje: string): ErrorApp` (409).
- `socios/parecidos.ts` (API): `buscadorDeParecidos(tx: ClienteTx): Promise<(persona: DatosDePersona) => SocioParecido[]>`, que lee una vez los socios no eliminados; `exigirSinParecidos(tx, persona: DatosDePersona & { rut: string }, confirmado: boolean): Promise<string[]>`, que lanza `conflicto(MENSAJE_RUT_REPETIDO)` si el RUT ya es de un socio, `socioParecido` si hay parecidos sin confirmar, y si no devuelve sus ids. `MENSAJE_RUT_REPETIDO` se muda a este archivo y `rutas.ts` lo reexporta.
- `POST /v1/socios` la llama antes de crear. La auditoría `SOCIO_CREAR` agrega `parecidos` solo si hubo alguno confirmado.

- [ ] **Step 1: pruebas que fallan.** Unitarias: tildes, mayúsculas y espacios; apellido vacío no coincide con uno escrito; dos teléfonos o correos nulos no coinciden; textos con una, dos y tres coincidencias, y mensaje con uno y varios. Integración: parecido por nombre, por teléfono y por correo responde 409 `SOCIO_PARECIDO` sin crear socio, membresía ni pago; con `confirmaNuevo: true` crea y audita los ids; un inactivo cuenta; un eliminado no; uno de otro gimnasio no; un RUT repetido responde el mensaje de siempre, también con `confirmaNuevo`; con 7 parecidos nombra 5, en el orden pedido; un parecido sin RUT no filtra el provisorio; sin parecidos todo sigue como antes.
- [ ] **Step 2:** FAIL. **Step 3:** código. En las pruebas existentes que fallen por repetir teléfono, darle a cada persona el suyo: no agregar `confirmaNuevo` para esconderlo. **Step 4:** todas las que usan `POST /v1/socios` → PASS.
- [ ] **Step 5:** commit `feat(socios): avisar si ya hay un socio parecido al inscribir`.

### Task 3: Crear al socio desde su envío (API)

**Files:** Create `apps/api/src/modules/datos-socio/tomar-envio.ts`, `apps/api/tests/integracion/gestion/datos-socio-alta.test.ts`. Modify `apps/api/src/modules/datos-socio/revision.ts`, `apps/api/src/modules/datos-socio/rutas.ts`, `apps/api/src/modules/socios/rutas.ts`, `packages/shared/src/esquemas/datos-socio.ts`, `packages/shared/src/esquemas/gestion.ts`, `packages/shared/src/datos-socio.ts`, `packages/shared/src/datos-socio.test.ts`, `apps/api/tests/integracion/gestion/datos-socio-revision.test.ts`, `apps/api/tests/integracion/seguridad/datos-socio-aislamiento.test.ts`.

**Consumes:** `buscadorDeParecidos`, `exigirSinParecidos` y `SocioParecido` de Task 2.

**Produces:**
- `tomar-envio.ts`: `tomarEnvio`, `MENSAJE_REVISADO` y `MENSAJE_CAMBIO`, movidos sin cambios desde `revision.ts`, para que `socios/rutas.ts` los use sin una importación circular.
- `esquemaEnvioDatos` suma `parecidos: z.array(esquemaSocioParecido).default([])`: vacío si `propuesta.por` es `rut`. Los socios se leen solo si algún envío lo necesita.
- `GET /v1/datos-socio/:id` responde `esquemaUnEnvio = z.object({ envio: esquemaEnvioDatos })`; 404 con `MENSAJE_REVISADO` si ya no está. `/cantidad` sigue funcionando.
- `esquemaCrearSocio` suma `envio: z.strictObject({ id: z.uuid(), veces: z.number().int().min(1) }).optional()`. No llega a la tabla.
- `POST /v1/socios` con `envio`, en este orden y en una sola transacción: permiso `datos_socio.revisar`, `exigirActualizarDatos`, `tomarEnvio`, `exigirSinParecidos`, socio, membresía, primer pago, borrar el envío y auditoría. Bienvenida, aviso de pago e invitación siguen igual.
- `fechaDelPermiso(p: { acepta: boolean; esElDelEnvio: boolean; enviadoEn: Date | null; ahora: Date }): Date | null`: la del envío si la persona marcó esa casilla y el número (o el correo) sigue siendo el mismo; si no, `ahora`; `null` si no acepta.
- `esLaDelEnvio(datos: DatosDePersona, envio: DatosDePersona): boolean` en `packages/shared/src/datos-socio.ts`: mismo nombre y apellido (`normalizarNombre`), teléfono y correo. La usa el panel en Task 4.

- [ ] **Step 1: pruebas que fallan.** Crear desde un envío, con y sin primer pago, deja al socio y borra el envío; recepción corrige el RUT y se guarda el corregido; permisos con la fecha del envío, y con la del momento si cambió el número, el correo o la casilla no venía marcada; auditoría con `envioId` y `declaroEdad` y sin teléfono ni correo; `veces` antiguo responde 409 y no crea; envío ya revisado responde 404 y no crea; dos a la vez crean uno; un primer pago inválido no deja nada y conserva el envío; con parecidos sin confirmar responde 409 y conserva el envío; función apagada responde 403; el envío de otro gimnasio responde 404; administrador, staff y entrenador pueden. Lista: `parecidos` con y sin propuesta, vacío si coincide el RUT, sin el RUT provisorio. `GET /:id`: existe, no existe, de otro gimnasio, apagada. Reenviar y crear a la vez no se traban.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** esas pruebas, `datos-socio-*`, `socios-*`, `gestion` y `carnet` → PASS.
- [ ] **Step 5:** commit `feat(datos-socio): crear al socio nuevo desde lo que envió`.

### Task 4: Panel y página del QR

**Files:** Create `apps/admin/src/components/datos-socio/sin-ficha.tsx`, `apps/admin/src/components/socios/confirmar-otra-persona.tsx`. Modify `apps/admin/src/components/datos-socio/revisar-envio.tsx`, `apps/admin/src/components/datos-socio/buscar-socio.tsx`, `apps/admin/src/components/formulario-socio.tsx`, `apps/admin/src/app/(panel)/socios/nuevo/page.tsx`, `apps/admin/src/app/mis-datos/[codigo]/page.tsx`, `apps/admin/e2e/datos.ts`, `apps/admin/e2e/datos-socio.spec.ts`, `apps/admin/e2e/alta-primer-pago.spec.ts` y las E2E que inscriben con el teléfono `9 4321 8765`.

**Consumes:** `parecidos`, `GET /v1/datos-socio/:id`, `envio` y `confirmaNuevo` de Task 2 y Task 3; `esLaDelEnvio`, `textoCoincidencias`.

**Produces:**
- `SinFicha` (en `RevisarEnvio`, sin ficha elegida): el texto de la tabla, los parecidos con RUT, plan o "Sin plan", "Inactivo" y en qué coinciden, el botón "Es esta persona" y el enlace para crear. Debajo sigue el buscador. Si `propuesta.por` es `rut`, no se muestra.
- "Es esta persona" abre la comparación con `rut` ya en "Cambiar". Elegir desde el buscador sigue partiendo en "Dejar".
- El enlace lleva a `/socios/nuevo?envio=<id>` y agrega `&otra=si` cuando había parecidos. Solo ids en la dirección.
- `BuscarSocio` deja de decir "Si no está en Socios, descártalo e inscríbelo con Nuevo socio".
- `FormularioSocio` recibe `inicial?: Pick<EnvioDatos, 'nombre' | 'apellido' | 'rut' | 'telefono' | 'email' | 'aceptaWhatsapp' | 'aceptaCorreo'>`, solo en el alta. Ante `SOCIO_PARECIDO` abre `ConfirmarOtraPersona` con el mensaje de la API; al confirmar reenvía lo mismo con `confirmaNuevo: true`, y "Volver" conserva todo lo escrito.
- "Nuevo socio" con `envio` carga el envío antes de mostrar el formulario; "Cancelar" vuelve a `/socios/datos`; al guardar abre la ficha, como hoy. Si el envío ya no está, muestra el mensaje y un enlace "Volver a Datos por aprobar". `useSearchParams` va dentro de `Suspense`, como en Reportes.
- Página del QR: el texto bajo el título.
- `telefonoUnico(): string` en `e2e/datos.ts`: un celular ficticio distinto en cada llamada.

- [ ] **Step 1: E2E que fallan** (escritorio y celular). Un envío sin ficha se crea con su primer pago: los datos vienen puestos, el envío desaparece y la ficha queda con plan, pago y permisos; "Cancelar" lo conserva; con un parecido, "Es esta persona" cambia el RUT y la ficha conserva su plan y su pago; "Es otra persona" crea sin volver a preguntar, pero pregunta si se cambia el teléfono por uno repetido; si coincide el RUT no se ofrece crear; un envío ya revisado muestra el mensaje y el enlace. "Nuevo socio" a mano con un teléfono repetido: "Volver" conserva lo escrito y confirmar crea uno solo. Página del QR: los dos textos y la nota de 9 cifras. Teclado y foco en la ventana. Capturas a 1280 y 390 px, sin desborde.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** `datos-socio`, `alta-primer-pago` y todas las que inscriben socios, en los dos proyectos → PASS.
- [ ] **Step 5:** commit `feat(panel): inscribir desde Datos por aprobar y avisar de socios parecidos`.

### Task 5: Cierre

**Files:** Modify `README.md` ("Actualiza tus datos", "Alta de un socio con su primer pago"), `CLAUDE.md` (solo Estado del proyecto), el diseño (agregar "§13 Precisiones de la entrega 1").

- [ ] **Step 1:** documentación y commit `docs: crear socio desde el QR`.
- [ ] **Step 2:** formato, lint, tipos, unitarias, build, integración completa con una base recién creada, `db:drift` y E2E completa → PASS.
- [ ] **Step 3:** revisión independiente de toda la rama y sus arreglos.
- [ ] **Step 4:** PR, CI y SonarCloud en verde. La fusión espera el OK del usuario.

**Después de publicar:** actualizar el PR #69, que cambia varios de estos archivos. La API no debe volver a una versión anterior si ya hay un RUT de 9 cifras guardado: no podría editar esa ficha.
