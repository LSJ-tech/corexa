# Lista de rescate — diseño (2026-12-25)

Estado: **aprobado por el usuario el 2026-12-25** (camino B, sin morosos, con ese texto), con los tres ajustes del plan ya incorporados.

## 1. Para qué

Que el gimnasio vea a tiempo qué socios con plan dejaron de venir y les escriba antes de que no renueven. Hoy el reporte "Dejaron de venir" parte a los 15 días, no permite escribir, no recuerda a quién ya se contactó y los entrenadores no lo ven.

**Sirve si** alguien del gimnasio puede abrirla, escribirles a los de esta semana en pocos minutos y ver después quién volvió.

**No es:** envío automático, descuentos, cobranza ni un seguimiento de ventas.

## 2. Caminos

| | Qué es | A favor | En contra |
| --- | --- | --- | --- |
| A | Lista con botón de WhatsApp | Lo más barato; sin tabla nueva | Dos personas le escriben al mismo socio y no se sabe si sirvió |
| **B (recomendado)** | A + marca "Ya lo contacté" y quiénes volvieron | Ordena al equipo y muestra el resultado | Una tabla nueva |
| C | Mensaje automático | Nadie tiene que acordarse | Necesita WhatsApp con Meta; queda para esa etapa |

## 3. Quién aparece

- Socio activo, con membresía activa (ni congelada ni terminada), que **ha marcado ingreso alguna vez** y lleva **7 días o más** sin venir.
- El plazo se cuenta desde lo más reciente entre su último ingreso, el inicio de su membresía y su última reactivación (`membresias.reactivada_el`). Sin esa fecha, quien vuelve de un congelamiento aparecería ese mismo día.
- Estados al día, por vencer y vencido. **Los morosos no:** ya están en Morosos y no conviene escribirles por dos motivos a la vez.
- **Quien nunca ha marcado no aparece en la lista;** se muestra solo la cantidad ("38 socios con plan nunca han marcado su ingreso"). Puede que vengan y no marquen: los importados sin RUT, por ejemplo, no pueden usar el cartel.
- Si el gimnasio no registra ingresos hace 7 días o más, se avisa que la lista no es confiable y no se muestra a nadie.

Grupos: 7 a 14 días (primero, son los más recuperables), 15 a 29 y 30 o más.

## 4. Qué se ve

Asistencia → pestaña **Rescate**, con el mismo diseño en celular:

```
Rescate                                    12 por contactar
7 a 14 días (5)
  Ana Ejemplo      hace 9 días · Mensual       [WhatsApp] [Ya lo contacté]
  Luis Muestra     hace 11 días · Mensual      Sin permiso de WhatsApp  [Ya lo contacté]
15 a 29 días (4) …
Contactados (6)
  Eva Prueba       la contactó Pedro el 22-12 · volvió el 24-12
```

- El botón abre WhatsApp con el texto listo; la persona lo revisa y lo envía. El sistema nunca dice que se envió.
- Texto propuesto: "Hola Ana, te echamos de menos en Gimnasio Ejemplo. ¿Todo bien? Si necesitas ayuda para retomar, cuéntanos. ¡Te esperamos!"
- El botón aparece solo con celular válido y WhatsApp aceptado. El mensaje no menciona días, plan ni deuda.
- "Ya lo contacté" es a mano y se puede deshacer el mismo día. El socio pasa a "Contactados"; si no vuelve, reaparece a los 14 días.
- "Volvió" = tuvo un ingreso válido después del contacto. "Contactados" muestra los últimos 30 días.

## 5. Permisos

Administrador, staff y **entrenadores** (decisión del usuario, 2026-12-25). Permiso nuevo `rescate.gestionar`. Los entrenadores siguen sin ver ingresos, los demás reportes ni los Excel.

## 6. Datos

Tabla `contactos_rescate`: gimnasio, socio, usuario, fecha y `anulado_en`. Con seguridad por filas, llave compuesta socio-gimnasio, sin borrado desde la aplicación y auditada. No guarda el texto ni la respuesta. Se incluye en la eliminación de datos de un socio y en la de un gimnasio vacío.

