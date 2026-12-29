import { esquemaAvisosCorreo } from '@corexa/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import type { ClienteBD } from '../../lib/db/index.js';
import { buscarSocioPorCodigoAvisos } from '../../lib/db/sin-contexto.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { verificarOrigen } from '../auth/sesion-http.js';
import { aceptarCualquierContenido } from '../cobro-en-linea/rutas-avisos.js';
import { darDeBajaCorreo } from './baja.js';

/** Holgado: los clics de un solo toque llegan desde pocos servidores de correo. */
const LIMITE_BAJA = { max: 300, timeWindow: '15 minutes' } as const;

const CODIGO_VALIDO = /^[A-Za-z0-9_-]{22}$/;
const parametros = z.object({ codigo: z.string() });

/** La respuesta lleva a un código personal: no se guarda en cachés compartidas. */
function sinCache(respuesta: FastifyReply): void {
  void respuesta.header('cache-control', 'no-store');
}

/**
 * Las rutas públicas del enlace para dejar de recibir correos. No hay sesión ni cookies: el código
 * es la llave. Un código sin dueño responde igual que uno bueno. Abrir el enlace no da de baja a
 * nadie (los antivirus los abren solos); solo el POST, que también usa el botón de un clic de
 * Gmail y otros programas, sin Origin y con cuerpo de formulario.
 */
export function rutasAvisosCorreo(prisma: ClienteBD, config: Config) {
  // El factor es 1 salvo en los E2E (ver config/env.ts).
  const ruta = {
    publica: true,
    rateLimit: { ...LIMITE_BAJA, max: LIMITE_BAJA.max * config.FACTOR_LIMITES_AUTH },
  };

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    aceptarCualquierContenido(instancia);
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.get(
      '/:codigo',
      { config: ruta, schema: { params: parametros, response: { 200: esquemaAvisosCorreo } } },
      async (request, respuesta) => {
        sinCache(respuesta);
        verificarOrigen(request, config);
        const { codigo } = request.params;
        const socio = CODIGO_VALIDO.test(codigo)
          ? await buscarSocioPorCodigoAvisos(prisma, codigo)
          : null;
        return { gimnasio: socio?.gimnasio ?? null };
      },
    );

    app.post(
      '/:codigo/baja',
      {
        config: ruta,
        schema: {
          params: parametros,
          response: { 200: z.object({ listo: z.literal(true) }) },
        },
      },
      async (request, respuesta) => {
        sinCache(respuesta);
        const { codigo } = request.params;
        if (CODIGO_VALIDO.test(codigo)) await darDeBajaCorreo(prisma, codigo, new Date());
        return { listo: true } as const;
      },
    );

    // Algunos programas de correo abren la dirección del clic en vez de llamarla.
    app.get(
      '/:codigo/baja',
      { config: ruta, schema: { params: parametros } },
      async (request, respuesta) => {
        sinCache(respuesta);
        const codigo = encodeURIComponent(request.params.codigo);
        return respuesta.redirect(`${config.APP_URL}/avisos-correo/${codigo}`, 302);
      },
    );

    listo();
  };
}
