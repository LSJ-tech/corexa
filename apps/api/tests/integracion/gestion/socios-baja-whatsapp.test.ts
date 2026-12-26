import { ACCIONES_AUDITORIA, type SocioDetalle } from '@corexa/shared';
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

/** Una BAJA de WhatsApp no se revierte desde la ficha sin que recepción lo confirme. */
const migrador = conectarComoMigrador();
let prueba: AppDePrueba;

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

/** 23:30 del 4 de mayo en Chile (UTC-4), aunque en UTC ya sea el 5. */
const BAJA = new Date('2026-05-05T03:30:00Z');

async function escenario(baja: Date | null = BAJA) {
  const { gimnasio, usuario } = await crearUsuarioConPassword(migrador.prisma, { rol: 'admin' });
  const creado = await crearSocio(migrador.prisma, gimnasio.id);
  const socio = await migrador.prisma.socio.update({
    where: { id: creado.id },
    data: { telefono: '+56911112222', whatsappBajaEn: baja },
  });
  const token = accessTokenDe(await login(prueba.app, usuario.email));
  return { gimnasio, socio, token };
}

type Escenario = Awaited<ReturnType<typeof escenario>>;

function editar({ socio, token }: Escenario, extra: object) {
  return prueba.app.inject({
    method: 'PUT',
    url: `/v1/socios/${socio.id}`,
    remoteAddress: ipNueva(),
    headers: conToken(token),
    payload: {
      rut: socio.rut,
      nombre: socio.nombre,
      apellido: socio.apellido,
      telefono: socio.telefono,
      email: 'ana@example.com',
      aceptaWhatsapp: true,
      aceptaCorreo: false,
      activo: true,
      ...extra,
    },
  });
}

const enBase = ({ socio }: Escenario) =>
  migrador.prisma.socio.findUniqueOrThrow({ where: { id: socio.id } });
const ediciones = ({ gimnasio }: Escenario) =>
  migrador.prisma.auditoria.findMany({
    where: { gimnasioId: gimnasio.id, accion: ACCIONES_AUDITORIA.SOCIO_EDITAR },
  });

describe('PUT /v1/socios/:id con una BAJA de WhatsApp', () => {
  it('sin confirmar responde 409 con la fecha de Chile y no guarda nada', async () => {
    const e = await escenario();

    const respuesta = await editar(e, {});

    expect(respuesta.statusCode).toBe(409);
    expect(respuesta.json()).toMatchObject({
      error: {
        codigo: 'SOCIO_PIDIO_BAJA',
        mensaje:
          'El socio respondió BAJA el 04-05-2026. Vuelve a marcar WhatsApp solo si te lo pidió.',
      },
    });
    expect(await enBase(e)).toMatchObject({
      aceptaWhatsapp: false,
      whatsappBajaEn: BAJA,
      email: e.socio.email,
    });
    expect(await ediciones(e)).toEqual([]);
  });

  it('confirmando guarda, limpia la baja y queda en la auditoría', async () => {
    const e = await escenario();

    const respuesta = await editar(e, { confirmarPermisoWhatsapp: true });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ socio: SocioDetalle }>().socio.whatsappBajaEn).toBeNull();
    const socio = await enBase(e);
    expect(socio).toMatchObject({ aceptaWhatsapp: true, whatsappBajaEn: null });
    expect(socio.aceptaWhatsappEn).not.toBeNull();
    const [evento] = await ediciones(e);
    expect(evento?.datos).toMatchObject({ permisoWhatsappConfirmado: true });
  });

  it('sin marcar WhatsApp guarda lo demás y conserva la baja', async () => {
    const e = await escenario();

    const respuesta = await editar(e, { aceptaWhatsapp: false });

    expect(respuesta.statusCode).toBe(200);
    expect(respuesta.json<{ socio: SocioDetalle }>().socio.whatsappBajaEn).toBe(BAJA.toISOString());
    expect(await enBase(e)).toMatchObject({ email: 'ana@example.com', whatsappBajaEn: BAJA });
  });

  it('sin baja no pide nada ni anota la confirmación', async () => {
    const e = await escenario(null);

    const respuesta = await editar(e, { confirmarPermisoWhatsapp: true });

    expect(respuesta.statusCode).toBe(200);
    const [evento] = await ediciones(e);
    expect(evento?.datos).not.toHaveProperty('permisoWhatsappConfirmado');
  });
});
