import {
  ACCIONES_AUDITORIA,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type ListaMorosos,
  type SocioDetalle,
} from '@corexa/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoApp, conectarComoMigrador, contextoDe } from '../../apoyo/bd.js';
import { crearMembresia, crearPlan, crearSocio, crearUsuario } from '../../apoyo/fabricas.js';
import { enContexto, type ClienteTx } from '../../../src/lib/db/index.js';
import { hashearPassword } from '../../../src/lib/password.js';

const migrador = conectarComoMigrador();
const bdApp = conectarComoApp();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await bdApp.cerrar();
  await migrador.cerrar();
});

async function gimnasioConSesiones() {
  const { gimnasio, usuario: admin } = await crearUsuarioConPassword(migrador.prisma, {
    rol: 'admin',
  });
  const staff = await crearUsuario(migrador.prisma, { gimnasioId: gimnasio.id, rol: 'entrenador' });
  await migrador.prisma.usuario.update({
    where: { id: staff.id },
    data: { passwordHash: await hashearPassword(PASSWORD_DE_PRUEBA) },
  });
  return {
    gimnasio,
    admin,
    tokenAdmin: accessTokenDe(await login(prueba.app, admin.email)),
    tokenStaff: accessTokenDe(await login(prueba.app, staff.email)),
  };
}

const pedir = (url: string, token: string) =>
  prueba.app.inject({ method: 'GET', url, headers: conToken(token) });

const leer = (token: string) => pedir('/v1/configuracion', token);

const guardar = (token: string, payload: object) =>
  prueba.app.inject({
    method: 'PATCH',
    url: '/v1/configuracion',
    headers: conToken(token),
    payload,
  });

const guardado = (id: string) => migrador.prisma.gimnasio.findUniqueOrThrow({ where: { id } });

const auditorias = (gimnasioId: string) =>
  migrador.prisma.auditoria.findMany({
    where: { gimnasioId, accion: ACCIONES_AUDITORIA.CONFIGURACION_EDITAR },
  });

describe('configuración del gimnasio', () => {
  it('el admin la lee y la cambia, con auditoría de antes y después', async () => {
    const g = await gimnasioConSesiones();
    expect((await leer(g.tokenAdmin)).json()).toEqual({
      configuracion: { diasAviso: 3, diasGracia: 5, bloquearIngresoConDeuda: false },
    });

    const respuesta = await guardar(g.tokenAdmin, { diasAviso: 7, diasGracia: 0 });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json()).toEqual({
      configuracion: { diasAviso: 7, diasGracia: 0, bloquearIngresoConDeuda: false },
    });
    expect((await leer(g.tokenAdmin)).json()).toEqual(respuesta.json());
    expect(await guardado(g.gimnasio.id)).toMatchObject({
      diasAviso: 7,
      diasGracia: 0,
      nombre: g.gimnasio.nombre,
      activo: true,
    });
    const registros = await auditorias(g.gimnasio.id);
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({
      usuarioId: g.admin.id,
      entidad: 'gimnasio',
      entidadId: g.gimnasio.id,
      datos: { diasAviso: { antes: 3, despues: 7 }, diasGracia: { antes: 5, despues: 0 } },
    });
  });

  it('solo cambia el gimnasio de la sesión', async () => {
    const a = await gimnasioConSesiones();
    const b = await gimnasioConSesiones();

    expect((await guardar(a.tokenAdmin, { diasAviso: 10, diasGracia: 10 })).statusCode).toBe(200);
    const conOtro = await guardar(a.tokenAdmin, {
      diasAviso: 11,
      diasGracia: 11,
      gimnasioId: b.gimnasio.id,
    });

    expect(conOtro.statusCode).toBe(400);
    expect(await guardado(b.gimnasio.id)).toMatchObject({ diasAviso: 3, diasGracia: 5 });
    expect((await leer(b.tokenAdmin)).json()).toEqual({
      configuracion: { diasAviso: 3, diasGracia: 5, bloquearIngresoConDeuda: false },
    });
    expect(await auditorias(b.gimnasio.id)).toHaveLength(0);
  });

  it('el entrenador no puede verla ni cambiarla, y sin sesión tampoco', async () => {
    const g = await gimnasioConSesiones();

    expect((await leer(g.tokenStaff)).statusCode).toBe(403);
    expect((await guardar(g.tokenStaff, { diasAviso: 5, diasGracia: 5 })).statusCode).toBe(403);
    const sinSesion = await prueba.app.inject({ method: 'GET', url: '/v1/configuracion' });
    expect(sinSesion.statusCode).toBe(401);
    expect(await guardado(g.gimnasio.id)).toMatchObject({ diasAviso: 3, diasGracia: 5 });
  });

  it.each([
    { diasAviso: 1, diasGracia: 0 },
    { diasAviso: 15, diasGracia: 30 },
  ])('acepta los bordes %o', async (datos) => {
    const g = await gimnasioConSesiones();
    expect((await guardar(g.tokenAdmin, datos)).statusCode).toBe(200);
    expect(await guardado(g.gimnasio.id)).toMatchObject(datos);
  });

  it.each([
    { diasAviso: 0, diasGracia: 5 },
    { diasAviso: 16, diasGracia: 5 },
    { diasAviso: 3, diasGracia: -1 },
    { diasAviso: 3, diasGracia: 31 },
    { diasAviso: 2.5, diasGracia: 5 },
    { diasAviso: '3', diasGracia: 5 },
    { diasAviso: 3 },
    { diasAviso: 3, diasGracia: 5, activo: false },
    { diasAviso: 3, diasGracia: 5, nombre: 'Otro nombre' },
  ])('rechaza %o sin guardar nada', async (datos) => {
    const g = await gimnasioConSesiones();
    expect((await guardar(g.tokenAdmin, datos)).statusCode).toBe(400);
    expect(await guardado(g.gimnasio.id)).toMatchObject({
      diasAviso: 3,
      diasGracia: 5,
      activo: true,
      nombre: g.gimnasio.nombre,
    });
    expect(await auditorias(g.gimnasio.id)).toHaveLength(0);
  });

  it('cambiar los días cambia los estados y la lista de morosos', async () => {
    const g = await gimnasioConSesiones();
    const plan = await crearPlan(migrador.prisma, g.gimnasio.id);
    const socioQueVenceEn = async (dias: number) => {
      const socio = await crearSocio(migrador.prisma, g.gimnasio.id);
      const membresia = await crearMembresia(migrador.prisma, {
        gimnasioId: g.gimnasio.id,
        socioId: socio.id,
        planId: plan.id,
        creadoPorId: g.admin.id,
      });
      const vencimiento = sumarDias(hoyEnChile(), dias);
      await migrador.prisma.membresia.update({
        where: { id: membresia.id },
        data: {
          inicio: fechaADate(sumarDias(vencimiento, -30)),
          vencimiento: fechaADate(vencimiento),
        },
      });
      return socio.id;
    };
    const porVencer = await socioQueVenceEn(5);
    const atrasado = await socioQueVenceEn(-4);
    const estado = async (id: string) =>
      (await pedir(`/v1/socios/${id}`, g.tokenAdmin)).json<{ socio: SocioDetalle }>().socio
        .estadoCobranza;
    const idsMorosos = async () =>
      (await pedir('/v1/morosos', g.tokenAdmin)).json<ListaMorosos>().morosos.map((m) => m.id);

    expect(await estado(porVencer)).toBe('al_dia');
    expect(await estado(atrasado)).toBe('vencido');
    expect(await idsMorosos()).toEqual([]);

    await guardar(g.tokenAdmin, { diasAviso: 5, diasGracia: 3 });

    expect(await estado(porVencer)).toBe('por_vencer');
    expect(await estado(atrasado)).toBe('moroso');
    expect(await idsMorosos()).toEqual([atrasado]);
  });
});

