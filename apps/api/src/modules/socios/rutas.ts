import {
  ACCIONES_AUDITORIA,
  anteriorALaBaja,
  esquemaCompletarRut,
  esquemaCrearSocio,
  esquemaEditarSocio,
  esquemaEliminarDatosSocio,
  esquemaFiltrosSocios,
  esquemaListaSocios,
  esquemaParamId,
  esquemaRespuestaAltaSocio,
  esquemaResultadoEliminarDatos,
  esquemaSocioDetalle,
  calcularNuevoVencimiento,
  fechaADate,
  diaDe,
  diaPagoPara,
  formatearFecha,
  hoyEnChile,
  tienePermiso,
  vencimientoInicial,
  type FechaISO,
  type ResultadoInvitacion,
} from '@corexa/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import {
  enContexto,
  esViolacionDeUnicidad,
  type ClienteBD,
  type ClienteTx,
} from '../../lib/db/index.js';
import {
  conflicto,
  errorDeValidacion,
  noEncontrado,
  prohibido,
  socioPidioBaja,
  socioPidioBajaCorreo,
} from '../../lib/errores.js';
import { contextoDe, identidadDe } from '../../plugins/autenticacion.js';
import { requierePermiso } from '../../plugins/permisos.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { tipoDeError, type SegundoPlano } from '../../lib/segundo-plano.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { marcarCodigoEnviado, urlDeCarnet } from '../carnet/enlace.js';
import { bajasPorNumero } from '../datos-socio/baja-del-numero.js';
import { exigirActualizarDatos } from '../datos-socio/codigos.js';
import {
  declaracionDeEdad,
  exigirAutorizacion,
  pasarAlSocio,
  tomarEnvio,
} from '../datos-socio/tomar-envio.js';
import { registrarPago } from '../pagos/servicio.js';
import { enviarRecordatorio } from '../recordatorios/enviar.js';
import { reponerAvisoOmitido } from '../recordatorios/reponer.js';
import { bajaDeCorreo } from '../avisos-correo/enlace.js';
import { enviarBienvenidaSocio } from './bienvenida.js';
import { completarRut } from './completar-rut.js';
import { cambios, registrarAuditoria } from '../auditoria/registrar.js';
import { cancelarDelSocio, tocadasEn } from '../cobro-automatico/cancelacion.js';
import { invitarCobroAutomatico } from '../cobro-automatico/invitacion.js';
import { listarSocios } from './consultas.js';
import { detalleDeSocio, detalleExistente } from './detalle.js';
import { eliminarDatosDeSocio } from './eliminar-datos.js';
import { exigirSinParecidos, MENSAJE_RUT_REPETIDO } from './parecidos.js';

export { MENSAJE_RUT_REPETIDO };

/** En la edición, el RUT es obligatorio salvo mientras está pendiente, y entonces no se acepta. */
function exigirRutDeEdicion(pendiente: boolean, rut: string | undefined): void {
  const mensaje = pendiente
    ? 'Completa el RUT con el botón Completar RUT.'
    : 'El RUT es obligatorio.';
  if (pendiente === (rut !== undefined)) throw errorDeValidacion([{ campo: 'rut', mensaje }]);
}

/** Un apellido o un teléfono que ya existen no se borran; si faltaban, pueden seguir faltando. */
function exigirDatosDeEdicion(
  actual: { apellido: string; telefono: string | null },
  datos: { apellido: string; telefono: string | null },
): void {
  const errores = [];
  if (actual.apellido !== '' && datos.apellido === '') {
    errores.push({ campo: 'apellido', mensaje: 'El apellido es obligatorio.' });
  }
  if (actual.telefono !== null && datos.telefono === null) {
    errores.push({ campo: 'telefono', mensaje: 'El teléfono es obligatorio.' });
  }
  if (errores.length > 0) throw errorDeValidacion(errores);
}

function fechasDeLaFicha(datos: {
  fechaNacimiento: FechaISO | null;
  fechaIngreso: FechaISO | null;
}): { fechaNacimiento: Date | null; fechaIngreso: Date | null } {
  const { fechaNacimiento, fechaIngreso } = datos;
  return {
    fechaNacimiento: fechaNacimiento === null ? null : fechaADate(fechaNacimiento),
    fechaIngreso: fechaIngreso === null ? null : fechaADate(fechaIngreso),
  };
}

