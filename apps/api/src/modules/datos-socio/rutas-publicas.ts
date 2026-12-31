import { setTimeout as esperar } from 'node:timers/promises';
import {
  CODIGOS_ERROR,
  esCodigoCartel,
  esquemaEnviarDatos,
  esquemaEstadoMisDatos,
  esquemaRespuestaEnviarDatos,
  fechaADate,
  MENSAJE_DATOS_ENVIADOS,
  type DatosEnviados,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { buscarCodigoDatos } from '../../lib/db/sin-contexto.js';
import { demasiadasSolicitudes, ErrorApp, noEncontrado } from '../../lib/errores.js';
import { ipDelCliente } from '../../plugins/seguridad.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { crearLimiteDeRut } from '../asistencia/limite-cartel.js';
import { verificarOrigen } from '../auth/sesion-http.js';
import { bloquearDatosSocio } from './codigos.js';

const CODIGO_INACTIVO = 'Este código ya no está activo. Acércate a recepción.';
const DEMASIADOS_PENDIENTES = 'El gimnasio tiene muchos datos por revisar. Avisa en recepción.';
/** RUT distintos por IP cada 15 minutos, como en el cartel de ingreso. */
const MAXIMO_DE_RUT = 40;
/** Tope de solicitudes por IP, para que repetir el mismo RUT tampoco sea ilimitado. */
const LIMITE_ENVIAR = { max: 200, timeWindow: '15 minutes' } as const;
const LIMITE_POR_RUT = { max: 5, timeWindow: '1 hour' } as const;
/** Envíos sin revisar que admite un gimnasio. No depende del factor de los E2E. */
const MAXIMO_PENDIENTES = 500;
/** La respuesta tarda lo mismo se guarde o no, para que el tiempo no delate nada. */
const DEMORA_MINIMA_MS = 400;

const parametros = z.object({ codigo: z.string().max(64) });

/**
 * Guarda el envío; si ya había uno de ese RUT, lo reemplaza. No consulta los socios: así la
 * respuesta no puede depender de si la persona lo es. Se llama con el gimnasio bloqueado.
 */
async function guardarEnvio(
  tx: ClienteTx,
  gimnasioId: string,
  enviado: DatosEnviados,
): Promise<void> {
  const { rut, nombre, apellido, telefono, email, aceptaWhatsapp, aceptaCorreo } = enviado;
  const fechaNacimiento = fechaADate(enviado.fechaNacimiento);
  const datos = {
    nombre,
    apellido,
    fechaNacimiento,
    telefono,
    email,
    aceptaWhatsapp,
    aceptaCorreo,
  };
  const ahora = new Date();
  const anterior = await tx.envioDatos.findUnique({
    where: { gimnasioId_rut: { gimnasioId, rut } },
    select: { id: true },
  });
  if (anterior !== null) {
    await tx.envioDatos.update({
      where: { id: anterior.id },
      data: { ...datos, veces: { increment: 1 }, enviadoEn: ahora },
      select: { id: true },
    });
    return;
  }
  if ((await tx.envioDatos.count({ where: { gimnasioId } })) >= MAXIMO_PENDIENTES) {
    throw new ErrorApp(429, CODIGOS_ERROR.DEMASIADAS_SOLICITUDES, DEMASIADOS_PENDIENTES);
  }
  await tx.envioDatos.create({
    data: { gimnasioId, rut, ...datos, creadoEn: ahora, enviadoEn: ahora },
    select: { id: true },
  });
}

/**
 * Rutas públicas del QR de datos. No hay sesión: el gimnasio sale del código y solo se puede
 * dejar un envío para que recepción lo revise. La respuesta es siempre la misma.
 */
export function rutasMisDatos(prisma: ClienteBD, config: Config) {
  const permitirRut = crearLimiteDeRut(MAXIMO_DE_RUT * config.FACTOR_LIMITES_AUTH);

  async function codigoDe(request: FastifyRequest, texto: string) {
    verificarOrigen(request, config);
    const codigo = esCodigoCartel(texto) ? await buscarCodigoDatos(prisma, texto) : null;
    if (codigo === null) throw noEncontrado(CODIGO_INACTIVO);
    return codigo;
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();

    // Cuenta los envíos de cada RUT con cada código; en memoria, y descarta lo vencido.
    const limitePorRut = instancia.createRateLimit({
      ...LIMITE_POR_RUT,
      max: LIMITE_POR_RUT.max * config.FACTOR_LIMITES_AUTH,
      keyGenerator: (request: FastifyRequest) => {
        const { codigo } = request.params as { codigo: string };
        return `${codigo}:${(request.body as DatosEnviados).rut}`;
      },
    });

    app.get(
      '/:codigo',
      {
        config: { publica: true },
        schema: { params: parametros, response: { 200: esquemaEstadoMisDatos } },
      },
      async (request) => {
        const codigo = await codigoDe(request, request.params.codigo);
        return { gimnasio: codigo.gimnasio };
      },
    );

    app.post(
      '/:codigo',
      {
        config: {
          publica: true,
          // El factor es 1 salvo en los E2E (ver config/env.ts).
          rateLimit: { ...LIMITE_ENVIAR, max: LIMITE_ENVIAR.max * config.FACTOR_LIMITES_AUTH },
        },
        schema: {
          params: parametros,
          body: esquemaEnviarDatos,
          response: { 200: esquemaRespuestaEnviarDatos },
        },
      },
      async (request) => {
        const demora = esperar(DEMORA_MINIMA_MS);
        try {
          const codigo = await codigoDe(request, request.params.codigo);
          const ip = ipDelCliente(request, config);
          if (!permitirRut(ip, request.body.rut, Date.now())) throw demasiadasSolicitudes();
          const limite = await limitePorRut(request);
          if (!limite.isAllowed && limite.isExceeded) throw demasiadasSolicitudes();
          const contexto = { gimnasioId: codigo.gimnasioId, usuarioId: codigo.creadoPorId };
          await enContexto(prisma, contexto, async (tx) => {
            await bloquearDatosSocio(tx, codigo.gimnasioId);
            await guardarEnvio(tx, codigo.gimnasioId, request.body);
          });
          return { mensaje: MENSAJE_DATOS_ENVIADOS };
        } finally {
          // También los 404 y 429 esperan.
          await demora;
        }
      },
    );

    listo();
  };
}