/** Permisos en la base, con el rol de la aplicación y el contexto de un admin. */
describe('configuración: permisos en la base', () => {
  const comoAdmin = <T>(
    g: { gimnasio: { id: string }; admin: { id: string } },
    operacion: (tx: ClienteTx) => Promise<T>,
  ) => enContexto(bdApp.prisma, contextoDe(g.admin.id, g.gimnasio.id), operacion);

  it.each([
    { nombre: 'Nombre cambiado' },
    { activo: false },
    { rut: '11111111-1' },
    { telefono: '+56229999999' },
  ])('un admin no puede cambiar %o con un UPDATE directo', async (cambio) => {
    const g = await gimnasioConSesiones();

    const resultado = await comoAdmin(g, (tx) =>
      tx.gimnasio.updateMany({ where: { id: g.gimnasio.id }, data: cambio }),
    );

    expect(resultado.count).toBe(0);
    expect(await guardado(g.gimnasio.id)).toMatchObject({
      nombre: g.gimnasio.nombre,
      activo: true,
      rut: null,
      telefono: g.gimnasio.telefono,
    });
  });

  it('los días no se pueden cambiar con un UPDATE directo: solo por la función', async () => {
    const g = await gimnasioConSesiones();

    await expect(
      comoAdmin(
        g,
        (tx) =>
          tx.$executeRaw`UPDATE gimnasios SET dias_aviso = 9 WHERE id = ${g.gimnasio.id}::uuid`,
      ),
    ).rejects.toThrow(/permission denied|permiso denegado/);
    expect((await guardado(g.gimnasio.id)).diasAviso).toBe(3);
  });

  it('la función solo toca el gimnasio del contexto, y sin gimnasio no toca ninguno', async () => {
    const a = await gimnasioConSesiones();
    const b = await gimnasioConSesiones();

    await comoAdmin(a, (tx) => tx.$queryRaw`SELECT * FROM guardar_configuracion(8, 9)`);
    const sinGimnasio = await enContexto(
      bdApp.prisma,
      contextoDe(a.admin.id, null),
      (tx) => tx.$queryRaw<unknown[]>`SELECT * FROM guardar_configuracion(12, 12)`,
    );

    expect(sinGimnasio).toEqual([]);
    expect(await guardado(a.gimnasio.id)).toMatchObject({ diasAviso: 8, diasGracia: 9 });
    expect(await guardado(b.gimnasio.id)).toMatchObject({ diasAviso: 3, diasGracia: 5 });
  });

  it('la función respeta los rangos y no es pública', async () => {
    const g = await gimnasioConSesiones();

    await expect(
      comoAdmin(g, (tx) => tx.$queryRaw`SELECT * FROM guardar_configuracion(16, 5)`),
    ).rejects.toThrow(/dias_aviso_check/);
    const [permisos] = await migrador.prisma.$queryRaw<{ publica: boolean; app: boolean }[]>`
      SELECT EXISTS (
               SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
               WHERE p.proname = 'guardar_configuracion' AND a.grantee = 0
             ) AS "publica",
             has_function_privilege(
               'corexa_aplicacion', 'guardar_configuracion(integer, integer)', 'EXECUTE'
             ) AS "app"`;
    expect(permisos).toEqual({ publica: false, app: true });
  });
});