/**
 * El envío desde el que se crea la ficha, si lo hay. Queda tomado hasta el final: de dos altas, la
 * segunda ya no lo ve.
 */
async function envioDeOrigen(
  tx: ClienteTx,
  gimnasioId: string,
  origen: { id: string; veces: number } | undefined,
) {
  if (origen === undefined) return null;
  await exigirActualizarDatos(tx, gimnasioId);
  return tomarEnvio(tx, gimnasioId, origen.id, origen.veces);
}

/**
 * El envío del alta con lo que lo autoriza. En un menor, los permisos valen desde que respondió el
 * adulto, no desde el envío.
 */
async function envioAutorizado(
  tx: ClienteTx,
  gimnasioId: string,
  origen: { id: string; veces: number } | undefined,
  ahora: Date,
) {
  const envio = await envioDeOrigen(tx, gimnasioId, origen);
  if (envio === null) return { enviado: null, autorizacionId: undefined };
  const autorizacion = await exigirAutorizacion(tx, envio, ahora);
  const enviadoEn = autorizacion?.respondidaEn ?? envio.enviadoEn;
  return { enviado: { ...envio, permisosEn: enviadoEn }, autorizacionId: autorizacion?.id };
}

/** Fecha del consentimiento: se conserva si sigue vigente, se fija si es nuevo y se borra si se retira. */
export function fechaConsentimiento(
  acepta: boolean,
  antes: { acepta: boolean; en: Date | null },
  ahora = new Date(),
): Date | null {
  if (!acepta) return null;
  return antes.acepta && antes.en !== null ? antes.en : ahora;
}

/**
 * Fecha de un permiso en el alta: la del envío si la persona marcó esa casilla y el número (o el
 * correo) sigue siendo el mismo; si no, la del momento.
 */
function fechaDelPermiso(p: {
  acepta: boolean;
  esElDelEnvio: boolean;
  enviadoEn: Date | null;
  ahora: Date;
}): Date | null {
  if (!p.acepta) return null;
  return p.esElDelEnvio && p.enviadoEn !== null ? p.enviadoEn : p.ahora;
}

/**
 * La BAJA del celular posterior al envío, si el alta conserva ese número: entonces se inscribe sin
 * WhatsApp y con la baja anotada. Con otro número, o sin envío, null.
 */
async function bajaTrasElEnvio(
  tx: ClienteTx,
  enviado: { telefono: string; permisosEn: Date } | null,
  telefono: string,
): Promise<Date | null> {
  if (enviado?.telefono !== telefono) return null;
  const baja = (await bajasPorNumero(tx, [telefono])).get(telefono) ?? null;
  return anteriorALaBaja(enviado.permisosEn, baja) ? baja : null;
}

/** La fecha de la BAJA si la edición volvería a activar WhatsApp; si no, null. */
function pideVolverTrasBaja(
  actual: { aceptaWhatsapp: boolean; whatsappBajaEn: Date | null },
  acepta: boolean,
): Date | null {
  return acepta && !actual.aceptaWhatsapp ? actual.whatsappBajaEn : null;
}

function mensajeDeBaja(baja: Date): string {
  const fecha = formatearFecha(hoyEnChile(baja));
  return `El socio respondió BAJA el ${fecha}. Vuelve a marcar WhatsApp solo si te lo pidió.`;
}

/** Como `pideVolverTrasBaja`, para el correo. */
function pideCorreoTrasBaja(
  actual: { aceptaCorreo: boolean; correoBajaEn: Date | null },
  acepta: boolean,
): Date | null {
  return acepta && !actual.aceptaCorreo ? actual.correoBajaEn : null;
}

function mensajeDeBajaCorreo(baja: Date): string {
  const fecha = formatearFecha(hoyEnChile(baja));
  return `El socio pidió no recibir correos el ${fecha}. Vuelve a marcar el correo solo si te lo pidió.`;
}

/**
 * Lo que la edición hace con la baja de correo: aceptarlo la borra, y quitar el permiso dejando el
 * correo en la ficha la anota. En los demás casos no la toca.
 */
