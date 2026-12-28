import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearTareasHorarias } from '../../src/lib/tareas-horarias.js';
import type { FallaPurga, RegistrarPurga } from '../../src/modules/purgas/purgar.js';

const UNA_HORA = 60 * 60 * 1000;

function preparar(fallas: FallaPurga[] = []) {
  const purgar = vi.fn((registrar: RegistrarPurga) => {
    registrar({ evento: 'auditoria_purgada', cantidad: 2 });
    return Promise.resolve(fallas);
  });
  const revisarAlertas = vi.fn(() => Promise.resolve());
  const registro = { info: vi.fn(), error: vi.fn() };
  const tareas = crearTareasHorarias({ purgar, revisarAlertas, registro });
  return { tareas, purgar, revisarAlertas, registro };
}

describe('crearTareasHorarias', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('crear las tareas no corre nada', async () => {
    const { purgar, revisarAlertas } = preparar();

    await vi.advanceTimersByTimeAsync(2 * UNA_HORA);

    expect(purgar).not.toHaveBeenCalled();
    expect(revisarAlertas).not.toHaveBeenCalled();
  });

  it('corre al partir y después cada hora', async () => {
    const { tareas, purgar, revisarAlertas } = preparar();

    tareas.iniciar();
    expect(purgar).toHaveBeenCalledTimes(1);
    expect(revisarAlertas).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(UNA_HORA - 1);
    expect(purgar).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(purgar).toHaveBeenCalledTimes(2);
    expect(revisarAlertas).toHaveBeenCalledTimes(2);
    tareas.detener();
  });

  it('anota lo purgado como información y cada falla como error', async () => {
    const fallas: FallaPurga[] = [
      { purga: 'sesiones', error: 'Error' },
      { purga: 'cuentas', error: 'Error P2010' },
    ];
    const { tareas, registro, revisarAlertas } = preparar(fallas);

    await tareas.correr();

    expect(registro.info.mock.calls).toEqual([
      [{ evento: 'auditoria_purgada', cantidad: 2 }, 'borrado automático'],
    ]);
    expect(registro.error.mock.calls).toEqual(
      fallas.map((falla) => [falla, 'no se pudo completar una purga']),
    );
    expect(revisarAlertas).toHaveBeenCalledTimes(1);
  });

  it('detener la detiene', async () => {
    const { tareas, purgar, revisarAlertas } = preparar();
    tareas.iniciar();

    tareas.detener();
    await vi.advanceTimersByTimeAsync(3 * UNA_HORA);

    expect(purgar).toHaveBeenCalledTimes(1);
    expect(revisarAlertas).toHaveBeenCalledTimes(1);
  });
});
