# Nombres, apellidos y planes con mayúscula inicial

Pedido y aprobado por el usuario el 2026-12-07.

## Para qué
Los socios y planes se escriben de cualquier forma (`JUAN PÉREZ`, `plan especial`) y así salen en pantallas,
correos, WhatsApp y Excel.

## Regla
Se aplica **al guardar** (alta, edición, importación y solicitudes de plan), en `packages/shared/src/nombres.ts`.

- Una palabra toda en mayúsculas o toda en minúsculas queda con la inicial en mayúscula, también después de
  guion, apóstrofo, punto, barra o paréntesis (`Jean-Pierre`, `O'Higgins`).
- Una palabra que ya mezcla mayúsculas y minúsculas no se toca (`McDonald`).
- `de`, `del`, `la`, `las`, `los` e `y` van en minúscula si no son la primera palabra.
- Se quitan los espacios repetidos.
- **Planes:** si el nombre ya tiene alguna minúscula, una palabra en mayúsculas es una sigla y se respeta
  (`Pase VIP`). Si todo viene en mayúsculas no se puede distinguir (`PLAN VIP` queda `Plan Vip`).
- No se agregan tildes.

## Lo ya guardado
Una migración aplica la misma regla una sola vez a socios y planes de todos los gimnasios, al publicar la API.

- No toca socios anonimizados.
- Un plan cuyo nombre nuevo chocaría con otro del mismo gimnasio se deja como está.
- Deja un registro de auditoría por gimnasio con los ids cambiados, sin nombres.
- Solo cambia mayúsculas y espacios.

## Descartado
Cambiar solo cómo se muestra: habría que repetirlo en cada pantalla, correo y exportación.

## Fuera
Nombres de usuarios del panel y de gimnasios.
