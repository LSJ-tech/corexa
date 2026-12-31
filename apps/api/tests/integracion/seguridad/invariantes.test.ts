import { afterAll, describe, expect, it } from 'vitest';
import { ErrorRolInseguro, verificarRolSeguro } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador } from '../../apoyo/bd.js';

/**
 * Invariantes de seguridad de la base de datos. Si un sprint futuro agrega una tabla
 * sin RLS, concede DELETE o permite cambiar gimnasio_id, estos tests fallan.
 */
const app = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

/** Tablas sin RLS, cada una con su justificación. */
const TABLAS_SIN_RLS = new Set([
  '_prisma_migrations', // historial de migraciones: la aplicación no tiene ningún permiso sobre ella
]);

describe('rol de la aplicación', () => {
  it('no puede saltarse RLS (verificarRolSeguro lo acepta)', async () => {
    await expect(verificarRolSeguro(app.prisma)).resolves.toBeUndefined();
  });

  it('verificarRolSeguro rechaza el rol dueño de las tablas', async () => {
    await expect(verificarRolSeguro(migrador.prisma)).rejects.toThrow(ErrorRolInseguro);
  });

  it('no puede desactivar RLS ni con row_security = off', async () => {
    await expect(
      app.prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL row_security = off');
        return tx.$queryRawUnsafe('SELECT id FROM socios');
      }),
    ).rejects.toThrow(/row-level security/);
  });

  it('no puede deshabilitar RLS de una tabla', async () => {
    await expect(
      app.prisma.$executeRawUnsafe('ALTER TABLE socios DISABLE ROW LEVEL SECURITY'),
    ).rejects.toThrow(/must be owner/);
  });

  it('no puede asumir el rol de migraciones', async () => {
    await expect(app.prisma.$executeRawUnsafe('SET ROLE corexa_migrador')).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('estructura de seguridad', () => {
  it('todas las tablas tienen RLS activo, salvo las justificadas', async () => {
    const tablas = await migrador.prisma.$queryRaw<{ tabla: string; rls: boolean }[]>`
      SELECT c.relname AS tabla, c.relrowsecurity AS rls
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`;

    const sinRls = tablas.filter((t) => !t.rls && !TABLAS_SIN_RLS.has(t.tabla)).map((t) => t.tabla);
    expect(tablas.length).toBeGreaterThan(5);
    expect(sinRls).toEqual([]);
  });

  it('toda tabla con gimnasio_id tiene políticas con USING y con WITH CHECK', async () => {
    const tablas = await migrador.prisma.$queryRaw<
      { tabla: string; con_using: boolean; con_check: boolean }[]
    >`
      SELECT c.table_name AS tabla,
             EXISTS (SELECT 1 FROM pg_policies p WHERE p.tablename = c.table_name
                     AND p.qual IS NOT NULL) AS con_using,
             EXISTS (SELECT 1 FROM pg_policies p WHERE p.tablename = c.table_name
                     AND (p.with_check IS NOT NULL OR (p.cmd = 'ALL' AND p.qual IS NOT NULL))) AS con_check
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = 'public' AND c.column_name = 'gimnasio_id'`;

    expect(tablas.map((t) => t.tabla).sort()).toEqual(
      [
        'aceptaciones_terminos',
        'ajustes_vencimiento',
        'activaciones_tablet',
        'asistencias',
        'auditoria',
        'autorizaciones',
        'avisos_corexa',
        'avisos_pago_suscripcion',
        'carteles_asistencia',
        'cobros_corexa',
        'cobros_en_linea',
        'codigos_datos',
        'contactos_rescate',
        'cuentas_cobro',
        'cuentas_whatsapp',
        'dispositivos_asistencia',
        'enlaces_pago',
        'envios_datos',
        'importaciones',
        'logos_gimnasio',
        'membresias',
        'mensajes_whatsapp',
        'pagos',
        'pagos_suscripcion',
        'planes',
        'recordatorios',
        'socios',
        'socios_papelera',
        'solicitudes_aprobacion',
        'solicitudes_plan',
        'suscripciones',
        'suscripciones_cobro',
        'suscripciones_push',
        'usuarios',
      ].sort(),
    );
    for (const tabla of tablas) {
      expect(tabla, `${tabla.tabla} sin USING`).toMatchObject({ con_using: true });
      expect(tabla, `${tabla.tabla} sin WITH CHECK`).toMatchObject({ con_check: true });
    }
  });

  // Una autorización se borra solo mientras no es de un socio (política de RLS).
  it('la aplicación solo borra los envíos de datos y sus peticiones, y no vacía ninguna tabla', async () => {
    const conPermiso = await app.prisma.$queryRaw<{ tabla: string }[]>`
      SELECT c.relname AS tabla
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND (has_table_privilege(current_user, c.oid, 'DELETE')
             OR has_table_privilege(current_user, c.oid, 'TRUNCATE'))
      ORDER BY 1`;
    expect(conPermiso).toEqual([{ tabla: 'autorizaciones' }, { tabla: 'envios_datos' }]);
    const vaciables = await app.prisma.$queryRaw<{ puede: boolean }[]>`
      SELECT has_table_privilege(current_user, t, 'TRUNCATE') AS puede
      FROM unnest(ARRAY['public.autorizaciones', 'public.envios_datos']) AS t`;
    expect(vaciables).toEqual([{ puede: false }, { puede: false }]);
  });

  it('la aplicación no puede modificar gimnasio_id en ninguna tabla', async () => {
    const columnas = await app.prisma.$queryRaw<{ tabla: string; puede: boolean }[]>`
      SELECT c.relname::text AS tabla,
             has_column_privilege(current_user, c.oid, a.attnum, 'UPDATE') AS puede
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND a.attname = 'gimnasio_id' AND NOT a.attisdropped`;
    expect(columnas).toHaveLength(34);
    expect(columnas.filter((c) => c.puede).map((c) => c.tabla)).toEqual([]);
  });

  it('la auditoría es inmutable: la aplicación no puede actualizar ninguna columna', async () => {
    const [fila] = await app.prisma.$queryRaw<{ puede: boolean }[]>`
      SELECT has_any_column_privilege(current_user, 'public.auditoria', 'UPDATE') AS puede`;
    expect(fila?.puede).toBe(false);
  });

  it('la aplicación no tiene acceso al historial de migraciones', async () => {
    await expect(app.prisma.$queryRawUnsafe('SELECT * FROM _prisma_migrations')).rejects.toThrow(
      /permission denied/,
    );
  });
});
