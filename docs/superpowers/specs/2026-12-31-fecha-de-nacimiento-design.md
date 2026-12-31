# Fecha de nacimiento en "Actualiza tus datos"

Estado: **aprobada por el usuario el 2026-12-31**, con sus commits y su publicación cuando las pruebas estén en verde. Pedido textual: "en la actualización de datos que también pregunte fecha de nacimiento como obligatorio" y "esto es para ver mayores de edad y menores".

## 1. Para qué

El gimnasio necesita saber qué socios son menores de edad. La ficha ya guarda la fecha de nacimiento, pero es opcional y casi nadie la llena. Cambia una decisión del 2026-12-25 y del 2026-12-28 ("la edad no se pide ni se guarda"): ahora la fecha se pide y se guarda.

**No es:** la autorización del adulto (diseño de menores del 2026-12-30, que usará esta fecha), ni un bloqueo: ser menor no impide enviar, aprobar ni cobrar.

## 2. Reglas

- **Menor de edad:** menos de 18 años cumplidos en el día de Chile. Se calcula siempre, nunca se guarda. Quien nació un 29 de febrero cumple el 1 de marzo en un año no bisiesto.
- En el formulario del socio la fecha es obligatoria, también directo a la API. No puede ser futura. No hay edad mínima: la mamá, el papá o el representante puede enviar por un menor.
- La casilla de los 14 años no cambia, porque también es la declaración del representante.
- Un envío anterior a este cambio no trae fecha: se ve "Sin fecha" y se aprueba igual.
- Al aprobar, sigue la regla de los demás datos: lo vacío se completa y lo distinto se cambia solo si recepción lo elige. La bitácora anota el nombre del campo, nunca la fecha.
- "Fichas por completar" no cuenta la fecha: para eso está el filtro.
- "Nuevo socio", "Editar socio" y la importación no cambian: ahí sigue siendo opcional.

## 3. Pantallas

| Dónde | Qué se ve |
| --- | --- |
| Formulario del socio, después del RUT | Fecha de nacimiento |
| Error si falta | Ingresa tu fecha de nacimiento. |
| Error si es futura | La fecha de nacimiento no puede ser futura. |
| Datos por aprobar, envío abierto | Nació el 14-05-2011 · 15 años · **Menor de edad** |
| Datos por aprobar, envío antiguo | Sin fecha de nacimiento |
| Datos por aprobar, comparación | Nacimiento: pendiente → 14-05-2011, o Dejar / Cambiar |
| Crear como socio nuevo | La fecha ya viene escrita |
| Ficha del socio | Fecha de nacimiento: 14-05-2011 · 15 años · **Menor de edad**, o "Sin fecha" |
| Socios, filtro "Edad" | Todas · Menores de edad · Mayores de edad · Sin fecha de nacimiento |

## 4. Cómo

- `packages/shared/src/menores.ts`: `EDAD_MAYOR`, `edadEn`, `esMenorDeEdad` (los nombres que ya usa el plan de menores) y `ultimoNacimientoMayor(hoy)`, el límite que usa el filtro en la base.
- Migración `20270106100000_fecha_nacimiento_envios`: columna `fecha_nacimiento DATE NULL` en `envios_datos` y permiso para actualizarla en un reenvío. No toca `socios`.
- `GET /v1/socios?edad=menor|mayor|sin_fecha`.
- Publicación: primero la API y enseguida el panel. Al revés, la API anterior descartaría la fecha sin avisar.

## 5. Privacidad

El aviso de privacidad ya declara la fecha de nacimiento "si la entregaste" y dice que un envío sin revisar se borra a los 30 días. No cambian los textos legales ni `VERSION_TERMINOS`.

## 6. Alternativas descartadas

- Preguntar solo "¿eres mayor de edad?": envejece mal, porque no se sabe cuándo cumple 18.
- Exigirla también en "Nuevo socio" y en la importación: no se pidió y frenaría a recepción.
