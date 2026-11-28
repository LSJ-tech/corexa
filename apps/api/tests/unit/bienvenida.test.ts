import { describe, expect, it } from 'vitest';
import { enviarBienvenida } from '../../src/modules/gimnasios/bienvenida.js';
import type { Canales } from '../../src/modules/mensajeria/fabrica.js';
import { CanalFake } from '../../src/modules/mensajeria/fake.js';

const DATOS = {
  usuarioId: 'u1',
  nombre: 'Ana',
  email: 'ana@example.com',
  gimnasio: 'Cosmos',
  passwordTemporal: 'temporal-123',
};

function canales(permitido: boolean) {
  const correo = new CanalFake('correo');
  const todos: Canales = { correo, whatsapp: null, correoPermitido: () => permitido };
  return { correo, todos };
}

describe('enviarBienvenida', () => {
  it('con correo real y aceptado responde "enviado"', async () => {
    const { correo, todos } = canales(true);
    const config = { APP_URL: 'https://panel.example.com', CORREO_MODO: 'real' as const };
    await expect(enviarBienvenida(todos, config, DATOS)).resolves.toBe('enviado');
    expect(correo.correos).toHaveLength(1);
  });

  it('fuera de CORREO_SOLO_A no envía nada', async () => {
    const { correo, todos } = canales(false);
    const config = { APP_URL: 'https://panel.example.com', CORREO_MODO: 'real' as const };
    await expect(enviarBienvenida(todos, config, DATOS)).resolves.toBe('no_permitido');
    expect(correo.correos).toHaveLength(0);
  });
});
