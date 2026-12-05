import { fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import {
  crearGimnasioCompleto,
  crearSocio,
  crearUsuario,
  type GimnasioCompleto,
} from '../../apoyo/fabricas.js';

/**
 * Eliminar los datos de un socio también vacía el texto libre de sus solicitudes de aprobación
 * (motivos que pudieron nombrar a alguien), y la restauración lo devuelve.
 */
const bdApp = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await bdApp.cerrar();
  await migrador.cerrar();
});

async function conSolicitudes(g: GimnasioCompleto, socioId: string) {
  const entrenador = await crearUsuario(migrador.prisma, {
    gimnasioId: g.gimnasio.id,
    rol: 'entrenador',
  });
  const base = {
    gimnasioId: g.gimnasio.id,
    tipo: 'autorizar_ingreso',
    entidadId: socioId,
    socioId,
    solicitanteId: entrenador.id,
    expiraEn: new Date(Date.now() + 600_000),
  };
  const rechazada = await migrador.prisma.solicitudAprobacion.create({
    data: {
      ...base,
      motivo: 'Es el cuñado de Juan Pérez, vive en Avenida Siempre Viva 742',
      estado: 'rechazada',
      resueltaPorId: g.admin.id,
      resueltaEn: new Date(),
      motivoRechazo: 'Juan Pérez ya me avisó que no',
    },
  });
  return { rechazada };
}

const eliminar = (g: GimnasioCompleto, socioId: string) =>
  enContexto(
    bdApp.prisma,
    contextoDe(g.admin.id, g.gimnasio.id),
    (tx) => tx.$queryRaw<{ r: string }[]>`SELECT eliminar_datos_socio(${socioId}::uuid) AS r`,
  );

async function agregarHistorial(g: GimnasioCompleto) {
  await migrador.prisma.pago.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId: g.membresia.id,
      monto: 25_000,
      medio: 'efectivo',
      fechaPago: fechaADate(hoyEnChile()),
      registradoPorId: g.admin.id,
      vencimientoAnterior: g.membresia.vencimiento,
      vencimientoNuevo: new Date(g.membresia.vencimiento.getTime() + 30 * 86_400_000),
    },
  });
}

const restaurar = async (socioId: string) => {
  const [fila] = await migrador.prisma.$queryRaw<{ id: string }[]>`
    SELECT id::text FROM socios_papelera WHERE socio_id = ${socioId}::uuid`;
  await migrador.prisma.$queryRaw`SELECT restaurar_socio(${fila?.id ?? ''}::uuid)`;
};

describe.each([
  ['anonimizado (con historial)', true],
  ['borrado del todo (sin historial)', false],
])('socio %s', (_nombre, conHistorial) => {
  it('vacía los motivos de sus solicitudes, no toca las de otro socio y la restauración los devuelve', async () => {
    const g = await crearGimnasioCompleto(migrador.prisma);
    if (conHistorial) await agregarHistorial(g);
    const otroSocio = await crearSocio(migrador.prisma, g.gimnasio.id);
    const { rechazada } = await conSolicitudes(g, g.socio.id);
    const { rechazada: deOtro } = await conSolicitudes(g, otroSocio.id);

    await eliminar(g, g.socio.id);

    const despues = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({
      where: { id: rechazada.id },
    });
    expect(despues).toMatchObject({ motivo: '(eliminado)', motivoRechazo: '(eliminado)' });
    const intacta = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({
      where: { id: deOtro.id },
    });
    expect(intacta.motivo).toContain('Juan Pérez');

    await restaurar(g.socio.id);

    const restaurada = await migrador.prisma.solicitudAprobacion.findUniqueOrThrow({
      where: { id: rechazada.id },
    });
    expect(restaurada).toMatchObject({
      motivo: rechazada.motivo,
      motivoRechazo: rechazada.motivoRechazo,
    });
  });
});
