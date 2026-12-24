import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';

/** Cliente de Prisma dentro de una transacción con contexto. Los repositorios reciben este. */
export type ClienteTx = Prisma.TransactionClient;

/**
 * Identidad para la que se ejecuta la transacción. Sale siempre del token verificado,
 * nunca de lo que envía el cliente (body, query o URL).
 */
export interface ContextoBD {
  readonly usuarioId: string;
  /** Nulo solo para el superadmin: sin gimnasio, las políticas RLS no dejan ver datos de gimnasios. */
  readonly gimnasioId: string | null;
  /**
   * Acceso explícito de superadmin (lista de gimnasios, alta y estado de un gimnasio).
   * Solo lo activan las rutas de superadmin, para un rol verificado en la base.
   */
  readonly superadmin?: boolean;
  /**
   * Escribe los cobros y pagos de COREXA y la cuenta de la plataforma. Solo lo activa el módulo
   * pago-corexa (`contextoDeCorexa`), nunca la identidad de un usuario.
   */
  readonly corexa?: boolean;
}

/** Lo que puede durar una transacción con contexto antes de que Prisma la cancele. */
export const TIMEOUT_TRANSACCION_MS = 10_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validarContexto({ usuarioId, gimnasioId }: ContextoBD): void {
  if (!UUID.test(usuarioId)) throw new TypeError('El contexto requiere un usuarioId válido.');
  if (gimnasioId !== null && !UUID.test(gimnasioId)) {
    throw new TypeError('El contexto requiere un gimnasioId válido o nulo.');
  }
}

/**
 * Ejecuta `operacion` en una transacción con el contexto fijado para RLS.
 *
 * `set_config(..., true)` limita las variables a esta transacción: al terminar
 * (commit o rollback) desaparecen y la conexión vuelve limpia al pool. Todo lo que
 * deba ser atómico (por ejemplo, pago + vencimiento + auditoría) va en una sola llamada.
 */
export function enContexto<T>(
  prisma: PrismaClient,
  contexto: ContextoBD,
  operacion: (tx: ClienteTx) => Promise<T>,
): Promise<T> {
  // `then` hace que un contexto inválido llegue como promesa rechazada, nunca como excepción
  // lanzada antes de devolverla.
  return Promise.resolve().then(() => {
    validarContexto(contexto);
    return prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
        SELECT set_config('app.usuario_id', ${contexto.usuarioId}, true),
               set_config('app.gimnasio_id', ${contexto.gimnasioId ?? ''}, true),
               set_config('app.superadmin', ${contexto.superadmin === true ? 'si' : ''}, true),
               set_config('app.corexa', ${contexto.corexa === true ? 'si' : ''}, true)`;
        return operacion(tx);
      },
      { maxWait: 2_000, timeout: TIMEOUT_TRANSACCION_MS },
    );
  });
}
