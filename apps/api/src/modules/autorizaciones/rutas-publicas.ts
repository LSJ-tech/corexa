import {
  dateAFecha,
  esCodigoCartel,
  esquemaDatosFirma,
  esquemaEstadoFirma,
  esquemaResponderFirma,
  esquemaRespuestaFirma,
  esquemaVerFirma,
  MAXIMO_RUT_EQUIVOCADOS,
  textoAutorizacionDatos,
  type Relacion,
  type ResponderFirma,
} from '@corexa/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteTx } from '../../lib/db/index.js';
import { buscarAutorizacionPorCodigo } from '../../lib/db/sin-contexto.js';
import { type SegundoPlano } from '../../lib/segundo-plano.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { verificarOrigen } from '../auth/sesion-http.js';
import { bloquearDatosSocio } from '../datos-socio/codigos.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { correoDeCopia, type CopiaDeAutorizacion } from './correos.js';
import type { CorreosDeAutorizacion } from './pedir.js';
import { aceptar, rechazar } from './responder.js';

/** Holgado: abrir la página no permite probar nada. */
const LIMITE_ABRIR = { max: 300, timeWindow: '15 minutes' } as const;
/** Ver y responder llevan el RUT del menor: el límite es estrecho. */
const LIMITE_RUT = { max: 30, timeWindow: '15 minutes' } as const;

const parametros = z.object({ codigo: z.string() });
const NO_DISPONIBLE = { tipo: 'no_disponible' } as const;
const RUT_EQUIVOCADO = { tipo: 'rut_equivocado' } as const;

/**
 * La página del adulto (`/firmar/<código>`). No hay sesión: el gimnasio y la petición salen del
 * código. Todo enlace que no sirve responde igual, y antes del RUT del menor no se dice nada de
 * él.
 */
