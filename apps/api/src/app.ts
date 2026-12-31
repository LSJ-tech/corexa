import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { advertenciasDeMensajeria, type Config } from './config/env.js';
import type { ClienteBD } from './lib/db/index.js';
import { opcionesLogger, type DestinoLogs } from './lib/logger.js';
import { crearSegundoPlano, tipoDeError, type SegundoPlano } from './lib/segundo-plano.js';
import { crearServicioRecuperacion } from './modules/auth/recuperacion.js';
import { rutasAvisosCorreo } from './modules/avisos-correo/rutas-publicas.js';
import { rutasRecuperacion } from './modules/auth/rutas-recuperacion.js';
import { rutasAuth } from './modules/auth/rutas.js';
import { crearServicioAuth } from './modules/auth/servicio.js';
import { crearAlertas } from './modules/avisos-corexa/alertas-api.js';
import { rutasLogo } from './modules/configuracion/logo.js';
import { rutasConfiguracion } from './modules/configuracion/rutas.js';
import { rutasCodigoDatos } from './modules/datos-socio/codigos.js';
import { crearLimiteDeCorreos } from './modules/autorizaciones/limites.js';
import { rutasFirmar } from './modules/autorizaciones/rutas-publicas.js';
import { rutasMisDatos } from './modules/datos-socio/rutas-publicas.js';
import { rutasDatosSocio } from './modules/datos-socio/rutas.js';
import { rutasCodigo } from './modules/asistencia/rutas-codigo.js';
import { rutasCarteles } from './modules/asistencia/carteles.js';
import { rutasDispositivos } from './modules/asistencia/dispositivos.js';
import { rutasCartel } from './modules/asistencia/rutas-cartel.js';
import { rutasCarnetPublicas } from './modules/carnet/rutas-publicas.js';
import { rutasTablet } from './modules/asistencia/rutas-tablet.js';
import { rutasAsistencia } from './modules/asistencia/rutas.js';
import { rutasExportaciones } from './modules/exportaciones/rutas.js';
import { rutasReportes } from './modules/reportes/rutas.js';
import { rutasGimnasios } from './modules/gimnasios/rutas.js';
import { rutasUsuariosDeGimnasio } from './modules/gimnasios/rutas-usuarios.js';
import { rutasPlataforma } from './modules/plataforma/rutas.js';
import { rutasSuscripcion } from './modules/suscripcion/rutas.js';
import { rutasTerminos } from './modules/terminos/rutas.js';
import { rutasImportaciones } from './modules/importaciones/rutas.js';
import { rutasAvisosCobro } from './modules/cobro-en-linea/rutas-avisos.js';
import { rutasCuentaCobro } from './modules/cobro-en-linea/rutas-cuenta.js';
import { rutasEnlacesPago } from './modules/cobro-en-linea/rutas-enlaces.js';
import { rutasRevisionCobros } from './modules/cobro-en-linea/rutas-revision.js';
import { rutasSimulacionPagos } from './modules/cobro-en-linea/rutas-simulacion.js';
import { rutasPagarPublicas } from './modules/cobro-en-linea/rutas-publicas.js';
import { crearProveedorPagos } from './modules/cobro-en-linea/fabrica.js';
import { ProveedorPagosFake } from './modules/cobro-en-linea/fake.js';
import { decorarSincronizacion } from './modules/cobro-automatico/plugin.js';
import { rutasCobroAutomaticoSocio } from './modules/cobro-automatico/rutas-ficha.js';
import type { ProveedorPagos } from './modules/cobro-en-linea/proveedor.js';
import { crearCanales, type Canales } from './modules/mensajeria/fabrica.js';
import { rutasMorosos } from './modules/morosos/rutas.js';
import { rutasAvisosPagoCorexa } from './modules/pago-corexa/rutas-avisos.js';
import { rutasPagoCorexaGimnasio } from './modules/pago-corexa/rutas-gimnasio.js';
import { rutasPagoCorexaPlataforma } from './modules/pago-corexa/rutas-plataforma.js';
import { rutasPagos } from './modules/pagos/rutas.js';
import { rutasPlanes } from './modules/planes/rutas.js';
import { rutasRescate } from './modules/rescate/rutas.js';
import { rutasDashboard } from './modules/dashboard/rutas.js';
import { rutasAsignarPlan } from './modules/socios/asignar-plan.js';
import { rutasCongelamiento } from './modules/socios/congelar.js';
import { rutasPrecioEspecial } from './modules/socios/precio-especial.js';
import { rutasCambiarPlan } from './modules/socios/cambiar-plan.js';
import { rutasSocios } from './modules/socios/rutas.js';
import { rutasVencimiento } from './modules/socios/vencimiento.js';
import { rutasAvisos } from './modules/avisos/rutas.js';
import { rutasSolicitudes } from './modules/solicitudes/rutas.js';
import { rutasUsuarios } from './modules/usuarios/rutas.js';
import { rutasSaludBasica, rutasSaludLista } from './modules/salud/rutas.js';
import { crearEnvioWhatsapp } from './modules/whatsapp/canal-gimnasio.js';
import { rutasCuentaWhatsapp } from './modules/whatsapp/rutas-cuenta.js';
import { rutasAvisosWhatsapp } from './modules/whatsapp/rutas-avisos.js';
import type { ProveedorWhatsapp } from './modules/whatsapp/proveedor.js';
import { registrarAutenticacion } from './plugins/autenticacion.js';
import { registrarManejoErrores } from './plugins/errores.js';
import { registrarSeguridad } from './plugins/seguridad.js';
import { configurarZod } from './plugins/zod.js';

