#!/usr/bin/env bash
# Arranque de la API en Render (lo llama el startCommand de render.yaml). Ver README → Despliegue.
#
# 1. Roles: grupo corexa_aplicacion y rol corexa_app (sujeto a RLS), con el usuario dueño.
# 2. Migraciones.
# 3. Superadmin inicial, solo si la base no tiene ninguno.
# 4. Servidor en producción. `exec` lo pone en lugar de bash, así recibe directo el SIGTERM de
#    Render y cierra ordenado. El servidor borra de su entorno la URL del dueño al arrancar.
#
# Usa los binarios de node_modules, sin pnpm: el arranque no depende de corepack.
set -euo pipefail
cd "$(dirname "$0")/../.."
bin=node_modules/.bin

"$bin/tsx" scripts/render/preparar-roles.ts
"$bin/prisma" migrate deploy
"$bin/tsx" scripts/render/superadmin-inicial.ts

exec env NODE_ENV=production node dist/server.js
