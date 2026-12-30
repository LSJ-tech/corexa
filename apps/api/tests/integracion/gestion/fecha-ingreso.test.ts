import { hoyEnChile, sumarDias, type ResumenDashboard, type SocioDetalle } from '@corexa/shared';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearPlan, crearSocio, rutFicticio } from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

async function escenario() {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const plan = await crearPlan(migrador.prisma, gimnasio.id);
  const token = accessTokenDe(await login(prueba.app, usuario.email));
  const pedir = (metodo: 'GET' | 'POST', url: string, payload?: object) =>
    prueba.app.inject({
      method: metodo,
      url,
      headers: conToken(token),
      ...(payload ? { payload } : {}),
    });
  const crear = (fechaIngreso?: string) =>
    pedir('POST', '/v1/socios', {
      rut: rutFicticio(),
      nombre: 'Camila',
      apellido: 'Rojas',
      telefono: '+56912345678',
      email: null,
      fechaNacimiento: null,
      aceptaWhatsapp: false,
      aceptaCorreo: false,
      membresia: { planId: plan.id, inicio: hoyEnChile() },
      ...(fechaIngreso === undefined ? {} : { fechaIngreso }),
    });
  return { gimnasio, pedir, crear };
}

describe('fecha de ingreso', () => {
  it('es opcional, se muestra y sale en el Excel', async () => {
    const e = await escenario();
    const sin = await e.crear();
    expect(sin.json<{ socio: SocioDetalle }>().socio.fechaIngreso).toBeNull();
    const con = await e.crear('2024-03-15');
    expect(con.json<{ socio: SocioDetalle }>().socio.fechaIngreso).toBe('2024-03-15');

    const excel = await e.pedir('GET', '/v1/exportaciones/socios');
    const [socios] = await readXlsxFile(excel.rawPayload);
    expect(socios?.data.flat()).toContainEqual(new Date('2024-03-15T00:00:00Z'));
  });

  it('no puede ser futura', async () => {
    const e = await escenario();
    expect((await e.crear(sumarDias(hoyEnChile(), 1))).statusCode).toBe(400);
  });

  it('el Dashboard cuenta a quienes ingresaron este mes, no a los registrados', async () => {
    const e = await escenario();
    await e.crear(hoyEnChile());
    await e.crear('2024-03-15');
    await crearSocio(migrador.prisma, e.gimnasio.id);

    const resumen = (await e.pedir('GET', '/v1/dashboard')).json<ResumenDashboard>();

    expect(resumen.sociosNuevosMes).toBe(1);
  });
});
