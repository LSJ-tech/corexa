import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { crearState, leerState } from '../../src/lib/state-conexion.js';

const SECRETO = 'secreto-de-prueba-con-al-menos-32-caracteres';
const AHORA = new Date('2026-12-10T12:00:00Z');

describe('state de conexión', () => {
  const gimnasioId = randomUUID();
  const usuarioId = randomUUID();

  it.each(['gimnasio', 'whatsapp'] as const)('conserva el ámbito %s', (ambito) => {
    const { state } = crearState({ ambito, gimnasioId, usuarioId }, SECRETO, AHORA);

    expect(leerState(state, SECRETO, AHORA)).toMatchObject({ ambito, gimnasioId, usuarioId });
  });

  it('vence a los 10 minutos y no sirve alterado', () => {
    const { state } = crearState({ ambito: 'whatsapp', gimnasioId, usuarioId }, SECRETO, AHORA);

    expect(leerState(state, SECRETO, new Date(AHORA.getTime() + 600_000))).toBeNull();
    expect(leerState(`${state}x`, SECRETO, AHORA)).toBeNull();
  });
});
