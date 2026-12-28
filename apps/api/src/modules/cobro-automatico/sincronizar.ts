import { ACCIONES_AUDITORIA, dateAFecha, fechaADate, hoyEnChile } from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { buscarCuentaPorCodigoAviso } from '../../lib/db/sin-contexto.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { gimnasioPuedeCobrarAutomatico, tokenVigente } from '../cobro-en-linea/cuenta.js';
import {
  ErrorProveedorPagos,
  type CambioSuscripcion,
  type ProveedorPagos,
  type SuscripcionProveedor,
} from '../cobro-en-linea/proveedor.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { cancelar } from './cancelacion.js';
import { MOTIVOS_CANCELACION, MS_VIGENCIA_INSCRIPCION } from './inscripcion.js';
import { alinearPrecio } from './precio.js';

/**
 * Llevar a Mercado Pago lo que dice Corexa de cada suscripción de cobro, y traer a Corexa lo que
 * Mercado Pago dice de ella. Mercado Pago se llama siempre fuera de toda transacción; las escrituras
 * van en transacciones cortas con el contexto del gimnasio. Si una llamada falla, la fila queda
 * `desalineada` y la tarea la reintenta: nada se deshace en Corexa.
 *
 * Mercado Pago no mueve la fecha del próximo cargo de una suscripción ya creada, así que aquí
 * nunca se intenta.
 */

export interface DependenciasSincronizacion {
  prisma: ClienteBD;
  proveedor: ProveedorPagos;
  config: Pick<Config, 'MP_CLAVE_CIFRADO' | 'API_URL' | 'APP_URL'>;
  ahora: Date;
  /**
   * Con qué mandar los correos de aviso al socio en la revisión de la tarea (`revisarSuscripciones`).
   * Sin esto no se envía ninguno (la tarea los envía solo dentro de su ventana horaria).
   */
  canales?: Pick<Canales, 'correo' | 'correoPermitido'>;
  /** Para anotar el tipo de una falla del proveedor (nunca su contenido). */
  alFallar?: (error: unknown) => void;
}

export interface ResultadoSincronizacion {
  /** Dónde inscribe su tarjeta el socio. Solo cuando esta llamada creó la suscripción allá. */
  urlInscripcion: string | null;
  /** La fila quedó igual que Mercado Pago (`desalineada = false`). */
  alineada: boolean;
}

const SIN_CAMBIOS: ResultadoSincronizacion = { urlInscripcion: null, alineada: false };

/** La referencia con que Corexa crea cada suscripción y reconoce las suyas. */
export const referenciaDeSuscripcion = (id: string): string => `corexa-sus-${id}`;

type Suscripcion = NonNullable<Awaited<ReturnType<ClienteBD['suscripcionCobro']['findUnique']>>>;

interface Credencial {
  token: string;
  vendedorId: string;
}

/** `null` si no hay clave de cifrado o el gimnasio no tiene una cuenta conectada. */
async function credencialDe(
  deps: Pick<DependenciasSincronizacion, 'prisma' | 'proveedor' | 'config'>,
  gimnasioId: string,
): Promise<Credencial | null> {
  const clave = deps.config.MP_CLAVE_CIFRADO;
  if (clave === undefined) return null;
  // Aunque el cobro esté apagado: cancelar o pausar tiene que seguir funcionando.
  return tokenVigente(deps.prisma, contextoDeSistema(gimnasioId), deps.proveedor, clave, {
    incluirApagada: true,
  });
}

/**
 * Qué hay que cambiar en Mercado Pago para que se parezca a la fila, y si después de eso quedan
 * iguales (`alineable`): algunas diferencias no se pueden cerrar desde Corexa.
 */
