/**
 * Única puerta de entrada a la base de datos. Fuera de src/lib/db no se importa el
 * cliente generado de Prisma (lo impide una regla de ESLint).
 */
export { conectarBD, type ConexionBD, type OpcionesConexion } from './conexion.js';
export { enContexto, type ClienteTx, type ContextoBD } from './transaccion.js';
export { ErrorRolInseguro, verificarRolSeguro } from './verificar-rol.js';
