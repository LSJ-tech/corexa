import { esquemaEmail, LARGO_MAXIMO_PASSWORD, LARGO_MINIMO_PASSWORD } from '@corexa/shared';
import type { ClienteTx } from '../../lib/db/index.js';
import { hashearPassword } from '../../lib/password.js';

export interface DatosSuperadminInicial {
  email: string;
  nombre: string;
  password: string;
}

/**
 * Primera cuenta de una instalación nueva (base vacía). Solo crea el superadmin si no existe
 * ninguno, activo o no: nunca pisa la contraseña que se cambió después. La cuenta queda con
 * cambio de contraseña obligatorio. Corre con el rol dueño de la base, dentro de una transacción.
 */
export async function crearSuperadminInicial(
  tx: ClienteTx,
  datos: DatosSuperadminInicial,
): Promise<'creado' | 'ya_existe'> {
  if ((await tx.usuario.count({ where: { rol: 'superadmin' } })) > 0) return 'ya_existe';

  const email = esquemaEmail.safeParse(datos.email);
  if (!email.success) throw new Error('SUPERADMIN_EMAIL no es un correo válido.');
  if (
    datos.password.length < LARGO_MINIMO_PASSWORD ||
    datos.password.length > LARGO_MAXIMO_PASSWORD
  ) {
    throw new Error(
      `SUPERADMIN_PASSWORD_INICIAL debe tener entre ${LARGO_MINIMO_PASSWORD} y ${LARGO_MAXIMO_PASSWORD} caracteres.`,
    );
  }

  await tx.usuario.create({
    data: {
      email: email.data,
      nombre: datos.nombre,
      passwordHash: await hashearPassword(datos.password),
      rol: 'superadmin',
      gimnasioId: null,
      debeCambiarPassword: true,
    },
  });
  return 'creado';
}