export interface OpcionesAppBase {
  config: Config;
  destinoLogs?: DestinoLogs;
  /** Se entera de cada error que se responde con un 500. */
  alErrorInterno?: (error: unknown, request: FastifyRequest) => void;
}

export interface OpcionesApp extends Omit<OpcionesAppBase, 'alErrorInterno'> {
  prisma: ClienteBD;
  /** Por defecto, los que indica la configuración. Los tests pasan canales simulados. */
  canales?: Canales;
  /** Por defecto, el que indica `PAGOS_MODO`. `null`: sin cobro en línea. Los tests pasan el simulado. */
  proveedorPagos?: ProveedorPagos | null;
  /** Por defecto, el que indica `WHATSAPP_MODO`. Los tests pasan el simulado. */
  proveedorWhatsapp?: ProveedorWhatsapp | null;
  segundoPlano?: SegundoPlano;
}

/**
 * Capa HTTP sin base de datos: logger, validación con Zod, errores, seguridad HTTP y
 * /salud. Los tests unitarios la usan directamente.
 */
export async function construirAppBase({
  config,
  destinoLogs,
  alErrorInterno,
}: OpcionesAppBase): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opcionesLogger(config, destinoLogs),
    // El id de cada request lo genera el servidor; no se confía en el que mande el cliente.
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    bodyLimit: 100 * 1024,
    // Solo los primeros TRUST_PROXY saltos pueden fijar la IP real (X-Forwarded-For);
    // con 0 no se confía en ninguno y la IP es la de la conexión.
    trustProxy: (_direccion: string, salto: number) => salto < config.TRUST_PROXY,
  });

  for (const advertencia of advertenciasDeMensajeria(config)) app.log.warn(advertencia);

  configurarZod(app);
  registrarManejoErrores(app, alErrorInterno);
  await registrarSeguridad(app, config);
  rutasSaludBasica(app);

  return app;
}

