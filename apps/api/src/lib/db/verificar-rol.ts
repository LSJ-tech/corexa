import type { PrismaClient } from '../../generated/prisma/client.js';

export class ErrorRolInseguro extends Error {
  override name = 'ErrorRolInseguro';
}

interface EstadoRol {
  rol: string;
  superusuario: boolean;
  saltaRls: boolean;
  actuaComoDuenio: boolean;
}

/**
 * Verifica que la conexión de la aplicación no pueda saltarse RLS. La API se niega a
 * arrancar si su rol es superusuario, tiene BYPASSRLS o es dueño de alguna tabla (o
 * miembro del rol dueño, que en PostgreSQL equivale a ser dueño).
 */
export async function verificarRolSeguro(prisma: PrismaClient): Promise<void> {
  const [estado] = await prisma.$queryRaw<EstadoRol[]>`
    SELECT current_user::text AS "rol",
           r.rolsuper AS "superusuario",
           r.rolbypassrls AS "saltaRls",
           EXISTS (
             SELECT 1
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public'
               AND c.relkind IN ('r', 'p')
               AND pg_has_role(current_user, c.relowner, 'USAGE')
           ) AS "actuaComoDuenio"
    FROM pg_roles r
    WHERE r.rolname = current_user`;

  if (!estado) throw new ErrorRolInseguro('No se pudo leer el rol de la conexión.');

  const problemas = [
    estado.superusuario && 'es superusuario',
    estado.saltaRls && 'tiene BYPASSRLS',
    estado.actuaComoDuenio && 'es dueño de tablas (o miembro del rol dueño)',
  ].filter((problema): problema is string => typeof problema === 'string');

  if (problemas.length > 0) {
    throw new ErrorRolInseguro(
      `El rol "${estado.rol}" de DATABASE_URL puede saltarse RLS: ${problemas.join(', ')}. ` +
        'Usa el rol de la aplicación creado con `pnpm db:preparar`.',
    );
  }
}
