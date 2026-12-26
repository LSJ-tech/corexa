import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import {
  buscarGimnasioParaBajaWhatsapp,
  buscarGimnasioPorNumeroWhatsapp,
  buscarGimnasiosPorCuentaWhatsapp,
} from '../../lib/db/sin-contexto.js';
import { noAutenticado, prohibido } from '../../lib/errores.js';
import { tipoDeError, type SegundoPlano } from '../../lib/segundo-plano.js';
import { cadaUnoEnSerie } from '../../lib/serie.js';
import { propiedad } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { darDeBaja } from './baja.js';
import { cambiarMensaje, cortarConexion } from './cambios-cuenta.js';
import { anotarEntrega } from './entregas.js';
import { mismaClave, verificarFirmaMeta } from './firma.js';
import { leerAvisos, type AvisoMeta } from './lectura.js';
import {
  ASUNTO_DE_CORTE,
  asuntoDeProblema,
  avisarAdministradores,
  type AsuntoWhatsapp,
  marcarProblema,
  type Destinatarios,
} from './problema.js';

/** Meta junta hasta mil avisos en una solicitud. */
const TAMANO_MAXIMO = 3 * 1024 * 1024;
/** Holgado, como el de Mercado Pago: Meta avisa desde pocas IP y no hay que frenarlo. */
const LIMITE = { max: 600, timeWindow: '1 minute' } as const;
const DESAFIO = /^[\w-]{1,200}$/;

export interface DependenciasAvisosWhatsapp {
  config: Config;
  canales: Pick<Canales, 'correo' | 'correoPermitido'>;
  segundoPlano: SegundoPlano;
}

type Deps = DependenciasAvisosWhatsapp & { prisma: ClienteBD; log: FastifyBaseLogger };

/** El correo al administrador sale después de responderle a Meta. */
function escribir(
  deps: Deps,
  nuevo: Destinatarios | null,
  asunto: AsuntoWhatsapp,
  ahora: Date,
): void {
  if (nuevo === null) return;
  const anotar = (tipo: string) => {
    deps.log.error({ tipo }, 'no se pudo avisar sobre el WhatsApp de un gimnasio');
  };
  const { canales, config } = deps;
  deps.segundoPlano.lanzar(
    () =>
      avisarAdministradores(
        {
          canales,
          appUrl: config.APP_URL,
          alFallar: (error) => {
            anotar(tipoDeError(error));
          },
        },
        nuevo,
        asunto,
        ahora,
      ),
    anotar,
  );
}

type AvisoDeNumero = Extract<AvisoMeta, { phoneNumberId: string }>;
type AvisoDeCuenta = Extract<AvisoMeta, { wabaId: string }>;

/** El gimnasio sale del número que recibió el aviso; lo demás del aviso se busca dentro de él. */
async function aplicarDeNumero(deps: Deps, aviso: AvisoDeNumero, ahora: Date): Promise<void> {
  const { prisma } = deps;
  // La BAJA no se pierde aunque el gimnasio ya no pueda enviar desde ese número.
  const buscar =
    aviso.clase === 'baja' ? buscarGimnasioParaBajaWhatsapp : buscarGimnasioPorNumeroWhatsapp;
  const gimnasioId = await buscar(prisma, aviso.phoneNumberId);
  if (gimnasioId === null) return;
  if (aviso.clase === 'baja') {
    await darDeBaja(prisma, gimnasioId, { ...aviso, ahora });
    return;
  }
  const nuevo = await anotarEntrega(prisma, gimnasioId, aviso, ahora);
  if (nuevo !== null) escribir(deps, nuevo, asuntoDeProblema(nuevo.problema), ahora);
}

async function aplicarAGimnasio(
  deps: Deps,
  aviso: AvisoDeCuenta,
  gimnasioId: string,
  ahora: Date,
): Promise<void> {
  const { prisma } = deps;
  if (aviso.clase === 'mensaje') {
    await cambiarMensaje(prisma, gimnasioId, { ...aviso, ahora });
  } else if (aviso.clase === 'corte') {
    const nuevo = await cortarConexion(prisma, gimnasioId, { ...aviso, ahora });
    escribir(deps, nuevo, ASUNTO_DE_CORTE, ahora);
  } else {
    // La marca va antes de responder (si la base falla, Meta reintenta); el correo, después.
    const nuevo = await enContexto(prisma, contextoDeSistema(gimnasioId), (tx) =>
      marcarProblema(tx, gimnasioId, 'restringida', ahora),
    );
    escribir(deps, nuevo, asuntoDeProblema('restringida'), ahora);
  }
}

