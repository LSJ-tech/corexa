import {
  ACCIONES_AUDITORIA,
  type DatosCrearUsuario,
  type EnvioBienvenida,
  type Rol,
} from '@corexa/shared';
import type { Config } from '../../config/env.js';
import { enContexto, type ClienteBD, type ContextoBD } from '../../lib/db/index.js';
import { generarPasswordTemporal, hashearPassword } from '../../lib/password.js';
import { registrarAuditoria } from '../auditoria/registrar.js';
import { crearEnlaceInvitacion } from '../auth/recuperacion.js';
import { enviarBienvenida } from '../gimnasios/bienvenida.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { SELECCION_USUARIO } from './mapeo.js';

/**
 * Alta de un usuario del gimnasio con una contraseña temporal que debe cambiar. La usan el
 * administrador (desde su panel) y el superadmin (desde la página del gimnasio): cambia el
 * contexto con que actúan, no lo que se crea. Si el correo ya existe, lanza la violación de
 * unicidad para que quien llama la convierta en un 409.
 */
export async function altaDeUsuario(
  prisma: ClienteBD,
  contexto: ContextoBD,
  gimnasioId: string,
  datos: DatosCrearUsuario,
) {
  const { rol, ...resto } = datos;
  const passwordTemporal = generarPasswordTemporal();
  // Se calcula antes: el hash dentro de la transacción la alargaría.
  const passwordHash = await hashearPassword(passwordTemporal);
  const usuario = await enContexto(prisma, contexto, async (tx) => {
    const creado = await tx.usuario.create({
      data: { ...resto, gimnasioId, rol, passwordHash, debeCambiarPassword: true },
      select: SELECCION_USUARIO,
    });
    await registrarAuditoria(tx, {
      gimnasioId,
      usuarioId: contexto.usuarioId,
      accion: ACCIONES_AUDITORIA.USUARIO_CREAR,
      entidad: 'usuario',
      entidadId: creado.id,
      datos: { nombre: creado.nombre, email: creado.email, rol: creado.rol },
    });
    return creado;
  });
  return { usuario, passwordTemporal };
}

/**
 * Correo con el botón para que el usuario cree su contraseña. Nunca lanza: el resultado le
 * dice a quien creó la cuenta si tiene que entregar la contraseña de respaldo.
 */
export async function enviarAcceso(
  prisma: ClienteBD,
  canales: Canales,
  config: Pick<Config, 'APP_URL' | 'CORREO_MODO'>,
  contexto: ContextoBD,
  gimnasioId: string,
  usuario: { id: string; nombre: string; email: string; rol: Rol },
  envio?: string,
): Promise<EnvioBienvenida> {
  try {
    const gimnasio = await enContexto(prisma, contexto, (tx) =>
      tx.gimnasio.findUnique({ where: { id: gimnasioId }, select: { nombre: true } }),
    );
    return await enviarBienvenida(canales, config, {
      usuarioId: usuario.id,
      nombre: usuario.nombre,
      email: usuario.email,
      rol: usuario.rol,
      gimnasio: gimnasio?.nombre ?? 'tu gimnasio',
      crearEnlace: () => crearEnlaceInvitacion(prisma, config.APP_URL, usuario.email),
      envio,
    });
  } catch {
    return 'fallido';
  }
}
