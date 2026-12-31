import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  calcularEstadoCobranza,
  dateAFecha,
  diferenciaEnDias,
  esCelular,
  esRutValido,
  hoyEnChile,
  normalizarTelefono,
  parsearFechaISO,
  type FechaISO,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GIMNASIOS, SUPERADMIN } from '../../../prisma/seed/datos.js';
import { sembrar, type ResumenGimnasio } from '../../../prisma/seed/sembrar.js';
import { enContexto } from '../../../src/lib/db/index.js';
import { verificarPassword } from '../../../src/lib/password.js';
import { ejecutarRecordatorios } from '../../../src/modules/recordatorios/ejecutar.js';
import { ENLACES_PRUEBA } from '../../apoyo/config.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { crearCobroCorexa, crearCuentaWhatsapp } from '../../apoyo/fabricas.js';
import { canalesFake } from '../../apoyo/canales.js';
import { conectarWhatsapp, envioWhatsappDePrueba } from '../../apoyo/whatsapp.js';

const HOY = parsearFechaISO('2026-11-26') as FechaISO;
const PASSWORD = 'clave-de-prueba-del-seed';

const migrador = conectarComoMigrador();
const app = conectarComoApp();
let primerResumen: ResumenGimnasio[];

beforeAll(async () => {
  primerResumen = await sembrar(migrador.prisma, { password: PASSWORD, hoy: HOY });
}, 120_000);

afterAll(async () => {
  await app.cerrar();
  await migrador.cerrar();
});

async function sociosDe(gimnasioId: string) {
  return migrador.prisma.socio.findMany({
    where: { gimnasioId },
    include: { membresias: true },
    orderBy: { rut: 'asc' },
  });
}

