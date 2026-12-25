import type { FastifyBaseLogger } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClienteBD } from '../../src/lib/db/index.js';
import { crearSegundoPlano, type SegundoPlano } from '../../src/lib/segundo-plano.js';
import { leerAjustesAvisos } from '../../src/modules/avisos-corexa/ajustes.js';
import { crearAlertas } from '../../src/modules/avisos-corexa/alertas-api.js';
import { correoDeErrores, correoDeTareaDetenida } from '../../src/modules/avisos-corexa/textos.js';
import type * as Textos from '../../src/modules/avisos-corexa/textos.js';
import { canalesFake, type CanalesFake } from '../apoyo/canales.js';

/** Las alertas de errores de la API, con reloj simulado y sin base de datos. */
vi.mock('../../src/modules/avisos-corexa/ajustes.js', () => ({ leerAjustesAvisos: vi.fn() }));
// Los textos reales; `correoDeErrores` queda además espiado, para poder hacerlo fallar.
vi.mock('../../src/modules/avisos-corexa/textos.js', async (importarReal) => {
  const real = await importarReal<typeof Textos>();
  return { ...real, correoDeErrores: vi.fn(real.correoDeErrores) };
});

const HORA = 60 * 60 * 1000;
const CORREO = 'alertas@example.com';
const BUSCAR = 'Búscala por ese número en los registros de la API, en Render.';

let canales: CanalesFake;
let segundoPlano: SegundoPlano;
let registro: ReturnType<typeof vi.fn>;
let alertas: ReturnType<typeof crearAlertas>;

const guardado = (correoAlertas: string | null) =>
  vi.mocked(leerAjustesAvisos).mockResolvedValue({ avisosVencimiento: false, correoAlertas });

const falla = (cambios: Partial<Parameters<typeof alertas.anotarError>[0]> = {}) => ({
  metodo: 'GET',
  ruta: '/v1/socios/:id',
  tipo: 'TypeError',
  solicitud: 'solicitud-1',
  ...cambios,
});

const correos = () => canales.correo.correos;
/** Avanza el reloj y espera lo que quedó enviándose. */
async function avanzar(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
  await segundoPlano.esperar();
}

async function anotar(cambios: Parameters<typeof falla>[0] = {}) {
  alertas.anotarError(falla(cambios));
  await avanzar();
}

beforeEach(async () => {
  // Solo el temporizador de la hora: `setImmediate` del segundo plano sigue siendo real.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  segundoPlano = crearSegundoPlano();
  canales = canalesFake();
  registro = vi.fn();
  guardado(CORREO);
  alertas = crearAlertas({
    prisma: {} as ClienteBD,
    canales,
    segundoPlano,
    log: { error: registro } as unknown as FastifyBaseLogger,
  });
  await alertas.recargar();
});

afterEach(() => {
  alertas.cerrar();
  vi.useRealTimers();
});

