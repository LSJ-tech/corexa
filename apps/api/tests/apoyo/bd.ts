import { conectarBD, type ConexionBD, type ContextoBD } from '../../src/lib/db/index.js';

function variable(nombre: string): string {
  const valor = process.env[nombre];
  if (!valor) throw new Error(`Falta ${nombre} para los tests de integración (ver .env.example).`);
  return valor;
}

/**
 * Conexiones para los tests:
 * - `app`: el rol de la aplicación, sujeto a RLS. Con él se actúa y se verifica.
 * - `migrador`: el rol dueño de las tablas, que no está sujeto a RLS. Solo se usa para
 *   preparar datos y para comprobar lo que realmente quedó guardado.
 */
export function conectarComoApp(maxConexiones?: number): ConexionBD {
  return conectarBD({
    url: variable('TEST_DATABASE_URL'),
    ...(maxConexiones === undefined ? {} : { maxConexiones }),
  });
}

export function conectarComoMigrador(): ConexionBD {
  return conectarBD({ url: variable('TEST_DATABASE_MIGRATION_URL') });
}

export function contextoDe(usuarioId: string, gimnasioId: string | null): ContextoBD {
  return { usuarioId, gimnasioId };
}
