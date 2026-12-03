import { createHash } from 'node:crypto';
import {
  ACCIONES_AUDITORIA,
  contenidoQr,
  esquemaCodigoEnviado,
  esquemaCodigosEncolados,
  esquemaCodigoSocio,
  esquemaParamId,
  type AccionAuditoria,
  type EnvioBienvenida,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx, type ContextoBD } from '../../lib/db/index.js';
import { conflicto, noEncontrado, prohibido } from '../../lib/errores.js';
import type { SegundoPlano } from '../../lib/segundo-plano.js';
import { enSerie } from '../../lib/serie.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { correoConQr, INSTRUCCIONES_QR } from './qr.js';

/** Resend acepta 2 solicitudes por segundo. */
const PAUSA_ENTRE_ENVIOS_MS = 500;

const SELECCION = {
  id: true,
  nombre: true,
  apellido: true,
  email: true,
  aceptaCorreo: true,
  activo: true,
  codigoAcceso: true,
  codigoAccesoEnviadoEn: true,
  gimnasio: { select: { nombre: true } },
} as const;

async function socioConCodigo(tx: ClienteTx, id: string) {
  const socio = await tx.socio.findUnique({
    where: { id, eliminadoEn: null },
    select: SELECCION,
  });
  if (socio === null) throw noEncontrado('No encontramos ese socio.');
  return socio;
}
type SocioConCodigo = Awaited<ReturnType<typeof socioConCodigo>>;

const aCodigoSocio = (socio: SocioConCodigo) => ({
  contenido: contenidoQr(socio.codigoAcceso),
  nombre: socio.nombre,
  apellido: socio.apellido,
  gimnasio: socio.gimnasio.nombre,
  enviadoEn: socio.codigoAccesoEnviadoEn?.toISOString() ?? null,
});

interface Dependencias {
  prisma: ClienteBD;
  canales: Canales;
  config: Pick<Config, 'CORREO_MODO' | 'NODE_ENV'>;
  segundoPlano: SegundoPlano;
}

/**
 * El QR de cada socio: verlo, cambiarlo y enviarlo por correo (solo a quien aceptó
 * correo). El código es un secreto: no va en la auditoría ni en los registros.
 */
