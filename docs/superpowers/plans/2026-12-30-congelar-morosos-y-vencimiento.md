# Congelar a un moroso y cambiar el vencimiento: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** sacar de Morosos a quien no vino, o corregir su vencimiento, sin inventar un pago, solo con la aprobación de un administrador y dejándolo a la vista.

**Architecture:** el cálculo de la fecha nueva va en `packages/shared` y lo usan la pantalla y la API. Un solo servicio cambia el vencimiento y anota cada cambio en `ajustes_vencimiento`. Staff y entrenador usan la cola de solicitudes que ya existe, con dos tipos nuevos que solo resuelve el administrador.

**Tech Stack:** el del repositorio. Sin dependencias ni variables nuevas.

**Spec:** `docs/superpowers/specs/2026-12-30-congelar-morosos-y-vencimiento-design.md` (aprobada el 2026-12-30).

**Rama:** `congelar-morosos`, desde `main` después de publicar "Asistencia por plan".

## Precisiones respecto del diseño

1. **Una ruta por permiso.** `PUT /v1/socios/:id/vencimiento` reúne "no cobrar meses" y "cambiar el vencimiento", porque las dos mueven la fecha y las dos son solo del administrador. `POST /v1/socios/:id/congelar` conserva su forma y pasa a aceptar vencidos y morosos si quien lo hace es administrador.
2. **Los meses se cuentan de a uno**, también en un plan trimestral: si no vino en diciembre se corre un mes, no el trimestre completo.
3. **Reactivar siempre se anota** si corrió el vencimiento, también en quien estaba al día al congelar: es la otra forma de mover la fecha sin un pago y el dueño debe verla en el informe. En esa línea el motivo es el del congelamiento.
4. **Un socio con cambios anotados cuenta como "con historial"** al eliminar sus datos: queda anonimizado y no se borra, para no perder el registro de lo que se dejó de cobrar.
5. **Un panel abierto desde antes** no reconoce los tipos nuevos en Solicitudes: muestra "No se pudo cargar" hasta recargar la página.

## Global Constraints

- **Solo el administrador** congela a un vencido o moroso, deja meses sin cobrar o cambia el vencimiento. Lo exige la API, con el permiso nuevo `membresias.ajustar_vencimiento: ['admin']`.
- `solicitudes.crear` pasa a `['staff', 'entrenador']`. Un rol pide solo lo que **no** puede hacer: `puedePedir(rol, tipo)` es `solicitudes.crear` y no tener `PERMISO_DE_SOLICITUD[tipo]`. Así el staff pide solo los dos tipos nuevos y el entrenador, todos.
- Hasta que se apruebe no cambia nada. Nadie resuelve su propia solicitud. Duran 24 horas, como las demás.
- **Motivo obligatorio**, de 1 a 120 caracteres (`esquemaCongelar.shape.motivo`).
- Congelar a quien está al día no cambia: administrador y staff directo, el entrenador lo pide.
- Toda ruta y solicitud nueva lleva `vencimientoEsperado`. Si no coincide con el guardado: 409 y nada cambia.
- La membresía se bloquea con `membresiaBloqueada`, igual que en pagos.
- No se crea, edita ni anula ningún pago. El precio especial no se toca.
- El vencimiento nuevo: no anterior al inicio del plan ni más de **12 meses** después de hoy.
- Todo cambio de fecha llama a `alinearMembresia(tx, id, 'vencimiento', ahora)` y la ruta termina con `app.sincronizarSuscripciones`.
- Fechas `AAAA-MM-DD`, hoy de Chile. Los ingresos de un tramo son los válidos con `fecha > desde` y `fecha <= hasta`: el día del vencimiento está pagado.
- Los textos libres se redactan al eliminar los datos del socio. No se cambian los textos legales ni `VERSION_TERMINOS`. Repositorio público: solo datos ficticios.

**Textos exactos**

