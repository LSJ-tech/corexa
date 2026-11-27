import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClienteTx } from '../../../src/lib/db/index.js';
import { verificarPassword } from '../../../src/lib/password.js';
import { crearSuperadminInicial } from '../../../src/modules/usuarios/superadmin-inicial.js';
import { conectarComoMigrador } from '../../apoyo/bd.js';
import { crearGimnasio } from '../../apoyo/fabricas.js';

const migrador = conectarComoMigrador();
const PASSWORD = 'clave-inicial-de-prueba-123';
let gimnasioId: string;

class Revertir extends Error {}

/**
 * La base de tests es compartida y otros archivos crean superadmins. Cada prueba corre en
 * una transacción donde esos superadmins pasan a staff, y al final todo se revierte.
 */
async function sinSuperadmins(prueba: (tx: ClienteTx) => Promise<void>): Promise<void> {
  await expect(
    migrador.prisma.$transaction(async (tx) => {
      await tx.usuario.updateMany({
        where: { rol: 'superadmin' },
        data: { rol: 'staff', gimnasioId },
      });
      await prueba(tx);
      throw new Revertir();
    }),
  ).rejects.toBeInstanceOf(Revertir);
}

const emailUnico = () => `superadmin.${randomUUID()}@example.com`;
const superadmins = (tx: ClienteTx) => tx.usuario.findMany({ where: { rol: 'superadmin' } });

async function unicoSuperadmin(tx: ClienteTx) {
  const lista = await superadmins(tx);
  const [unico] = lista;
  if (lista.length !== 1 || !unico)
    throw new Error(`Se esperaba 1 superadmin y hay ${lista.length}.`);
  return unico;
}

beforeAll(async () => {
  gimnasioId = (await crearGimnasio(migrador.prisma)).id;
});

afterAll(async () => {
  await migrador.cerrar();
});

describe('crearSuperadminInicial', () => {
  it('crea el superadmin si no hay ninguno, con cambio de contraseña obligatorio', async () => {
    await sinSuperadmins(async (tx) => {
      const email = emailUnico();
      await expect(
        crearSuperadminInicial(tx, { email, nombre: 'Superadmin', password: PASSWORD }),
      ).resolves.toBe('creado');

      const creado = await unicoSuperadmin(tx);
      expect(creado).toMatchObject({
        email,
        nombre: 'Superadmin',
        gimnasioId: null,
        activo: true,
        debeCambiarPassword: true,
      });
      expect(await verificarPassword(creado.passwordHash, PASSWORD)).toBe(true);
    });
  });

  it('no toca nada si ya existe un superadmin', async () => {
    await sinSuperadmins(async (tx) => {
      const email = emailUnico();
      await crearSuperadminInicial(tx, { email, nombre: 'Superadmin', password: PASSWORD });

      await expect(
        crearSuperadminInicial(tx, {
          email: emailUnico(),
          nombre: 'Otro',
          password: 'otra-clave-distinta-456',
        }),
      ).resolves.toBe('ya_existe');

      const existente = await unicoSuperadmin(tx);
      expect(existente.email).toBe(email);
      expect(await verificarPassword(existente.passwordHash, PASSWORD)).toBe(true);
    });
  });

  it('normaliza el correo igual que el login', async () => {
    await sinSuperadmins(async (tx) => {
      const id = randomUUID();
      await crearSuperadminInicial(tx, {
        email: `  Admin.${id}@Ejemplo.CL `,
        nombre: 'Superadmin',
        password: PASSWORD,
      });
      const creado = await unicoSuperadmin(tx);
      expect(creado.email).toBe(`admin.${id}@ejemplo.cl`);
    });
  });

  it.each([
    ['un correo inválido', { email: 'no-es-correo', password: PASSWORD }, /SUPERADMIN_EMAIL/],
    ['un correo vacío', { email: '', password: PASSWORD }, /SUPERADMIN_EMAIL/],
    [
      'una clave corta',
      { email: 'valido@example.com', password: 'corta' },
      /SUPERADMIN_PASSWORD_INICIAL/,
    ],
  ])('rechaza %s sin escribir nada', async (_caso, datos, mensaje) => {
    await sinSuperadmins(async (tx) => {
      await expect(crearSuperadminInicial(tx, { ...datos, nombre: 'Superadmin' })).rejects.toThrow(
        mensaje,
      );
      expect(await superadmins(tx)).toHaveLength(0);
    });
  });
});