function cambioNecesario(
  suscripcion: Suscripcion,
  remota: SuscripcionProveedor,
  subidaAvisada: boolean,
): { cambio: CambioSuscripcion; alineable: boolean } {
  const cambio: CambioSuscripcion = {};
  if (remota.estado === 'cancelada') {
    // Lo cancelado no se revive: si Corexa la quería viva, `refrescarDesdeProveedor` la cancela aquí.
    return { cambio, alineable: suscripcion.estado === 'cancelada' };
  }
  if (suscripcion.estado === 'cancelada') {
    cambio.estado = 'cancelada';
    return { cambio, alineable: true };
  }
  if (suscripcion.estado === 'pendiente') {
    // Solo una inscripción que allá sigue sin autorizar se ajusta: si el socio ya la autorizó con
    // otro monto, ese es el que aceptó y no se le cambia (ver `refrescarConLectura`).
    if (remota.estado === 'pendiente' && remota.monto !== suscripcion.monto) {
      cambio.monto = suscripcion.monto;
    }
    return { cambio, alineable: remota.estado === 'pendiente' };
  }
  // Una activa o pausada nunca recibe un monto más alto que el que Mercado Pago ya cobra, salvo un
  // aumento que ya pasó por su aviso de 7 días: lo demás sube solo por `monto_nuevo`.
  const subeSinAviso = remota.monto > 0 && suscripcion.monto > remota.monto && !subidaAvisada;
  if (remota.monto !== suscripcion.monto && !subeSinAviso) cambio.monto = suscripcion.monto;
  // Activa o pausada: sin tarjeta inscrita (pendiente) no hay nada que activar ni pausar.
  if (remota.estado === 'pendiente' || remota.estado === 'otro')
    return { cambio, alineable: false };
  if (
    (suscripcion.estado === 'activa' || suscripcion.estado === 'pausada') &&
    remota.estado !== suscripcion.estado
  ) {
    cambio.estado = suscripcion.estado;
  }
  return { cambio, alineable: true };
}

/**
 * Lleva a Mercado Pago lo que dice la fila: la crea allá si falta (solo `pendiente`), y después
 * cambia el monto y el estado (activa, pausada o cancelada) si difieren. Una fila `cancelada` sin
 * suscripción allá no necesita nada. Al terminar marca `desalineada = false` y `sincronizada_en`,
 * salvo que la fila haya cambiado mientras tanto: entonces queda para la próxima vuelta.
 *
 * No lanza por fallas del proveedor: devuelve `alineada: false` y la fila queda `desalineada`.
 */
export async function sincronizarSuscripcion(
  deps: DependenciasSincronizacion,
  gimnasioId: string,
  suscripcionId: string,
): Promise<ResultadoSincronizacion> {
  const contexto = contextoDeSistema(gimnasioId);
  const leida = await enContexto(deps.prisma, contexto, async (tx) => {
    const suscripcion = await tx.suscripcionCobro.findUnique({ where: { id: suscripcionId } });
    if (suscripcion === null) return null;
    const enlace = await tx.enlacePago.findUnique({
      where: { id: suscripcion.enlaceId },
      select: { codigo: true },
    });
    const cuenta = await tx.cuentaCobro.findUnique({
      where: { gimnasioId },
      select: { codigoAviso: true },
    });
    const gimnasio = await tx.gimnasio.findUnique({
      where: { id: gimnasioId },
      select: { nombre: true },
    });
    return { suscripcion, codigoEnlace: enlace?.codigo, cuenta, nombre: gimnasio?.nombre };
  });
  if (leida === null) return { urlInscripcion: null, alineada: true };
  const { suscripcion: s } = leida;
  const hoy = hoyEnChile(deps.ahora);

  // Sin suscripción allá y sin nada que crear: no hace falta llamar a Mercado Pago.
  if (s.proveedorSuscripcionId === null) {
    const vencida =
      s.estado === 'pendiente' &&
      (deps.ahora.getTime() - s.creadoEn.getTime() >= MS_VIGENCIA_INSCRIPCION ||
        s.proximoCargo === null ||
        dateAFecha(s.proximoCargo) <= hoy);
    if (s.estado === 'cancelada' || vencida) {
      const alineada = await enContexto(deps.prisma, contexto, async (tx) => {
        const { count } = await tx.suscripcionCobro.updateMany({
          where: { id: s.id, estado: s.estado, proveedorSuscripcionId: null },
          data:
            s.estado === 'cancelada'
              ? { desalineada: false, sincronizadaEn: deps.ahora }
              : {
                  estado: 'cancelada',
                  motivoCancelacion: MOTIVOS_CANCELACION.expirada,
                  canceladaEn: deps.ahora,
                  desalineada: false,
                  sincronizadaEn: deps.ahora,
                },
        });
        return count === 1;
      });
      return { urlInscripcion: null, alineada };
    }
  }

  try {
    const credencial = await credencialDe(deps, gimnasioId);
    if (credencial === null) return SIN_CAMBIOS;
    if (s.proveedorSuscripcionId === null) {
      return await crearEnProveedor(deps, credencial, leida);
    }
    return await igualarEnProveedor(deps, credencial, s, s.proveedorSuscripcionId);
  } catch (error) {
    if (!(error instanceof ErrorProveedorPagos)) throw error;
    deps.alFallar?.(error);
    return SIN_CAMBIOS;
  }
}

