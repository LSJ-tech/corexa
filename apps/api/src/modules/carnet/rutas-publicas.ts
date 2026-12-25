import {
  contenidoQr,
  dateAFecha,
  esquemaCarnet,
  hoyEnChile,
  type Carnet,
  type FechaISO,
} from '@corexa/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ClienteTx } from '../../lib/db/index.js';
import { buscarCarnetPorCodigo } from '../../lib/db/sin-contexto.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import type { ProveedorZod } from '../../plugins/zod.js';
import { verificarOrigen } from '../auth/sesion-http.js';
import { situacionDelSocio, type Situacion } from '../cobro-en-linea/cobros.js';
import { urlPagoParaAviso, type CobroEnAvisos } from '../cobro-en-linea/enlace-de-aviso.js';
import type { ProveedorPagos } from '../cobro-en-linea/proveedor.js';
import { contextoDeSistema } from '../recordatorios/generar.js';

/** Holgado: muchos socios abren su carnet desde el mismo wifi del gimnasio. */
const LIMITE_CARNET = { max: 300, timeWindow: '15 minutes' } as const;

const CODIGO_VALIDO = /^[A-Za-z0-9_-]{22}$/;
const parametros = z.object({ codigo: z.string() });
const NO_DISPONIBLE = { tipo: 'no_disponible' } as const;

/** El vencimiento que se muestra; el plan vale hasta el final de ese día, en Chile. */
function planDe(situacion: Situacion): Extract<Carnet, { tipo: 'carnet' }>['plan'] {
  if (situacion.tipo === 'recepcion') return null;
  const vencimiento: FechaISO =
    situacion.tipo === 'al_dia' ? situacion.vencimiento : dateAFecha(situacion.vencimiento);
  return { estado: vencimiento < hoyEnChile() ? 'vencido' : 'vigente', vencimiento };
}

/**
 * Con el cobro automático activo y el plan vigente, Mercado Pago cobra solo: ofrecer "Pagar" sería
 * cobrarle dos veces (la misma regla del aviso preventivo). Vencido sí, porque el cargo falló.
 */
async function seCobraSolo(tx: ClienteTx, membresiaId: string): Promise<boolean> {
  const activa = await tx.suscripcionCobro.findFirst({
    where: { membresiaId, estado: 'activa' },
    select: { id: true },
  });
  return activa !== null;
}

/**
 * La ruta pública de Mi carnet (`/carnet/<código>`). No hay sesión: el gimnasio y el socio salen
 * del código. Todo lo que no se puede mostrar responde igual (`no_disponible`), y del socio solo
 * sale su nombre de pila, su QR, su vencimiento y, si corresponde, su enlace de pago.
 */
export function rutasCarnetPublicas(
  prisma: ClienteBD,
  proveedor: ProveedorPagos | null,
  config: Config,
) {
  // El factor es 1 salvo en los E2E (ver config/env.ts).
  const limite = { ...LIMITE_CARNET, max: LIMITE_CARNET.max * config.FACTOR_LIMITES_AUTH };

  /** Con `PAGOS_MODO` apagado no hay botón de pagar. */
  function cobroPara(request: FastifyRequest): CobroEnAvisos | null {
    if (proveedor === null) return null;
    return {
      config,
      alFallar: (error) => {
        request.log.error(
          { tipo: tipoDeError(error) },
          'no se pudo preparar el enlace de pago del carnet',
        );
      },
    };
  }

  async function carnetDe(request: FastifyRequest, codigo: string): Promise<Carnet> {
    if (!CODIGO_VALIDO.test(codigo)) return NO_DISPONIBLE;
    const encontrado = await buscarCarnetPorCodigo(prisma, codigo);
    if (encontrado === null) return NO_DISPONIBLE;
    const { gimnasioId, socioId, gimnasio } = encontrado;
    const cobro = cobroPara(request);
    return enContexto(prisma, contextoDeSistema(gimnasioId), async (tx): Promise<Carnet> => {
      // El código se vuelve a exigir: pudieron cambiarlo después de buscarlo.
      const socio = await tx.socio.findUnique({
        where: { id: socioId, codigoCarnet: codigo, eliminadoEn: null },
        select: { activo: true, codigoAcceso: true },
      });
      const actual = socio === null ? null : await situacionDelSocio(tx, socioId);
      if (socio === null || actual === null) return NO_DISPONIBLE;
      const { nombre, situacion } = actual;
      if (!socio.activo) return { tipo: 'recepcion', gimnasio, nombre };
      const plan = planDe(situacion);
      const ofrecePagar =
        situacion.tipo === 'puede_pagar' &&
        (plan?.estado === 'vencido' || !(await seCobraSolo(tx, situacion.membresiaId)));
      const pagar =
        ofrecePagar && cobro !== null
          ? await urlPagoParaAviso(tx, cobro, { gimnasioId, socioId })
          : undefined;
      return {
        tipo: 'carnet',
        gimnasio,
        nombre,
        contenido: contenidoQr(socio.codigoAcceso),
        plan,
        pagar: pagar ?? null,
      };
    });
  }

  return (instancia: FastifyInstance, _opciones: unknown, listo: (error?: Error) => void): void => {
    instancia.withTypeProvider<ProveedorZod>().get(
      '/:codigo',
      {
        config: { publica: true, rateLimit: limite },
        schema: { params: parametros, response: { 200: esquemaCarnet } },
      },
      async (request, respuesta) => {
        // Lo que ve una persona con su enlace no se guarda en cachés compartidas.
        void respuesta.header('cache-control', 'no-store');
        verificarOrigen(request, config);
        return carnetDe(request, request.params.codigo);
      },
    );

    listo();
  };
}
