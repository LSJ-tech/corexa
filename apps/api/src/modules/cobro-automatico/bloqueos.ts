import type { ClienteTx } from '../../lib/db/index.js';
import { conflicto } from '../../lib/errores.js';
import { cuentaAlcanzaMercadoPago } from '../cobro-en-linea/cuenta.js';
import {
  contarCancelacionesSinAvisar,
  contarCobrosAutomaticosVivos,
  contarInscripcionesSinTerminar,
} from './cancelacion.js';

/**
 * Lo que impide cerrar el gimnasio mientras haya cobros automáticos que Mercado Pago sigue
 * ejecutando por su cuenta. Un gimnasio inactivo no corre la
 * tarea programada, no recibe avisos y su página de pago responde `no_disponible`: los cargos no se
 * anotarían, las cancelaciones pendientes no llegarían allá y el socio no podría cancelar.
 */

const PRIMERO_CAMBIAR_DE_PLAN =
  'Pásalo antes a un plan sin cobro automático (eso cancela los cobros de sus socios) y vuelve a intentarlo cuando las cancelaciones hayan llegado a Mercado Pago.';

function plural(cantidad: number, singular: string, plural_: string): string {
  return cantidad === 1 ? `1 ${singular}` : `${String(cantidad)} ${plural_}`;
}

/**
 * Suspender, cancelar o desactivar al gimnasio del contexto: 409 mientras tenga cobros automáticos
 * vivos, inscripciones sin terminar que ya existen en Mercado Pago (el socio todavía puede
 * autorizarlas y empezarían a cobrarse) o cancelaciones sin confirmar allá. Si la cuenta de Mercado
 * Pago ya no sirve (no hay cómo avisarle), eso no se puede esperar: solo cuentan los cobros vivos.
 */
export async function exigirSinCobrosAutomaticosParaCerrar(tx: ClienteTx): Promise<void> {
  const vivos = await contarCobrosAutomaticosVivos(tx);
  if (vivos > 0) {
    throw conflicto(
      `Este gimnasio tiene ${plural(vivos, 'cobro automático activo', 'cobros automáticos activos')} y seguirían cobrándose sin que COREXA los registre. ${PRIMERO_CAMBIAR_DE_PLAN}`,
    );
  }
  if (!(await cuentaAlcanzaMercadoPago(tx))) return;
  const sinTerminar = await contarInscripcionesSinTerminar(tx);
  if (sinTerminar > 0) {
    throw conflicto(
      `Este gimnasio tiene ${plural(sinTerminar, 'inscripción sin terminar', 'inscripciones sin terminar')} al cobro automático: si un socio la autoriza en Mercado Pago, se le cobraría sin que COREXA lo registre. ${PRIMERO_CAMBIAR_DE_PLAN}`,
    );
  }
  const sinAvisar = await contarCancelacionesSinAvisar(tx);
  if (sinAvisar > 0) {
    throw conflicto(
      `Todavía hay ${plural(sinAvisar, 'cancelación de cobro automático', 'cancelaciones de cobro automático')} que no llegó a Mercado Pago. Vuelve a intentarlo en unas horas, cuando ya hayan llegado.`,
    );
  }
}