/** La suscripción todavía no existe en Mercado Pago: se crea con lo que dice la fila. */
async function crearEnProveedor(
  deps: DependenciasSincronizacion,
  credencial: Credencial,
  leida: {
    suscripcion: Suscripcion;
    codigoEnlace: string | undefined;
    cuenta: { codigoAviso: string } | null;
    nombre: string | undefined;
  },
): Promise<ResultadoSincronizacion> {
  const { suscripcion: s, codigoEnlace, cuenta, nombre } = leida;
  // Solo una inscripción en curso se crea; lo demás (activa, pausada) ya debería existir allá.
  if (s.estado !== 'pendiente' || s.proximoCargo === null) return SIN_CAMBIOS;
  if (cuenta === null || codigoEnlace === undefined || nombre === undefined) return SIN_CAMBIOS;

  const creada = await deps.proveedor.crearSuscripcion(credencial.token, {
    referencia: referenciaDeSuscripcion(s.id),
    titulo: `Mensualidad ${nombre}`,
    monto: s.monto,
    periodoMeses: s.periodoMeses,
    inicio: dateAFecha(s.proximoCargo),
    correoPagador: s.correoPagador,
    urlAviso: `${deps.config.API_URL}/v1/cobro-en-linea/avisos/${cuenta.codigoAviso}`,
    // La página que dice si quedó activado: pregunta a Mercado Pago, no cree lo que traiga la dirección.
    urlVuelta: `${deps.config.APP_URL}/pagar/${codigoEnlace}/automatico`,
  });

  // Se anota si nadie la creó antes. Si otra solicitud ganó, la que sobra se cancela allá.
  const resultado = await enContexto(deps.prisma, contextoDeSistema(s.gimnasioId), async (tx) => {
    const { count } = await tx.suscripcionCobro.updateMany({
      where: { id: s.id, proveedorSuscripcionId: null },
      data: { proveedorSuscripcionId: creada.suscripcionId },
    });
    if (count === 0) return 'perdida' as const;
    const fresca = await tx.suscripcionCobro.findUniqueOrThrow({ where: { id: s.id } });
    // Si la fila cambió mientras se creaba (la cancelaron), queda desalineada: allá hay que
    // cancelarla y la tarea lo hace.
    const igual = fresca.estado === 'pendiente' && fresca.monto === s.monto;
    await tx.suscripcionCobro.update({
      where: { id: s.id },
      data: igual ? { desalineada: false, sincronizadaEn: deps.ahora } : { desalineada: true },
    });
    return igual ? ('lista' as const) : ('cambio' as const);
  });
  if (resultado === 'perdida') {
    try {
      await deps.proveedor.actualizarSuscripcion(credencial.token, creada.suscripcionId, {
        estado: 'cancelada',
      });
    } catch (error) {
      if (!(error instanceof ErrorProveedorPagos)) throw error;
      deps.alFallar?.(error);
    }
    return SIN_CAMBIOS;
  }
  if (resultado === 'cambio') return SIN_CAMBIOS;
  return { urlInscripcion: creada.urlInscripcion, alineada: true };
}

