import {
  dateAFecha,
  ESTADOS_COBRO_CONSULTABLES,
  fechaOpcional,
  MOTIVOS_COBRO as MOTIVOS,
} from '@corexa/shared';
import { z } from 'zod';
import { enContexto, type ClienteTx } from '../../lib/db/index.js';
import { ErrorApp } from '../../lib/errores.js';
import {
  consultarPista,
  elegirPago,
  estadoSinAprobar,
  motivoDeDiferencia,
  motivoSobreAplicado,
  pagoConPista,
  revisarCadaCobro,
  type Credencial,
  type ResultadoConfirmacion,
} from '../cobro-en-linea/confirmar.js';
import type { PagoProveedor } from '../cobro-en-linea/proveedor.js';
import { diaCobroDeLaPlataforma, exigirSuscripcion } from '../plataforma/comun.js';
import { registrarPagoSuscripcion } from '../plataforma/pagos.js';
import { cobroDeUnMes } from '../suscripcion/oferta-pro.js';
import { REFERENCIA_COREXA, referenciaCorexa } from './cobros.js';
import { contextoDeCorexa } from './contexto.js';
import { cuentaCorexaConectada, tokenCorexa, type DependenciasPagoCorexa } from './cuenta.js';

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
 * Un segundo pago aprobado no se pierde de vista: el cobro queda por revisar con su número de
 * operación en el motivo, también si ya estaba por revisar o resuelto.
 *
 * No se exige que los pagos sigan encendidos: la plata ya llegó.
 */

/** La tarea programada vuelve a mirar los cobros creados hasta hace este tiempo. */
const MS_REVISION_PENDIENTES = 48 * 60 * 60_000;

/** `sin_consulta`: no hay un token utilizable para preguntarle a Mercado Pago. */
export type ResultadoConfirmacionCorexa = ResultadoConfirmacion | 'sin_consulta';

const CODIGO_DE_AVISO = /^[A-Za-z0-9_-]{22}$/;

/** En los demás estados (los decide una persona) solo se mira un número de pago que llegue. */
const CONSULTABLES = new Set<string>(ESTADOS_COBRO_CONSULTABLES);

/** El ancho de la columna `motivo`. */
const LARGO_MOTIVO = 200;

const repetido = (pagoId: string): string => `${MOTIVOS.repetido} (operación ${pagoId})`;

/** Agrega motivos sin perder el que había; si no caben, se recorta el anterior, no el nuevo. */
function unirMotivos(anterior: string | null, nuevos: string[]): string {
  let motivo = anterior;
  for (const nuevo of nuevos) {
    motivo =
      motivo === null ? nuevo : `${motivo.slice(0, LARGO_MOTIVO - nuevo.length - 2)}; ${nuevo}`;
  }
  return motivo ?? '';
}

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
  // vista, con su número solo en el motivo, porque en la columna es único.
  const usado = await tx.cobroCorexa.findFirst({
    where: { proveedorPagoId: pago.id, id: { not: cobro.id } },
    select: { id: true },
  });
  if (usado !== null) return porRevisar(tx, cobro.id, repetido(pago.id));
  const motivo = motivoDeDiferencia(cobro, pago, vendedorId);
  return motivo === null ? aplicar(tx, cobro, pago) : porRevisar(tx, cobro.id, motivo, pago.id);
}

/** Anota los demás pagos aprobados del cobro, sin tocar el aplicado ni el número guardado. */
async function anotarRepetidos(tx: ClienteTx, cobroId: string, pagos: PagoProveedor[]) {
  const { motivo } = await tx.cobroCorexa.findUniqueOrThrow({
    where: { id: cobroId },
    select: { motivo: true },
  });
  const repetidos = pagos.map((pago) => repetido(pago.id));
  return porRevisar(tx, cobroId, unirMotivos(motivo, repetidos));
}

