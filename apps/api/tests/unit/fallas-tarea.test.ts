import { describe, expect, it, vi } from 'vitest';
import { conFallas, MAX_FALLAS } from '../../src/modules/recordatorios/fallas.js';

describe('conFallas', () => {
  it('junta solo los eventos de falla y sin_cupo, con el gimnasio y el tipo', () => {
    const { registrar, fallas } = conFallas();

    registrar({ evento: 'recordatorio', gimnasioId: 'g1', resultado: 'fallido' });
    registrar({ evento: 'job_terminado', errores: 1 });
    registrar({ evento: 'ventana_cerrada' });
    registrar({ evento: 'error_cobro', gimnasioId: 'g1', cobroId: 'c1', error: 'Error' });
    registrar({ evento: 'sin_cupo', gimnasioId: 'g2' });
    registrar({ evento: 'error_job', error: 'TypeError' });

    expect(fallas).toEqual([
      { evento: 'error_cobro', gimnasioId: 'g1', error: 'Error' },
      { evento: 'sin_cupo', gimnasioId: 'g2', error: null },
      { evento: 'error_job', gimnasioId: null, error: 'TypeError' },
    ]);
  });

  it('no repite la misma falla aunque cambien los otros datos', () => {
    const { registrar, fallas } = conFallas();

    registrar({ evento: 'error_cobro', gimnasioId: 'g1', cobroId: 'c1', error: 'Error' });
    registrar({ evento: 'error_cobro', gimnasioId: 'g1', cobroId: 'c2', error: 'Error' });
    registrar({ evento: 'error_cobro', gimnasioId: 'g2', cobroId: 'c3', error: 'Error' });

    expect(fallas).toHaveLength(2);
  });

  it(`corta en ${String(MAX_FALLAS)} y sigue llamando al registro original`, () => {
    const original = vi.fn();
    const { registrar, fallas } = conFallas(original);

    for (let i = 0; i < MAX_FALLAS + 5; i += 1) {
      registrar({ evento: 'error_gimnasio', gimnasioId: `g${String(i)}`, error: 'Error' });
    }
    registrar({ evento: 'recordatorio', gimnasioId: 'g1' });

    expect(MAX_FALLAS).toBe(50);
    expect(fallas).toHaveLength(MAX_FALLAS);
    expect(original).toHaveBeenCalledTimes(MAX_FALLAS + 6);
    expect(original).toHaveBeenLastCalledWith({ evento: 'recordatorio', gimnasioId: 'g1' });
  });
});
