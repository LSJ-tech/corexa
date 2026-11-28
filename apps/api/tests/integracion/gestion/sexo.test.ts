import { hoyEnChile, type SocioDetalle } from '@corexa/shared';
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
import { crearPlan, rutFicticio } from '../../apoyo/fabricas.js';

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
  const pedir = (metodo: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
    prueba.app.inject({
      method: metodo,
      url,
      headers: conToken(token),
      ...(payload ? { payload } : {}),
    });
  const datos = (extra: object = {}) => ({
    rut: rutFicticio(),
    nombre: 'Camila',
    apellido: 'Rojas',
    telefono: '+56912345678',
    email: null,
    fechaNacimiento: null,
    aceptaWhatsapp: false,
    aceptaCorreo: false,
    ...extra,
  });
  const crear = (extra: object = {}) =>
    pedir('POST', '/v1/socios', {
      ...datos(extra),
      membresia: { planId: plan.id, inicio: hoyEnChile() },
    });
  return { pedir, datos, crear };
}

const socioDe = (respuesta: Awaited<ReturnType<AppDePrueba['app']['inject']>>) =>
  respuesta.json<{ socio: SocioDetalle }>().socio;

describe('sexo del socio', () => {
  it('es opcional, se edita y sale en el Excel', async () => {
    const e = await escenario();
    const sin = await e.crear();
    expect(sin.statusCode).toBe(201);
    expect(socioDe(sin).sexo).toBeNull();

    const con = await e.crear({ sexo: 'femenino' });
    expect(socioDe(con).sexo).toBe('femenino');

    const editado = await e.pedir('PUT', `/v1/socios/${socioDe(con).id}`, {
      ...e.datos({ rut: socioDe(con).rut, sexo: 'no_indica' }),
      activo: true,
    });
    expect(socioDe(editado).sexo).toBe('no_indica');

    const excel = await e.pedir('GET', '/v1/exportaciones/socios');
    const [socios] = await readXlsxFile(excel.rawPayload);
    expect(socios?.data.flat()).toContain('Prefiere no decir');
  });

  it('rechaza un valor que no está en la lista', async () => {
    const e = await escenario();
    expect((await e.crear({ sexo: 'x' })).statusCode).toBe(400);
  });
});