/**
 * Un cobro aplicado, por revisar o resuelto: interesa otro pago aprobado del mismo cobro o que el
 * suyo se haya desconocido (o devuelto, si estaba aplicado). El pago de Corexa no se anula solo.
 * Lo que el motivo ya dice no se agrega de nuevo ni reabre un resuelto: los avisos se repiten.
 */
async function resolverYaVisto(
  tx: ClienteTx,
  cobro: Cobro,
  pagos: PagoProveedor[],
  vendedorId: string,
): Promise<ResultadoConfirmacion> {
  const referencia = referenciaCorexa(cobro.id);
  const nuevos = pagos.flatMap((pago) => {
    const motivo = motivoSobreAplicado(cobro.proveedorPagoId, pago, referencia, vendedorId);
    if (motivo === null) return [];
    if (motivo === MOTIVOS.devuelto && cobro.estado !== 'aplicado') return [];
    const texto = motivo === MOTIVOS.repetido ? repetido(pago.id) : motivo;
    return cobro.motivo?.includes(texto) === true ? [] : [texto];
  });
  if (nuevos.length === 0) return 'sin_cambios';
  return porRevisar(tx, cobro.id, unirMotivos(cobro.motivo, nuevos));
}

/**
 * Un cobro que todavía no tiene resultado. Si hay varios pagos aprobados propios se aplica siempre
 * el mismo (primero el que coincide con el cobro, y entre iguales el de número menor) y los demás
 * quedan anotados.
 */
async function resolverAbierto(
  tx: ClienteTx,
  cobro: Cobro,
  pagos: PagoProveedor[],
  vendedorId: string,
  ahora: Date,
): Promise<ResultadoConfirmacion> {
  const referencia = referenciaCorexa(cobro.id);
  const difiere = (pago: PagoProveedor) =>
    Number(motivoDeDiferencia(cobro, pago, vendedorId) !== null);
  const [elegido, ...otros] = pagos
    .filter(
      (pago) =>
        pago.estado === 'aprobado' &&
        pago.referencia === referencia &&
        pago.vendedorId === vendedorId,
    )
    .sort(
      (a, b) => difiere(a) - difiere(b) || a.id.length - b.id.length || a.id.localeCompare(b.id),
    );
  const pago = elegido ?? elegirPago(pagos, referencia) ?? pagos[0] ?? null;
  if (pago?.estado === 'aprobado') {
    const resultado = await resolverAprobado(tx, cobro, pago, vendedorId);
    return otros.length === 0 ? resultado : anotarRepetidos(tx, cobro.id, otros);
  }
  const estado = estadoSinAprobar(cobro, pago, referencia, ahora);
  if (estado === null) return 'sin_cambios';
  await tx.cobroCorexa.update({ where: { id: cobro.id }, data: { estado } });
  return estado;
}

/** Con lo que respondió el proveedor, decide qué pasa con el cobro. */
async function resolver(
  tx: ClienteTx,
  p: {
    gimnasioId: string;
    cobroId: string;
    pagos: PagoProveedor[];
    vendedorId: string;
    ahora: Date;
  },
): Promise<ResultadoConfirmacion> {
  await tx.$queryRaw`SELECT 1 FROM cobros_corexa WHERE id = ${p.cobroId}::uuid FOR UPDATE`;
  // El contexto corexa lee los cobros de todos: el gimnasio se filtra aquí.
  const cobro = await tx.cobroCorexa.findUnique({
    where: { id: p.cobroId, gimnasioId: p.gimnasioId },
  });
  if (cobro === null) return 'sin_cambios';
  return cobro.estado === 'aplicado' || !CONSULTABLES.has(cobro.estado)
    ? resolverYaVisto(tx, cobro, p.pagos, p.vendedorId)
    : resolverAbierto(tx, cobro, p.pagos, p.vendedorId, p.ahora);
}

/**
 * Todos los pagos de un cobro ya aplicado o por revisar, buscados por su referencia: así se ve un
 * segundo pago cuyo aviso no llegó. El pago guardado de un aplicado se consulta además por su
 * número, que dice su estado al día (una devolución) aunque la búsqueda venga atrasada.
 */
