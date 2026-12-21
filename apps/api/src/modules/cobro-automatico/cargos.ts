import {
  dateAFecha,
  DIAS_HOLGURA_CARGO,
  hoyEnChile,
  MOTIVOS_COBRO as MOTIVOS,
  sumarDias,
  type FechaISO,
} from '@corexa/shared';
import { enContexto, type ClienteTx } from '../../lib/db/index.js';
import { cadaUnoEnSerie } from '../../lib/serie.js';
import { gimnasioPuedeCobrarAutomatico } from '../cobro-en-linea/cuenta.js';
import {
  aplicar,
  credencialDe,
  porRevisar,
  type Cobro,
  type DependenciasConfirmacion,
  type ResultadoConfirmacion,
} from '../cobro-en-linea/confirmar.js';
import type { PagoProveedor } from '../cobro-en-linea/proveedor.js';
import { deudaDeFila } from '../pagos/deuda.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import { promoverMontoNuevo } from './alinear.js';
import { filaDeMembresia } from './precio.js';
import type { SuscripcionCobro } from './inscripcion.js';
import { refrescarConLectura, type DependenciasSincronizacion } from './sincronizar.js';

/**
 * Los cargos del cobro automático: cada cargo aprobado de una suscripción de Mercado Pago se
 * convierte en un cobro de Corexa (la misma tabla y los mismos estados del cobro en línea) y se
 * aplica con `aplicar`, que llama a `registrarPago`: un cargo paga un periodo, sumado al
 * vencimiento actual. Si algo no cuadra, el cargo queda `por_revisar` y no se aplica; nunca se
 * aplica un doble cobro en silencio.
 *
 * Mercado Pago se consulta siempre fuera de toda transacción (quien llama trae el pago ya leído).
 * Al aviso no se le cree: el pago se vuelve a pedir con el token del gimnasio.
 *
 * Importaciones circulares: `cobro-en-linea/confirmar.ts` importa este archivo y este importa
 * `confirmar.ts`; `alinear.ts` también lo importa y este importa `alinear.ts`. Solo funciona porque
 * lo que cruza el ciclo son funciones, que se usan al ejecutarse y no al cargar el módulo. Aquí no
 * se puede dejar nada que use algo importado de esos archivos al nivel superior (constantes,
 * valores calculados, llamadas): en el ciclo todavía no existiría.
 */

/** La tarea mira los cargos de las suscripciones vivas de los últimos días, por si un aviso no llegó. */
const DIAS_REVISION_CARGOS = 10;
const MS_POR_DIA = 86_400_000;

interface MembresiaBloqueada {
  id: string;
  socioId: string;
  planId: string;
  vencimiento: Date;
  estado: string;
}

/** La membresía, bloqueada hasta el final de la transacción: es el mismo bloqueo de `registrarPago`. */
async function bloquearMembresia(
  tx: ClienteTx,
  membresiaId: string,
): Promise<MembresiaBloqueada | null> {
  const [membresia] = await tx.$queryRaw<MembresiaBloqueada[]>`
    SELECT id::text AS "id", socio_id::text AS "socioId", plan_id::text AS "planId", vencimiento,
           estado::text AS "estado"
    FROM membresias
    WHERE id = ${membresiaId}::uuid
    FOR UPDATE`;
  return membresia ?? null;
}

/**
 * Un cargo cuyo pago ya está anotado en un cobro: no se aplica de nuevo. Solo interesa si el pago
 * de un cobro aplicado se devolvió (o el socio desconoció el cargo): el pago de Corexa no se
 * anula solo, el administrador decide.
 */
async function revisarAnotado(
  tx: ClienteTx,
  cobro: Cobro,
  pago: PagoProveedor,
): Promise<ResultadoConfirmacion> {
  if (cobro.estado !== 'aplicado') return 'sin_cambios';
  if (pago.estado === 'devuelto') return porRevisar(tx, cobro.id, MOTIVOS.devuelto);
  if (pago.estado === 'contracargo') return porRevisar(tx, cobro.id, MOTIVOS.contracargo);
  return 'sin_cambios';
}

