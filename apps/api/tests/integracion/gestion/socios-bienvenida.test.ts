import { randomUUID } from 'node:crypto';
import { formatearFecha, hoyEnChile, sumarDias } from '@corexa/shared';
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
import { crearPlan, rutFicticio, personaFicticia } from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
let token: string;
let gimnasio: { id: string; nombre: string };
let plan: { id: string; nombre: string; duracionDias: number };

beforeAll(async () => {
  prueba = await crearAppDePrueba();
  const admin = await crearUsuarioConPassword(migrador.prisma);
  gimnasio = admin.gimnasio;
  plan = await crearPlan(migrador.prisma, gimnasio.id);
  token = accessTokenDe(await login(prueba.app, admin.usuario.email));
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

async function inscribir(cambios: { aceptaCorreo?: boolean; inicio?: string } = {}) {
  const email = `socio.${randomUUID()}@example.com`;
  const persona = personaFicticia('Rojas');
  const respuesta = await prueba.app.inject({
    method: 'POST',
    url: '/v1/socios',
    headers: conToken(token),
    payload: {
      rut: rutFicticio(),
      nombre: 'Camila',
      ...persona,
      email,
      fechaNacimiento: null,
      aceptaWhatsapp: false,
      aceptaCorreo: cambios.aceptaCorreo ?? true,
      membresia: { planId: plan.id, inicio: cambios.inicio ?? hoyEnChile() },
    },
  });
  await prueba.esperarSegundoPlano();
  const correos = prueba.canales.correo.correos.filter((correo) => correo.destino === email);
  return { respuesta, correos, nombreCompleto: `Camila ${persona.apellido}` };
}

describe('correo de bienvenida al socio', () => {
  it('lo recibe quien aceptó correo, con el gimnasio, el plan y el vencimiento', async () => {
    const { respuesta, correos, nombreCompleto } = await inscribir();

    expect(respuesta.statusCode).toBe(201);
    expect(correos).toHaveLength(1);
    const vencimiento = formatearFecha(sumarDias(hoyEnChile(), plan.duracionDias));
    expect(correos[0]?.asunto).toBe(`Te damos la bienvenida a ${gimnasio.nombre}`);
    expect(correos[0]?.texto).toBe(
      `Hola Camila, te damos la bienvenida a ${gimnasio.nombre}. ` +
        `Tu plan ${plan.nombre} está vigente hasta el ${vencimiento}. ¡Te esperamos!\n\n` +
        'Muestra este código QR a la tablet de la entrada para registrar tu ingreso. Es personal: no lo compartas.',
    );
    // El carnet: nombre completo, plan, vigencia y el código adjunto.
    for (const dato of [
      nombreCompleto,
      plan.nombre,
      'Vigente hasta',
      vencimiento,
      'cid:codigo-qr',
    ]) {
      expect(correos[0]?.html).toContain(dato);
    }
    const { socio } = respuesta.json<{ socio: { id: string } }>();
    const { codigoAvisos } = await migrador.prisma.socio.findUniqueOrThrow({
      where: { id: socio.id },
    });
    expect(correos[0]?.baja?.pagina).toBe(`${prueba.config.APP_URL}/avisos-correo/${codigoAvisos}`);
    expect(respuesta.body).not.toContain(codigoAvisos);
  });

  it('con un plan ya vencido no dice que está vigente', async () => {
    const inicio = sumarDias(hoyEnChile(), -90);
    const { correos } = await inscribir({ inicio });

    expect(correos[0]?.texto).toContain(
      `venció el ${formatearFecha(sumarDias(inicio, plan.duracionDias))}`,
    );
    expect(correos[0]?.texto).not.toContain('vigente');
  });

  it('sin consentimiento no se envía nada', async () => {
    const { respuesta, correos } = await inscribir({ aceptaCorreo: false });

    expect(respuesta.statusCode).toBe(201);
    expect(correos).toHaveLength(0);
  });

  it('si el correo falla, el socio queda inscrito igual', async () => {
    prueba.canales.correo.programarFallo({ error: 'caído', reintentable: true });
    const { respuesta, correos } = await inscribir();

    expect(respuesta.statusCode).toBe(201);
    expect(correos).toHaveLength(0);
    expect(prueba.lineasLog.join('')).not.toContain('socio.');
  });
});