function bajaDeCorreoAlEditar(
  antes: { aceptaCorreo: boolean },
  datos: { aceptaCorreo: boolean; email: string | null },
): { correoBajaEn?: Date | null } {
  if (datos.aceptaCorreo) return { correoBajaEn: null };
  return antes.aceptaCorreo && datos.email !== null ? { correoBajaEn: new Date() } : {};
}

/** La invitación del alta nunca la hace fallar: cualquier error es "fallida". */
async function invitarSinFallar(
  log: { warn: (datos: object, mensaje: string) => void },
  p: {
    prisma: ClienteBD;
    canales: Canales;
    config: Pick<Config, 'APP_URL' | 'API_URL' | 'MP_CLAVE_CIFRADO'>;
    hayServicioDePagos: boolean;
    gimnasioId: string;
    socioId: string;
    usuarioId: string;
  },
): Promise<ResultadoInvitacion> {
  const avisar = (error: unknown) => {
    log.warn({ tipo: tipoDeError(error), socioId: p.socioId }, 'no se pudo enviar la invitación');
  };
  try {
    return await invitarCobroAutomatico(
      {
        prisma: p.prisma,
        canales: p.canales,
        config: p.config,
        hayServicioDePagos: p.hayServicioDePagos,
        alFallar: avisar,
      },
      p.gimnasioId,
      p.socioId,
      p.usuarioId,
    );
  } catch (error) {
    avisar(error);
    return 'fallida';
  }
}

/**
 * Socios del gimnasio: crear (con su membresía inicial), listar con búsqueda y filtros,
 * ver el detalle y editar. Admin y staff. Un socio se desactiva; sus datos personales solo los
 * elimina el administrador (`eliminar-datos`, Ley 21.719).
 */
