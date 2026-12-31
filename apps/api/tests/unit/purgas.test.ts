import { describe, expect, it, vi } from 'vitest';
import type { ClienteBD } from '../../src/lib/db/index.js';
import { purgarEnTarea, purgarYRegistrar } from '../../src/modules/purgas/purgar.js';

type Fila = Record<string, number | string | null>;

/** Lo que puede pedir cualquiera de las purgas, todas con la misma cantidad. */
const fila = (cantidad: number): Fila => ({
  cantidad,
  sesiones: 0,
  ips: 0,
  eliminadas: cantidad,
  fallidas: 0,
  codigo: null,
});

/** Una base que responde a cada función con la fila indicada; a las demás, con cero. */
const baseQueDevuelve = (filas: Record<string, Fila>) =>
  ({
    $queryRaw: (sql: TemplateStringsArray) => {
      const texto = sql.join('');
      const encontrada = Object.entries(filas).find(([funcion]) => texto.includes(funcion));
      return Promise.resolve([encontrada?.[1] ?? fila(0)]);
    },
  }) as unknown as ClienteBD;

async function eventosCon(filas: Record<string, Fila>) {
  const eventos: Record<string, unknown>[] = [];
  const fallas = await purgarYRegistrar(baseQueDevuelve(filas), (e) => eventos.push(e));
  expect(fallas).toEqual([]);
  return eventos;
}

describe('purgarYRegistrar', () => {
  it('registra cada purga que borró algo, en orden', async () => {
    const eventos = await eventosCon({
      purgar_papelera_socios: { cantidad: 1 },
      purgar_envios_datos: { cantidad: 2 },
      purgar_autorizaciones: { cantidad: 8 },
      purgar_sesiones_antiguas: { sesiones: 3, ips: 4 },
      purgar_auditoria_antigua: { cantidad: 5 },
      purgar_cuentas_vencidas: { eliminadas: 6, fallidas: 0, codigo: null },
      purgar_correos_cobro: { cantidad: 7 },
    });

    expect(eventos).toEqual([
      { evento: 'papelera_purgada', cantidad: 1 },
      { evento: 'envios_datos_purgados', cantidad: 2 },
      { evento: 'autorizaciones_purgadas', cantidad: 8 },
      { evento: 'sesiones_purgadas', cantidad: 3, ips: 4 },
      { evento: 'auditoria_purgada', cantidad: 5 },
      { evento: 'cuentas_purgadas', cantidad: 6 },
      { evento: 'correos_cobro_purgados', cantidad: 7 },
    ]);
  });

  it.each([[{ sesiones: 2, ips: 0 }], [{ sesiones: 0, ips: 2 }]])(
    'registra las sesiones si hubo %o',
    async ({ sesiones, ips }) => {
      await expect(eventosCon({ purgar_sesiones_antiguas: { sesiones, ips } })).resolves.toEqual([
        { evento: 'sesiones_purgadas', cantidad: sesiones, ips },
      ]);
    },
  );

  it('sin nada que purgar no registra nada', async () => {
    await expect(eventosCon({})).resolves.toEqual([]);
  });

  it.each([
    [2, [{ evento: 'cuentas_purgadas', cantidad: 2 }]],
    [0, []],
  ])('con cuentas que fallaron y %i borradas, registra y avisa', async (eliminadas, esperados) => {
    const eventos: Record<string, unknown>[] = [];

    const fallas = await purgarYRegistrar(
      baseQueDevuelve({ purgar_cuentas_vencidas: { eliminadas, fallidas: 3, codigo: '23514' } }),
      (e) => eventos.push(e),
    );

    expect(fallas).toEqual([{ purga: 'cuentas', error: '3 sin borrar 23514' }]);
    expect(eventos).toEqual(esperados);
  });
});

/** Una base en la que las funciones nombradas fallan las veces indicadas. */
function baseQueFalla(fallas: Record<string, Error[]>) {
  return {
    $queryRaw: (sql: TemplateStringsArray) => {
      const texto = sql.join('');
      const funcion = Object.keys(fallas).find((nombre) => texto.includes(nombre));
      const error = funcion === undefined ? undefined : fallas[funcion]?.shift();
      if (error !== undefined) return Promise.reject(error);
      return Promise.resolve([fila(1)]);
    },
  } as unknown as ClienteBD;
}

const bloqueo = () => Object.assign(new Error('conflicto'), { code: 'P2034' });

describe('purgarYRegistrar ante una falla', () => {
  it('repite la purga que se bloqueó con otra operación', async () => {
    const eventos: Record<string, unknown>[] = [];

    const fallas = await purgarYRegistrar(
      baseQueFalla({ purgar_auditoria_antigua: [bloqueo()] }),
      (e) => eventos.push(e),
    );

    expect(fallas).toEqual([]);
    expect(eventos).toContainEqual({ evento: 'auditoria_purgada', cantidad: 1 });
  });
});

describe('purgarEnTarea', () => {
  it('sin fallas responde true y no anota ninguna', async () => {
    const registrar = vi.fn();

    await expect(purgarEnTarea(baseQueFalla({}), registrar)).resolves.toBe(true);

    expect(registrar).not.toHaveBeenCalledWith(
      expect.objectContaining({ evento: 'purga_fallida' }),
    );
  });

  it('anota cada falla, sigue con las demás y responde false', async () => {
    const eventos: Record<string, unknown>[] = [];
    const base = baseQueFalla({
      purgar_envios_datos: [new TypeError('con datos de alguien')],
      purgar_correos_cobro: [new Error('otra')],
    });

    await expect(purgarEnTarea(base, (e) => eventos.push(e))).resolves.toBe(false);

    expect(eventos.filter((e) => e.evento === 'purga_fallida')).toEqual([
      { evento: 'purga_fallida', purga: 'envios_datos', error: 'TypeError' },
      { evento: 'purga_fallida', purga: 'correos_cobro', error: 'Error' },
    ]);
    expect(eventos).toContainEqual({ evento: 'cuentas_purgadas', cantidad: 1 });
  });
});
