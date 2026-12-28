/**
 * Única puerta de entrada a la base de datos. Fuera de src/lib/db no se importa el
 * cliente generado de Prisma (lo impide una regla de ESLint).
 */
import type { ConexionBD } from './conexion.js';

export {
  conectarBD,
  type ConexionBD,
  type LiberarBloqueo,
  type OpcionesConexion,
} from './conexion.js';
export {
  buscarCredenciales,
  buscarSesionPorHash,
  buscarTokenRecuperacion,
  consumirTokenRecuperacion,
  crearTokenInvitacion,
  crearTokenRecuperacion,
  gimnasiosParaJob,
  purgarPapeleraSocios,
  type Credenciales,
  type GimnasioActivo,
  type SesionGuardada,
} from './sin-contexto.js';
export { enContexto, type ClienteTx, type ContextoBD } from './transaccion.js';
export { esBloqueoMutuo, esViolacionDeUnicidad } from './errores-bd.js';
export { reintentarBloqueo } from './reintento.js';
export { ErrorRolInseguro, verificarRolSeguro } from './verificar-rol.js';

/** Cliente de Prisma, para recibirlo como dependencia sin importar el código generado. */
export type ClienteBD = ConexionBD['prisma'];
