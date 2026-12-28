import { describe, expect, it } from 'vitest';
import type { ClienteBD } from '../../src/lib/db/index.js';
import { purgarYRegistrar } from '../../src/modules/purgas/purgar.js';

type Fila = Record<string, number>;

/** Una base que responde a cada función con la fila indicada; a las demás, con cero. */
const baseQueDevuelve = (filas: Record<string, Fila>) =>
  ({
    $queryRaw: (sql: TemplateStringsArray) => {
      const texto = sql.join('');
      const encontrada = Object.entries(filas).find(([funcion]) => texto.includes(funcion));
      return Promise.resolve([encontrada?.[1] ?? { cantidad: 0, sesiones: 0, ips: 0 }]);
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
      purgar_sesiones_antiguas: { sesiones: 3, ips: 4 },
      purgar_auditoria_antigua: { cantidad: 5 },
      purgar_cuentas_canceladas: { cantidad: 6 },
      purgar_correos_cobro: { cantidad: 7 },
    });

    expect(eventos).toEqual([
      { evento: 'papelera_purgada', cantidad: 1 },
      { evento: 'envios_datos_purgados', cantidad: 2 },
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
});