describe('seed de desarrollo', () => {
  it('crea dos gimnasios, un superadmin y un admin y un staff por gimnasio', async () => {
    const gimnasios = await migrador.prisma.gimnasio.findMany({
      where: { id: { in: GIMNASIOS.map((g) => g.id) } },
    });
    expect(gimnasios.map((g) => g.nombre).sort()).toEqual([
      'Gimnasio Cosmos',
      'Gimnasio Demo Norte',
    ]);

    const superadmin = await migrador.prisma.usuario.findUniqueOrThrow({
      where: { id: SUPERADMIN.id },
    });
    expect(superadmin).toMatchObject({ rol: 'superadmin', gimnasioId: null });

    for (const gimnasio of GIMNASIOS) {
      const usuarios = await migrador.prisma.usuario.findMany({
        where: { gimnasioId: gimnasio.id },
      });
      expect(usuarios.map((u) => u.rol).sort()).toEqual(['admin', 'staff']);
    }
  });

  it('todos los usuarios entran con SEED_PASSWORD (hash Argon2id)', async () => {
    const usuarios = await migrador.prisma.usuario.findMany({
      where: { OR: [{ id: SUPERADMIN.id }, { gimnasioId: { in: GIMNASIOS.map((g) => g.id) } }] },
    });
    expect(usuarios).toHaveLength(5);
    for (const usuario of usuarios) {
      expect(usuario.passwordHash).toMatch(/^\$argon2id\$/);
      await expect(verificarPassword(usuario.passwordHash, PASSWORD)).resolves.toBe(true);
    }
  });

  it('crea 20 socios por gimnasio con membresías en todos los estados de cobranza', () => {
    for (const resumen of primerResumen) {
      expect(resumen.socios).toBe(20);
      for (const estado of ['al_dia', 'por_vencer', 'vencido', 'moroso', 'congelado'] as const) {
        expect(resumen.porEstado[estado], `${resumen.nombre}: ${estado}`).toBeGreaterThan(0);
      }
    }
  });

  it('cubre los bordes de cada estado con la configuración de cada gimnasio', async () => {
    for (const gimnasio of GIMNASIOS) {
      const socios = await sociosDe(gimnasio.id);
      expect(socios).toHaveLength(20);

      const vigentes = socios.flatMap((s) => s.membresias.filter((m) => m.estado === 'activa'));
      const dias = new Set(vigentes.map((m) => diferenciaEnDias(dateAFecha(m.vencimiento), HOY)));
      const A = gimnasio.diasAviso;
      const G = gimnasio.diasGracia;
      for (const borde of [A + 1, A, 0, -1, -G, -(G + 1)]) {
        expect(dias.has(borde), `${gimnasio.nombre}: falta d = ${borde}`).toBe(true);
      }

      // El estado calculado desde la base coincide con el resumen del seed.
      const estados = socios.flatMap((s) =>
        s.membresias
          .filter((m) => m.estado !== 'terminada')
          .map((m) =>
            calcularEstadoCobranza({
              vencimiento: dateAFecha(m.vencimiento),
              hoy: HOY,
              estadoMembresia: m.estado,
              diasAviso: A,
              diasGracia: G,
            }),
          ),
      );
      const resumen = primerResumen.find((r) => r.id === gimnasio.id);
      expect(estados.filter((e) => e === 'moroso')).toHaveLength(resumen?.porEstado.moroso ?? -1);
      expect(estados.filter((e) => e === 'por_vencer')).toHaveLength(
        resumen?.porEstado.por_vencer ?? -1,
      );
    }
  });

  it('genera datos válidos y ficticios', async () => {
    for (const gimnasio of GIMNASIOS) {
      for (const socio of await sociosDe(gimnasio.id)) {
        expect(esRutValido(socio.rut)).toBe(true);
        expect(Number(socio.rut.split('-')[0])).toBeGreaterThanOrEqual(40_000_000);
        const telefono = socio.telefono ?? '';
        expect(normalizarTelefono(telefono)).toBe(telefono);
        if (socio.email !== null) expect(socio.email).toMatch(/^[a-z.0-9]+@example\.com$/);
        if (socio.aceptaWhatsapp) expect(esCelular(telefono)).toBe(true);
      }
    }
  });

  it('es reproducible: ejecutarlo otra vez deja exactamente los mismos socios', async () => {
    const antes = await Promise.all(GIMNASIOS.map((g) => sociosDe(g.id)));
    const segundoResumen = await sembrar(migrador.prisma, { password: PASSWORD, hoy: HOY });
    const despues = await Promise.all(GIMNASIOS.map((g) => sociosDe(g.id)));

    expect(segundoResumen).toEqual(primerResumen);
    const huella = (lista: typeof antes) =>
      lista.map((socios) => socios.map((s) => [s.rut, s.nombre, s.apellido, s.telefono, s.email]));
    expect(huella(despues)).toEqual(huella(antes));
  }, 120_000);

  it('se puede volver a sembrar después de registrar pagos, importaciones e ingresos', async () => {
    const gimnasioIds = GIMNASIOS.map((g) => g.id);
    for (const gimnasio of GIMNASIOS) {
      const membresia = await migrador.prisma.membresia.findFirstOrThrow({
        where: { gimnasioId: gimnasio.id, estado: 'activa' },
      });
      await migrador.prisma.pago.create({
        data: {
          gimnasioId: gimnasio.id,
          membresiaId: membresia.id,
          monto: 25_000,
          medio: 'efectivo',
          fechaPago: membresia.inicio,
          registradoPorId: gimnasio.staff.id,
          vencimientoAnterior: membresia.inicio,
          vencimientoNuevo: membresia.vencimiento,
          anulado: true,
          motivoAnulacion: 'Pago de prueba',
          anuladoPorId: gimnasio.admin.id,
          anuladoEn: new Date(),
        },
      });
      await migrador.prisma.contactoRescate.create({
        data: {
          gimnasioId: gimnasio.id,
          socioId: membresia.socioId,
          usuarioId: gimnasio.staff.id,
        },
      });
      await migrador.prisma.ajusteVencimiento.create({
        data: {
          gimnasioId: gimnasio.id,
          membresiaId: membresia.id,
          tipo: 'correccion',
          vencimientoAnterior: membresia.inicio,
          vencimientoNuevo: membresia.vencimiento,
          ingresos: 0,
          motivo: 'Ajuste de prueba',
          solicitadoPorId: gimnasio.staff.id,
          registradoPorId: gimnasio.admin.id,
        },
      });
      await crearCuentaWhatsapp(migrador.prisma, gimnasio.id, {
        encendida: true,
        conectadaPorId: gimnasio.admin.id,
      });
      await migrador.prisma.mensajeWhatsapp.create({
        data: { gimnasioId: gimnasio.id, nombre: 'aviso_de_prueba' },
      });
      await migrador.prisma.codigoDatos.create({
        data: {
          gimnasioId: gimnasio.id,
          codigo: gimnasio.id.replaceAll('-', '').slice(-22),
          creadoPorId: gimnasio.admin.id,
        },
      });
      await migrador.prisma.envioDatos.create({
        data: {
          gimnasioId: gimnasio.id,
          rut: '11111111-1',
          nombre: 'Persona',
          apellido: 'De Prueba',
          telefono: '+56987654321',
          aceptaWhatsapp: false,
          aceptaCorreo: false,
        },
      });
      await migrador.prisma.importacion.create({
        data: {
          gimnasioId: gimnasio.id,
          archivo: 'socios.xlsx',
          filasOk: 1,
          filasError: 0,
          filasOmitidas: 0,
          detalleErrores: [],
          creadoPorId: gimnasio.admin.id,
        },
      });
      await migrador.prisma.activacionTablet.create({
        data: {
          gimnasioId: gimnasio.id,
          nombre: 'Entrada',
          codigoHash: gimnasio.id.replaceAll('-', '').repeat(2),
          creadoPorId: gimnasio.admin.id,
          venceEn: new Date(),
        },
      });
      const tablet = await migrador.prisma.dispositivoAsistencia.create({
        data: {
          gimnasioId: gimnasio.id,
          nombre: 'Entrada',
          tokenHash: gimnasio.id.replaceAll('-', '').repeat(2),
          creadoPorId: gimnasio.admin.id,
        },
      });
      await migrador.prisma.asistencia.create({
        data: {
          gimnasioId: gimnasio.id,
          socioId: membresia.socioId,
          registradoEn: new Date(),
          fecha: membresia.inicio,
          origen: 'tablet',
          dispositivoId: tablet.id,
          estadoCobranza: 'al_dia',
        },
      });
      const pagoEnLinea = await migrador.prisma.pagoSuscripcion.create({
        data: {
          gimnasioId: gimnasio.id,
          monto: 39_990,
          meses: 1,
          fechaPago: membresia.inicio,
          vigenteHasta: membresia.vencimiento,
          enLinea: true,
        },
      });
      await crearCobroCorexa(migrador.prisma, {
        gimnasioId: gimnasio.id,
        creadoPorId: gimnasio.admin.id,
        estado: 'aplicado',
        pagoId: pagoEnLinea.id,
      });
    }

    await expect(sembrar(migrador.prisma, { password: PASSWORD, hoy: HOY })).resolves.toEqual(
      primerResumen,
    );

    const deLosGimnasios = { where: { gimnasioId: { in: gimnasioIds } } };
    await expect(migrador.prisma.pago.count(deLosGimnasios)).resolves.toBe(0);
    await expect(migrador.prisma.importacion.count(deLosGimnasios)).resolves.toBe(0);
    await expect(migrador.prisma.asistencia.count(deLosGimnasios)).resolves.toBe(0);
    await expect(migrador.prisma.activacionTablet.count(deLosGimnasios)).resolves.toBe(0);
    await expect(migrador.prisma.cobroCorexa.count(deLosGimnasios)).resolves.toBe(0);
    await expect(migrador.prisma.envioDatos.count(deLosGimnasios)).resolves.toBe(0);
    await expect(migrador.prisma.cuentaWhatsapp.count(deLosGimnasios)).resolves.toBe(0);
    await expect(migrador.prisma.mensajeWhatsapp.count(deLosGimnasios)).resolves.toBe(0);
  }, 120_000);

  it('los datos del seed quedan aislados por gimnasio (RLS)', async () => {
    const [cosmos, norte] = GIMNASIOS;
    if (!cosmos || !norte) throw new Error('Faltan gimnasios en el seed.');
    const socios = await enContexto(app.prisma, contextoDe(cosmos.admin.id, cosmos.id), (tx) =>
      tx.socio.findMany({ where: { gimnasioId: { in: [cosmos.id, norte.id] } } }),
    );
    expect(socios).toHaveLength(20);
    expect(socios.every((s) => s.gimnasioId === cosmos.id)).toBe(true);
  });

  it('el job en modo fake genera exactamente los avisos esperados y no los repite', async () => {
    const hoy = hoyEnChile();
    await sembrar(migrador.prisma, { password: PASSWORD, hoy });
    // El job recorre todos los gimnasios activos: aquí solo interesan los del seed.
    const ids = GIMNASIOS.map((g) => g.id);
    await migrador.prisma.gimnasio.updateMany({
      where: { id: { notIn: ids } },
      data: { activo: false },
    });
    const canales = canalesFake();
    const whatsapp = envioWhatsappDePrueba();
    await Promise.all(ids.map((id) => conectarWhatsapp(migrador.prisma, id)));
    // 15:00 UTC son las 11:00 o las 12:00 en Chile, dentro de la ventana.
    const ejecutar = () =>
      ejecutarRecordatorios({
        prisma: app.prisma,
        enlaces: ENLACES_PRUEBA,
        canales,
        whatsapp,
        ahora: new Date(`${hoy}T15:00:00Z`),
        bloquear: () => app.intentarBloqueo('prueba:seed'),
      });

    const primera = await ejecutar();

    // Por gimnasio: 4 por vencer, 3 vencidos y 4 morosos. Los avisos del plan van por correo:
    // a quien no tiene correo autorizado le quedan omitidos.
    expect(primera.estado).toBe('completada');
    expect(primera.resumen).toMatchObject({
      generados: 22,
      enviados: 12,
      omitidos: 10,
      fallidos: 0,
      errores: 0,
    });
    for (const gimnasio of GIMNASIOS) {
      const filas = await migrador.prisma.recordatorio.findMany({
        where: { gimnasioId: gimnasio.id },
      });
      const conteo: Record<string, number> = {};
      for (const fila of filas) {
        const clave = `${fila.tipo} ${fila.estado}`;
        conteo[clave] = (conteo[clave] ?? 0) + 1;
      }
      expect(conteo).toEqual({
        'preventivo enviado': 2,
        'preventivo omitido': 2,
        'vencido enviado': 2,
        'vencido omitido': 1,
        'moroso enviado': 2,
        'moroso omitido': 2,
      });
    }

    expect(whatsapp.proveedor.enviados).toEqual([]);

    // La segunda pasada suma el refuerzo de quien vence hoy y solo tiene WhatsApp.
    const segunda = await ejecutar();
    expect(segunda.resumen).toMatchObject({ generados: 2, enviados: 2, omitidos: 0 });
    const tercera = await ejecutar();
    expect(tercera.resumen).toMatchObject({ generados: 0, enviados: 0, omitidos: 0 });
    expect(whatsapp.proveedor.enviados.map((m) => m.mensaje)).toEqual([
      'corexa_vence_hoy_v1',
      'corexa_vence_hoy_v1',
    ]);
    expect(canales.correo.enviados).toHaveLength(12);

    // El seed borra también los recordatorios: se puede volver a sembrar.
    await sembrar(migrador.prisma, { password: PASSWORD, hoy: HOY });
    await expect(
      migrador.prisma.recordatorio.count({ where: { gimnasioId: { in: ids } } }),
    ).resolves.toBe(0);
  }, 120_000);

  it('se puede volver a sembrar con enlaces de recuperación pendientes y usados', async () => {
    const emails = [SUPERADMIN.email, ...GIMNASIOS.map((g) => g.admin.email)];
    const usuarios = await migrador.prisma.usuario.findMany({ where: { email: { in: emails } } });
    const expiraEn = new Date(Date.now() + 30 * 60_000);
    await migrador.prisma.tokenRecuperacion.createMany({
      data: usuarios.flatMap((usuario) =>
        [null, new Date()].map((usadoEn) => ({
          usuarioId: usuario.id,
          tokenHash: randomBytes(32).toString('hex'),
          expiraEn,
          usadoEn,
        })),
      ),
    });

    await sembrar(migrador.prisma, { password: PASSWORD, hoy: HOY });

    // Los de los gimnasios se borran; el del superadmin pendiente queda sin efecto.
    await expect(
      migrador.prisma.tokenRecuperacion.count({
        where: { usuarioId: { in: usuarios.map((u) => u.id) }, usadoEn: null },
      }),
    ).resolves.toBe(0);
  }, 120_000);

  it('se niega a correr con NODE_ENV=production', () => {
    let salida = '';
    try {
      execFileSync(process.execPath, ['--import', 'tsx', 'prisma/seed/seed.ts'], {
        cwd: fileURLToPath(new URL('../../..', import.meta.url)),
        env: { ...process.env, NODE_ENV: 'production', SEED_PASSWORD: PASSWORD },
        stdio: 'pipe',
      });
    } catch (error) {
      salida = String((error as { stderr?: Buffer }).stderr);
    }
    expect(salida).toContain('nunca se ejecuta en producción');
  });
});
