# Cartel de ingreso con QR — diseño

Fecha: 2026-11-29. Pedido por el usuario. Complementa
`2026-11-28-asistencia-design.md`. Revisado con Opus. **Pendiente de aprobación.**

Las líneas marcadas con *(propuesta)* las decidió Claude: revísalas.

## 1. Intención

Un QR impreso en el gimnasio que el socio escanea con su celular para marcar su ingreso con su
RUT. Es un complemento permanente de la tablet: sirve si la tablet falla, si se cae el wifi (el
celular usa sus datos) o si hay fila. El ingreso queda en el mismo sistema: ficha del socio,
vista Hoy, Dashboard, reportes y Excel.

**Metas**

- Un cartel imprimible por gimnasio.
- Registrar escribiendo solo el RUT; la segunda vez, un toque.
- Solo registra el RUT de un socio activo de ese gimnasio.
- Esos ingresos se distinguen como "Cartel".
- El administrador puede desactivar el cartel o cambiar su QR.

**No metas**

- Marcar la salida (decisión del usuario: solo entrada; sin torniquete casi nadie la marca).
- Comprobar la ubicación del celular.
- Pedir un segundo dato.
- Funcionar sin internet: sin wifi ni datos no se registra nada.
- Cuenta o aplicación del socio.

**Anti-metas (fallaría aunque funcione)**

- Que escribir un RUT ajeno revele su nombre, su plan o si debe.
- Que sirva para probar RUT en masa.
- Que el cartel de un gimnasio registre en otro.
- Que las repeticiones inflen los reportes.

## 2. Alternativas consideradas

| Decisión | Opciones | Elegida por el usuario |
| --- | --- | --- |
| Marcar desde fuera | Sin comprobar ubicación / comprobarla | **Sin comprobar** |
| Identificación | RUT y últimos 4 dígitos del teléfono / solo RUT | **Solo RUT** |

El diseño del 2026-11-28 había descartado un QR en la pared; esta decisión lo revierte.

**Riesgos aceptados:**

- Quien conozca el RUT de un socio puede marcar por esa persona, incluso desde su casa. La
  asistencia no cobra ni habilita nada, y estos ingresos quedan identificados.
- Como el mensaje distingue "registrado" de "no encontrado", quien conozca un RUT puede saber si
  esa persona es socia del gimnasio. Responder siempre "Listo" lo evitaría, pero un RUT mal
  escrito se perdería sin aviso. Lo frena el límite de intentos (§4.3).

Comprobar la ubicación u otro dato se puede agregar después si hay abusos.

## 3. Lo que ve el socio

```
Gimnasio Cosmos
Escribe tu RUT
[ 12.345.678-5      ]
[ Marcar mi ingreso ]
Usamos tu RUT solo para registrar tu ingreso.
```

| Caso | Mensaje |
| --- | --- |
| Registrado, o ya había marcado hoy | "¡Listo! Tu ingreso quedó registrado." |
| RUT que no es de un socio activo | "No encontramos ese RUT. Acércate a recepción." |
| RUT mal escrito | El aviso de formato que ya usa el sistema |
| Cartel desactivado o QR antiguo | "Este cartel ya no está activo. Acércate a recepción." |

- *(propuesta)* **No muestra nombre ni estado de pago**, a diferencia de la tablet: aquí basta
  saber un RUT, y mostrarlo revelaría la deuda de otra persona. El dueño sí ve "Con deuda" en el
  panel, igual que hoy.
- *(propuesta)* Un socio inactivo recibe el mismo mensaje que un RUT desconocido.
- *(propuesta)* Casilla "Recordar mi RUT en este celular", marcada por defecto. Si la deja, la
  próxima vez muestra "Marcar mi ingreso" y "Usar otro RUT". Se guarda solo en ese aparato
  (almacenamiento local del navegador) y la persona puede borrarlo con "Usar otro RUT". No es
  una credencial: sin el RUT no se puede hacer nada más que marcar.