export function rutasSocios(
  prisma: ClienteBD,
  canales: Canales,
  segundoPlano: SegundoPlano,
  pagos: {
    hayServicio: boolean;
    config: Pick<Config, 'APP_URL' | 'API_URL' | 'MP_CLAVE_CIFRADO'>;
  },
) {
  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const app = instancia.withTypeProvider<ProveedorZod>();
    const permiso = requierePermiso('socios.gestionar');
    const respuestaDetalle = z.object({ socio: esquemaSocioDetalle });

    app.get(
      '/',
      {
        preHandler: permiso,
        schema: { querystring: esquemaFiltrosSocios, response: { 200: esquemaListaSocios } },
      },
      async (request) =>
        enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          listarSocios(tx, request.query),
        ),
    );

    app.get(
      '/:id',
      {
        preHandler: permiso,
        schema: { params: esquemaParamId, response: { 200: respuestaDetalle } },
      },
      async (request) => {
        const socio = await enContexto(prisma, contextoDe(identidadDe(request)), (tx) =>
          detalleDeSocio(tx, request.params.id),
        );
        if (socio === null) throw noEncontrado('No encontramos ese socio.');
        return { socio };
      },
    );

    app.post(
      '/',
      {
        preHandler: permiso,
        schema: { body: esquemaCrearSocio, response: { 201: esquemaRespuestaAltaSocio } },
      },
      async (request, reply) => {
        const identidad = identidadDe(request);
        const gimnasioId = identidad.gimnasioId;
        if (gimnasioId === null) throw prohibido();
        const {
          membresia,
          invitarCobroAutomatico: invitar,
          confirmaNuevo = false,
          envio: origen,
          ...datos
        } = request.body;
        // Crear desde un envío es además revisarlo.
        if (origen !== undefined && !tienePermiso(identidad.rol, 'datos_socio.revisar')) {
          throw prohibido();
        }
        const ahora = new Date();

        try {
          const { socio, bienvenida, avisoDePago } = await enContexto(
            prisma,
            contextoDe(identidad),
            async (tx) => {
              const { enviado, autorizacionId } = await envioAutorizado(
                tx,
                gimnasioId,
                origen,
                ahora,
              );
              const plan = await tx.plan.findUnique({ where: { id: membresia.planId } });
              if (plan === null || !plan.activo) {
                throw errorDeValidacion([
                  { campo: 'membresia.planId', mensaje: 'Elige un plan activo.' },
                ]);
              }
              const parecidos = await exigirSinParecidos(tx, datos, confirmaNuevo);
              const baja = await bajaTrasElEnvio(tx, enviado, datos.telefono);
              const aceptaWhatsapp = datos.aceptaWhatsapp && baja === null;
              const creado = await tx.socio.create({
                data: {
                  ...datos,
                  gimnasioId,
                  ...fechasDeLaFicha(datos),
                  aceptaWhatsapp,
                  whatsappBajaEn: baja,
                  aceptaWhatsappEn: fechaDelPermiso({
                    acepta: aceptaWhatsapp,
                    esElDelEnvio:
                      enviado?.aceptaWhatsapp === true && enviado.telefono === datos.telefono,
                    enviadoEn: enviado?.permisosEn ?? null,
                    ahora,
                  }),
                  aceptaCorreoEn: fechaDelPermiso({
                    acepta: datos.aceptaCorreo,
                    esElDelEnvio: enviado?.aceptaCorreo === true && enviado.email === datos.email,
                    enviadoEn: enviado?.permisosEn ?? null,
                    ahora,
                  }),
                },
              });
              // Con primer pago la membresía parte sin periodo pagado y el pago lo cubre, por la
              // misma regla de todos los pagos. Sin él, el periodo que parte en `inicio` se da
              // por pagado (el socio llega con el mes pagado) y no se anota ningún pago.
              const { primerPago } = membresia;
              const vencimientoDePartida =
                primerPago === undefined
                  ? vencimientoInicial(membresia.inicio, plan)
                  : membresia.inicio;
              const diaPago = diaPagoPara(plan, diaDe(membresia.inicio), vencimientoDePartida);
              const nueva = await tx.membresia.create({
                data: {
                  gimnasioId,
                  socioId: creado.id,
                  planId: plan.id,
                  creadoPorId: identidad.usuarioId,
                  inicio: fechaADate(membresia.inicio),
                  vencimiento: fechaADate(vencimientoDePartida),
                  diaPago,
                },
              });
              await registrarAuditoria(tx, {
                gimnasioId,
                usuarioId: identidad.usuarioId,
                accion: ACCIONES_AUDITORIA.SOCIO_CREAR,
                entidad: 'socio',
                entidadId: creado.id,
                datos: {
                  rut: creado.rut,
                  nombre: `${creado.nombre} ${creado.apellido}`,
                  ...(parecidos.length === 0 ? {} : { parecidos }),
                  // De lo enviado, solo ids y si declaró la edad.
                  ...(enviado === null
                    ? {}
                    : { envioId: enviado.id, ...declaracionDeEdad(enviado, autorizacionId) }),
                },
              });
              let vencimiento = vencimientoDePartida;
              let avisoId: string | null = null;
              if (primerPago !== undefined) {
                const fechaPago = hoyEnChile();
                vencimiento = calcularNuevoVencimiento({
                  vencimiento: vencimientoDePartida,
                  fechaPago,
                  plan,
                  diaPago,
                  periodos: 1,
                });
                const registrado = await registrarPago(tx, {
                  socioId: creado.id,
                  usuarioId: identidad.usuarioId,
                  gimnasioId,
                  datos: {
                    ...primerPago,
                    fechaPago,
                    periodos: 1,
                    confirmarPagoRepetido: false,
                    vencimientoEsperado: vencimiento,
                  },
                });
                avisoId = registrado.avisoId;
              }
              await registrarAuditoria(tx, {
                gimnasioId,
                usuarioId: identidad.usuarioId,
                accion: ACCIONES_AUDITORIA.MEMBRESIA_CREAR,
                entidad: 'membresia',
                entidadId: nueva.id,
                datos: {
                  socioId: creado.id,
                  planId: plan.id,
                  inicio: membresia.inicio,
                  vencimiento,
                  ...(primerPago === undefined ? {} : { primerPago: true }),
                },
              });
              // La constancia pasa al socio antes de borrar el envío: si no, se iría con él.
              if (autorizacionId !== undefined) await pasarAlSocio(tx, autorizacionId, creado.id);
              if (enviado !== null) await tx.envioDatos.delete({ where: { id: enviado.id } });
              const gimnasio = await tx.gimnasio.findUniqueOrThrow({
                where: { id: gimnasioId },
                select: { nombre: true, carnetSocio: true },
              });
              return {
                avisoDePago: avisoId,
                socio: await detalleExistente(tx, creado.id),
                bienvenida:
                  creado.aceptaCorreo && creado.email !== null
                    ? {
                        socioId: creado.id,
                        nombre: creado.nombre,
                        apellido: creado.apellido,
                        email: creado.email,
                        gimnasio: gimnasio.nombre,
                        plan: plan.nombre,
                        vencimiento,
                        codigo: creado.codigoAcceso,
                        codigoCarnet: creado.codigoCarnet,
                        baja: bajaDeCorreo(pagos.config, {
                          gimnasio: gimnasio.nombre,
                          codigoAvisos: creado.codigoAvisos,
                        }),
                        enlaceCarnet: gimnasio.carnetSocio
                          ? urlDeCarnet(pagos.config, creado.codigoCarnet)
                          : undefined,
                      }
                    : null,
              };
            },
          );
          // Ya confirmado: el envío no demora la respuesta ni puede hacerla fallar.
          if (avisoDePago !== null) {
            segundoPlano.lanzar(
              () =>
                enviarRecordatorio(
                  {
                    prisma,
                    canales,
                    whatsapp: null,
                    enlaces: pagos.config,
                    ahora: new Date(),
                  },
                  { gimnasioId, id: avisoDePago },
                ),
              (error) => {
                request.log.error({ error, recordatorioId: avisoDePago }, 'falló el aviso de pago');
              },
            );
          }
          if (bienvenida !== null) {
            const { socioId } = bienvenida;
            const avisar = (error: string) => {
              request.log.warn({ error, socioId }, 'no se pudo enviar la bienvenida');
            };
            segundoPlano.lanzar(async () => {
              const resultado = await enviarBienvenidaSocio(canales, bienvenida);
              if (resultado === 'fallido') avisar('envío fallido');
              if (resultado !== 'enviado') return;
              // El socio ya tiene su QR: el envío masivo no se lo repite.
              const { codigo, codigoCarnet, enlaceCarnet } = bienvenida;
              await enContexto(prisma, contextoDe(identidad), (tx) =>
                marcarCodigoEnviado(
                  tx,
                  { id: socioId, codigoAcceso: codigo, codigoCarnet },
                  enlaceCarnet !== undefined,
                ),
              );
            }, avisar);
          }
          // La invitación al cobro automático sale con el alta ya confirmada y el primer pago
          // aplicado. Si no sale, el alta no se toca: la respuesta dice cómo resultó.
          const invitacion =
            invitar === true
              ? await invitarSinFallar(request.log, {
                  prisma,
                  canales,
                  config: pagos.config,
                  hayServicioDePagos: pagos.hayServicio,
                  gimnasioId,
                  socioId: socio.id,
                  usuarioId: identidad.usuarioId,
                })
              : undefined;
          return await reply.status(201).send({
            socio,
            ...(invitacion === undefined ? {} : { invitacionCobroAutomatico: invitacion }),
          });
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_RUT_REPETIDO);
          throw error;
        }
      },
    );

    app.put(
      '/:id',
      {
        preHandler: permiso,
        schema: {
          params: esquemaParamId,
          body: esquemaEditarSocio,
          response: { 200: respuestaDetalle },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { id } = request.params;
        const { confirmarPermisoWhatsapp, confirmarPermisoCorreo, ...datos } = request.body;
        let tocadas: string[] = [];
        try {
          const socio = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            // Tomada hasta el final: una baja que llegue mientras tanto no se pisa.
            await tx.$queryRaw`SELECT id FROM socios WHERE id = ${id}::uuid FOR UPDATE`;
            const actual = await tx.socio.findUnique({ where: { id, eliminadoEn: null } });
            if (actual === null) throw noEncontrado('No encontramos ese socio.');
            exigirRutDeEdicion(actual.rutPendiente, datos.rut);
            exigirDatosDeEdicion(actual, datos);
            const vuelveTrasBaja = pideVolverTrasBaja(actual, datos.aceptaWhatsapp);
            if (vuelveTrasBaja !== null && !confirmarPermisoWhatsapp) {
              throw socioPidioBaja(mensajeDeBaja(vuelveTrasBaja));
            }
            const correoTrasBaja = pideCorreoTrasBaja(actual, datos.aceptaCorreo);
            if (correoTrasBaja !== null && !confirmarPermisoCorreo) {
              throw socioPidioBajaCorreo(mensajeDeBajaCorreo(correoTrasBaja));
            }
            const nuevos = {
              ...datos,
              ...fechasDeLaFicha(datos),
              aceptaWhatsappEn: fechaConsentimiento(datos.aceptaWhatsapp, {
                acepta: actual.aceptaWhatsapp,
                en: actual.aceptaWhatsappEn,
              }),
              aceptaCorreoEn: fechaConsentimiento(datos.aceptaCorreo, {
                acepta: actual.aceptaCorreo,
                en: actual.aceptaCorreoEn,
              }),
              ...(datos.aceptaWhatsapp ? { whatsappBajaEn: null } : {}),
              ...bajaDeCorreoAlEditar(actual, datos),
            };
            await tx.socio.update({ where: { id }, data: nuevos });
            // Un socio inactivo no paga: sus suscripciones de cobro automático se cancelan.
            if (actual.activo && !datos.activo) {
              await cancelarDelSocio(tx, id, 'socio_inactivo', new Date());
            }
            // Aceptar el correo permite enviar el aviso que se omitió por no tenerlo.
            const correoNuevo = !actual.aceptaCorreo && datos.aceptaCorreo;
            const repuestos = correoNuevo ? await reponerAvisoOmitido(tx, id, new Date()) : 0;
            await registrarAuditoria(tx, {
              gimnasioId: identidad.gimnasioId,
              usuarioId: identidad.usuarioId,
              accion: ACCIONES_AUDITORIA.SOCIO_EDITAR,
              entidad: 'socio',
              entidadId: id,
              datos: {
                ...cambios(actual, nuevos),
                ...(vuelveTrasBaja === null ? {} : { permisoWhatsappConfirmado: true }),
                ...(correoTrasBaja === null ? {} : { permisoCorreoConfirmado: true }),
                ...(repuestos > 0 ? { avisosRepuestos: repuestos } : {}),
              },
            });
            tocadas = tocadasEn(tx);
            return detalleExistente(tx, id);
          });
          app.sincronizarSuscripciones(identidad.gimnasioId, tocadas);
          return { socio };
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_RUT_REPETIDO);
          throw error;
        }
      },
    );

    app.put(
      '/:id/rut',
      {
        preHandler: permiso,
        schema: {
          params: esquemaParamId,
          body: esquemaCompletarRut,
          response: { 200: respuestaDetalle },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        const { id } = request.params;
        try {
          const socio = await enContexto(prisma, contextoDe(identidad), async (tx) => {
            await completarRut(tx, {
              socioId: id,
              rut: request.body.rut,
              gimnasioId,
              usuarioId: identidad.usuarioId,
            });
            return detalleExistente(tx, id);
          });
          return { socio };
        } catch (error) {
          if (esViolacionDeUnicidad(error)) throw conflicto(MENSAJE_RUT_REPETIDO);
          throw error;
        }
      },
    );

    app.post(
      '/:id/eliminar-datos',
      {
        preHandler: requierePermiso('socios.eliminar_datos'),
        schema: {
          params: esquemaParamId,
          body: esquemaEliminarDatosSocio,
          response: { 200: esquemaResultadoEliminarDatos },
        },
      },
      async (request) => {
        const identidad = identidadDe(request);
        const { gimnasioId } = identidad;
        if (gimnasioId === null) throw prohibido();
        let tocadas: string[] = [];
        const resultado = await enContexto(prisma, contextoDe(identidad), async (tx) => {
          const eliminado = await eliminarDatosDeSocio(tx, {
            socioId: request.params.id,
            confirmacion: request.body,
            gimnasioId,
            usuarioId: identidad.usuarioId,
          });
          // La función SQL cancela sus suscripciones de cobro sin pasar por el registro de
          // `tocadas`: se buscan las que quedaron canceladas y por avisarle a Mercado Pago.
          const porCancelar = await tx.suscripcionCobro.findMany({
            where: {
              estado: 'cancelada',
              desalineada: true,
              membresia: { socioId: request.params.id },
            },
            select: { id: true },
            orderBy: { id: 'asc' },
          });
          tocadas = [...tocadasEn(tx), ...porCancelar.map((s) => s.id)];
          return eliminado;
        });
        // Quedaron canceladas en la misma transacción; Mercado Pago se entera ya confirmado.
        app.sincronizarSuscripciones(gimnasioId, tocadas);
        return { resultado };
      },
    );

    listo();
  };
}