| Dónde | Texto |
| --- | --- |
| Botones de la ficha | Congelar membresía · Pedir congelar · Cambiar vencimiento · Pedir cambiar vencimiento |
| Opciones de la ventana | Ya volvió, o vuelve pronto: no cobrar meses que no vino · Todavía no vuelve: dejarla congelada desde |
| Resultado | Quedará: vence el 30-12-2026 · por vencer · no debe meses atrasados |
| Resultado con deuda | Quedará: vence el 30-11-2026 · debe 1 mes: $30.000 |
| Aviso de ingresos | Registra 3 ingresos entre el 30-11 y el 30-12. |
| Aviso de cobro automático | Tiene cobro automático: se cancelará y le llegará un correo para inscribirse otra vez. |
| Ficha, pendiente | Esperando aprobación: no cobrar del 30-11 al 30-12 · Esperando aprobación: congelar desde el 30-11-2026 · Esperando aprobación: cambiar el vencimiento al 15-01-2027 |
| Ficha, historial | 30-12-2026 · No se cobró del 30-11 al 30-12 · Avisó que en diciembre no vendría · lo pidió María Ejemplo, lo aprobó Pedro Ejemplo |
| Bandeja, para quien no resuelve | La resuelve un administrador. |
| Error 409, otra fecha | El vencimiento cambió mientras mirabas esta página. Recárgala y revisa antes de guardar. |
| Error 409, congelar a quien debe sin permiso | Este socio debe: congelarlo necesita la aprobación de un administrador. |
| Motivo de rechazo corto | Explica por qué, para quien lo pidió. |

## Review Focus

1. **Se registra un pago mientras la solicitud espera:** al aprobar no se aplica y queda "Ya no se pudo aplicar" (Task 3).
2. **El staff llama a la API directo, o congela a un moroso con una fecha pasada:** se rechaza y nada cambia (Task 2).
3. **Dos administradores aprueban a la vez, o uno aprueba dos solicitudes de la misma persona:** la fecha se mueve una sola vez (Task 3).
4. **Día de pago 31:** no cobrar noviembre y diciembre deja el vencimiento en el 31, no en el 30 (Task 1).
5. **Se congela a un moroso y se reactiva el mismo día:** vuelve a deber lo mismo que antes, sin una línea de cambio en 0 días (Task 2).

---

### Task 1: Reglas compartidas y base

**Files:** Create `packages/shared/src/ajustes-vencimiento.ts`, `packages/shared/src/ajustes-vencimiento.test.ts`, `apps/api/prisma/migrations/20270106000000_ajustes_vencimiento/migration.sql`, `apps/api/tests/integracion/seguridad/ajustes-vencimiento-rls.test.ts`. Modify `packages/shared/src/index.ts`, `packages/shared/src/auditoria.ts`, `packages/shared/src/permisos.ts` y su prueba, `packages/shared/src/esquemas/gestion.ts`, `apps/api/prisma/schema.prisma`, `apps/api/prisma/seed/sembrar.ts`, `apps/api/tests/integracion/gestion/socios-eliminar-datos-bd.test.ts`.

**Produces:**

```ts
export const MESES_MAXIMOS_ADELANTE = 12;
export type AjustePedido =
  | { tipo: 'meses'; meses: number }
  | { tipo: 'dias'; desde: FechaISO; hasta: FechaISO }
  | { tipo: 'fecha'; vencimiento: FechaISO };
export interface MembresiaAjustable {
  plan: DuracionPlan;
  inicio: FechaISO;
  vencimiento: FechaISO;
  diaPago: number | null;
  congelada: boolean;
}
/** Los meses ya empezados sin pagar, del más antiguo al más nuevo. Vacío si no debe o el plan es por días. */
export function mesesSinPagar(
  m: MembresiaAjustable,
  hoy: FechaISO,
): { desde: FechaISO; hasta: FechaISO }[];
export type PrevisionDeAjuste =
  | {
      ok: true;
      vencimiento: FechaISO;
      diaPago: number;
      /** Días que se corre; negativo hacia atrás. */
      dias: number;
      /** Lo que se deja de cobrar; null si la fecha va hacia atrás. */
      tramo: { desde: FechaISO; hasta: FechaISO } | null;
      /** Periodos que quedará debiendo. */
      periodos: number;
    }
  | { ok: false; campo: 'meses' | 'desde' | 'hasta' | 'vencimiento'; mensaje: string };
export function previsionDeAjuste(p: {
  hoy: FechaISO;
  membresia: MembresiaAjustable;
  ajuste: AjustePedido;
}): PrevisionDeAjuste;
```

- Reglas de `previsionDeAjuste`:
  - `meses`: solo en planes por meses; `sumarMesesConDia(vencimiento, meses, diaPago)`; conserva `diaPago`; de 1 a la cantidad de `mesesSinPagar`. Tramo: del vencimiento anterior al nuevo.
  - `dias`: solo en planes por días y con el plan vencido; `vencimiento <= desde < hasta <= hoy` (los días anteriores ya están pagados); suma `diferenciaEnDias(hasta, desde)` al vencimiento.
  - `fecha`: distinta de la actual; `diaPago` es el día de la nueva.
  - En los tres: no antes del inicio, no más de `MESES_MAXIMOS_ADELANTE` después de hoy, y con la membresía congelada se rechaza con "La membresía está congelada. Reactívala antes de continuar.".
