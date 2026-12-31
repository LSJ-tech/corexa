import {
  esquemaCancelarAutomatico,
  esquemaInvitacionDisponible,
  esquemaParamId,
  esquemaRespuestaInvitacion,
  esquemaSocioDetalle,
  type ResultadoInvitacion,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { conflicto, prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { gimnasioPuedeCobrarAutomatico } from '../cobro-en-linea/cuenta.js';
import type { ProveedorPagos } from '../cobro-en-linea/proveedor.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { detalleExistente } from '../socios/detalle.js';
import { cancelarDelSocio, tocadasEn } from './cancelacion.js';
import { invitarCobroAutomatico } from './invitacion.js';

/** Lo que dice el 409 cuando la invitación no sale. */
const MENSAJES_DE_INVITACION: Partial<Record<ResultadoInvitacion, string>> = {
  no_disponible:
    'El cobro automático no está disponible para este socio hoy. Su plan tiene que ser por meses, ' +
    'estar al día con el vencimiento desde mañana y no tener ya un cobro automático.',
  sin_correo: 'El socio no tiene un correo con consentimiento para recibir avisos.',
  ya_enviada_hoy: 'Ya le enviaste la invitación hoy. Puedes volver a enviarla mañana.',
};

/**
 * El cobro automático de un socio desde su ficha. Cancelarlo lo hacen el administrador y el staff
 * (`pagos.anular`, como anular un pago); el entrenador solo lo ve. Invitar al socio por correo es
 * solo un correo (no cambia datos de cobro): lo hace quien registra pagos, entrenador incluido.
 */
export function rutasCobroAutomaticoSocio(
  prisma: ClienteBD,
  servicios: {
    canales: Pick<Canales, 'correo' | 'correoPermitido'>;
    proveedor: ProveedorPagos | null;
    config: Pick<Config, 'APP_URL' | 'API_URL' | 'MP_CLAVE_CIFRADO'>;
  },
) {
  const { canales, proveedor, config } = servicios;
  const hayServicioDePagos = proveedor !== null && config.MP_CLAVE_CIFRADO !== undefined;
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    // Lo que "Nuevo socio" necesita para ofrecer la casilla: personal que no administra no puede
    // leer el estado de la cuenta de cobro.
    app.get(
      '/cobro-automatico/disponible',
      {
        preHandler: requierePermiso('pagos.registrar'),
        schema: { response: { 200: esquemaInvitacionDisponible } },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const disponible =
          hayServicioDePagos &&
          (await enContexto(prisma, contextoDe(identidad), (tx) =>
            gimnasioPuedeCobrarAutomatico(tx, gimnasioId),
          ));
        return { disponible };
      },
    );

    app.post(
      '/:id/cobro-automatico/invitar',
      {
        preHandler: requierePermiso('pagos.registrar'),
        schema: {
          params: esquemaParamId,
          body: esquemaCancelarAutomatico,
          response: { 200: esquemaRespuestaInvitacion },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { gimnasioId, usuarioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const resultado = await invitarCobroAutomatico(
          {
            prisma,
            canales,
            config,
            hayServicioDePagos,
            alFallar: (error) => {
              request.log.warn({ tipo: tipoDeError(error) }, 'no se pudo enviar la invitación');
            },
          },
          gimnasioId,
          request.params.id,
          usuarioId,
        );
        const mensaje = MENSAJES_DE_INVITACION[resultado];
        if (mensaje !== undefined) throw conflicto(mensaje);
        return { resultado };
      },
    );

    app.post(
      '/:id/cobro-automatico/cancelar',
      {
        preHandler: requierePermiso('pagos.anular'),
        schema: {
          params: esquemaParamId,
          body: esquemaCancelarAutomatico,
          response: { 200: z.object({ socio: esquemaSocioDetalle }) },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { gimnasioId, usuarioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        let tocadas: string[] = [];
        const socio = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          // Primero se comprueba que el socio es de este gimnasio (404 si no): RLS lo esconde.
          const antes = await detalleExistente(tx, request.params.id);
          // Cancelar dos veces no es un error: la segunda no encuentra nada vigente.
          await cancelarDelSocio(tx, antes.id, 'gimnasio', new Date(), usuarioId);
          tocadas = tocadasEn(tx);
          return detalleExistente(tx, antes.id);
        });
        // Ya confirmado: Mercado Pago nunca se llama dentro de una transacción. Si no responde, la
        // suscripción queda `desalineada` y la tarea programada la cancela allá.
        app.sincronizarSuscripciones(gimnasioId, tocadas);
        return { socio };
      },
    );

    listo();
  };
}
