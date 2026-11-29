import { setTimeout as esperar } from 'node:timers/promises';
import {
  esCodigoCartel,
  esquemaEstadoCartel,
  esquemaMarcarCartel,
  esquemaRespuestaCartel,
  mensajeCartel,
  MINUTOS_ANTIRREBOTE_CARTEL,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { buscarCartelPorCodigo } from '../../lib/db/sin-contexto.js';
import { noEncontrado } from '../../lib/errores.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { verificarOrigen } from '../auth/sesion-http.js';
import { registrarIngreso } from './servicio.js';

const CARTEL_INACTIVO = 'Este cartel ya no está activo. Acércate a recepción.';
/** Por IP. Alto a propósito: el wifi del gimnasio y las compañías móviles comparten IP. */
const LIMITE_MARCAR = { max: 40, timeWindow: '15 minutes' } as const;
/** La respuesta tarda lo mismo exista o no el socio, para que el tiempo no lo delate. */
const DEMORA_MINIMA_MS = 400;

const parametros = z.object({ codigo: z.string().max(64) });

/**
 * Rutas públicas del cartel de ingreso. No hay sesión: el gimnasio sale del código del
 * cartel y solo se puede registrar un ingreso. La respuesta nunca dice si el RUT es de un
 * socio.
 */
export function rutasCartel(prisma: ClienteBD, config: Config) {
  async function cartelDe(request: FastifyRequest, codigo: string) {
    verificarOrigen(request, config);
    const cartel = esCodigoCartel(codigo) ? await buscarCartelPorCodigo(prisma, codigo) : null;
    if (cartel === null) throw noEncontrado(CARTEL_INACTIVO);
    return cartel;
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.get(
      '/:codigo',
      {
        config: { publica: true },
        schema: { params: parametros, response: { 200: esquemaEstadoCartel } },
      },
      async (request) => {
        const cartel = await cartelDe(request, request.params.codigo);
        return { gimnasio: cartel.gimnasio };
      },
    );

    app.post(
      '/:codigo/ingresos',
      {
        config: {
          publica: true,
          // El factor es 1 salvo en los E2E (ver config/env.ts).
          rateLimit: { ...LIMITE_MARCAR, max: LIMITE_MARCAR.max * config.FACTOR_LIMITES_AUTH },
        },
        schema: {
          params: parametros,
          body: esquemaMarcarCartel,
          response: { 200: esquemaRespuestaCartel },
        },
      },
      async (request) => {
        const demora = esperar(DEMORA_MINIMA_MS);
        const cartel = await cartelDe(request, request.params.codigo);
        const contexto = { gimnasioId: cartel.gimnasioId, usuarioId: cartel.creadoPorId };
        await enContexto(prisma, contexto, async (tx) => {
          // RLS: el RUT de un socio de otro gimnasio no existe aquí.
          const socio = await tx.socio.findFirst({
            where: { rut: request.body.rut },
            select: { id: true },
          });
          if (socio === null) return;
          await registrarIngreso(tx, {
            gimnasioId: cartel.gimnasioId,
            socioId: socio.id,
            origen: 'cartel',
            cartelId: cartel.id,
            minutosAntirrebote: MINUTOS_ANTIRREBOTE_CARTEL,
            ahora: new Date(),
          });
        });
        await demora;
        return { mensaje: mensajeCartel(cartel.gimnasio) };
      },
    );

    listo();
  };
}