/**
 * Un pago de un cargo ya aplicado que cambió de estado mucho después (una devolución o un
 * contracargo llega por el tema `payment`, sin el cargo ni la suscripción). Si el pago está
 * anotado en un cobro de una suscripción y ese cobro está aplicado, queda por revisar; el pago de
 * Corexa no se anula solo. `pago` ya se volvió a leer con el token del gimnasio: del aviso no se
 * toma nada. Con otro pago no hace nada.
 */
export async function revisarPagoDeCargo(
  deps: DependenciasConfirmacion,
  p: { gimnasioId: string; pago: PagoProveedor; vendedorId: string },
): Promise<ResultadoConfirmacion> {
  const { pago } = p;
  if (pago.vendedorId !== p.vendedorId) return 'sin_cambios';
  if (pago.estado !== 'devuelto' && pago.estado !== 'contracargo') return 'sin_cambios';
  return enContexto(deps.prisma, contextoDeSistema(p.gimnasioId), async (tx) => {
    const visto = await tx.cobroEnLinea.findFirst({
      where: { proveedorPagoId: pago.id, suscripcionId: { not: null } },
      select: { id: true },
    });
    if (visto === null) return 'sin_cambios';
    // Con el cobro bloqueado se vuelve a mirar su estado: otra revisión pudo adelantarse.
    await tx.$queryRaw`SELECT 1 FROM cobros_en_linea WHERE id = ${visto.id}::uuid FOR UPDATE`;
    const cobro = await tx.cobroEnLinea.findUniqueOrThrow({ where: { id: visto.id } });
    return revisarAnotado(tx, cobro, pago);
  });
}

/**
 * El número del cargo de Mercado Pago, guardado en `preferencia_id` (que en un cobro automático no
 * guarda otra cosa) para reconocer un segundo pago del mismo cargo. `null` si el pago no lo trae.
 */
const numeroDeCargo = (pago: PagoProveedor): string | null =>
  pago.cargoId === undefined || pago.cargoId === null ? null : pago.cargoId.slice(0, 80);

/** Un monto que la base acepta guardar: entero y mayor que cero. Solo sirve para dejar el cargo a la vista. */
const montoGuardable = (monto: number): number => Math.max(1, Math.round(monto));

/**
 * ¿Ya hay un cobro aplicado de este mismo cargo? No se puede reconocer por la fecha (con un primer
 * pago muy atrasado, el vencimiento nuevo ya cae dentro de la holgura), así que cada cobro guarda
 * el número de su cargo.
 */
async function esCargoRepetido(
  tx: ClienteTx,
  suscripcionId: string,
  pago: PagoProveedor,
): Promise<boolean> {
  const cargoId = numeroDeCargo(pago);
  if (cargoId === null) return false;
  const repetido = await tx.cobroEnLinea.findFirst({
    where: { suscripcionId, preferenciaId: cargoId, estado: 'aplicado' },
    select: { id: true },
  });
  return repetido !== null;
}

/**
 * El motivo de un cargo que cae antes de la holgura. Si el vencimiento ya se pasó del que esperaba
 * la suscripción, alguien pagó ese periodo por otro lado (recepción o el enlace): es un cambio. Si
 * no, el cargo cayó antes de tiempo. Un segundo pago aprobado del mismo periodo cae aquí: el primero
 * ya movió el vencimiento un periodo y `proximo_cargo`, y este cargo no cae en el nuevo.
 */
function motivoAntesDeTiempo(s: SuscripcionCobro, vencimiento: FechaISO): string {
  const esperado = s.proximoCargo === null ? null : dateAFecha(s.proximoCargo);
  return esperado !== null && vencimiento > esperado ? MOTIVOS.cambio : MOTIVOS.fueraDeFecha;
}

