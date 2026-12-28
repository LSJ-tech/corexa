import { fechaADate, hoyEnChile } from '@corexa/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { enContexto } from '../../../src/lib/db/index.js';
import { purgarPapeleraSocios } from '../../../src/lib/db/sin-contexto.js';
import { purgarYRegistrar } from '../../../src/modules/purgas/purgar.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { crearGimnasioCompleto, type GimnasioCompleto } from '../../apoyo/fabricas.js';

/** La papelera de socios se vacía sola a los 7 días (diseño 2026-12-03). */
const bdApp = conectarComoApp();
const migrador = conectarComoMigrador();

afterAll(async () => {
  await bdApp.cerrar();
  await migrador.cerrar();
});

/** Un socio ya eliminado (con un pago, así queda anonimizado) y su fila en la papelera. */
async function eliminado(): Promise<GimnasioCompleto> {
  const g = await crearGimnasioCompleto(migrador.prisma);
  await migrador.prisma.pago.create({
    data: {
      gimnasioId: g.gimnasio.id,
      membresiaId: g.membresia.id,
      monto: 25_000,
      medio: 'efectivo',
      fechaPago: fechaADate(hoyEnChile()),
      registradoPorId: g.admin.id,
      vencimientoAnterior: g.membresia.vencimiento,
      vencimientoNuevo: new Date(g.membresia.vencimiento.getTime() + 86_400_000),
    },
  });
  await enContexto(
    bdApp.prisma,
    contextoDe(g.admin.id, g.gimnasio.id),
    (tx) => tx.$queryRaw`SELECT eliminar_datos_socio(${g.socio.id}::uuid)`,
  );
  return g;
}

const enPapelera = (socioId: string) =>
  migrador.prisma.$queryRaw<{ id: string }[]>`
    SELECT id::text FROM socios_papelera WHERE socio_id = ${socioId}::uuid`;

const vencer = (socioId: string) =>
  migrador.prisma.$executeRaw`
    UPDATE socios_papelera SET purgar_en = now() - interval '1 minute'
    WHERE socio_id = ${socioId}::uuid`;

describe('purga de la papelera', () => {
  it('purgarPapeleraSocios borra solo lo vencido y devuelve cuántas', async () => {
    const vencido = await eliminado();
    const vigente = await eliminado();
    await vencer(vencido.socio.id);

    const cantidad = await purgarPapeleraSocios(bdApp.prisma);

    expect(cantidad).toBeGreaterThanOrEqual(1);
    expect(await enPapelera(vencido.socio.id)).toHaveLength(0);
    expect(await enPapelera(vigente.socio.id)).toHaveLength(1);
  });

  /** Purga lo que haya quedado de otras pruebas, para mirar solo lo propio. */
  const vaciar = () => purgarYRegistrar(bdApp.prisma, () => {});

  it('purgarYRegistrar deja constancia con la cantidad y sin datos personales', async () => {
    await vaciar();
    const g = await eliminado();
    await vencer(g.socio.id);
    const eventos: Record<string, unknown>[] = [];

    const fallas = await purgarYRegistrar(bdApp.prisma, (evento) => eventos.push(evento));

    expect(fallas).toEqual([]);
    expect(eventos).toEqual([{ evento: 'papelera_purgada', cantidad: 1 }]);
    expect(JSON.stringify(eventos)).not.toContain(g.socio.rut);
  });

  it('sin nada vencido no registra nada', async () => {
    await eliminado();
    await vaciar();
    const eventos: Record<string, unknown>[] = [];

    const fallas = await purgarYRegistrar(bdApp.prisma, (evento) => eventos.push(evento));

    expect(fallas).toEqual([]);
    expect(eventos).toEqual([]);
  });
});
