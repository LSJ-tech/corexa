import { hashDeToken } from '../../src/modules/auth/sesion-http.js';
import type { conectarComoMigrador } from './bd.js';

type Migrador = ReturnType<typeof conectarComoMigrador>['prisma'];

/** Deja la rotación de ese refresh token como hecha hace `segundos`, sin esperar. */
export async function envejecerRotacion(
  prisma: Migrador,
  token: string | undefined,
  segundos: number,
): Promise<void> {
  await prisma.sesion.update({
    where: { refreshTokenHash: hashDeToken(token ?? ''), motivoRevocacion: 'rotacion' },
    data: { revocadaEn: new Date(Date.now() - segundos * 1000) },
  });
}