/**
 * ¿Vale todavía el monto anterior? Un aumento anotado todavía no rige si falta para su fecha o si al
 * socio no se le avisó (un aumento sin aviso no empieza nunca): el monto anterior es el que
 * corresponde. Un moroso no tiene precio especial: debe el precio del plan, y el monto anterior (el
 * especial) nunca vale.
 */
function valeMontoAnterior(
  s: SuscripcionCobro,
  c: { estado: string; monto: number; hoy: FechaISO },
): boolean {
  const aumentoNoRige =
    s.montoNuevo !== null &&
    (s.avisoSubidaEn === null || (s.rigeDesde !== null && c.hoy < dateAFecha(s.rigeDesde)));
  return aumentoNoRige && c.estado !== 'moroso' && c.monto === s.monto;
}

/**
 * Por qué este cargo no se puede aplicar, o `null` si se puede. El orden importa: gana el primer
 * motivo (ver la lista del plan, tarea 5).
 */
async function motivoDelCargo(
  tx: ClienteTx,
  c: {
    s: SuscripcionCobro;
    pago: PagoProveedor;
    vendedorId: string;
    membresia: MembresiaBloqueada;
    hoy: FechaISO;
  },
): Promise<string | null> {
  const { s, pago, membresia, hoy } = c;
  // Otro pago aprobado del mismo cargo: el primero ya movió el vencimiento un periodo.
  if (await esCargoRepetido(tx, s.id, pago)) return MOTIVOS.cargoRepetido;
  // El socio o el gimnasio ya no lo querían, o el gimnasio dejó de ofrecerlo.
  if (s.estado === 'cancelada' || !(await gimnasioPuedeCobrarAutomatico(tx, s.gimnasioId))) {
    return MOTIVOS.suscripcionCancelada;
  }
  if (pago.vendedorId !== c.vendedorId) return MOTIVOS.cuenta;
  if (pago.moneda !== 'CLP') return MOTIVOS.moneda;
  // Un monto con decimales no es de pesos chilenos: nunca coincide con el de la suscripción.
  if (pago.monto !== s.monto) return MOTIVOS.monto;

  // El periodo de la suscripción es la duración del plan: con otro periodo cambió el plan.
  const plan = await tx.plan.findUniqueOrThrow({
    where: { id: membresia.planId },
    select: { duracionMeses: true },
  });
  if (membresia.estado !== 'activa' || plan.duracionMeses !== s.periodoMeses) return MOTIVOS.cambio;

  const fila = await filaDeMembresia(tx, membresia.id);
  if (fila === null) return MOTIVOS.cambio;
  const deuda = deudaDeFila(fila, hoy);
  if (deuda.periodos > 1) return MOTIVOS.debeVarios;

  const vencimiento = dateAFecha(membresia.vencimiento);
  if (hoy < sumarDias(vencimiento, -DIAS_HOLGURA_CARGO)) {
    return motivoAntesDeTiempo(s, vencimiento);
  }

  if (
    pago.monto !== deuda.precioPorPeriodo &&
    !valeMontoAnterior(s, { estado: fila.estado, monto: pago.monto, hoy })
  ) {
    return MOTIVOS.montoNoCorresponde;
  }
  return null;
}

/**
 * Después de aplicar un cargo: `proximo_cargo` pasa al nuevo vencimiento, y un aumento anotado cuya
 * fecha ya llegó pasa a regir (con las reglas de siempre: solo si el socio ya fue avisado).
 */
async function avanzarSuscripcion(tx: ClienteTx, s: SuscripcionCobro): Promise<void> {
  const { vencimiento } = await tx.membresia.findUniqueOrThrow({
    where: { id: s.membresiaId },
    select: { vencimiento: true },
  });
  await tx.suscripcionCobro.update({
    where: { id: s.id },
    data: { proximoCargo: vencimiento },
  });
  // El pago pudo cambiar la fila (un moroso pierde su precio especial): se lee otra vez.
  const fresca = await tx.suscripcionCobro.findUniqueOrThrow({ where: { id: s.id } });
  const llegoLaFecha =
    fresca.estado !== 'cancelada' &&
    fresca.montoNuevo !== null &&
    fresca.rigeDesde !== null &&
    dateAFecha(fresca.rigeDesde) <= dateAFecha(vencimiento);
  if (llegoLaFecha) await promoverMontoNuevo(tx, fresca);
}