describe('los errores de la API', () => {
  it('el primero avisa al instante', async () => {
    await anotar();

    expect(correos()).toHaveLength(1);
    expect(correos()[0]).toMatchObject({
      destino: CORREO,
      asunto: 'COREXA está dando errores',
      texto: ['GET /v1/socios/:id', 'TypeError', 'Solicitud solicitud-1', BUSCAR].join('\n'),
    });
    expect(correos()[0]?.claveIdempotencia).toMatch(/^errores-[0-9a-f-]{36}$/);
    expect(correos()[0]?.html).toContain('GET /v1/socios/:id');
  });

  it('los de la misma hora no mandan nada, y al cumplirse sale uno con los totales', async () => {
    await anotar();
    for (let i = 1; i <= 200; i += 1) {
      alertas.anotarError(falla({ solicitud: `solicitud-${String(i + 1)}` }));
    }
    await avanzar(HORA - 1);
    expect(correos()).toHaveLength(1);

    await avanzar(1);

    expect(correos()).toHaveLength(2);
    expect(correos()[1]).toMatchObject({
      asunto: 'COREXA: 200 errores más en la última hora',
      texto: ['GET /v1/socios/:id · TypeError · 200 veces', 'Solicitud solicitud-201', BUSCAR].join(
        '\n',
      ),
    });
    expect(correos()[1]?.claveIdempotencia).not.toBe(correos()[0]?.claveIdempotencia);
  });

  it('cuenta aparte cada método, cada ruta y cada tipo', async () => {
    await anotar();
    await anotar({ tipo: 'RangeError' });
    await anotar({ tipo: 'RangeError' });
    await anotar();
    await anotar({ metodo: 'POST' });
    await anotar({ ruta: '/v1/pagos' });

    await avanzar(HORA);

    expect(correos()[1]?.asunto).toBe('COREXA: 5 errores más en la última hora');
    expect(correos()[1]?.texto.split('\n').slice(0, 4)).toEqual([
      'GET /v1/socios/:id · RangeError · 2 veces',
      'GET /v1/socios/:id · TypeError · 1 vez',
      'POST /v1/socios/:id · TypeError · 1 vez',
      'GET /v1/pagos · TypeError · 1 vez',
    ]);
  });

  it('si hubo más empieza otra hora, contada desde cero', async () => {
    await anotar();
    await anotar();
    await avanzar(HORA);
    await anotar({ metodo: 'POST', ruta: '/v1/pagos' });
    expect(correos()).toHaveLength(2);

    await avanzar(HORA);

    expect(correos()).toHaveLength(3);
    expect(correos()[2]?.asunto).toBe('COREXA: 1 error más en la última hora');
    expect(correos()[2]?.texto).toContain('POST /v1/pagos · TypeError · 1 vez\n');
    expect(correos()[2]?.texto).not.toContain('GET /v1/socios/:id');
  });

  it('una hora sin errores se cierra, y el siguiente vuelve a avisar al instante', async () => {
    await anotar();
    await avanzar(HORA);
    expect(correos()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);

    await anotar();

    expect(correos()).toHaveLength(2);
    expect(correos()[1]?.asunto).toBe('COREXA está dando errores');
  });

  it.each([
    ['sin correo guardado', null, true],
    ['con un correo no permitido', CORREO, false],
  ])('%s no manda nada ni abre la hora', async (_caso, correo, permitido) => {
    guardado(correo);
    await alertas.recargar();
    canales.correoPermitido = () => permitido;

    await anotar();

    expect(correos()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    [
      'lo rechaza',
      () => {
        canales.correo.programarFallo({ error: 'x', reintentable: true });
      },
      'rechazado',
    ],
    [
      'lanza',
      () => vi.spyOn(canales.correo, 'enviarCorreo').mockRejectedValueOnce(new TypeError(CORREO)),
      'TypeError',
    ],
  ])('si el proveedor %s, ese error sale en el de la hora', async (_caso, romper, anotado) => {
    romper();

    await anotar();
    expect(correos()).toHaveLength(0);
    expect(registro).toHaveBeenCalledExactlyOnceWith({ error: anotado }, expect.any(String));
    expect(JSON.stringify(registro.mock.calls)).not.toContain(CORREO);

    await avanzar(HORA);

    expect(correos()).toHaveLength(1);
    expect(correos()[0]).toMatchObject({
      asunto: 'COREXA: 1 error más en la última hora',
      texto: ['GET /v1/socios/:id · TypeError · 1 vez', 'Solicitud solicitud-1', BUSCAR].join('\n'),
    });

    await avanzar(HORA * 2);

    expect(correos()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  const rechazar = () => {
    canales.correo.programarFallo({ error: 'x', reintentable: true });
  };

  it('si el primero falla y llegan dos más en la hora, el correo dice 3', async () => {
    rechazar();
    alertas.anotarError(falla());
    alertas.anotarError(falla({ solicitud: 'solicitud-2' }));
    alertas.anotarError(falla({ solicitud: 'solicitud-3' }));

    await avanzar(HORA);

    expect(correos()).toHaveLength(1);
    expect(correos()[0]).toMatchObject({
      asunto: 'COREXA: 3 errores más en la última hora',
      texto: ['GET /v1/socios/:id · TypeError · 3 veces', 'Solicitud solicitud-3', BUSCAR].join(
        '\n',
      ),
    });
  });

  it('si la dirección cambia antes de que el primero falle, no pasa a la hora de la nueva', async () => {
    rechazar();
    alertas.anotarError(falla());
    guardado('otro@example.com');
    await alertas.recargar();
    // La hora de la dirección nueva ya está abierta cuando el primero falla.
    alertas.anotarError(falla({ solicitud: 'solicitud-2' }));
    await avanzar();
    await avanzar(HORA);

    expect(registro).toHaveBeenCalledOnce();
    expect(correos().map((c) => [c.destino, c.asunto])).toEqual([
      ['otro@example.com', 'COREXA está dando errores'],
    ]);
  });

  const romperArmado = () =>
    vi.mocked(correoDeErrores).mockImplementationOnce(() => {
      throw new RangeError('plantilla rota');
    });

  it('si armar el correo lanza, anotar el error no lanza y sale en el de la hora', async () => {
    romperArmado();

    expect(() => {
      alertas.anotarError(falla());
    }).not.toThrow();
    await avanzar();

    expect(correos()).toHaveLength(0);
    expect(registro).toHaveBeenCalledExactlyOnceWith({ error: 'RangeError' }, expect.any(String));

    await avanzar(HORA);

    expect(correos().map((c) => c.asunto)).toEqual(['COREXA: 1 error más en la última hora']);
  });

  it('si armar el correo de la hora lanza, queda anotado el tipo y no se cae', async () => {
    await anotar();
    await anotar();
    romperArmado();

    await avanzar(HORA);

    expect(correos()).toHaveLength(1);
    expect(registro).toHaveBeenCalledExactlyOnceWith({ error: 'RangeError' }, expect.any(String));

    await avanzar(HORA);

    expect(correos()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('con otra dirección se olvida la hora y el siguiente error le llega al instante', async () => {
    await anotar();
    await anotar();
    guardado('otro@example.com');
    await alertas.recargar();
    expect(vi.getTimerCount()).toBe(0);

    await anotar();
    await avanzar(HORA);

    expect(correos().map((c) => [c.destino, c.asunto])).toEqual([
      [CORREO, 'COREXA está dando errores'],
      ['otro@example.com', 'COREXA está dando errores'],
    ]);
  });

  it('con la misma dirección la hora sigue', async () => {
    await anotar();
    await anotar();
    await alertas.recargar();
    await anotar();

    await avanzar(HORA);

    expect(correos()).toHaveLength(2);
    expect(correos()[1]?.asunto).toBe('COREXA: 2 errores más en la última hora');
  });

  it('si no se puede leer el ajuste, conserva la dirección y no lanza', async () => {
    vi.mocked(leerAjustesAvisos).mockRejectedValue(new TypeError('sin base'));

    await expect(alertas.recargar()).resolves.toBeUndefined();
    await anotar();

    expect(correos()[0]?.destino).toBe(CORREO);
    expect(registro).toHaveBeenCalledExactlyOnceWith({ error: 'TypeError' }, expect.any(String));
  });

  it('al cerrar no queda el temporizador ni se abre otra hora', async () => {
    await anotar();
    await anotar();

    alertas.cerrar();
    expect(vi.getTimerCount()).toBe(0);
    await anotar();
    await avanzar(HORA);

    expect(correos()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('los textos de las alertas', () => {
  const distintas = (cuantas: number) =>
    Array.from({ length: cuantas }, (_, i) => ({
      metodo: 'GET',
      ruta: `/v1/ruta-${String(i + 1)}`,
      tipo: 'Error',
      veces: i + 1,
    }));

  it('la hora ordena por cantidad y muestra hasta 10 líneas y cuántas faltan', () => {
    const fallas = distintas(12);

    const correo = correoDeErrores({ fallas, solicitud: 'abc', primero: false });
    const lineas = correo.texto.split('\n');

    expect(correo.asunto).toBe('COREXA: 78 errores más en la última hora');
    expect(lineas).toHaveLength(13);
    expect(lineas[0]).toBe('GET /v1/ruta-12 · Error · 12 veces');
    expect(lineas[9]).toBe('GET /v1/ruta-3 · Error · 3 veces');
    expect(lineas.slice(10)).toEqual(['y 2 más', 'Solicitud abc', BUSCAR]);
    expect(correo.html).toContain('y 2 más');
    expect(correo.html).not.toContain('<img');
  });

  it('con 10 combinaciones justas no dice que falten', () => {
    const correo = correoDeErrores({ fallas: distintas(10), solicitud: 'abc', primero: false });
    const lineas = correo.texto.split('\n');

    expect(lineas).toHaveLength(12);
    expect(lineas.slice(10)).toEqual(['Solicitud abc', BUSCAR]);
  });

  it.each([
    ['2026-12-24T15:00:00Z', '24-12-2026 a las 12:00'],
    ['2027-01-12T03:05:00Z', '12-01-2027 a las 00:05'],
  ])('la tarea detenida dice desde cuándo, en hora de Chile (%s)', (instante, cuando) => {
    const correo = correoDeTareaDetenida(new Date(instante));

    expect(correo.asunto).toBe('La tarea diaria de COREXA no está corriendo');
    expect(correo.texto).toBe(
      `No termina desde el ${cuando}. Mientras tanto no salen recordatorios ni avisos.`,
    );
    expect(correo.html).toContain(cuando);
  });

  it('si nunca terminó, lo dice', () => {
    expect(correoDeTareaDetenida(null).texto).toBe(
      'No hay registro de que haya terminado alguna vez. Mientras tanto no salen recordatorios ni avisos.',
    );
  });
});
