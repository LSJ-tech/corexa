import { argon2id, hash } from 'argon2';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as Password from '../../../src/lib/password.js';
import { verificarPassword } from '../../../src/lib/password.js';
import {
  accessTokenDe,
  conToken,
  crearAppDePrueba,
  crearUsuarioConPassword,
  ipNueva,
  login,
  PASSWORD_DE_PRUEBA,
  type AppDePrueba,
} from '../../apoyo/app.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';

/**
 * Un restablecimiento que confirma justo entre la verificación de la contraseña y la
 * escritura. El gancho corre una vez, apenas termina la siguiente verificación.
 */
const gancho = vi.hoisted(() => ({
  trasVerificar: undefined as (() => Promise<void>) | undefined,
}));

vi.mock('../../../src/lib/password.js', async (importarReal) => {
  const real = await importarReal<typeof Password>();
  return {
    ...real,
    async verificarPassword(guardado: string, password: string) {
      const resultado = await real.verificarPassword(guardado, password);
      const accion = gancho.trasVerificar;
      gancho.trasVerificar = undefined;
      await accion?.();
      return resultado;
    },
  };
});

const migrador = conectarComoMigrador();
let prueba: AppDePrueba;
const DEL_ENLACE = 'clave-elegida-con-el-enlace';

beforeAll(async () => {
  prueba = await crearAppDePrueba();
});

afterAll(async () => {
  await prueba.cerrar();
  await migrador.cerrar();
});

/** Pide el enlace y deja programado el restablecimiento para la próxima verificación. */
async function restablecerEnMedio(email: string) {
  await prueba.app.inject({
    method: 'POST',
    url: '/v1/auth/olvide-password',
    remoteAddress: ipNueva(),
    payload: { email },
  });
  await prueba.esperarSegundoPlano();
  const token = /#token=([A-Za-z0-9_-]+)/.exec(prueba.canales.correo.correos.at(-1)?.texto ?? '');
  gancho.trasVerificar = async () => {
    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/auth/restablecer-password',
      remoteAddress: ipNueva(),
      payload: { token: token?.[1], passwordNueva: DEL_ENLACE },
    });
    expect(respuesta.statusCode).toBe(204);
  };
}

async function comprobarQueMandaElEnlace(usuarioId: string) {
  const { passwordHash } = await migrador.prisma.usuario.findUniqueOrThrow({
    where: { id: usuarioId },
  });
  expect(await verificarPassword(passwordHash, DEL_ENLACE)).toBe(true);
  expect(await migrador.prisma.sesion.count({ where: { usuarioId, revocadaEn: null } })).toBe(0);
}

describe('un restablecimiento en medio de otra operación', () => {
  it.each(['vigente', 'por rehacer'])(
    'el login con la contraseña anterior no entra (hash %s)',
    async (estado) => {
      const { usuario } = await crearUsuarioConPassword(migrador.prisma);
      if (estado === 'por rehacer') {
        // Parámetros menores que los actuales: el login querría volver a hashear.
        await migrador.prisma.usuario.update({
          where: { id: usuario.id },
          data: {
            passwordHash: await hash(PASSWORD_DE_PRUEBA, {
              type: argon2id,
              memoryCost: 8_192,
              timeCost: 2,
              parallelism: 1,
            }),
          },
        });
      }
      await restablecerEnMedio(usuario.email);

      const respuesta = await login(prueba.app, usuario.email);

      expect(respuesta.statusCode).toBe(401);
      await comprobarQueMandaElEnlace(usuario.id);
    },
  );

  it('el cambio de contraseña desde la sesión no pisa la nueva', async () => {
    const { usuario } = await crearUsuarioConPassword(migrador.prisma);
    const sesion = accessTokenDe(await login(prueba.app, usuario.email));
    await restablecerEnMedio(usuario.email);

    const respuesta = await prueba.app.inject({
      method: 'POST',
      url: '/v1/auth/cambiar-password',
      headers: conToken(sesion),
      payload: { passwordActual: PASSWORD_DE_PRUEBA, passwordNueva: 'clave-que-no-debe-quedar' },
    });

    expect(respuesta.statusCode).toBe(400);
    await comprobarQueMandaElEnlace(usuario.id);
  });
});