/**
 * Confirma y aplica un cargo de una suscripción de cobro automático. `pago` es el pago aprobado (o
 * no) que Mercado Pago respalda para el cargo, con `suscripcionId` (ver `consultarCargo` y
 * `buscarCargos`), ya leído con el token del gimnasio. Todo ocurre en una transacción con la
 * membresía bloqueada, así que dos avisos del mismo cargo a la vez aplican uno solo.
 *
 * - `sin_cambios`: el cargo ya estaba anotado, o la suscripción no es de este gimnasio.
 * - `rechazado`: el pago no está aprobado; no se crea nada.
 * - `por_revisar`: llegó plata que no se puede aplicar sola; el cobro queda anotado con su motivo.
 * - `aplicado`: el vencimiento avanzó un periodo.
 */
export async function confirmarCargo(
  deps: DependenciasConfirmacion,
  p: { gimnasioId: string; pago: PagoProveedor; vendedorId: string },
): Promise<ResultadoConfirmacion> {
  const { pago } = p;
  // Sin suscripción no se puede ligar a nada de Corexa.
  if (pago.suscripcionId === null) return 'sin_cambios';
  const proveedorSuscripcionId = pago.suscripcionId;

  return enContexto(deps.prisma, contextoDeSistema(p.gimnasioId), async (tx) => {
    // La seguridad por filas hace que la suscripción de otra cuenta no exista aquí.
    const vista = await tx.suscripcionCobro.findFirst({ where: { proveedorSuscripcionId } });
    // Primero el bloqueo: todo lo que se lea después ya incluye lo que hizo otra confirmación.
    const membresia = vista === null ? null : await bloquearMembresia(tx, vista.membresiaId);

    const anotado = await tx.cobroEnLinea.findFirst({ where: { proveedorPagoId: pago.id } });
    if (anotado !== null) return revisarAnotado(tx, anotado, pago);
    if (pago.estado !== 'aprobado') return 'rechazado';
    if (vista === null || membresia === null) return 'sin_cambios';

    // La fila pudo cambiar (la cancelaron) mientras se esperaba el bloqueo.
    const s = await tx.suscripcionCobro.findUniqueOrThrow({ where: { id: vista.id } });
    const ahora = deps.ahora;
    const cobro = await tx.cobroEnLinea.create({
      data: {
        gimnasioId: s.gimnasioId,
        membresiaId: membresia.id,
        enlaceId: s.enlaceId,
        monto: montoGuardable(pago.monto),
        periodos: 1,
        vencimientoBase: membresia.vencimiento,
        planId: membresia.planId,
        estado: 'creado',
        suscripcionId: s.id,
        preferenciaId: numeroDeCargo(pago),
        expiraEn: ahora,
      },
    });

    const motivo = await motivoDelCargo(tx, {
      s,
      pago,
      vendedorId: p.vendedorId,
      membresia,
      hoy: hoyEnChile(ahora),
    });
    if (motivo !== null) return porRevisar(tx, cobro.id, motivo, pago.id);

    const resultado = await aplicar(tx, cobro, pago, ahora);
    if (resultado === 'aplicado') await avanzarSuscripcion(tx, s);
    return resultado;
  });
}

/**
 * Los cargos de los últimos días de las suscripciones activas y pausadas de un gimnasio, por si un
 * aviso no llegó, y también de las que se cancelaron en esos días (la cancelación pudo no llegar a
 * Mercado Pago a tiempo, y ese cargo tiene que quedar a la vista) y de las canceladas cuya
 * cancelación sigue sin llegar a Mercado Pago (`desalineada`), sin importar cuándo. Antes de cada una trae lo que
 * Mercado Pago dice de la suscripción (si la cancelaron allá), y después confirma cada cargo. Mercado Pago se llama fuera de toda
 * transacción. Lo que falle se informa en `alFallar` y no detiene a las demás. Devuelve cuántos
 * cargos aplicó.
 */