async function aplicar(deps: Deps, aviso: AvisoMeta, ahora: Date): Promise<void> {
  if ('phoneNumberId' in aviso) {
    await aplicarDeNumero(deps, aviso, ahora);
    return;
  }
  // Una cuenta de Meta puede ser de varios gimnasios del mismo dueño.
  const gimnasios = await buscarGimnasiosPorCuentaWhatsapp(deps.prisma, aviso.wabaId);
  await cadaUnoEnSerie(gimnasios, (id) => aplicarAGimnasio(deps, aviso, id, ahora));
}

/** Un aviso que falla no impide los demás. Devuelve cuántos fallaron. */
async function aplicarTodos(deps: Deps, avisos: AvisoMeta[]): Promise<number> {
  const ahora = new Date();
  let fallas = 0;
  await cadaUnoEnSerie(avisos, async (aviso) => {
    try {
      await aplicar(deps, aviso, ahora);
    } catch (error) {
      fallas += 1;
      // Solo el tipo: el error de la base puede traer el teléfono de la consulta.
      deps.log.error({ tipo: tipoDeError(error) }, 'no se pudo anotar un aviso de WhatsApp');
    }
  });
  return fallas;
}

function leerJson(cuerpo: Buffer): unknown {
  try {
    return JSON.parse(cuerpo.toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

/**
 * La única dirección a la que Meta avisa. Es pública, sin Origin ni sesión: el `GET` la verifica
 * con la clave de COREXA y el `POST` exige la firma, también en modo `fake`. Con WhatsApp apagado
 * o sin esas variables no existe. No se registra nada del contenido. Responde 200 a lo que no
 * interesa y 500 solo si falló la base, para que Meta reintente; repetir un aviso no cambia nada.
 */
export function rutasAvisosWhatsapp(prisma: ClienteBD, opciones: DependenciasAvisosWhatsapp) {
  return (app: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    const { config } = opciones;
    const { META_APP_SECRET: secreto, WHATSAPP_AVISOS_CLAVE: clave } = config;
    if (config.WHATSAPP_MODO === 'apagado' || !secreto || !clave) {
      listo();
      return;
    }
    const deps = { ...opciones, prisma, log: app.log };
    const ruta = {
      publica: true,
      rateLimit: { ...LIMITE, max: LIMITE.max * config.FACTOR_LIMITES_AUTH },
    };
    // Solo en este plugin: la firma se calcula sobre los bytes, antes de interpretarlos.
    app.removeAllContentTypeParsers();
    app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, cuerpo, hecho) => {
      hecho(null, cuerpo);
    });

    app.get('/avisos', { config: ruta }, (request, reply) => {
      const consulta = (campo: string) => propiedad(request.query, `hub.${campo}`);
      const desafio = consulta('challenge');
      const valida =
        consulta('mode') === 'subscribe' && mismaClave(consulta('verify_token'), clave);
      if (!valida || typeof desafio !== 'string' || !DESAFIO.test(desafio)) {
        throw prohibido('Solicitud no permitida.');
      }
      return reply.type('text/plain').send(desafio);
    });

    app.post('/avisos', { config: ruta, bodyLimit: TAMANO_MAXIMO }, async (request) => {
      const cuerpo = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      if (!verificarFirmaMeta(request.headers['x-hub-signature-256'], cuerpo, secreto)) {
        throw noAutenticado('Solicitud no permitida.');
      }
      if ((await aplicarTodos(deps, leerAvisos(leerJson(cuerpo)))) > 0) {
        // El nombre es lo único que llega a la alerta del superadmin.
        const error = new Error('No se pudieron anotar avisos de WhatsApp.');
        error.name = 'AvisoDeWhatsappSinAnotar';
        throw error;
      }
      return { recibido: true };
    });

    listo();
  };
}