- Permiso `membresias.ajustar_vencimiento: ['admin']`. Acción de auditoría `MEMBRESIA_AJUSTAR_VENCIMIENTO: 'membresia.ajustar_vencimiento'`.
- Esquemas: `esquemaAjustePedido` (unión por `tipo`, `strictObject`), `esquemaAjustarVencimiento` (`{ ajuste, vencimientoEsperado, motivo }`), `esquemaCongelar` con `vencimientoEsperado` opcional.
- Tabla `ajustes_vencimiento`: `gimnasio_id`, `membresia_id` (llave compuesta), `tipo VARCHAR(20)` (`meses_no_cobrados`, `reactivacion`, `correccion`), `vencimiento_anterior`, `vencimiento_nuevo` (distintos), `desde`, `hasta` (los dos o ninguno), `ingresos INT >= 0`, `motivo VARCHAR(120)`, `solicitado_por NULL`, `registrado_por`, `creado_en`. Llaves `RESTRICT`. RLS con `USING` y `WITH CHECK`; quien pide y quien registra deben ser del gimnasio. `GRANT SELECT, INSERT`. Índices por membresía y por `(gimnasio_id, creado_en)`.
- `solicitudes_aprobacion_tipo_check` admite además `congelar_con_deuda` y `cambiar_vencimiento`, con `datos` obligatorio.
- `eliminar_datos_socio`, desde la versión vigente (`20261229000000`, compararla antes): los ajustes cuentan como historial y su `motivo` se redacta con `_socio_redactar`.
- El seed borra `ajustesVencimiento` antes que membresías y usuarios.

- [ ] **Step 1: pruebas unitarias que fallan.** Hoy 30-12-2026, vence 30-11-2026, día 30, plan de 1 mes: un tramo (30-11 al 30-12); no cobrarlo → vence 30-12-2026, `periodos` 0. Vence 30-09: tres tramos; no cobrar 1, 2 y 3. Vence 30-11-2026 con día 31: 1 mes → 31-12-2026. Vence 31-01 con día 31: 1 mes → 28-02, y 2 → 31-03. Plan de 3 meses vencido hace 5 días: un tramo de un mes. Al día o el mismo día del vencimiento: sin tramos y `meses: 1` se rechaza. `meses: 0`, 4 de 3 y 1,5: rechazo. Plan por días: 30-11 al 30-12 suma 30 días; `hasta` futuro, `desde` antes del inicio, `hasta <= desde` y un plan al día: rechazo. `fecha`: adelante con `dias` y tramo, atrás con `tramo: null` y `periodos` correctos, igual, antes del inicio, exactamente 12 meses (vale) y un día más (no). Congelada: rechazo en los tres. Permisos: solo admin.
- [ ] **Step 2: pruebas de base que fallan.** Sin contexto no se ve nada; A no lee ni crea en B, ni anota a un usuario o una membresía de B; no se puede actualizar ni borrar; las restricciones de la tabla. Eliminar los datos de un socio que solo tiene ajustes lo anonimiza y redacta el motivo; restaurarlo lo devuelve.
- [ ] **Step 3:** FAIL. **Step 4:** código y migración. **Step 5:** esas pruebas, `socios-eliminar-datos*`, `solicitudes-rls`, `invariantes`, `seed`, `gimnasios-alta-baja`, `eliminar-usuario` y `db:drift` → PASS.
- [ ] **Step 6:** commit `feat(socios): base y reglas para cambiar un vencimiento`.

### Task 2: Cambiar la fecha y congelar a quien debe (API)

**Files:** Create `apps/api/src/modules/socios/ajustes-vencimiento.ts`, `apps/api/src/modules/socios/vencimiento.ts` (rutas), `apps/api/tests/integracion/gestion/ajustes-vencimiento.test.ts`. Modify `modules/socios/acciones-membresia.ts`, `modules/socios/congelar.ts`, `modules/socios/rutas.ts` o donde se registran las rutas de socios, `packages/shared/src/esquemas/gestion.ts`, `congelar.test.ts`, `acciones-membresia.test.ts`, `cobro-automatico-alinear.test.ts`.

**Consumes:** todo lo de Task 1.