export async function revisarCargos(
  deps: DependenciasSincronizacion,
  gimnasioId: string,
): Promise<number> {
  const contexto = contextoDeSistema(gimnasioId);
  const hace10Dias = sumarDias(hoyEnChile(deps.ahora), -DIAS_REVISION_CARGOS);
  const canceladasDesde = new Date(deps.ahora.getTime() - DIAS_REVISION_CARGOS * MS_POR_DIA);
  const { filas, yaAnotados } = await enContexto(deps.prisma, contexto, async (tx) => {
    const vivas = await tx.suscripcionCobro.findMany({
      where: {
        proveedorSuscripcionId: { not: null },
        OR: [
          { estado: { in: ['activa', 'pausada'] } },
          { estado: 'cancelada', canceladaEn: { gte: canceladasDesde } },
          // La cancelación no llegó a Mercado Pago: puede seguir cobrando, sin límite de días.
          { estado: 'cancelada', desalineada: true },
        ],
      },
      select: { id: true, proveedorSuscripcionId: true, estado: true, canceladaEn: true },
      orderBy: { id: 'asc' },
    });
    // Un pago ya anotado en un cobro que no está aplicado (por revisar, resuelto) no cambia con otra
    // lectura: `revisarAnotado` solo mira los aplicados, por si se devolvieron. Esos no se vuelven a
    // pedir a Mercado Pago (una llamada por pago, cada hora, durante los 10 días). Los aplicados
    // siguen leyéndose para no perder una devolución cuyo aviso no llegó.
    const anotados =
      vivas.length === 0
        ? []
        : await tx.cobroEnLinea.findMany({
            where: {
              suscripcionId: { in: vivas.map((v) => v.id) },
              estado: { not: 'aplicado' },
              proveedorPagoId: { not: null },
            },
            select: { proveedorPagoId: true },
          });
    return {
      filas: vivas,
      yaAnotados: new Set(
        anotados.flatMap((c) => (c.proveedorPagoId === null ? [] : [c.proveedorPagoId])),
      ),
    };
  });
  if (filas.length === 0) return 0;
  const credencial = await credencialDe(deps, contexto);
  if (credencial === null) return 0;

  let aplicados = 0;
  await cadaUnoEnSerie(filas, async ({ id, proveedorSuscripcionId, estado, canceladaEn }) => {
    if (proveedorSuscripcionId === null) return;
    // Una cancelada que sigue sin llegar a Mercado Pago puede haber cobrado desde que se canceló, hace
    // mucho: se mira desde ese día (o desde 10 días atrás, lo que sea más antiguo).
    const desde =
      estado === 'cancelada' && canceladaEn !== null && hoyEnChile(canceladaEn) < hace10Dias
        ? hoyEnChile(canceladaEn)
        : hace10Dias;
    try {
      // Si la cancelaron en Mercado Pago, aquí queda cancelada: sus cargos siguientes van a revisar.
      await refrescarConLectura(deps, gimnasioId, id);
    } catch (error) {
      deps.alFallar?.(error);
    }
    try {
      const pagos = await deps.proveedor.buscarCargos(
        credencial.token,
        proveedorSuscripcionId,
        desde,
        yaAnotados,
      );
      await cadaUnoEnSerie(pagos, async (pago) => {
        try {
          const resultado = await confirmarCargo(deps, {
            gimnasioId,
            pago,
            vendedorId: credencial.vendedorId,
          });
          if (resultado === 'aplicado') aplicados += 1;
        } catch (error) {
          // Un cargo con problemas no detiene a los demás: la próxima vuelta lo reintenta.
          deps.alFallar?.(error);
        }
      });
    } catch (error) {
      deps.alFallar?.(error);
    }
  });
  return aplicados;
}
