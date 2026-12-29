import {
  esquemaAnularPago,
  esquemaHistorialPagos,
  esquemaPago,
  esquemaParamId,
  esquemaRegistrarPago,
  esquemaSocioDetalle,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../../config/env.js';
import { z } from 'zod';
import { enContexto, esViolacionDeUnicidad, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, prohibido } from '../../lib/errores.js';
import { type SegundoPlano, tipoDeError } from '../../lib/segundo-plano.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { tocadasEn } from '../cobro-automatico/cancelacion.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { enviarRecordatorio } from '../recordatorios/enviar.js';
import type { EnvioWhatsapp } from '../whatsapp/canal-gimnasio.js';
import { detalleExistente } from '../socios/detalle.js';
import { anularPago, historialDeSocio, MENSAJE_CLAVE_USADA, registrarPago } from './servicio.js';

/**
 * Pagos: registrar y ver el historial (admin y staff), anular (solo admin). Un pago
 * nunca se edita ni se borra. El aviso de pago recibido sale después de responder y sin
 * ventana horaria; anular no envía nada.
 */
export function rutasPagos(
  prisma: ClienteBD,
  canales: Canales,
  segundoPlano: SegundoPlano,
  whatsapp: EnvioWhatsapp | null,
  enlaces: Pick<Config, 'APP_URL' | 'API_URL'>,
) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const registrar = requierePermiso('pagos.registrar');
    const respuestaPago = z.object({ pago: esquemaPago, socio: esquemaSocioDetalle });

    app.get(
      '/socios/:id/pagos',
      {
        preHandler: registrar,
        schema: { params: esquemaParamId, response: { 200: esquemaHistorialPagos } },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          historialDeSocio(tx, request.params.id),
        ),
    );

    app.post(
      '/socios/:id/pagos',
      {
        preHandler: registrar,
        schema: {
          params: esquemaParamId,
          body: esquemaRegistrarPago,
          // 200: el envío ya estaba registrado.
          response: { 200: respuestaPago, 201: respuestaPago },
        },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const socioId = request.params.id;
        let tocadas: string[] = [];
        const { avisoId, ...resultado } = await enContexto(
          prisma,
          contextoDe(identidad),
          async (tx) => {
            const registrado = await registrarPago(tx, {
              socioId,
              usuarioId,
              gimnasioId,
              datos: request.body,
            });
            // Un pago normal no toca ninguna suscripción: solo el moroso que pierde su especial.
            tocadas = tocadasEn(tx);
            return { ...registrado, socio: await detalleExistente(tx, socioId) };
          },
        ).catch((error: unknown) => {
          // La misma clave llegó a la vez para otro socio: la base solo deja una.
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_CLAVE_USADA);
          throw error;
        });
        app.sincronizarSuscripciones(gimnasioId, tocadas);
        if (avisoId === null) return reply.status(200).send(resultado);
        // Ya confirmado: el envío no demora la respuesta ni puede hacerla fallar.
        segundoPlano.lanzar(
          () =>
            enviarRecordatorio(
              {
                prisma,
                canales,
                whatsapp,
                enlaces,
                ahora: new Date(),
                alFallarWhatsapp: (error) => {
                  request.log.error(
                    { tipo: tipoDeError(error) },
                    'falló el registro del problema de WhatsApp',
                  );
                },
              },
              { gimnasioId, id: avisoId },
            ),
          (error) => {
            request.log.error({ error, recordatorioId: avisoId }, 'falló el aviso de pago');
          },
        );
        return reply.status(201).send(resultado);
      },
    );

    app.post(
      '/pagos/:id/anular',
      {
        preHandler: requierePermiso('pagos.anular'),
        schema: {
          params: esquemaParamId,
          body: esquemaAnularPago,
          response: { 200: respuestaPago },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        let tocadas: string[] = [];
        const respuesta = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const { pago, socioId } = await anularPago(tx, {
            pagoId: request.params.id,
            usuarioId,
            gimnasioId,
            motivo: request.body.motivo,
          });
          tocadas = tocadasEn(tx);
          return { pago, socio: await detalleExistente(tx, socioId) };
        });
        app.sincronizarSuscripciones(gimnasioId, tocadas);
        return respuesta;
      },
    );

    listo();
  };
}