**Produces:**
- En `acciones-membresia.ts`: `congelarMembresia` recibe además `permiteDeuda: boolean` y `vencimientoEsperado?: FechaISO`. Si el plan está vencido: sin `permiteDeuda`, el 409 de la tabla; con él, `vencimientoEsperado` es obligatorio y debe coincidir. `reactivarMembresia` anota un ajuste `reactivacion` si corrió el vencimiento.
- En `ajustes-vencimiento.ts`:
  - `ajustarVencimiento(tx: ClienteTx, p: Quien & { ajuste: AjustePedido; vencimientoEsperado: FechaISO; motivo: string; hoy: FechaISO }): Promise<void>` (bloquea, `previsionDeAjuste`, actualiza, alinea, anota y audita). `fecha` se anota como `correccion`; `meses` y `dias`, como `meses_no_cobrados`.
  - `ingresosDelTramo(tx, p: { socioId: string; desde: FechaISO; hasta: FechaISO }): Promise<number>`.
  - `anotarAjuste(tx, p)`: el único lugar que escribe en la tabla.
- `PUT /v1/socios/:id/vencimiento` (`membresias.ajustar_vencimiento`) → `{ socio }`.
- `GET /v1/socios/:id/vencimientos` (`socios.gestionar`) → `{ ajustes: [{ id, tipo, creadoEn, vencimientoAnterior, vencimientoNuevo, desde, hasta, ingresos, motivo, solicitadoPor, registradoPor }] }`, del más nuevo al más antiguo, máximo 20. Las personas salen como nombre.
- `GET /v1/socios/:id/vencimientos/ingresos?desde&hasta` (`socios.gestionar`) → `{ ingresos }`.
- `POST /v1/socios/:id/congelar` pasa `permiteDeuda: tienePermiso(rol, 'membresias.ajustar_vencimiento')`.

- [ ] **Step 1: pruebas que fallan.** El caso real: debe 1 mes, el administrador no lo cobra → `al_dia` o `por_vencer`, `periodos: 0`, sin pagos nuevos, lo cobrado del mes igual, un ajuste con tramo e ingresos, y fuera de Morosos. Debe 3 y no cobrar 1: sigue debiendo 2. Plan por días. Corrección hacia adelante y atrás. Congelar a un moroso desde una fecha pasada: `congelado`, sin deuda ni avisos; reactivar 15 días después corre el vencimiento y anota `reactivacion`; reactivar el mismo día que "desde" no anota nada y vuelve a deber. Con precio especial: un moroso que queda al día lo conserva. `vencimientoEsperado` distinto o ausente al congelar a un moroso: 409 y 400, sin cambios. Staff y entrenador: 403 en el `PUT`, 409 al congelar a un moroso, y el staff sigue congelando a quien está al día. Socio de otro gimnasio y eliminado: 404. A la vez que un pago: uno de los dos recibe 409 y la fecha es coherente. Anular el pago anterior se rechaza, y funciona después de devolver la fecha. Con cobro automático: la suscripción queda cancelada con motivo `reinscribir`. Un aviso pendiente del vencimiento anterior no sale. La auditoría trae fechas, motivo y quién.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** esas pruebas, `congelar`, `acciones-membresia`, `cobro-automatico*`, `recordatorios*`, `pagos*` y `socios*` → PASS.
- [ ] **Step 5:** commit `feat(socios): no cobrar meses, cambiar el vencimiento y congelar a quien debe`.

### Task 3: Pedir la aprobación

**Files:** Create `apps/api/tests/integracion/gestion/solicitudes-vencimiento.test.ts`. Modify `packages/shared/src/esquemas/solicitudes.ts`, `packages/shared/src/permisos.ts` y sus pruebas, `apps/api/src/modules/solicitudes/{acciones,servicio,detalle,rutas}.ts`, `modules/socios/vencimiento.ts`, los comentarios de `modules/avisos/notificar.ts`, y en el panel `components/solicitudes/{bandeja.tsx,resumen.ts}`, `app/(panel)/solicitudes/page.tsx`, `app/(panel)/planes/page.tsx`, `app/(panel)/socios/[id]/page.tsx`, `components/socios/{asistencia-socio,congelamiento,precio-especial}.tsx`.

**Consumes:** `ajustarVencimiento`, `congelarMembresia`, `ingresosDelTramo` y `previsionDeAjuste`.