## 4. Decisiones técnicas

### 4.1 Datos (migración nueva)

- `carteles_asistencia` (tabla del gimnasio, con RLS): `id`, `gimnasio_id`, `codigo`,
  `creado_por`, `creado_en`, `desactivado_en`, `desactivado_por`. Un solo cartel activo por
  gimnasio (índice único parcial). No se borra: se desactiva. "Cambiar QR" desactiva el actual y
  crea otro.
- El QR lleva `APP_URL/marcar/<codigo>`. El código es aleatorio y no es secreto: va impreso.
- Función `SECURITY DEFINER` `cartel_por_codigo(codigo)`: solo devuelve algo si el cartel y el
  gimnasio están activos.
- `asistencias.origen` admite `cartel`, con la nueva columna `cartel_id` (llave compuesta por
  gimnasio). El CHECK de origen exige `cartel_id` con `cartel` y lo prohíbe en los otros. Así se
  sabe con qué QR se marcó, aunque después se cambie.
- El contexto de la transacción usa como usuario a quien creó el cartel, igual que la tablet; la
  asistencia no lo guarda como "registrado por".
- `eliminar_gimnasio_vacio()` borra también los carteles.

### 4.2 Registro

- `POST /v1/asistencia/cartel/<codigo>/ingresos` con `{ rut }`. Pública, con verificación de
  origen. El RUT viaja en el cuerpo y no se escribe en los registros del servidor.
- El gimnasio sale del código del cartel, nunca de lo que envíe el celular.
- Usa el mismo servicio que la tablet (estado de cobranza y alerta).
- *(propuesta)* **Por el cartel, un ingreso al día:** si el socio ya tiene uno hoy, por cualquier
  medio, no se crea otro. La tablet y recepción siguen con sus 10 minutos. Quien venga dos veces
  el mismo día marca la segunda en la tablet o en recepción.
- El texto "Cartel" se agrega donde hoy aparece el origen: Hoy, la ficha, el Dashboard y el Excel.

### 4.3 Protección contra adivinar RUT

- *(propuesta)* 30 solicitudes por minuto por IP y, tras 20 RUT no encontrados en 15 minutos
  desde una IP, esa IP espera 15 minutos con el mensaje "Demasiados intentos. Usa la tablet o
  acércate a recepción". Se guarda en memoria (una sola instancia).
- El umbral es alto a propósito: los socios conectados al wifi del gimnasio comparten una IP, y
  muchas compañías móviles también la comparten entre clientes. Uno bajo bloquearía a socios por
  los errores de tipeo de otros.
- **Antes de publicar hay que comprobar qué IP ve la API detrás de Render** (pendiente desde el
  Sprint 1B). Si viera la del intermediario, una sola persona bloquearía a todos.

### 4.4 Panel

- En Asistencia → "Tablets y códigos", una sección "Cartel de entrada": crear, ver, imprimir,
  cambiar QR y desactivar. Permiso `asistencia.dispositivos` (solo administrador). Activar y
  desactivar quedan auditados.
- El origen "Cartel" aparece en Hoy, en la ficha y en el Excel.

## 5. Restricciones

- Reglas de seguridad y aislamiento del `CLAUDE.md` (§6, §7 y §11).
- Pruebas: aislamiento entre gimnasios, cartel desactivado, gimnasio desactivado, socio inactivo,
  repetición en el día, límite de intentos, permisos y un recorrido completo en celular.
- Se construye en la rama `asistencia-cartel` y se publica solo con el OK del usuario.
- *(propuesta)* **Publicarlo después del pago de Render del 2026-12-01:** la migración cambia la
  base de producción y hoy no tiene respaldos. Además, en el plan gratis la primera marca tras una
  pausa puede tardar cerca de un minuto.

## 6. Queda al criterio del implementador

El diseño visual de la página y del cartel con los componentes existentes, los textos de ayuda y
la división en commits. No se necesitan dependencias nuevas.
