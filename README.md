# COREXA Gym

ERP SaaS para gimnasios pequeños y medianos en Chile: socios, membresías, pagos y cobranza, con recordatorios automáticos. Es el primer producto de la plataforma **COREXA**.

> Estado: Sprint 1A en curso (base segura del monorepo). Detalle en la sección "Estado del proyecto" de [CLAUDE.md](CLAUDE.md).

## Documentación

- [CLAUDE.md](CLAUDE.md): reglas permanentes del proyecto (arquitectura, seguridad, multi-tenant, reglas de negocio).
- [docs/marca.md](docs/marca.md): identidad de marca COREXA.
- [docs/sprints/](docs/sprints/): alcance de cada sprint.

## Arquitectura

Monorepo con pnpm workspaces y Turborepo:

| Paquete             | Qué es                                                             |
| ------------------- | ------------------------------------------------------------------ |
| `apps/api`          | API REST con Fastify, Zod y (desde la etapa 3) Prisma + PostgreSQL |
| `apps/admin`        | Panel de administración con Next.js (App Router) y Tailwind CSS    |
| `apps/socios`       | App de socios con Expo (solo esqueleto, fuera del MVP)             |
| `packages/shared`   | Tipos, esquemas Zod y utilidades comunes a backend y frontend      |
| `packages/config-*` | Configuración compartida de TypeScript y ESLint                    |

## Requisitos

- **Node.js 24 LTS.** El repositorio trae `.node-version`. Con [fnm](https://github.com/Schniz/fnm) configurado con `--use-on-cd`, la versión cambia sola al entrar a la carpeta.
- **pnpm 12.23**, que se activa con Corepack (viene con Node): `corepack enable`.
- **Docker Desktop**, para el PostgreSQL de desarrollo.

## Instalación

```bash
corepack enable
pnpm install
cp .env.example .env        # completa POSTGRES_SUPERUSER_PASSWORD con una clave propia
docker compose up -d        # PostgreSQL 18 en 127.0.0.1:5433
```

## Comandos

| Comando             | Qué hace                                                      |
| ------------------- | ------------------------------------------------------------- |
| `pnpm dev`          | API en http://127.0.0.1:4000 y panel en http://localhost:3000 |
| `pnpm build`        | Compila todos los paquetes                                    |
| `pnpm test`         | Tests unitarios                                               |
| `pnpm lint`         | ESLint (falla con cualquier advertencia)                      |
| `pnpm typecheck`    | Chequeo de tipos de TypeScript                                |
| `pnpm format:check` | Revisa el formato con Prettier (`pnpm format` lo corrige)     |

La API expone `GET /salud` para verificar que está viva.

## Variables de entorno

Todas están documentadas en [.env.example](.env.example). La API las valida al iniciar: si falta una obligatoria o tiene un valor inválido, muestra cuál es y no arranca.

## Decisiones técnicas de esta etapa

- **TypeScript 6.0**, no 7: typescript-eslint todavía solo soporta TypeScript menor a 6.1.
- **ESLint 10 y eslint-plugin-react 7.37:** el plugin falla al autodetectar la versión de React en ESLint 10. La configuración compartida le pasa la versión instalada en cada app ([packages/config-eslint/react.js](packages/config-eslint/react.js)). pnpm avisa que algunos plugins de Next y Expo no declaran soporte para ESLint 10; el lint corre completo sin errores.
- **Paquetes recién publicados:** pnpm 12 rechaza por defecto los paquetes publicados hace muy poco, como protección ante paquetes comprometidos. No se agregan excepciones: se usa la versión anterior ya madura (por ejemplo, Expo 58.0.26 en vez de 58.1.0).
- **Scripts de instalación:** pnpm solo ejecuta los de los paquetes listados en `allowBuilds` (`pnpm-workspace.yaml`).
- **CI:** las acciones de GitHub están fijadas por SHA de commit.

## Solución de problemas

- **`pnpm` no existe:** ejecuta `corepack enable` con Node 24 activo.
- **El puerto 5432 está ocupado:** es esperable si tienes PostgreSQL instalado en Windows. El contenedor usa el 5433 (`POSTGRES_PORT` en `.env`).
- **`ERR_PNPM_IGNORED_BUILDS` al instalar:** un paquete nuevo quiere ejecutar un script de instalación. Revisa qué es y, si corresponde, apruébalo con `pnpm approve-builds <paquete>`.