/** Aplicación completa: la capa base más autenticación, sesiones y salud con base de datos. */
export async function construirApp({
  prisma,
  canales: canalesDados,
  proveedorPagos: proveedorPagosDado,
  proveedorWhatsapp,
  segundoPlano = crearSegundoPlano(),
  ...opciones
}: OpcionesApp): Promise<FastifyInstance> {
  const canales = canalesDados ?? crearCanales(opciones.config);
  const proveedorPagos =
    proveedorPagosDado === undefined ? crearProveedorPagos(opciones.config) : proveedorPagosDado;
  const whatsapp = crearEnvioWhatsapp(opciones.config, proveedorWhatsapp);
  const app: FastifyInstance = await construirAppBase({
    ...opciones,
    // Las alertas necesitan `app.log`: se buscan recién cuando ocurre el error.
    alErrorInterno: (error, request) => {
      app.alertasCorexa.anotarError({
        metodo: request.method,
        ruta: request.routeOptions.url ?? 'desconocida',
        tipo: tipoDeError(error),
        solicitud: request.id,
      });
    },
  });
  app.decorate('alertasCorexa', crearAlertas({ prisma, canales, segundoPlano, log: app.log }));
  // Al cerrar, se termina lo que quedó enviándose antes de soltar la base.
  app.addHook('onClose', () => {
    app.alertasCorexa.cerrar();
    return segundoPlano.esperar();
  });
  await registrarAutenticacion(app, opciones.config, prisma);
  decorarSincronizacion(app, {
    prisma,
    proveedor: proveedorPagos,
    config: opciones.config,
    segundoPlano,
    canales,
  });

  const servicioAuth = crearServicioAuth({
    prisma,
    config: opciones.config,
    firmarAcceso: (claims) => Promise.resolve(app.jwt.sign(claims)),
    log: app.log,
  });

  const servicioRecuperacion = crearServicioRecuperacion({
    prisma,
    config: opciones.config,
    canales,
    log: app.log,
  });

  rutasSaludLista(app, prisma);
  await app.register(rutasAuth(servicioAuth, opciones.config), { prefix: '/v1/auth' });
  await app.register(rutasRecuperacion(servicioRecuperacion, segundoPlano, opciones.config), {
    prefix: '/v1/auth',
  });
  await app.register(rutasGimnasios(prisma, canales, opciones.config), {
    prefix: '/v1/gimnasios',
  });
  await app.register(rutasUsuariosDeGimnasio(prisma, canales, opciones.config), {
    prefix: '/v1/gimnasios',
  });
  await app.register(rutasPlataforma(prisma, { canales, config: opciones.config }), {
    prefix: '/v1/plataforma',
  });
  await app.register(rutasPagoCorexaPlataforma(prisma, proveedorPagos, opciones.config), {
    prefix: '/v1/plataforma/pago-corexa',
  });
  await app.register(rutasAvisosPagoCorexa(prisma, proveedorPagos, opciones.config), {
    prefix: '/v1/pago-corexa',
  });
  // La oferta del plan Pro solo existe si el servidor puede cobrar en línea.
  const cobroDisponible = proveedorPagos !== null && opciones.config.MP_CLAVE_CIFRADO !== undefined;
  await app.register(rutasSuscripcion(prisma, { cobroDisponible }), {
    prefix: '/v1/suscripcion',
  });
  await app.register(rutasPagoCorexaGimnasio(prisma, proveedorPagos, opciones.config), {
    prefix: '/v1/suscripcion/pago-en-linea',
  });
  await app.register(rutasTerminos(prisma), { prefix: '/v1/terminos' });
  await app.register(rutasUsuarios(prisma, canales, opciones.config), { prefix: '/v1/usuarios' });
  await app.register(rutasPlanes(prisma), { prefix: '/v1/planes' });
  await app.register(
    rutasSocios(prisma, canales, segundoPlano, {
      hayServicio: proveedorPagos !== null && opciones.config.MP_CLAVE_CIFRADO !== undefined,
      config: opciones.config,
    }),
    { prefix: '/v1/socios' },
  );
  await app.register(rutasPrecioEspecial(prisma), { prefix: '/v1/socios' });
  await app.register(rutasCambiarPlan(prisma), { prefix: '/v1/socios' });
  await app.register(rutasCongelamiento(prisma), { prefix: '/v1/socios' });
  await app.register(rutasVencimiento(prisma), { prefix: '/v1/socios' });
  await app.register(
    rutasCobroAutomaticoSocio(prisma, {
      canales,
      proveedor: proveedorPagos,
      config: opciones.config,
    }),
    { prefix: '/v1/socios' },
  );
  await app.register(rutasAsignarPlan(prisma), { prefix: '/v1/socios' });
  await app.register(rutasDashboard(prisma), { prefix: '/v1/dashboard' });
  await app.register(rutasMorosos(prisma), { prefix: '/v1/morosos' });
  await app.register(rutasConfiguracion(prisma), { prefix: '/v1/configuracion' });
  await app.register(rutasLogo(prisma, opciones.config), { prefix: '/v1/configuracion/logo' });
  await app.register(rutasPagos(prisma, canales, segundoPlano, opciones.config), {
    prefix: '/v1',
  });
  await app.register(rutasCuentaCobro(prisma, proveedorPagos, opciones.config), {
    prefix: '/v1/cobro-en-linea',
  });
  await app.register(rutasAvisosCobro(prisma, proveedorPagos, opciones.config), {
    prefix: '/v1/cobro-en-linea',
  });
  await app.register(
    rutasAvisosWhatsapp(prisma, { canales, segundoPlano, config: opciones.config }),
    {
      prefix: '/v1/whatsapp',
    },
  );
  await app.register(rutasCuentaWhatsapp(prisma, { canales, whatsapp, config: opciones.config }), {
    prefix: '/v1/whatsapp',
  });
  await app.register(rutasRevisionCobros(prisma, proveedorPagos, opciones.config), {
    prefix: '/v1/cobro-en-linea',
  });
  await app.register(rutasEnlacesPago(prisma, proveedorPagos, opciones.config), {
    prefix: '/v1/socios',
  });
  await app.register(rutasPagarPublicas(prisma, proveedorPagos, opciones.config), {
    prefix: '/v1/pagar',
  });
  await app.register(rutasCarnetPublicas(prisma, proveedorPagos, opciones.config), {
    prefix: '/v1/carnet',
  });
  await app.register(rutasAvisosCorreo(prisma, opciones.config), {
    prefix: '/v1/avisos-correo',
  });
  // Solo para los E2E: fuera de NODE_ENV=test con el cobro simulado, la ruta no existe.
  if (
    opciones.config.NODE_ENV === 'test' &&
    opciones.config.PAGOS_MODO === 'fake' &&
    proveedorPagos instanceof ProveedorPagosFake
  ) {
    await app.register(rutasSimulacionPagos(proveedorPagos), { prefix: '/v1/pruebas' });
  }
  await app.register(rutasImportaciones(prisma), { prefix: '/v1/importaciones' });
  await app.register(rutasExportaciones(prisma), { prefix: '/v1/exportaciones' });
  await app.register(rutasReportes(prisma), { prefix: '/v1/reportes' });
  await app.register(rutasAsistencia(prisma), { prefix: '/v1' });
  await app.register(rutasRescate(prisma), { prefix: '/v1/rescate' });
  await app.register(rutasSolicitudes(prisma, { canales, segundoPlano, config: opciones.config }), {
    prefix: '/v1/solicitudes',
  });
  await app.register(rutasAvisos(prisma, canales), { prefix: '/v1/avisos' });
  await app.register(rutasDispositivos(prisma, opciones.config), {
    prefix: '/v1/asistencia/dispositivos',
  });
  await app.register(rutasTablet(prisma, opciones.config), { prefix: '/v1/asistencia/tablet' });
  await app.register(rutasCartel(prisma, opciones.config), { prefix: '/v1/asistencia/cartel' });
  await app.register(rutasCarteles(prisma), { prefix: '/v1/asistencia/carteles' });
  // Los correos que piden autorizar a un menor comparten un cupo, salgan de donde salgan.
  const correosDeAutorizacion = {
    prisma,
    canales,
    config: opciones.config,
    limite: crearLimiteDeCorreos(opciones.config.FACTOR_LIMITES_AUTH),
  };
  await app.register(rutasMisDatos(correosDeAutorizacion, opciones.config, segundoPlano), {
    prefix: '/v1/mis-datos',
  });
  await app.register(rutasFirmar(correosDeAutorizacion, opciones.config, segundoPlano), {
    prefix: '/v1/firmar',
  });
  await app.register(rutasCodigoDatos(prisma), { prefix: '/v1/datos-socio/codigo' });
  await app.register(rutasDatosSocio(correosDeAutorizacion, opciones.config), {
    prefix: '/v1/datos-socio',
  });
  await app.register(rutasCodigo({ prisma, canales, config: opciones.config, segundoPlano }), {
    prefix: '/v1',
  });

  return app;
}
