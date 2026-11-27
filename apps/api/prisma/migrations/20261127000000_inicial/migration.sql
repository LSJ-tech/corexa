-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "rol_usuario" AS ENUM ('superadmin', 'admin', 'staff');

-- CreateEnum
CREATE TYPE "estado_membresia" AS ENUM ('activa', 'congelada', 'terminada');

-- CreateEnum
CREATE TYPE "motivo_revocacion" AS ENUM ('logout', 'rotacion', 'reuso', 'cambio_password', 'desactivacion');

-- CreateTable
CREATE TABLE "gimnasios" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "nombre" VARCHAR(120) NOT NULL,
    "rut" VARCHAR(10),
    "telefono" VARCHAR(16) NOT NULL,
    "dias_aviso" SMALLINT NOT NULL DEFAULT 3,
    "dias_gracia" SMALLINT NOT NULL DEFAULT 5,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gimnasios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usuarios" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "gimnasio_id" UUID,
    "email" VARCHAR(254) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "nombre" VARCHAR(120) NOT NULL,
    "rol" "rol_usuario" NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "debe_cambiar_password" BOOLEAN NOT NULL DEFAULT true,
    "ultimo_login" TIMESTAMPTZ(6),
    "intentos_fallidos" SMALLINT NOT NULL DEFAULT 0,
    "bloqueado_hasta" TIMESTAMPTZ(6),
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sesiones" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "usuario_id" UUID NOT NULL,
    "familia_id" UUID NOT NULL,
    "refresh_token_hash" CHAR(64) NOT NULL,
    "expira_en" TIMESTAMPTZ(6) NOT NULL,
    "revocada_en" TIMESTAMPTZ(6),
    "motivo_revocacion" "motivo_revocacion",
    "reemplazada_por" UUID,
    "ip" VARCHAR(45),
    "user_agent" VARCHAR(512),
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sesiones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tokens_recuperacion" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "usuario_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expira_en" TIMESTAMPTZ(6) NOT NULL,
    "usado_en" TIMESTAMPTZ(6),
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tokens_recuperacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "planes" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "gimnasio_id" UUID NOT NULL,
    "nombre" VARCHAR(80) NOT NULL,
    "precio" INTEGER NOT NULL,
    "duracion_dias" INTEGER NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "planes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "socios" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "gimnasio_id" UUID NOT NULL,
    "rut" VARCHAR(10) NOT NULL,
    "nombre" VARCHAR(80) NOT NULL,
    "apellido" VARCHAR(80) NOT NULL,
    "telefono" VARCHAR(16) NOT NULL,
    "email" VARCHAR(254),
    "fecha_nacimiento" DATE,
    "acepta_whatsapp" BOOLEAN NOT NULL DEFAULT false,
    "acepta_whatsapp_en" TIMESTAMPTZ(6),
    "acepta_correo" BOOLEAN NOT NULL DEFAULT false,
    "acepta_correo_en" TIMESTAMPTZ(6),
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "socios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "membresias" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "gimnasio_id" UUID NOT NULL,
    "socio_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "inicio" DATE NOT NULL,
    "vencimiento" DATE NOT NULL,
    "estado" "estado_membresia" NOT NULL DEFAULT 'activa',
    "creado_por" UUID NOT NULL,
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "membresias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auditoria" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "gimnasio_id" UUID,
    "usuario_id" UUID,
    "accion" VARCHAR(80) NOT NULL,
    "entidad" VARCHAR(40) NOT NULL,
    "entidad_id" UUID,
    "datos" JSONB NOT NULL DEFAULT '{}',
    "creado_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_email_key" ON "usuarios"("email");

-- CreateIndex
CREATE INDEX "usuarios_gimnasio_id_idx" ON "usuarios"("gimnasio_id");

