import type { ContextoBD } from '../../lib/db/index.js';
import { USUARIO_SISTEMA } from '../recordatorios/generar.js';

/**
 * El único lugar que activa `app.corexa`: el permiso de la base para escribir los cobros de
 * COREXA, registrar un pago en línea y usar la cuenta de la plataforma. No sale de la identidad
 * de nadie, así que un usuario de un gimnasio nunca lo tiene. Sin gimnasio solo sirve para la
 * cuenta y para leer los cobros; para escribir hay que dar el gimnasio.
 */
export function contextoDeCorexa(gimnasioId: string | null): ContextoBD {
  return { usuarioId: USUARIO_SISTEMA, gimnasioId, corexa: true };
}
