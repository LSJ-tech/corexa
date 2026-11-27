/**
 * Trabajo que se hace después de responder (enviar un correo o un aviso). La solicitud no
 * lo espera ni falla por él; el servidor sí lo espera antes de cerrarse.
 */
export interface SegundoPlano {
  /** Corre `tarea` en una vuelta posterior. No lanza: avisa solo el tipo del error. */
  lanzar(tarea: () => Promise<unknown>, alFallar: (tipo: string) => void): void;
  /** Se resuelve cuando no queda ninguna tarea. */
  esperar(): Promise<void>;
}

async function vaciar(pendientes: ReadonlySet<Promise<unknown>>): Promise<void> {
  if (pendientes.size === 0) return;
  await Promise.all(pendientes);
  await vaciar(pendientes);
}

/** Solo el tipo del error: su mensaje podría incluir datos. */
export function tipoDeError(error: unknown): string {
  if (!(error instanceof Error)) return 'desconocido';
  const codigo = 'code' in error && typeof error.code === 'string' ? ` ${error.code}` : '';
  return `${error.name}${codigo}`;
}

export function crearSegundoPlano(): SegundoPlano {
  const pendientes = new Set<Promise<void>>();

  async function correr(
    tarea: () => Promise<unknown>,
    alFallar: (tipo: string) => void,
  ): Promise<void> {
    // Deja que la respuesta salga antes de empezar.
    await new Promise((resolver) => setImmediate(resolver));
    try {
      await tarea();
    } catch (error) {
      alFallar(tipoDeError(error));
    }
  }

  return {
    lanzar(tarea, alFallar) {
      const pendiente = correr(tarea, alFallar).finally(() => pendientes.delete(pendiente));
      pendientes.add(pendiente);
    },
    async esperar() {
      // Una tarea puede lanzar otra mientras se espera: se repite hasta vaciar.
      await vaciar(pendientes);
    },
  };
}