async function buscarTodos(
  deps: DependenciasPagoCorexa,
  token: string,
  cobro: { id: string; estado: string; proveedorPagoId: string | null },
): Promise<PagoProveedor[]> {
  const encontrados = await deps.proveedor.buscarPorReferencia(token, referenciaCorexa(cobro.id));
  if (cobro.estado !== 'aplicado' || cobro.proveedorPagoId === null) return encontrados;
  const guardado = await deps.proveedor.consultarPago(token, cobro.proveedorPagoId);
  if (guardado === null) return encontrados;
  return [guardado, ...encontrados.filter((pago) => pago.id !== guardado.id)];
}

/** Un aplicado o por revisar solo se busca si se pide: lo demás ya se busca siempre. */
const seBusca = (estado: string): boolean => estado === 'aplicado' || estado === 'por_revisar';

/** Los pagos que hay que mirar de un cobro, preguntados al proveedor. */
async function consultar(
  deps: DependenciasPagoCorexa,
  credencial: Credencial,
  cobro: { id: string; estado: string; proveedorPagoId: string | null },
  pistaId: string | undefined,
): Promise<PagoProveedor[]> {
  const referencia = referenciaCorexa(cobro.id);
  const conPista = (pista: string) => pagoConPista(deps.proveedor, credencial, referencia, pista);
  const solo = (pago: PagoProveedor | null) => (pago === null ? [] : [pago]);
  if (!CONSULTABLES.has(cobro.estado)) {
    if (pistaId === undefined) return [];
    return solo(await consultarPista(deps.proveedor, credencial, pistaId));
  }
  if (cobro.estado === 'aplicado' && cobro.proveedorPagoId !== null) {
    // Quien vuelve con otro número de pago pudo haber pagado dos veces.
    if (pistaId !== undefined && pistaId !== cobro.proveedorPagoId) {
      const otro = await conPista(pistaId);
      if (otro?.estado === 'aprobado' && otro.id !== cobro.proveedorPagoId) return [otro];
    }
    return solo(await deps.proveedor.consultarPago(credencial.token, cobro.proveedorPagoId));
  }
  if (pistaId !== undefined) return solo(await conPista(pistaId));
  return deps.proveedor.buscarPorReferencia(credencial.token, referencia);
}

/**
 * Consulta el pago de un cobro y deja el cobro como corresponda. `pagoProveedorId` es el número
 * que trae la vuelta del gimnasio o un aviso: solo cuenta si ese pago es de este cobro. Con
 * `buscar`, un aplicado o por revisar se busca además por su referencia (la tarea). Sin cuenta
 * utilizable no cambia nada y devuelve `sin_consulta`. Si el proveedor falla, lanza
 * `ErrorProveedorPagos` y el cobro queda como estaba.
 */
export async function confirmarCobroCorexa(
  deps: DependenciasPagoCorexa,
  p: { gimnasioId: string; cobroId: string; pagoProveedorId?: string; buscar?: boolean },
): Promise<ResultadoConfirmacionCorexa> {
  // Un id en mayúsculas encuentra la misma fila, pero no la referencia de sus pagos.
  const cobroId = p.cobroId.toLowerCase();
  const contexto = contextoDeCorexa(p.gimnasioId);
  const antes = await enContexto(deps.prisma, contexto, (tx) =>
    tx.cobroCorexa.findUnique({
      where: { id: cobroId, gimnasioId: p.gimnasioId },
      select: { id: true, estado: true, proveedorPagoId: true },
    }),
  );
  if (antes === null) return 'sin_cambios';
  const buscar = p.buscar === true && seBusca(antes.estado);
  if (!CONSULTABLES.has(antes.estado) && p.pagoProveedorId === undefined && !buscar) {
    return 'sin_cambios';
  }
  const credencial = await tokenCorexa(deps);
  if (credencial === null) return 'sin_consulta';
  const pagos = buscar
    ? await buscarTodos(deps, credencial.token, antes)
    : await consultar(deps, credencial, antes, p.pagoProveedorId);
  return enContexto(deps.prisma, contexto, (tx) =>
    resolver(tx, {
      gimnasioId: p.gimnasioId,
      cobroId,
      pagos,
      vendedorId: credencial.vendedorId,
      ahora: deps.ahora,
    }),
  );
}

