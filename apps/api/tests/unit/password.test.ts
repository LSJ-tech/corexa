import { argon2id, hash } from 'argon2';
import { describe, expect, it } from 'vitest';
import {
  hashearPassword,
  LARGO_MAXIMO_PASSWORD,
  necesitaRehash,
  verificarPassword,
} from '../../src/lib/password.js';

describe('contraseñas', () => {
  it('hashea con Argon2id y los parámetros de OWASP', async () => {
    const resultado = await hashearPassword('una clave larga');
    expect(resultado).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(resultado).not.toContain('una clave larga');
  });

  it('el mismo texto produce hashes distintos (sal aleatoria)', async () => {
    const [h1, h2] = await Promise.all([
      hashearPassword('una clave larga'),
      hashearPassword('una clave larga'),
    ]);
    expect(h1).not.toBe(h2);
  });

  it('verifica la contraseña correcta y rechaza las demás', async () => {
    const guardado = await hashearPassword('una clave larga');
    await expect(verificarPassword(guardado, 'una clave larga')).resolves.toBe(true);
    await expect(verificarPassword(guardado, 'una clave Larga')).resolves.toBe(false);
    await expect(verificarPassword(guardado, '')).resolves.toBe(false);
  });

  it('no lanza error con un hash inválido ni con una contraseña demasiado larga', async () => {
    const guardado = await hashearPassword('una clave larga');
    await expect(verificarPassword('no-es-un-hash', 'una clave larga')).resolves.toBe(false);
    await expect(verificarPassword(guardado, 'x'.repeat(LARGO_MAXIMO_PASSWORD + 1))).resolves.toBe(
      false,
    );
  });

  it('rechaza hashear contraseñas muy cortas o muy largas', async () => {
    await expect(hashearPassword('corta')).rejects.toThrow(RangeError);
    await expect(hashearPassword('x'.repeat(LARGO_MAXIMO_PASSWORD + 1))).rejects.toThrow(
      RangeError,
    );
  });

  it('detecta hashes hechos con parámetros más débiles', async () => {
    const actual = await hashearPassword('una clave larga');
    const debil = await hash('una clave larga', { type: argon2id, memoryCost: 4096, timeCost: 1 });
    expect(necesitaRehash(actual)).toBe(false);
    expect(necesitaRehash(debil)).toBe(true);
  });
});