**Produces:**
- `TIPOS_SOLICITUD` y `TIPOS_SOLICITUD_ETAPA_3` suman `congelar_con_deuda` y `cambiar_vencimiento`; 24 horas; `PERMISO_DE_SOLICITUD` → `membresias.ajustar_vencimiento`.
- Cuerpos (`strictObject`):
  - `congelar_con_deuda`: `{ socioId, opcion, vencimientoEsperado, motivo }`, con `opcion` = `{ tipo: 'meses', meses }`, `{ tipo: 'dias', desde, hasta }` o `{ tipo: 'congelar', desde }`.
  - `cambiar_vencimiento`: `{ socioId, vencimiento, vencimientoEsperado, motivo }`.
- En `permisos.ts` o `esquemas/solicitudes.ts`: `puedePedir(rol: Rol, tipo: TipoSolicitud): boolean`, `puedeResolver(rol: Rol, tipo: TipoSolicitud): boolean` y `tiposQueResuelve(rol: Rol): TipoSolicitud[]`. Todo uso de `solicitudes.crear` en el panel pasa a `puedePedir(rol, tipo)`: el staff no debe ver "Pedir anulación" ni "Pedir autorización".
- La API rechaza con 403 un tipo que el rol no puede pedir. `contarPendientes(tx, ahora, tipos)` cuenta solo lo que ese rol resuelve.
- La fila guarda `membresiaId` y `vencimientoEsperado`; al aprobar se ejecutan las funciones de Task 2 con los dos, y `solicitadoPorId` queda en el ajuste y en la auditoría.
- Detalle `clase: 'vencimiento'`: `{ opcion: 'congelar' | 'meses' | 'dias' | 'fecha', desde, hasta, vencimientoAntes, vencimientoDespues, dejaDeCobrar, ingresos }`, todos anulables menos `opcion`. `dejaDeCobrar` son los periodos que dejaría de deber por su precio de hoy, y al congelar, todo lo que debe. Resuelta, solo lo pedido.
- `GET /v1/socios/:id/vencimientos` suma `pendientes: [{ id, tipo, detalle, solicitante, venceEn }]`.
- La bandeja muestra a quien no resuelve ese tipo el texto de la tabla, sin botones, y nunca botones en una solicitud propia. Los textos que dicen "el entrenador" pasan a "quien lo pidió".

- [ ] **Step 1: pruebas que fallan.** `puedePedir` y `puedeResolver` para los tres roles y todos los tipos. El staff y el entrenador piden cada opción; nada cambia hasta aprobar; el ensayo devuelve el mismo error que tendría el administrador. El staff no puede pedir los otros siete tipos (403) ni resolver estos dos (403), ni la suya ni la de otro. El administrador aprueba: mismo resultado que la ruta directa y el ajuste con los dos nombres. Pedir, pagar y aprobar: `no_aplicable` con el texto de otra fecha. Dos solicitudes de la misma persona: la segunda queda `no_aplicable`. Dos aprobaciones simultáneas: una sola se aplica. Rechazar y vencer no cambian nada. El push y el correo llegan solo a los administradores. El contador del staff no las suma y el del administrador sí. Lo del entrenador de antes sigue igual.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** esas pruebas y `solicitudes*`, `avisos*`, `permisos`, más los E2E `solicitudes`, `solicitudes-planes` y `usuarios-roles` → PASS.
- [ ] **Step 5:** commit `feat(solicitudes): el staff y el entrenador piden cambios de vencimiento`.

### Task 4: Ficha del socio

**Files:** Create `apps/admin/src/components/socios/congelar-con-deuda.tsx`, `components/socios/cambiar-vencimiento.tsx`, `components/socios/vencimientos.tsx`, `apps/admin/e2e/vencimientos.spec.ts`. Modify `components/socios/congelamiento.tsx`, `app/(panel)/socios/[id]/page.tsx`, `apps/admin/e2e/congelar.spec.ts`.

**Consumes:** las rutas de Tasks 2 y 3; `mesesSinPagar` y `previsionDeAjuste`.

**Produces:**
- El botón de congelar aparece también en vencidos y morosos, y abre la ventana del §3 del diseño. Al día, la ventana de hoy sin cambios.
- Los meses parten con el más antiguo marcado; marcar uno marca los anteriores y desmarcarlo desmarca los siguientes. En un plan por días, dos fechas.
- "Quedará: …" se calcula en pantalla con `previsionDeAjuste` y la deuda de hoy; los ingresos se piden a la API al cambiar el tramo. Los avisos de ingresos y de cobro automático van antes de los botones y no impiden guardar.
- "Cambiar vencimiento", junto a "Cambiar plan", con la ventana del §4. Hacia atrás dice cuánto pasará a deber. No aparece si está congelada.
- El administrador ve "Congelar" y "Cambiar"; staff y entrenador, "Pedir aprobación", con el aviso `AVISO_PEDIDO` de siempre.
- Bajo la membresía: lo pendiente y hasta 3 cambios, con "Ver todos". Si el administrador lo hizo directo, la línea termina en "lo hizo Pedro Ejemplo".
- Un 409 de otra fecha se muestra en la ventana, sin cerrarla.

