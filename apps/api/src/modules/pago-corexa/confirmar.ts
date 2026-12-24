import {
  dateAFecha,
  ESTADOS_COBRO_CONSULTABLES,
  fechaOpcional,
  MOTIVOS_COBRO as MOTIVOS,
} from '@corexa/shared';
import { enContexto, type ClienteTx } from '../../lib/db/index.js';
import { ErrorApp } from '../../lib/errores.js';
import {
  elegirPago,
  estadoSinAprobar,
  motivoDeDiferencia,
  motivoSobreAplicado,
  pagoConPista,
  type Credencial,
  type ResultadoConfirmacion,
} from '../cobro-en-linea/confirmar.js';
import type { PagoProveedor } from '../cobro-en-linea/proveedor.js';
import { diaCobroDeLaPlataforma, exigirSuscripcion } from '../plataforma/comun.js';
import { registrarPagoSuscripcion } from '../plataforma/pagos.js';
import { cobroDeUnMes } from '../suscripcion/oferta-pro.js';
import { referenciaCorexa } from './cobros.js';
import { contextoDeCorexa } from './contexto.js';
import { tokenCorexa, type DependenciasPagoCorexa } from './cuenta.js';

/**
 * Confirmar el pago de una mensualidad de COREXA y aplicarlo. A la vuelta del gimnasio, al aviso
 * y a la tarea programada no se les cree nada: el pago se consulta a Mercado Pago con el token de
 * la plataforma y se aplica con `registrarPagoSuscripcion`, la única forma de extender una
 * vigencia con un pago.
 *
 * Mercado Pago se consulta siempre fuera de toda transacción. Después, en una sola, se bloquea el
 * cobro, se vuelve a mirar su estado, se bloquea la suscripción y se aplica: de dos
 * confirmaciones simultáneas, la segunda ya lo ve aplicado.
 *
 * No se exige que los pagos sigan encendidos: la plata ya llegó.
 */

const CONSULTABLES = new Set<string>(ESTADOS_COBRO_CONSULTABLES);

type Cobro = NonNullable<Awaited<ReturnType<ClienteTx['cobroCorexa']['findUnique']>>>;

async function porRevisar(
  tx: ClienteTx,
  cobroId: string,
  motivo: string,
  proveedorPagoId?: string,
): Promise<'por_revisar'> {
  await tx.cobroCorexa.update({
    where: { id: cobroId },
    data: {
      estado: 'por_revisar',
      motivo,
      ...(proveedorPagoId === undefined ? {} : { proveedorPagoId }),
    },
  });
  return 'por_revisar';
}

/** Aplica un pago aprobado y que coincide con el cobro, si la suscripción sigue como al abrirlo. */
async function aplicar(
  tx: ClienteTx,
  cobro: Cobro,
  pago: PagoProveedor,
): Promise<ResultadoConfirmacion> {
  const { gimnasioId } = cobro;
  // El mismo bloqueo que toma `registrarPagoSuscripcion`, antes de comparar: un pago que el
  // superadmin esté registrando termina primero y aquí ya se ve.
  const suscripcion = await exigirSuscripcion(tx, gimnasioId);
  const fechaPago = dateAFecha(cobro.fecha);
  // Con la fecha en que se abrió: cubre lo que se mostró aunque se apruebe otro día.
  const actual = cobroDeUnMes(
    suscripcion,
    fechaPago,
    await diaCobroDeLaPlataforma(tx),
    suscripcion.precioMensual,
  );
  if (
    suscripcion.suspendidaEn !== null ||
    suscripcion.canceladaEn !== null ||
    actual.monto !== cobro.monto ||
    fechaOpcional(suscripcion.vigenteHasta) !== fechaOpcional(cobro.vigenteDesde) ||
    actual.vigenteHasta !== dateAFecha(cobro.cubreHasta)
  ) {
    return porRevisar(tx, cobro.id, MOTIVOS.cambio, pago.id);
  }

  let registrado;
  try {
    registrado = await registrarPagoSuscripcion(tx, {
      gimnasioId,
      usuarioId: null,
      enLinea: true,
      datos: {
        meses: 1,
        monto: cobro.monto,
        fechaPago,
        referencia: `Mercado Pago ${pago.id}`,
        documento: null,
        claveEnvio: cobro.id,
      },
    });
  } catch (error) {
    // Se rechaza antes de escribir nada, así que la transacción sigue sirviendo: la plata ya
    // llegó y queda por revisar con el mensaje, que es fijo y sin datos personales.
    if (!(error instanceof ErrorApp)) throw error;
    const motivo = error.detalles?.[0]?.mensaje ?? error.message;
    return porRevisar(tx, cobro.id, motivo.slice(0, 200), pago.id);
  }
  await tx.cobroCorexa.update({
    where: { id: cobro.id },
    data: {
      estado: 'aplicado',
      motivo: null,
      pagoId: registrado.pago.id,
      proveedorPagoId: pago.id,
    },
  });
  return 'aplicado';
}