-- CreateIndex
CREATE UNIQUE INDEX "sesiones_refresh_token_hash_key" ON "sesiones"("refresh_token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "sesiones_reemplazada_por_key" ON "sesiones"("reemplazada_por");

-- CreateIndex
CREATE INDEX "sesiones_usuario_id_idx" ON "sesiones"("usuario_id");

-- CreateIndex
CREATE INDEX "sesiones_familia_id_idx" ON "sesiones"("familia_id");

-- CreateIndex
CREATE UNIQUE INDEX "tokens_recuperacion_token_hash_key" ON "tokens_recuperacion"("token_hash");

-- CreateIndex
CREATE INDEX "tokens_recuperacion_usuario_id_idx" ON "tokens_recuperacion"("usuario_id");

-- CreateIndex
CREATE UNIQUE INDEX "planes_gimnasio_id_id_key" ON "planes"("gimnasio_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "planes_gimnasio_id_nombre_key" ON "planes"("gimnasio_id", "nombre");

-- CreateIndex
CREATE UNIQUE INDEX "socios_gimnasio_id_rut_key" ON "socios"("gimnasio_id", "rut");

-- CreateIndex
CREATE UNIQUE INDEX "socios_gimnasio_id_id_key" ON "socios"("gimnasio_id", "id");

-- CreateIndex
CREATE INDEX "membresias_gimnasio_id_vencimiento_idx" ON "membresias"("gimnasio_id", "vencimiento");

-- CreateIndex
CREATE INDEX "membresias_socio_id_idx" ON "membresias"("socio_id");

-- CreateIndex
CREATE UNIQUE INDEX "membresias_gimnasio_id_id_key" ON "membresias"("gimnasio_id", "id");

-- CreateIndex
CREATE INDEX "auditoria_gimnasio_id_creado_en_idx" ON "auditoria"("gimnasio_id", "creado_en" DESC);

-- CreateIndex
CREATE INDEX "auditoria_entidad_entidad_id_idx" ON "auditoria"("entidad", "entidad_id");

-- AddForeignKey
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id") REFERENCES "gimnasios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_reemplazada_por_fkey" FOREIGN KEY ("reemplazada_por") REFERENCES "sesiones"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tokens_recuperacion" ADD CONSTRAINT "tokens_recuperacion_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "planes" ADD CONSTRAINT "planes_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id") REFERENCES "gimnasios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "socios" ADD CONSTRAINT "socios_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id") REFERENCES "gimnasios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "membresias" ADD CONSTRAINT "membresias_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id") REFERENCES "gimnasios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "membresias" ADD CONSTRAINT "membresias_gimnasio_id_socio_id_fkey" FOREIGN KEY ("gimnasio_id", "socio_id") REFERENCES "socios"("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "membresias" ADD CONSTRAINT "membresias_gimnasio_id_plan_id_fkey" FOREIGN KEY ("gimnasio_id", "plan_id") REFERENCES "planes"("gimnasio_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "membresias" ADD CONSTRAINT "membresias_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_gimnasio_id_fkey" FOREIGN KEY ("gimnasio_id") REFERENCES "gimnasios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ---------------------------------------------------------------------------
-- Restricciones que Prisma no modela (escritas a mano; Prisma no las modifica).
-- ---------------------------------------------------------------------------

-- Formatos normalizados (los mismos de packages/shared): RUT "12345678-5",
-- teléfono chileno en E.164 y correo en minúsculas.
ALTER TABLE "gimnasios"
  ADD CONSTRAINT "gimnasios_nombre_check" CHECK (btrim("nombre") <> ''),
  ADD CONSTRAINT "gimnasios_rut_check" CHECK ("rut" IS NULL OR "rut" ~ '^[1-9][0-9]{0,7}-[0-9K]$'),
  ADD CONSTRAINT "gimnasios_telefono_check" CHECK ("telefono" ~ '^\+56[2-79][0-9]{8}$'),
  ADD CONSTRAINT "gimnasios_dias_aviso_check" CHECK ("dias_aviso" BETWEEN 1 AND 15),
  ADD CONSTRAINT "gimnasios_dias_gracia_check" CHECK ("dias_gracia" BETWEEN 0 AND 30);

-- Solo el superadmin no tiene gimnasio. Como la aplicación no puede modificar
-- gimnasio_id, nadie puede convertirse en superadmin desde la API.
ALTER TABLE "usuarios"
  ADD CONSTRAINT "usuarios_superadmin_sin_gimnasio_check" CHECK (("rol" = 'superadmin') = ("gimnasio_id" IS NULL)),
  ADD CONSTRAINT "usuarios_email_check" CHECK ("email" = lower(btrim("email")) AND "email" <> ''),
  ADD CONSTRAINT "usuarios_nombre_check" CHECK (btrim("nombre") <> ''),
  ADD CONSTRAINT "usuarios_intentos_fallidos_check" CHECK ("intentos_fallidos" >= 0);

ALTER TABLE "sesiones"
  ADD CONSTRAINT "sesiones_hash_check" CHECK ("refresh_token_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "sesiones_revocacion_check" CHECK (("revocada_en" IS NULL) = ("motivo_revocacion" IS NULL));

ALTER TABLE "tokens_recuperacion"
  ADD CONSTRAINT "tokens_recuperacion_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "planes"
  ADD CONSTRAINT "planes_nombre_check" CHECK (btrim("nombre") <> ''),
  ADD CONSTRAINT "planes_precio_check" CHECK ("precio" > 0),
  ADD CONSTRAINT "planes_duracion_dias_check" CHECK ("duracion_dias" > 0);

-- Consentimientos: aceptar un canal exige la fecha del consentimiento y el dato de
-- contacto. WhatsApp solo con celular.
ALTER TABLE "socios"
  ADD CONSTRAINT "socios_nombre_check" CHECK (btrim("nombre") <> '' AND btrim("apellido") <> ''),
  ADD CONSTRAINT "socios_rut_check" CHECK ("rut" ~ '^[1-9][0-9]{0,7}-[0-9K]$'),
  ADD CONSTRAINT "socios_telefono_check" CHECK ("telefono" ~ '^\+56[2-79][0-9]{8}$'),
  ADD CONSTRAINT "socios_email_check" CHECK ("email" IS NULL OR ("email" = lower(btrim("email")) AND "email" <> '')),
  ADD CONSTRAINT "socios_whatsapp_check" CHECK (NOT "acepta_whatsapp" OR ("acepta_whatsapp_en" IS NOT NULL AND "telefono" LIKE '+569%')),
  ADD CONSTRAINT "socios_correo_check" CHECK (NOT "acepta_correo" OR ("acepta_correo_en" IS NOT NULL AND "email" IS NOT NULL));

ALTER TABLE "membresias"
  ADD CONSTRAINT "membresias_fechas_check" CHECK ("vencimiento" >= "inicio");

-- Máximo una membresía no terminada por socio.
CREATE UNIQUE INDEX "membresias_una_no_terminada_por_socio" ON "membresias" ("socio_id") WHERE "estado" <> 'terminada';
