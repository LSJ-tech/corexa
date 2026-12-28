import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esBloqueoMutuo } from '../../src/lib/db/errores-bd.js';
import { reintentarBloqueo } from '../../src/lib/db/reintento.js';

/** Las formas en que Prisma 7 con `@prisma/adapter-pg` entrega un error del motor. */
const delAdaptador = (kind: string, originalCode: string) =>
  Object.assign(new Error('error del motor'), {
    name: 'DriverAdapterError',
    cause: { kind, originalCode },
  });

const conocido = (code: string, kind: string, originalCode: string) =>
  Object.assign(new Error('deadlock detected'), {
    name: 'PrismaClientKnownRequestError',
    code,
    meta: { driverAdapterError: delAdaptador(kind, originalCode) },
  });

/** Una operación de un modelo. */
const enUnModelo = () => conocido('P2034', 'TransactionWriteConflict', '40P01');

describe('esBloqueoMutuo', () => {
  it.each([
    ['en un modelo', enUnModelo()],
    ['en una consulta cruda', conocido('P2010', 'TransactionWriteConflict', '40P01')],
    ['al confirmar', delAdaptador('TransactionWriteConflict', '40P01')],
  ])('lo reconoce %s', (_caso, error) => {
    expect(esBloqueoMutuo(error)).toBe(true);
  });

  it.each([
    ['unicidad', conocido('P2002', 'UniqueConstraintViolation', '23505')],
    ['otra falla de una consulta cruda', conocido('P2010', 'postgres', 'P0001')],
    ['una consulta cruda sin detalle', Object.assign(new Error('falla'), { code: 'P2010' })],
    ['un mensaje que solo lo menciona', new Error('deadlock detected (40P01)')],
    ['algo que no es un error', 'P2034'],
    ['nada', null],
  ])('no confunde %s', (_caso, error) => {
    expect(esBloqueoMutuo(error)).toBe(false);
  });
});

describe('reintentarBloqueo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Corre la operación avanzando el reloj, para no esperar de verdad. */
  async function correr<T>(operacion: () => Promise<T>) {
    const resultado = reintentarBloqueo(operacion).then(
      (valor) => ({ valor }),
      (error: unknown) => ({ error }),
    );
    await vi.runAllTimersAsync();
    return resultado;
  }

  it('sin bloqueo corre una sola vez', async () => {
    const operacion = vi.fn(() => Promise.resolve('listo'));

    await expect(correr(operacion)).resolves.toEqual({ valor: 'listo' });
    expect(operacion).toHaveBeenCalledTimes(1);
  });

  it('espera un momento antes de repetir', async () => {
    const operacion = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(enUnModelo())
      .mockResolvedValue('listo');

    const resultado = reintentarBloqueo(operacion);
    await vi.advanceTimersByTimeAsync(0);
    expect(operacion).toHaveBeenCalledTimes(1);

    await vi.runAllTimersAsync();
    await expect(resultado).resolves.toBe('listo');
    expect(operacion).toHaveBeenCalledTimes(2);
  });

  it('a la tercera se rinde y lanza el último error tal cual', async () => {
    const errores = [enUnModelo(), enUnModelo(), enUnModelo()];
    const operacion = vi.fn<() => Promise<never>>();
    for (const error of errores) operacion.mockRejectedValueOnce(error);

    const resultado = await correr(operacion);

    expect(operacion).toHaveBeenCalledTimes(3);
    expect('error' in resultado && resultado.error).toBe(errores[2]);
  });

  it('otro error no se repite', async () => {
    const error = conocido('P2002', 'UniqueConstraintViolation', '23505');
    const operacion = vi.fn(() => Promise.reject(error));

    const resultado = await correr(operacion);

    expect(operacion).toHaveBeenCalledTimes(1);
    expect('error' in resultado && resultado.error).toBe(error);
  });
});
