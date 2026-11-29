# Cartel de ingreso con QR — diseño

Fecha: 2026-11-29. Pedido por el usuario. Complementa
`2026-11-28-asistencia-design.md`. Revisado con Opus. **Aprobado por el usuario el 2026-11-29.**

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
- Que la respuesta revele si un RUT es de un socio del gimnasio.
- Que un doble toque o un escaneo repetido cuente como dos visitas.

## 2. Alternativas consideradas

| Decisión | Opciones | Elegida por el usuario |
| --- | --- | --- |
| Marcar desde fuera | Sin comprobar ubicación / comprobarla | **Sin comprobar** |
| Identificación | RUT y últimos 4 dígitos del teléfono / solo RUT | **Solo RUT** |

El diseño del 2026-11-28 había descartado un QR en la pared; esta decisión lo revierte.

**Riesgos aceptados:**

- Quien conozca el RUT de un socio puede marcar por esa persona, incluso desde su casa. La
  asistencia no cobra ni habilita nada, y estos ingresos quedan identificados.
- Un socio no inscrito o con el RUT cargado mal en el sistema verá la misma respuesta que los
  demás y no sabrá que no quedó registrado (ver §3).

Comprobar la ubicación u otro dato se puede agregar después si hay abusos.

## 3. Lo que ve el socio

```
Gimnasio Cosmos
Escribe tu RUT
[ 12.345.678-5      ]
[ Marcar mi ingreso ]
Usamos tu RUT solo para registrar tu ingreso.
```

| Caso | Qué pasa | Mensaje |
| --- | --- | --- |
| RUT con dígito verificador incorrecto | No se envía | "Revisa tu RUT, parece mal escrito." |
| Socio activo | Se registra | **Respuesta única** (abajo) |
| Socio inactivo | Se registra con alerta "Inactivo" | **Respuesta única** |
| RUT que no es socio del gimnasio | No se registra nada | **Respuesta única** |
| Cartel desactivado o QR antiguo | No se registra nada | "Este cartel ya no está activo. Acércate a recepción." |

**Respuesta única:** "Listo. Si estás inscrito en Gimnasio Cosmos, tu ingreso quedó registrado."

Así, nadie puede usar el cartel para averiguar si una persona es socia, si debe o si está
inactiva (Ley 21.719). Lo que se pierde es avisar a quien no está inscrito; se compensa así:

- **El dígito verificador se revisa en el celular**, antes de enviar. Atrapa casi todos los
  errores de tipeo (un número cambiado o dos dígitos vecinos invertidos), así que un RUT mal
  escrito casi nunca llega como "no encontrado".
- **Con "Recordar mi RUT"** solo se escribe bien una vez.
- **El socio inactivo sí queda registrado, con alerta**, y el dueño lo ve en "Ingresos con alerta"
  y en "Requiere tu atención". En la tablet no se registra; en el cartel sí, porque no se le
  puede decir que pase por recepción sin revelar su estado.
- **El dueño ve sus ingresos del día**: quien no aparezca en Hoy no quedó registrado.

- *(propuesta)* **No muestra nombre ni estado de pago**, a diferencia de la tablet: el dueño sí ve
  "Con deuda" en el panel, igual que hoy.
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
- **Varios ingresos al día** (decisión del usuario: se puede venir en la mañana y en la tarde).
  *(propuesta)* Por el cartel, un nuevo ingreso cuenta si pasaron **3 horas** desde el anterior del
  socio, por cualquier medio; antes, se toma como repetido y no se crea otro. Así un escaneo
  doble, o volver a marcar al rato, no infla los reportes, y una visita en la mañana y otra en la
  tarde cuentan como dos. La tablet y recepción siguen con sus 10 minutos.
- El texto "Cartel" se agrega donde hoy aparece el origen: Hoy, la ficha, el Dashboard y el Excel.

### 4.3 Protección contra adivinar RUT

- Con la respuesta única ya no se puede averiguar quién es socio; el límite solo frena a quien
  intente marcar por muchas personas.
- *(propuesta)* Hasta 40 RUT por IP cada 15 minutos (se cuentan todos, no solo los no
  encontrados, para que el bloqueo tampoco revele nada). Después responde "Demasiados intentos.
  Usa la tablet o acércate a recepción". Se guarda en memoria (una sola instancia).
- El umbral es alto a propósito: los socios conectados al wifi del gimnasio comparten una IP, y
  muchas compañías móviles también la comparten entre clientes.
- La respuesta tarda lo mismo exista o no el socio, para que el tiempo tampoco lo delate.
- **IP detrás de Render (comprobado el 2026-11-29):** la API veía la del intermediario, así que
  los límites (también los de inicio de sesión) se compartían entre usuarios. Ahora se cuentan
  por la cabecera `cf-connecting-ip` del borde de Render (`IP_CLIENTE_CABECERA`).
- Precisión tras la revisión final: los 40 son RUT **distintos** (repetir el mismo no gasta
  cupo) y hay además un tope de 200 solicitudes por IP cada 15 minutos.

### 4.4 Panel

- En Asistencia → "Tablets y códigos", una sección "Cartel de entrada": crear, ver, imprimir,
  cambiar QR y desactivar. Permiso `asistencia.dispositivos` (solo administrador). Activar y
  desactivar quedan auditados.
- El origen "Cartel" aparece en Hoy, en la ficha y en el Excel.

## 5. Restricciones

- Reglas de seguridad y aislamiento del `CLAUDE.md` (§6, §7 y §11).
- Pruebas: aislamiento entre gimnasios, cartel desactivado, gimnasio desactivado, socio inactivo,
  respuesta idéntica para socio y no socio, plazo de 3 horas, límite de intentos, permisos y un recorrido completo en celular.
- Se construye en la rama `asistencia-cartel` y se publica solo con el OK del usuario.
- *(propuesta)* **Publicarlo después del pago de Render del 2026-12-01:** la migración cambia la
  base de producción y hoy no tiene respaldos. Además, en el plan gratis la primera marca tras una
  pausa puede tardar cerca de un minuto.

## 6. Queda al criterio del implementador

El diseño visual de la página y del cartel con los componentes existentes, los textos de ayuda y
la división en commits. No se necesitan dependencias nuevas.
