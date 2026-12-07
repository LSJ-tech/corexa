import {
  calcularDigitoVerificador,
  fechaADate,
  hoyEnChile,
  sumarDias,
  type SocioDetalle,
} from '@corexa/shared';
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
import { crearMembresia, crearPlan, crearSocio, rutFicticio } from '../../apoyo/fabricas.js';

/** Socios sin apellido ni teléfono (diseño 2026-12-06, importación flexible). */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

async function nuevoGimnasio() {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  return {
    id: gimnasio.id,
    adminId: usuario.id,
    plan: await crearPlan(migrador.prisma, gimnasio.id),
    token: accessTokenDe(await login(prueba.app, usuario.email)),
  };
}

type Gimnasio = Awaited<ReturnType<typeof nuevoGimnasio>>;

const soloNombre = (g: Gimnasio, cambios: Record<string, unknown> = {}) =>
  migrador.prisma.socio.create({
    data: {
      gimnasioId: g.id,
      rut: rutFicticio(),
      nombre: 'Ana',
      apellido: '',
      telefono: null,
      ...cambios,
    },
  });

const pedir = (method: 'GET' | 'POST' | 'PUT', url: string, token: string, payload?: object) =>
  prueba.app.inject({
    method,
    url,
    headers: conToken(token),
    ...(payload === undefined ? {} : { payload }),
  });

const edicion = (socio: { rut: string; nombre: string }, cambios: object = {}) => ({
  rut: socio.rut,
  nombre: socio.nombre,
  apellido: '',
  telefono: null,
  email: null,
  fechaNacimiento: null,
  sexo: null,
  fechaIngreso: null,
  aceptaWhatsapp: false,
  aceptaCorreo: false,
  activo: true,
  ...cambios,
});

const camposConError = (cuerpo: string) =>
  (JSON.parse(cuerpo) as { error: { detalles?: { campo: string; mensaje: string }[] } }).error
    .detalles;

describe('la base', () => {
  it('guarda un socio solo con nombre', async () => {
    const g = await nuevoGimnasio();
    await expect(soloNombre(g)).resolves.toMatchObject({ apellido: '', telefono: null });
  });

  it('no acepta WhatsApp sin teléfono', async () => {
    const g = await nuevoGimnasio();
    await expect(
      soloNombre(g, { aceptaWhatsapp: true, aceptaWhatsappEn: new Date() }),
    ).rejects.toThrow(/socios_whatsapp_check/);
  });

  it('sigue exigiendo el nombre y no acepta un apellido de solo espacios', async () => {
    const g = await nuevoGimnasio();
    await expect(soloNombre(g, { nombre: ' ' })).rejects.toThrow(/socios_nombre_check/);
    await expect(soloNombre(g, { apellido: '  ' })).rejects.toThrow(/socios_nombre_check/);
  });
});

describe('editar y crear', () => {
  it('editar otro dato no obliga a completar apellido ni teléfono', async () => {
    const g = await nuevoGimnasio();
    const socio = await soloNombre(g);

    const respuesta = await pedir(
      'PUT',
      `/v1/socios/${socio.id}`,
      g.token,
      edicion(socio, { email: 'ana@example.com' }),
    );

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ socio: SocioDetalle }>().socio).toMatchObject({
      apellido: '',
      telefono: null,
      email: 'ana@example.com',
    });
  });

  it.each([
    [{ telefono: '+56912345678' }, 'apellido', 'El apellido es obligatorio.'],
    [{ apellido: 'Pérez' }, 'telefono', 'El teléfono es obligatorio.'],
  ])('no deja borrar un dato que ya existe (%j)', async (queda, campo, mensaje) => {
    const g = await nuevoGimnasio();
    const socio = await crearSocio(migrador.prisma, g.id);

    const respuesta = await pedir('PUT', `/v1/socios/${socio.id}`, g.token, edicion(socio, queda));

    expect(respuesta.statusCode).toBe(400);
    expect(camposConError(respuesta.body)).toEqual([{ campo, mensaje }]);
  });

  it.each([[{ apellido: '' }], [{ telefono: null }]])(
    'Nuevo socio los sigue exigiendo (%j)',
    async (falta) => {
      const g = await nuevoGimnasio();
      const { activo, ...alta } = edicion(
        { rut: rutFicticio(), nombre: 'Berta' },
        { apellido: 'Soto', telefono: '+56912345678', ...falta },
      );
      expect(activo).toBe(true);

      const respuesta = await pedir('POST', '/v1/socios', g.token, {
        ...alta,
        membresia: { planId: g.plan.id, inicio: hoyEnChile() },
      });

      expect(respuesta.statusCode).toBe(400);
    },
  );
});

describe('las listas y la eliminación', () => {
  it('un moroso sin teléfono ni apellido aparece en morosos, por cobrar y la exportación', async () => {
    const g = await nuevoGimnasio();
    const socio = await soloNombre(g);
    const membresia = await crearMembresia(migrador.prisma, {
      gimnasioId: g.id,
      socioId: socio.id,
      planId: g.plan.id,
      creadoPorId: g.adminId,
    });
    const hoy = hoyEnChile();
    await migrador.prisma.membresia.update({
      where: { id: membresia.id },
      data: {
        inicio: fechaADate(sumarDias(hoy, -90)),
        vencimiento: fechaADate(sumarDias(hoy, -60)),
      },
    });

    for (const [url, lista] of [
      ['/v1/morosos', 'morosos'],
      ['/v1/dashboard/por-cobrar', 'socios'],
    ] as const) {
      const respuesta = await pedir('GET', url, g.token);
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.json<Record<string, unknown[]>>()[lista]).toMatchObject([
        { id: socio.id, telefono: null },
      ]);
    }
    const excel = await pedir('GET', '/v1/exportaciones/socios', g.token);
    expect(excel.statusCode).toBe(200);
    const filas = await readXlsxFile(excel.rawPayload);
    expect(JSON.stringify(filas)).toContain('Ana');
  });

  it('con el RUT pendiente se confirma solo con el nombre, y se puede restaurar', async () => {
    const g = await nuevoGimnasio();
    const cuerpo = '88500001';
    // Dígito incorrecto a propósito, como los que entrega la base.
    const rut = `${cuerpo}-${calcularDigitoVerificador(cuerpo) === '0' ? '1' : '0'}`;
    const socio = await soloNombre(g, { rut, rutPendiente: true });

    const respuesta = await pedir('POST', `/v1/socios/${socio.id}/eliminar-datos`, g.token, {
      nombreCompleto: 'ana',
    });
    expect(respuesta.statusCode).toBe(200);

    const [restaurado] = await migrador.prisma.$queryRaw<{ r: string }[]>`
      SELECT restaurar_socio(id) AS r FROM socios_papelera WHERE socio_id = ${socio.id}::uuid`;
    expect(restaurado?.r).toBe('restaurado');
    await expect(
      migrador.prisma.socio.findUnique({ where: { id: socio.id } }),
    ).resolves.toMatchObject({ apellido: '', telefono: null });
  });
});