async function resolverAprobado(
  tx: ClienteTx,
  cobro: Cobro,
  pago: PagoProveedor,
  vendedorId: string,
): Promise<ResultadoConfirmacion> {
  // Un pago de otro cobro no dice nada de este.
  if (pago.referencia !== referenciaCorexa(cobro.id)) return 'sin_cambios';
  // Un pago ya anotado en otro cobro (de cualquier gimnasio) no se aplica de nuevo: queda a la
  // vista, sin su número, que es único.
  const usado = await tx.cobroCorexa.findFirst({
    where: { proveedorPagoId: pago.id, id: { not: cobro.id } },
    select: { id: true },
  });
  if (usado !== null) return porRevisar(tx, cobro.id, MOTIVOS.repetido);
  const motivo = motivoDeDiferencia(cobro, pago, vendedorId);
  return motivo === null ? aplicar(tx, cobro, pago) : porRevisar(tx, cobro.id, motivo, pago.id);
}

/** Con lo que respondió el proveedor, decide qué pasa con el cobro. `pago` es `null` si no hay. */
async function resolver(
  tx: ClienteTx,
  p: {
    gimnasioId: string;
    cobroId: string;
    pago: PagoProveedor | null;
    vendedorId: string;
    ahora: Date;
  },
): Promise<ResultadoConfirmacion> {
  await tx.$queryRaw`SELECT 1 FROM cobros_corexa WHERE id = ${p.cobroId}::uuid FOR UPDATE`;
  // El contexto corexa lee los cobros de todos: el gimnasio se filtra aquí.
  const cobro = await tx.cobroCorexa.findUnique({
    where: { id: p.cobroId, gimnasioId: p.gimnasioId },
  });
  if (cobro === null || !CONSULTABLES.has(cobro.estado)) return 'sin_cambios';
  const { pago } = p;
  const referencia = referenciaCorexa(cobro.id);
  if (cobro.estado === 'aplicado') {
    if (pago === null) return 'sin_cambios';
    // El pago de Corexa no se anula solo: queda por revisar.
    const motivo = motivoSobreAplicado(cobro.proveedorPagoId, pago, referencia, p.vendedorId);
    return motivo === null ? 'sin_cambios' : porRevisar(tx, cobro.id, motivo);
  }
  if (pago?.estado === 'aprobado') return resolverAprobado(tx, cobro, pago, p.vendedorId);
  const estado = estadoSinAprobar(cobro, pago, referencia, p.ahora);
  if (estado === null) return 'sin_cambios';
  await tx.cobroCorexa.update({ where: { id: cobro.id }, data: { estado } });
  return estado;
}

/** El pago que hay que mirar de un cobro, preguntado al proveedor. */
async function consultar(
  deps: DependenciasPagoCorexa,
  credencial: Credencial,
  cobro: { id: string; estado: string; proveedorPagoId: string | null },
  pistaId: string | undefined,
): Promise<PagoProveedor | null> {
  const referencia = referenciaCorexa(cobro.id);
  const conPista = (pista: string) => pagoConPista(deps.proveedor, credencial, referencia, pista);
  if (cobro.estado === 'aplicado' && cobro.proveedorPagoId !== null) {
    // Quien vuelve con otro número de pago pudo haber pagado dos veces.
    if (pistaId !== undefined && pistaId !== cobro.proveedorPagoId) {
      const otro = await conPista(pistaId);
      if (otro?.estado === 'aprobado' && otro.id !== cobro.proveedorPagoId) return otro;
    }
    return deps.proveedor.consultarPago(credencial.token, cobro.proveedorPagoId);
  }
  if (pistaId !== undefined) return conPista(pistaId);
  return elegirPago(
    await deps.proveedor.buscarPorReferencia(credencial.token, referencia),
    referencia,
  );
}

/**
 * Consulta el pago de un cobro y deja el cobro como corresponda. `pagoProveedorId` es el número
 * que trae la vuelta del gimnasio o un aviso: solo cuenta si ese pago es de este cobro. Sin
 * cuenta utilizable no cambia nada. Si el proveedor falla, lanza `ErrorProveedorPagos` y el
 * cobro queda como estaba.
 */
export async function confirmarCobroCorexa(
  deps: DependenciasPagoCorexa,
  p: { gimnasioId: string; cobroId: string; pagoProveedorId?: string },
): Promise<ResultadoConfirmacion> {
  // Un id en mayúsculas encuentra la misma fila, pero no la referencia de sus pagos.
  const cobroId = p.cobroId.toLowerCase();
  const contexto = contextoDeCorexa(p.gimnasioId);
  const antes = await enContexto(deps.prisma, contexto, (tx) =>
    tx.cobroCorexa.findUnique({
      where: { id: cobroId, gimnasioId: p.gimnasioId },
      select: { id: true, estado: true, proveedorPagoId: true },
    }),
  );
  if (antes === null || !CONSULTABLES.has(antes.estado)) return 'sin_cambios';
  const credencial = await tokenCorexa(deps);
  if (credencial === null) return 'sin_cambios';
  const pago = await consultar(deps, credencial, antes, p.pagoProveedorId);
  return enContexto(deps.prisma, contexto, (tx) =>
    resolver(tx, {
      gimnasioId: p.gimnasioId,
      cobroId,
      pago,
      vendedorId: credencial.vendedorId,
      ahora: deps.ahora,
    }),
  );
}