/**
 * El socio pudo autorizar una inscripción sin que llegara el aviso: antes de llevarle un monto, se
 * trae lo que dice Mercado Pago. Si ya está autorizada se activa con el monto que él aceptó, y un
 * aumento sigue el camino de siempre (aviso de 7 días) en vez de llegar de golpe. Devuelve la fila
 * como quedó, o `null` si desapareció.
 */
async function traerAutorizacion(
  deps: DependenciasSincronizacion,
  s: Suscripcion,
): Promise<Suscripcion | null> {
  const { resultado } = await refrescarConLectura(deps, s.gimnasioId, s.id);
  if (resultado === 'sin_cambios') return s;
  return enContexto(deps.prisma, contextoDeSistema(s.gimnasioId), (tx) =>
    tx.suscripcionCobro.findUnique({ where: { id: s.id } }),
  );
}

/** La suscripción ya existe en Mercado Pago: se compara y se cambia lo que difiera. */
async function igualarEnProveedor(
  deps: DependenciasSincronizacion,
  credencial: Credencial,
  suscripcion: Suscripcion,
  proveedorId: string,
): Promise<ResultadoSincronizacion> {
  const leida =
    suscripcion.estado === 'pendiente' ? await traerAutorizacion(deps, suscripcion) : suscripcion;
  if (leida === null) return { urlInscripcion: null, alineada: true };
  let s = leida;
  const remota = await deps.proveedor.consultarSuscripcion(credencial.token, proveedorId);
  // Una cancelada que Mercado Pago no conoce no necesita nada; una viva que no conoce, sí un humano.
  if (remota === null) return finalizar(deps, s, proveedorId, s.estado === 'cancelada');
  // Una suscripción de otra cuenta no se toca.
  if (remota.vendedorId !== credencial.vendedorId) return SIN_CAMBIOS;

  let subidaAvisada = false;
  if (
    (s.estado === 'activa' || s.estado === 'pausada') &&
    remota.estado !== 'cancelada' &&
    remota.monto > 0 &&
    s.monto > remota.monto
  ) {
    subidaAvisada = await fueSubidaAvisada(deps, s);
    if (!subidaAvisada) {
      // Un monto más alto que el de Mercado Pago sin que haya pasado por el aviso (una escritura
      // con una fila vieja): se devuelve al que se cobra y la subida sigue su camino de aviso.
      const reparada = await repararSubidaSinAviso(deps, s, remota.monto);
      if (reparada === null) return { urlInscripcion: null, alineada: true };
      s = reparada;
    }
  }

  const { cambio, alineable } = cambioNecesario(s, remota, subidaAvisada);
  if (cambio.monto !== undefined || cambio.estado !== undefined) {
    await deps.proveedor.actualizarSuscripcion(credencial.token, proveedorId, cambio);
  }
  return finalizar(deps, s, proveedorId, alineable);
}

/**
 * ¿El monto de la fila es el de un aumento que ya cumplió su aviso? Solo esos suben el cobro en
 * Mercado Pago: `promoverMontoNuevo` deja `promovido` en la última anotación de monto.
 */