API: `GET /v1/rescate`, `POST /v1/rescate/:socioId/contactos`, `DELETE /v1/rescate/contactos/:id` (anula, no borra).

Con la función encendida, el reporte "Dejaron de venir" se reemplaza por un enlace a Rescate, para no tener dos listas con reglas distintas. Apagada, el reporte sigue como está.

## 7. Privacidad

El aviso de privacidad solo declara avisos de vencimiento, y este mensaje es otra finalidad. Propuesta para revisión legal: "Escribirte si dejas de venir, solo si aceptaste recibir avisos por WhatsApp o correo." La revisión debe decir si basta con esa frase o si hay que pedir el permiso de nuevo.

**La función nace apagada en todos los gimnasios** y no se enciende hasta tener esa respuesta. El interruptor (`gimnasios.lista_rescate`) lo maneja solo el superadmin, en la página de cada gimnasio, para que nadie la encienda antes de la revisión legal.

## 8. Pruebas

Bordes de 6, 7, 14, 15, 29 y 30 días; cambio de hora de Chile; ingresos anulados; congelados, morosos e inactivos; nunca marcó; gimnasio sin ingresos; dos personas marcando a la vez; aislamiento entre gimnasios; roles; eliminación de datos; E2E en escritorio y celular.

## 9. Decidido el 2026-12-25

Camino B ("Ya lo contacté"), morosos fuera y el texto propuesto.

## 10. Precisiones al construirla

- El interruptor es una casilla dentro de "Editar datos" del gimnasio, no una tarjeta aparte.
- Marcar a alguien que otra persona ya contactó no crea otro contacto: avisa quién lo hizo y cuándo.
- "Contactados" muestra una fila por socio, la de su contacto más reciente. Los plazos de 14 y 30 días se cuentan en fechas de Chile: el día 14 el socio reaparece y el día 30 el contacto deja de verse.
- Restaurar a un socio eliminado no recupera sus contactos.

## 11. Solo con el permiso nuevo (2026-12-29, aprobado por el usuario)

El permiso de WhatsApp dice "y si dejo de venir" desde el 2026-12-28 a las 11:44 de Chile, cuando se
publicó. Los permisos anteriores no lo decían, así que no alcanzan para escribirle a alguien porque dejó
de venir.

- **El botón de WhatsApp de la lista** aparece solo si el permiso se dio desde ese momento
  (`PERMISO_RESCATE_DESDE`, comparado con `socios.acepta_whatsapp_en`). Un permiso anterior o sin fecha
  no vale para esto.
- **Los demás siguen en la lista.** Quien tiene el permiso anterior muestra "Falta el permiso nuevo", y
  una nota explica cómo renovarlo. "Ya lo contacté" funciona igual para todos: se les puede hablar en
  persona.
- **Aceptar de nuevo renueva la fecha.** Al aprobar un envío de "Actualiza tus datos" con la casilla de
  WhatsApp marcada, el permiso queda con la fecha del envío aunque el socio ya hubiera aceptado. Antes
  conservaba la fecha antigua. La comparación de "Datos por aprobar" lo muestra, para que recepción no
  descarte un envío que solo trae eso, y la auditoría lo anota.
- **El resto de los usos de WhatsApp no cambia:** avisos de cobranza, ficha, Morosos y Por cobrar siguen
  con el permiso que hubiera.

**Límite conocido:** un "Sí" en la columna "Acepta WhatsApp" de un Excel importado queda con la fecha de
la importación, así que cuenta como permiso nuevo. Antes de importar con esa columna hay que saber qué
aceptó cada persona.

**"Editar socio":** quitar la casilla de WhatsApp y volver a marcarla en otro momento también pone la fecha
de hoy. Es lo esperado: esa casilla ya dice "y si dejo de venir", y quien la marca responde de que el
socio lo aceptó.

Sin migración ni variables de entorno.
