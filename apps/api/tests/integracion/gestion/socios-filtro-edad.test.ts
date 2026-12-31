import {
  fechaADate,
  hoyEnChile,
  sumarDias,
  ultimoNacimientoMayor,
  type FechaISO,
  type SocioResumen,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearSocio } from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

/** Un gimnasio con quien cumple 18 hoy, quien los cumple mañana y quien no tiene fecha. */
async function escenario() {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const cumpleHoy = ultimoNacimientoMayor(hoyEnChile());
  const socio = async (nacimiento: FechaISO | null) => {
    const creado = await crearSocio(migrador.prisma, gimnasio.id);
    await migrador.prisma.socio.update({
      where: { id: creado.id },
      data: { fechaNacimiento: nacimiento === null ? null : fechaADate(nacimiento) },
    });
    return creado.id;
  };
  return {
    token: accessTokenDe(await login(prueba.app, usuario.email)),
    mayor: await socio(cumpleHoy),
    menor: await socio(sumarDias(cumpleHoy, 1)),
    sinFecha: await socio(null),
  };
}

async function lista(token: string, consulta: string) {
  const respuesta = await prueba.app.inject({
    method: 'GET',
    url: `/v1/socios${consulta}`,
    remoteAddress: ipNueva(),
    headers: conToken(token),
  });
  expect(respuesta.statusCode, respuesta.body).toBe(200);
  const cuerpo = respuesta.json<{ socios: SocioResumen[]; total: number }>();
  return { total: cuerpo.total, ids: cuerpo.socios.map((s) => s.id).sort() };
}

describe('filtro Edad de la lista de socios', () => {
  it('separa a menores, mayores y sin fecha, sin cruzar gimnasios', async () => {
    const e = await escenario();
    await escenario();

    expect(await lista(e.token, '?edad=menor')).toEqual({ total: 1, ids: [e.menor] });
    expect(await lista(e.token, '?edad=mayor')).toEqual({ total: 1, ids: [e.mayor] });
    expect(await lista(e.token, '?edad=sin_fecha')).toEqual({ total: 1, ids: [e.sinFecha] });
    expect((await lista(e.token, '')).total).toBe(3);
  });

  it('rechaza un valor desconocido', async () => {
    const e = await escenario();
    const respuesta = await prueba.app.inject({
      method: 'GET',
      url: '/v1/socios?edad=adulto',
      remoteAddress: ipNueva(),
      headers: conToken(e.token),
    });
    expect(respuesta.statusCode).toBe(400);
  });
});