async function fueSubidaAvisada(
  deps: DependenciasSincronizacion,
  s: Suscripcion,
): Promise<boolean> {
  const ultima = await enContexto(deps.prisma, contextoDeSistema(s.gimnasioId), (tx) =>
    tx.auditoria.findFirst({
      where: {
        accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_MONTO,
        entidad: 'suscripcion_cobro',
        entidadId: s.id,
      },
      orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
      select: { datos: true },
    }),
  );
  const datos = ultima?.datos;
  if (datos === null || typeof datos !== 'object' || Array.isArray(datos)) return false;
  return datos.promovido === true && datos.despues === s.monto;
}

/**
 * Devuelve al monto que cobra Mercado Pago una fila que lo superaba sin aviso, y deja que
 * `alinearPrecio` vuelva a anotar la subida (con su aviso de 7 días) si el precio sigue más alto.
 * `null` si la fila desapareció; si cambió mientras tanto, queda como la dejó el otro cambio.
 */
async function repararSubidaSinAviso(
  deps: DependenciasSincronizacion,
  s: Suscripcion,
  montoRemoto: number,
): Promise<Suscripcion | null> {
  return enContexto(deps.prisma, contextoDeSistema(s.gimnasioId), async (tx) => {
    const { count } = await tx.suscripcionCobro.updateMany({
      where: { id: s.id, estado: s.estado, monto: s.monto },
      data: { monto: montoRemoto, desalineada: true },
    });
    if (count === 1) {
      const fresca = await tx.suscripcionCobro.findUniqueOrThrow({ where: { id: s.id } });
      await alinearPrecio(tx, fresca, deps.ahora);
    }
    return tx.suscripcionCobro.findUnique({ where: { id: s.id } });
  });
}

/** Marca la fila como alineada, salvo que haya cambiado mientras se hablaba con Mercado Pago. */
async function finalizar(
  deps: DependenciasSincronizacion,
  s: Suscripcion,
  proveedorId: string,
  alineable: boolean,
): Promise<ResultadoSincronizacion> {
  if (!alineable) return SIN_CAMBIOS;
  const alineada = await enContexto(deps.prisma, contextoDeSistema(s.gimnasioId), async (tx) => {
    const { count } = await tx.suscripcionCobro.updateMany({
      where: {
        id: s.id,
        estado: s.estado,
        monto: s.monto,
        proveedorSuscripcionId: proveedorId,
      },
      data: { desalineada: false, sincronizadaEn: deps.ahora },
    });
    return count === 1;
  });
  return { urlInscripcion: null, alineada };
}

export type ResultadoRefresco = 'activada' | 'cancelada' | 'sin_cambios';

/** Lo que necesita leer una suscripción en Mercado Pago. */
type DependenciasRefresco = Pick<
  DependenciasSincronizacion,
  'prisma' | 'proveedor' | 'config' | 'ahora'
>;

/**
 * Trae a Corexa lo que Mercado Pago dice de una suscripción de cobro, sin depender de que llegue un
 * aviso: la consulta con el token del gimnasio (fuera de transacción) y, solo si es de esta cuenta y
 * la referencia es de esta fila:
 * - autorizada y la fila `pendiente`: pasa a `activa` (el socio inscribió su tarjeta);
 * - cancelada allá y viva aquí: pasa a `cancelada` con motivo `mercado_pago`;
 * - activa en las dos: `proximo_cargo` queda con la fecha que dice Mercado Pago.
 * Lo demás no cambia. Si el proveedor falla lanza `ErrorProveedorPagos` y la fila queda como estaba.
 */
export async function refrescarDesdeProveedor(
  deps: DependenciasRefresco,
  gimnasioId: string,
  suscripcionId: string,
): Promise<ResultadoRefresco> {
  return (await refrescarConLectura(deps, gimnasioId, suscripcionId)).resultado;
}

/**
 * Como `refrescarDesdeProveedor`, y además entrega lo que Mercado Pago dijo de la suscripción, ya
 * comprobado (misma cuenta y misma referencia); `null` si no la conoce o no es de esta fila.
 */