export function rutasCodigo({ prisma, canales, config, segundoPlano }: Dependencias) {
  const auditar = (
    tx: ClienteTx,
    contexto: { gimnasioId: string; usuarioId: string },
    accion: AccionAuditoria,
    entidad: { entidad: string; entidadId: string; datos?: Record<string, number> },
  ) => registrarAuditoria(tx, { ...contexto, accion, datos: {}, ...entidad });

  /** Envía el correo y, si salió, deja la marca de enviado. Nunca lanza por el proveedor. */
  async function enviarCodigo(
    contexto: ContextoBD,
    socio: SocioConCodigo,
    claveIdempotencia: string,
  ): Promise<EnvioBienvenida> {
    const email = socio.email ?? '';
    if (!canales.correoPermitido(email)) return 'no_permitido';
    const correo = await correoConQr({
      email,
      codigo: socio.codigoAcceso,
      asunto: `Tu código de acceso a ${socio.gimnasio.nombre}`,
      parrafos: [`Hola ${socio.nombre},`, INSTRUCCIONES_QR],
      claveIdempotencia,
      carnet: {
        gimnasio: socio.gimnasio.nombre,
        nombre: `${socio.nombre} ${socio.apellido}`,
        titular: 'Tu código de acceso',
        bajada: `Hola ${socio.nombre}, este es tu carnet para entrar.`,
      },
    });
    const resultado = await canales.correo.enviarCorreo(correo);
    if (!resultado.ok) return 'fallido';
    await enContexto(prisma, contexto, (tx) =>
      tx.socio.update({ where: { id: socio.id }, data: { codigoAccesoEnviadoEn: new Date() } }),
    );
    return config.CORREO_MODO === 'fake' ? 'simulado' : 'enviado';
  }

  const puedeRecibir = (socio: SocioConCodigo) =>
    socio.activo && socio.aceptaCorreo && socio.email !== null;

  /** Manda el código a cada pendiente, de a uno y espaciado, y audita las cantidades. */
  async function enviarATodos(
    quien: { gimnasioId: string; usuarioId: string },
    contexto: ContextoBD,
    pendientes: SocioConCodigo[],
  ): Promise<void> {
    const pausa = config.NODE_ENV === 'test' ? 0 : PAUSA_ENTRE_ENVIOS_MS;
    const cuenta = { encolados: pendientes.length, enviados: 0, fallidos: 0 };
    await enSerie(pendientes, async (socio) => {
      // La misma clave por código: dos clics seguidos no duplican el correo.
      const huella = createHash('sha256').update(socio.codigoAcceso).digest('hex');
      const clave = `qr:${socio.id}:${huella.slice(0, 16)}`;
      const resultado = await enviarCodigo(contexto, socio, clave).catch(() => 'fallido' as const);
      if (resultado === 'fallido') cuenta.fallidos += 1;
      else if (resultado !== 'no_permitido') cuenta.enviados += 1;
      await new Promise((listo) => setTimeout(listo, pausa));
      return true;
    });
    await enContexto(prisma, contexto, (tx) =>
      auditar(tx, quien, ACCIONES_AUDITORIA.ASISTENCIA_ENVIO_MASIVO, {
        entidad: 'gimnasio',
        entidadId: quien.gimnasioId,
        datos: cuenta,
      }),
    );
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const registrar = requierePermiso('asistencia.registrar');
    const parametros = { params: esquemaParamId };

    app.get(
      '/socios/:id/codigo',
      { preHandler: registrar, schema: { ...parametros, response: { 200: esquemaCodigoSocio } } },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), async (tx) =>
          aCodigoSocio(await socioConCodigo(tx, request.params.id)),
        ),
    );

    app.post(
      '/socios/:id/codigo/regenerar',
      { preHandler: registrar, schema: { ...parametros, response: { 200: esquemaCodigoSocio } } },
      async (request) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const { id } = request.params;
        return enContexto(prisma, contextoDe(identidad), async (tx) => {
          await socioConCodigo(tx, id);
          await tx.$executeRaw`
            UPDATE socios
            SET codigo_acceso = generar_codigo_acceso(), codigo_acceso_creado_en = now(),
                codigo_acceso_enviado_en = NULL
            WHERE id = ${id}::uuid`;
          await auditar(
            tx,
            { gimnasioId, usuarioId },
            ACCIONES_AUDITORIA.ASISTENCIA_REGENERAR_CODIGO,
            { entidad: 'socio', entidadId: id },
          );
          return aCodigoSocio(await socioConCodigo(tx, id));
        });
      },
    );

    app.post(
      '/socios/:id/codigo/enviar',
      { preHandler: registrar, schema: { ...parametros, response: { 200: esquemaCodigoEnviado } } },
      async (request) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const contexto = contextoDe(identidad);
        const { id } = request.params;
        const socio = await enContexto(prisma, contexto, async (tx) => {
          const encontrado = await socioConCodigo(tx, id);
          if (!puedeRecibir(encontrado)) {
            throw conflicto(
              'Este socio no puede recibir el correo: debe estar activo, tener correo y haberlo autorizado.',
            );
          }
          await auditar(
            tx,
            { gimnasioId, usuarioId },
            ACCIONES_AUDITORIA.ASISTENCIA_ENVIAR_CODIGO,
            {
              entidad: 'socio',
              entidadId: id,
            },
          );
          return encontrado;
        });
        // Con la hora en la clave, pedir el reenvío vuelve a mandar el correo.
        return { correo: await enviarCodigo(contexto, socio, `qr:${id}:${Date.now()}`) };
      },
    );

    app.post(
      '/asistencia/enviar-codigos',
      {
        preHandler: requierePermiso('asistencia.dispositivos'),
        schema: { response: { 200: esquemaCodigosEncolados } },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { usuarioId, gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const contexto = contextoDe(identidad);
        const pendientes = await enContexto(prisma, contexto, (tx) =>
          tx.socio.findMany({
            where: {
              activo: true,
              aceptaCorreo: true,
              email: { not: null },
              codigoAccesoEnviadoEn: null,
            },
            select: SELECCION,
            orderBy: { id: 'asc' },
          }),
        );
        segundoPlano.lanzar(
          () => enviarATodos({ gimnasioId, usuarioId }, contexto, pendientes),
          (error) => {
            request.log.warn({ error }, 'falló el envío de códigos QR');
          },
        );
        return { encolados: pendientes.length };
      },
    );

    listo();
  };
}
