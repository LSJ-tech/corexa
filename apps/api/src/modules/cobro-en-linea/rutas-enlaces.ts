import { esquemaEnlacePago, esquemaParamId, type EnlacePago } from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { prohibido } from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { exigirFuncion } from '../plataforma/funciones.js';
import { leerEstadoDeCuenta } from './cuenta.js';
import { enlaceDeSocio, regenerarEnlace, urlDePago } from './enlaces.js';
import type { ProveedorPagos } from './proveedor.js';

/**
 * El enlace de pago de un socio, para que el personal lo copie y se lo mande. Lo ven y lo
 * regeneran quienes pueden registrar pagos, y solo con la función `cobro_en_linea` en el plan.
 * La respuesta dice si el cobro está encendido: el personal que no es administrador no puede leer
 * el estado de la cuenta, y la ficha solo muestra los botones con el cobro encendido. Sin
 * proveedor o sin clave de cifrado se informa apagado: la página de pago tampoco cobraría.
 */
export function rutasEnlacesPago(
  prisma: ClienteBD,
  proveedor: ProveedorPagos | null,
  config: Config,
) {
  const permiso = requierePermiso('pagos.registrar');
  const parametros = { params: esquemaParamId, response: { 200: esquemaEnlacePago } };

  async function responder(
    request: FastifyRequest<{ Params: { id: string } }>,
    obtener: (
      tx: ClienteTx,
      p: { gimnasioId: string; socioId: string; usuarioId: string },
    ) => Promise<{ codigo: string }>,
  ): Promise<EnlacePago> {
    const identidad = identidadDe(request);
    const { gimnasioId, usuarioId } = identidad;
    if (gimnasioId === null) throw prohibido();
    return enContexto(prisma, contextoDe(identidad), async (tx) => {
      await exigirFuncion(tx, 'cobro_en_linea');
      const { codigo } = await obtener(tx, { gimnasioId, socioId: request.params.id, usuarioId });
      const cuenta = await leerEstadoDeCuenta(tx, gimnasioId, true);
      const disponible = proveedor !== null && config.MP_CLAVE_CIFRADO !== undefined;
      return {
        codigo,
        url: urlDePago(config, codigo),
        encendido: disponible && cuenta.encendido,
      };
    });
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    app.get('/:id/enlace-pago', { preHandler: permiso, schema: parametros }, (request) =>
      responder(request, enlaceDeSocio),
    );

    app.post('/:id/enlace-pago/regenerar', { preHandler: permiso, schema: parametros }, (request) =>
      responder(request, regenerarEnlace),
    );

    listo();
  };
}