/**
 * Un aviso de Mercado Pago. El código de la URL solo dice que el aviso es para COREXA: con otro
 * no se consulta nada. La referencia del pago consultado dice qué cobro es, y el gimnasio sale de
 * la fila de ese cobro, nunca del aviso.
 *
 * `sin_consulta`: la cuenta sigue conectada pero no se puede usar, y repetir el aviso puede servir.
 * Desconectada a propósito no hay nada que consultar.
 */
export async function confirmarPorAvisoCorexa(
  deps: DependenciasPagoCorexa,
  p: { codigoAviso: string; pagoProveedorId: string },
): Promise<'sin_consulta' | undefined> {
  if (!CODIGO_DE_AVISO.test(p.codigoAviso)) return;
  const contexto = contextoDeCorexa(null);
  const cuenta = await enContexto(deps.prisma, contexto, (tx) =>
    tx.cuentaCorexa.findFirst({ where: { codigoAviso: p.codigoAviso }, select: { id: true } }),
  );
  if (cuenta === null) return;
  const sinConsulta = async () =>
    (await enContexto(deps.prisma, contexto, cuentaCorexaConectada)) ? 'sin_consulta' : undefined;
  const credencial = await tokenCorexa(deps);
  if (credencial === null) return sinConsulta();
  const pago = await deps.proveedor.consultarPago(credencial.token, p.pagoProveedorId);
  const cobroId = REFERENCIA_COREXA.exec(pago?.referencia ?? '')?.[1];
  if (pago === null || cobroId === undefined || !z.uuid().safeParse(cobroId).success) return;
  const cobro = await enContexto(deps.prisma, contexto, (tx) =>
    tx.cobroCorexa.findUnique({ where: { id: cobroId }, select: { gimnasioId: true } }),
  );
  if (cobro === null) return;
  const resultado = await confirmarCobroCorexa(deps, {
    gimnasioId: cobro.gimnasioId,
    cobroId,
    pagoProveedorId: pago.id,
  });
  return resultado === 'sin_consulta' ? sinConsulta() : undefined;
}

/**
 * La tarea programada: los cobros `creado`, y los `rechazado`, `aplicado` y `por_revisar` de las
 * últimas 48 horas, de cualquier gimnasio (activo o no), por si un aviso no llegó. Devuelve
 * cuántos revisó; sin cuenta utilizable, ninguno. Lo que falle se informa en `alFallar`; si
 * Mercado Pago no responde, el resto queda para la próxima vez.
 */
export async function revisarCobrosCorexa(
  deps: DependenciasPagoCorexa,
  alFallar?: (error: unknown, cobroId: string, gimnasioId: string) => void,
): Promise<number> {
  const desde = new Date(deps.ahora.getTime() - MS_REVISION_PENDIENTES);
  const cobros = await enContexto(deps.prisma, contextoDeCorexa(null), (tx) =>
    tx.cobroCorexa.findMany({
      where: {
        OR: [
          { estado: 'creado' },
          { estado: { in: ['rechazado', 'aplicado', 'por_revisar'] }, creadoEn: { gte: desde } },
        ],
      },
      select: { id: true, gimnasioId: true },
      orderBy: { id: 'asc' },
    }),
  );
  if (cobros.length === 0 || (await tokenCorexa(deps)) === null) return 0;
  return revisarCadaCobro(
    cobros,
    ({ id, gimnasioId }) => confirmarCobroCorexa(deps, { gimnasioId, cobroId: id, buscar: true }),
    (error, { id, gimnasioId }) => {
      alFallar?.(error, id, gimnasioId);
    },
  );
}
