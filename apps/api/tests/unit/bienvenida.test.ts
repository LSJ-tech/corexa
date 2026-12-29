import type { FechaISO } from '@corexa/shared';
import { describe, expect, it, vi } from 'vitest';
import { CanalPushApagado } from '../../src/modules/avisos/push-fake.js';
import { enviarBienvenida } from '../../src/modules/gimnasios/bienvenida.js';
import type { Canales } from '../../src/modules/mensajeria/fabrica.js';
import { CanalFake } from '../../src/modules/mensajeria/fake.js';
import { enviarBienvenidaSocio } from '../../src/modules/socios/bienvenida.js';

const ENLACE = 'https://panel.example.com/restablecer#token=abc';
const CONFIG = { APP_URL: 'https://panel.example.com', CORREO_MODO: 'real' as const };

const datos = (crearEnlace = vi.fn(() => Promise.resolve<string | null>(ENLACE))) => ({
  usuarioId: 'u1',
  nombre: 'Ana',
  email: 'ana@example.com',
  gimnasio: 'Cosmos',
  crearEnlace,
});

function canales(permitido: boolean) {
  const correo = new CanalFake('correo');
  const todos: Canales = {
    correo,
    push: new CanalPushApagado(),
    correoPermitido: () => permitido,
  };
  return { correo, todos };
}

describe('enviarBienvenida', () => {
  it('con correo real y aceptado responde "enviado" y manda el botón', async () => {
    const { correo, todos } = canales(true);

    await expect(enviarBienvenida(todos, CONFIG, datos())).resolves.toBe('enviado');

    const [enviado] = correo.correos;
    expect(enviado?.texto).toContain(ENLACE);
    expect(enviado?.html).toContain('Crear mi contraseña');
    expect(enviado?.html).toContain('https://panel.example.com/brand/icono-192.png');
    expect(enviado).not.toHaveProperty('baja');
    expect(enviado?.html).not.toContain('No quiero recibir');
  });

  it('fuera de CORREO_SOLO_A no envía nada ni crea el enlace', async () => {
    const { correo, todos } = canales(false);
    const crearEnlace = vi.fn(() => Promise.resolve<string | null>(ENLACE));

    await expect(enviarBienvenida(todos, CONFIG, datos(crearEnlace))).resolves.toBe('no_permitido');
    expect(correo.correos).toHaveLength(0);
    expect(crearEnlace).not.toHaveBeenCalled();
  });

  it('si no se pudo crear el enlace, no envía y avisa que falló', async () => {
    const { correo, todos } = canales(true);
    const sinEnlace = vi.fn(() => Promise.resolve<string | null>(null));

    await expect(enviarBienvenida(todos, CONFIG, datos(sinEnlace))).resolves.toBe('fallido');
    expect(correo.correos).toHaveLength(0);
  });
});

describe('enviarBienvenidaSocio', () => {
  it('lleva el enlace para dejar de recibir correos', async () => {
    const { correo, todos } = canales(true);
    const baja = {
      gimnasio: 'Gimnasio Ejemplo',
      pagina: 'https://panel.example.com/avisos-correo/codigo-de-prueba',
    };

    await enviarBienvenidaSocio(todos, {
      socioId: 's1',
      nombre: 'Ana',
      apellido: 'Prueba',
      email: 'ana@example.com',
      gimnasio: 'Gimnasio Ejemplo',
      plan: 'Mensual',
      vencimiento: '2099-01-01' as FechaISO,
      codigo: 'A'.repeat(22),
      baja,
    });

    const [enviado] = correo.correos;
    expect(enviado?.baja).toEqual(baja);
    expect(enviado?.html).toContain(`href="${baja.pagina}"`);
  });
});