export function rutasFirmar(
  correos: CorreosDeAutorizacion,
  config: Config,
  segundoPlano: SegundoPlano,
) {
  const { prisma, canales } = correos;

  async function peticionDe(codigo: string) {
    return esCodigoCartel(codigo) ? buscarAutorizacionPorCodigo(prisma, codigo) : null;
  }

  /**
   * Corre `tarea` con la petición tomada y el mismo turno del gimnasio que la revisión, así una
   * respuesta no se cruza con una aprobación ni con un reenvío. El RUT equivocado se cuenta aquí
   * y la transacción se confirma igual.
   */
  async function conPeticion<T>(
    codigo: string,
    rut: string,
    tarea: (tx: ClienteTx, p: Tomada) => Promise<T>,
  ): Promise<T | typeof NO_DISPONIBLE | typeof RUT_EQUIVOCADO> {
    const encontrada = await peticionDe(codigo);
    if (encontrada === null) return NO_DISPONIBLE;
    const { id, gimnasioId, gimnasio } = encontrada;
    return enContexto(prisma, contextoDeSistema(gimnasioId), async (tx) => {
      await bloquearDatosSocio(tx, gimnasioId);
      await tx.$queryRaw`SELECT id FROM autorizaciones WHERE id = ${id}::uuid FOR UPDATE`;
      // El código y su vigencia se vuelven a exigir: pudieron cambiar después de buscarlo.
      const peticion = await tx.autorizacion.findUnique({
        where: {
          id,
          codigo,
          estado: 'pendiente',
          expiraEn: { gt: new Date() },
          rutEquivocados: { lt: MAXIMO_RUT_EQUIVOCADOS },
        },
        include: { envio: true },
      });
      const envio = peticion?.envio;
      if (!peticion || !envio) return NO_DISPONIBLE;
      if (envio.rut !== rut) {
        await tx.autorizacion.update({
          where: { id },
          data: { rutEquivocados: { increment: 1 } },
        });
        return RUT_EQUIVOCADO;
      }
      return tarea(tx, { gimnasioId, gimnasio, peticion, envio });
    });
  }

  async function responder(
    codigo: string,
    cuerpo: ResponderFirma,
    alFallar: (motivo: string) => void,
  ) {
    let copia: CopiaDeAutorizacion | null = null;
    const respuesta = await conPeticion(codigo, cuerpo.rut, async (tx, tomada) => {
      const { gimnasioId, gimnasio, peticion, envio } = tomada;
      const ahora = new Date();
      if (cuerpo.decision === 'rechazar') {
        await rechazar(tx, {
          gimnasioId,
          autorizacionId: peticion.id,
          envioId: envio.id,
          ahora,
        });
        return { tipo: 'rechazada' } as const;
      }
      const adulto = { nombre: cuerpo.nombre, rut: cuerpo.rutAdulto, relacion: cuerpo.relacion };
      const texto = await aceptar(tx, {
        gimnasioId,
        autorizacionId: peticion.id,
        envio,
        adulto,
        correo: peticion.adultoCorreo,
        aceptaCorreo: cuerpo.aceptaCorreo,
        aceptaWhatsapp: cuerpo.aceptaWhatsapp,
        via: 'enlace',
        usuarioId: null,
        campoRut: 'rutAdulto',
        ahora,
      });
      copia = {
        destino: peticion.adultoCorreo,
        gimnasio,
        texto,
        menor: {
          nombre: envio.nombre,
          apellido: envio.apellido,
          rut: envio.rut,
          fechaNacimiento: fechaDeEnvio(envio),
          telefono: envio.telefono,
          correo: peticion.menorCorreo,
        },
        adulto,
        respondidaEn: ahora,
        claveIdempotencia: `autorizacion-copia:${peticion.id}`,
      };
      return { tipo: 'autorizada', nombre: envio.nombre } as const;
    });
    enviarCopia(copia, alFallar);
    return respuesta;
  }

  /** Ya confirmada la respuesta: la copia no la demora ni puede hacerla fallar. */
  function enviarCopia(copia: CopiaDeAutorizacion | null, alFallar: (motivo: string) => void) {
    if (copia === null || !canales.correoPermitido(copia.destino)) return;
    segundoPlano.lanzar(async () => {
      const resultado = await canales.correo.enviarCorreo(correoDeCopia(copia));
      if (!resultado.ok) alFallar('envio_fallido');
    }, alFallar);
  }

  /** Lo que responde una persona con su enlace no se guarda en cachés compartidas. */
  function sinCache(request: FastifyRequest, respuesta: FastifyReply): void {
    void respuesta.header('cache-control', 'no-store');
    verificarOrigen(request, config);
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    // El factor es 1 salvo en los E2E (ver config/env.ts).
    const limite = (base: { max: number; timeWindow: string }) => ({
      publica: true,
      rateLimit: { ...base, max: base.max * config.FACTOR_LIMITES_AUTH },
    });

    app.get(
      '/:codigo',
      {
        config: limite(LIMITE_ABRIR),
        schema: { params: parametros, response: { 200: esquemaEstadoFirma } },
      },
      async (request, respuesta) => {
        sinCache(request, respuesta);
        const peticion = await peticionDe(request.params.codigo);
        return peticion === null
          ? NO_DISPONIBLE
          : { tipo: 'pide_rut' as const, gimnasio: peticion.gimnasio };
      },
    );

    app.post(
      '/:codigo/ver',
      {
        config: limite(LIMITE_RUT),
        schema: { params: parametros, body: esquemaVerFirma, response: { 200: esquemaDatosFirma } },
      },
      async (request, respuesta) => {
        sinCache(request, respuesta);
        return conPeticion(request.params.codigo, request.body.rut, (_tx, tomada) =>
          Promise.resolve(datosDe(tomada)),
        );
      },
    );

    app.post(
      '/:codigo/responder',
      {
        config: limite(LIMITE_RUT),
        schema: {
          params: parametros,
          body: esquemaResponderFirma,
          response: { 200: esquemaRespuestaFirma },
        },
      },
      async (request, respuesta) => {
        sinCache(request, respuesta);
        return responder(request.params.codigo, request.body, (motivo) => {
          request.log.warn({ tipo: motivo }, 'no se pudo enviar la copia de la autorización');
        });
      },
    );

    listo();
  };
}

/** La petición tomada, con su envío. */
interface Tomada {
  gimnasioId: string;
  gimnasio: string;
  peticion: {
    id: string;
    adultoNombre: string;
    adultoCorreo: string;
    menorCorreo: string | null;
    relacion: string;
  };
  envio: {
    id: string;
    rut: string;
    nombre: string;
    apellido: string;
    telefono: string;
    fechaNacimiento: Date | null;
  };
}

/** Un envío con petición es de un menor, así que tiene fecha. */
const fechaDeEnvio = ({ fechaNacimiento }: Tomada['envio']): string =>
  fechaNacimiento === null ? '' : dateAFecha(fechaNacimiento);

function datosDe({ gimnasio, peticion, envio }: Tomada) {
  const { nombre, apellido, telefono } = envio;
  return {
    tipo: 'datos' as const,
    gimnasio,
    menor: {
      nombre,
      apellido,
      telefono,
      correo: peticion.menorCorreo,
      fechaNacimiento: fechaDeEnvio(envio),
    },
    // La base solo admite estas relaciones (CHECK).
    adulto: { nombre: peticion.adultoNombre, relacion: peticion.relacion as Relacion },
    texto: textoAutorizacionDatos({ menor: `${nombre} ${apellido}`, gimnasio }),
  };
}