- [ ] **Step 1: E2E que fallan** (escritorio y celular): el caso de la socia de diciembre, de punta a punta con staff que pide y administrador que aprueba desde Solicitudes: antes "Esperando aprobación…", después fuera de Morosos y con su línea; el administrador lo hace directo; dejarla congelada desde una fecha pasada y reactivarla; cambiar el vencimiento en los dos sentidos; tres meses y marcar dos; plan por días; aviso con ingresos en el tramo; el entrenador pide; el staff ve la solicitud sin botones y no ve "Pedir anulación". Capturas de las dos ventanas y de la ficha a 1280 y 390 px, sin desborde.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** ese archivo, `congelar`, `cambiar-plan`, `cuotas-atrasadas`, `precio-especial`, `solicitudes` y `cobro-automatico` en los dos proyectos → PASS.
- [ ] **Step 5:** commit `feat(panel): congelar a quien debe y cambiar el vencimiento desde la ficha`.

### Task 5: Hoja "Vencimientos cambiados"

**Files:** Modify `apps/api/src/modules/exportaciones/informe-datos.ts`, `informe.ts`, `apps/api/tests/integracion/gestion/informe-datos.test.ts`, `informe-del-mes.test.ts`, `apps/api/tests/unit/exportaciones-informe.test.ts`.

**Produces:**
- `DatosInforme.vencimientos`: los ajustes con `creado_en` dentro del mes en hora de Chile, del más antiguo al más nuevo. No sale por `GET /v1/reportes/mes`, que solo lleva totales.
- Hoja **"Vencimientos cambiados"**, después de "Por cobrar" y siempre presente, con la cantidad de cambios en su cabecera. Columnas: Fecha · Nombre · Apellido · Qué se hizo · Vencía · Vence ahora · Días · Desde · Hasta · Ingresos en esas fechas · Motivo · Lo pidió · Lo aprobó o hizo. "Qué se hizo": No se cobraron meses · Reactivación · Corrección.

- [ ] **Step 1: pruebas que fallan.** Un cambio de cada tipo, con y sin solicitante; uno a las 23:30 del último día del mes en Chile cae en ese mes; uno de otro mes y uno de otro gimnasio no aparecen; un mes sin cambios deja la hoja con su encabezado; un socio eliminado sale como "Socio eliminado" y con el motivo redactado; el resto de las hojas y los gráficos no cambian.
- [ ] **Step 2:** FAIL. **Step 3:** código. **Step 4:** esas pruebas → PASS, y el archivo abre en Excel 16 sin pedir reparar.
- [ ] **Step 5:** commit `feat(reportes): vencimientos cambiados en el informe del mes`.

### Task 6: Documentación y cierre (sesión principal)

**Files:** Modify `README.md` (_Roles del gimnasio_ y su apartado _Solicitudes de aprobación_, _Morosos y configuración_, _Reportes_), `CLAUDE.md` (§9 con el texto aprobado y _Estado del proyecto_), el diseño (precisiones de lo construido).

- [ ] **Step 1:** §9 de `CLAUDE.md`, en "Política de deuda del MVP", tal cual fue aprobado: "Con la aprobación de un administrador se pueden dejar sin cobrar los meses en que el socio no vino, o corregir su vencimiento, siempre con motivo, auditado y visible en el informe del mes. Los meses que se cobran se siguen pagando en orden." Ningún otro cambio a las reglas.
- [ ] **Step 2:** README: quién pide y quién aprueba, qué pasa con los pagos, los avisos y el cobro automático, y cómo anular un pago anterior.
- [ ] **Step 3:** revisión independiente de toda la rama, con las capturas y atención a permisos y dinero.
- [ ] **Step 4:** formato, lint, tipos, unitarias, integración completa con base nueva, todos los E2E, `db:drift` y build → PASS.
- [ ] **Step 5:** commit, push y PR; CI y SonarCloud en verde. Publicar con el OK del usuario, API antes que el panel.