export async function refrescarConLectura(
  deps: DependenciasRefresco,
  gimnasioId: string,
  suscripcionId: string,
): Promise<{ resultado: ResultadoRefresco; remota: SuscripcionProveedor | null }> {
  const sinCambios = { resultado: 'sin_cambios', remota: null } as const;
  const contexto = contextoDeSistema(gimnasioId);
  const antes = await enContexto(deps.prisma, contexto, (tx) =>
    tx.suscripcionCobro.findUnique({ where: { id: suscripcionId } }),
  );
  if (antes === null || antes.proveedorSuscripcionId === null || antes.estado === 'cancelada') {
    return sinCambios;
  }
  const credencial = await credencialDe(deps, gimnasioId);
  if (credencial === null) return sinCambios;

  const remota = await deps.proveedor.consultarSuscripcion(
    credencial.token,
    antes.proveedorSuscripcionId,
  );
  // No se le cree a lo que no es de esta cuenta ni de esta fila.
  if (
    remota?.vendedorId !== credencial.vendedorId ||
    remota.referencia !== referenciaDeSuscripcion(antes.id)
  ) {
    return sinCambios;
  }
  const conLectura = (resultado: ResultadoRefresco) => ({ resultado, remota });

  if (remota.estado === 'activa' && antes.estado === 'pendiente') {
    const resultado = await enContexto(deps.prisma, contexto, async (tx) => {
      // El mismo bloqueo que toma `inscribir`: una inscripción nueva no se cruza con esta activación.
      await tx.$queryRaw`SELECT id FROM membresias WHERE id = ${antes.membresiaId}::uuid FOR UPDATE`;
      // Una inscripción sin terminar no se activa en un gimnasio que ya no ofrece el cobro
      // automático (el plan perdió la función, o el cobro en línea o el interruptor están apagados).
      // Apagarlos ya cancela las inscripciones sin terminar; esta es una que llegó después, o que
      // se les escapó (la renovación rechazada apaga sin cancelar). Se cancela igual que ellos:
      // motivo `gimnasio` y `desalineada`, para que Mercado Pago deje de cobrarle al socio.
      if (!(await gimnasioPuedeCobrarAutomatico(tx, gimnasioId))) {
        const pendiente = await tx.suscripcionCobro.findFirst({
          where: { id: antes.id, estado: 'pendiente' },
        });
        if (pendiente === null) return 'sin_cambios' as const;
        await cancelar(tx, pendiente, MOTIVOS_CANCELACION.gimnasio, deps.ahora);
        return 'cancelada_aqui' as const;
      }
      const { count } = await tx.suscripcionCobro.updateMany({
        where: { id: antes.id, estado: 'pendiente' },
        data: {
          estado: 'activa',
          // Mercado Pago es quien sabe cuándo cobra.
          ...(remota.proximoCargo === null
            ? {}
            : { proximoCargo: fechaADate(remota.proximoCargo) }),
          // El socio autorizó el monto que Mercado Pago tiene, no el que la fila tomó después: se
          // activa con ese, y lo que haya cambiado desde entonces lo resuelve `alinearPrecio`.
          ...(remota.monto > 0 ? { monto: remota.monto } : {}),
        },
      });
      if (count !== 1) return 'sin_cambios' as const;
      await registrarAuditoria(tx, {
        gimnasioId,
        usuarioId: null,
        accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_ACTIVAR,
        entidad: 'suscripcion_cobro',
        entidadId: antes.id,
      });
      return 'activada' as const;
    });
    if (resultado === 'cancelada_aqui') {
      // Ya confirmado, y fuera de toda transacción: se cancela también en Mercado Pago.
      await sincronizarSuscripcion(deps, gimnasioId, antes.id);
      return conLectura('cancelada');
    }
    // Una subida de precio mientras estaba sin autorizar ya no llega de golpe: pasa por el aviso de
    // 7 días. Una baja rige de inmediato. En su propia transacción corta, con la membresía bloqueada.
    // Siempre: el precio pudo cambiar entre la lectura y la activación aunque el monto coincida, y
    // `alinearPrecio` no hace nada si no hay diferencia.
    if (resultado === 'activada') {
      await enContexto(deps.prisma, contexto, async (tx) => {
        await tx.$queryRaw`SELECT id FROM membresias WHERE id = ${antes.membresiaId}::uuid FOR UPDATE`;
        const activa = await tx.suscripcionCobro.findFirst({
          where: { id: antes.id, estado: 'activa' },
        });
        if (activa !== null) await alinearPrecio(tx, activa, deps.ahora);
      });
    }
    return conLectura(resultado);
  }

  if (remota.estado === 'cancelada') {
    const resultado = await enContexto(deps.prisma, contexto, async (tx) => {
      const { count } = await tx.suscripcionCobro.updateMany({
        where: { id: antes.id, estado: { not: 'cancelada' } },
        data: {
          estado: 'cancelada',
          motivoCancelacion: MOTIVOS_CANCELACION.mercadoPago,
          canceladaPorId: null,
          canceladaEn: deps.ahora,
          // Allá ya está cancelada: no hay nada que llevar.
          desalineada: false,
          sincronizadaEn: deps.ahora,
        },
      });
      if (count !== 1) return 'sin_cambios' as const;
      await registrarAuditoria(tx, {
        gimnasioId,
        usuarioId: null,
        accion: ACCIONES_AUDITORIA.COBRO_AUTOMATICO_CANCELAR,
        entidad: 'suscripcion_cobro',
        entidadId: antes.id,
        datos: { motivo: MOTIVOS_CANCELACION.mercadoPago },
      });
      return 'cancelada' as const;
    });
    return conLectura(resultado);
  }
  // Mercado Pago es quien sabe cuándo cobra: un cargo que no se aplicó (quedó por revisar) o un pago
  // de recepción no mueven `proximo_cargo`, y con una fecha vieja un aumento anotado nunca llegaría
  // a regir (`aumentoVencido`). Cada vez que se lee una activa se deja la fecha que dice allá.
  const proximoRemoto = remota.proximoCargo;
  if (
    antes.estado === 'activa' &&
    remota.estado === 'activa' &&
    proximoRemoto !== null &&
    (antes.proximoCargo === null || dateAFecha(antes.proximoCargo) !== proximoRemoto)
  ) {
    await enContexto(deps.prisma, contexto, (tx) =>
      tx.suscripcionCobro.updateMany({
        // Si la fila cambió mientras se hablaba con Mercado Pago (la cancelaron, la avanzó un cargo),
        // esa escritura más nueva gana.
        where: { id: antes.id, estado: 'activa', proximoCargo: antes.proximoCargo },
        data: { proximoCargo: fechaADate(proximoRemoto) },
      }),
    );
  }
  return conLectura('sin_cambios');
}

/**
 * El aviso de que una suscripción cambió: el código de la URL dice de qué gimnasio es la cuenta y
 * el id de la suscripción, cuál es su fila. Un id desconocido o de otra cuenta no cambia nada.
 */
export async function refrescarPorAviso(
  deps: DependenciasRefresco,
  p: { codigoAviso: string; proveedorSuscripcionId: string },
): Promise<ResultadoRefresco> {
  const cuenta = await buscarCuentaPorCodigoAviso(deps.prisma, p.codigoAviso);
  if (cuenta === null) return 'sin_cambios';
  const fila = await enContexto(deps.prisma, contextoDeSistema(cuenta.gimnasioId), (tx) =>
    tx.suscripcionCobro.findFirst({
      where: { proveedorSuscripcionId: p.proveedorSuscripcionId },
      select: { id: true },
    }),
  );
  if (fila === null) return 'sin_cambios';
  return refrescarDesdeProveedor(deps, cuenta.gimnasioId, fila.id);
}
