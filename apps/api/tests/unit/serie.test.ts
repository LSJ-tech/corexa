import { describe, expect, it } from 'vitest';
import { cadaUnoEnSerie, enSerie } from '../../src/lib/serie.js';

const espera = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

describe('enSerie', () => {
  it('no empieza un paso hasta que termina el anterior', async () => {
    const eventos: string[] = [];
    await enSerie([20, 1], async (ms, indice) => {
      eventos.push(`inicio ${indice}`);
      await espera(ms);
      eventos.push(`fin ${indice}`);
      return true;
    });
    expect(eventos).toEqual(['inicio 0', 'fin 0', 'inicio 1', 'fin 1']);
  });

  it('se detiene cuando un paso devuelve false', async () => {
    const vistos: number[] = [];
    await enSerie([1, 2, 3], (valor) => {
      vistos.push(valor);
      return Promise.resolve(valor < 2);
    });
    expect(vistos).toEqual([1, 2]);
  });

  it('un error corta el recorrido y se propaga', async () => {
    const vistos: number[] = [];
    await expect(
      enSerie([1, 2], (valor) => {
        vistos.push(valor);
        return Promise.reject(new Error('falla'));
      }),
    ).rejects.toThrow('falla');
    expect(vistos).toEqual([1]);
  });
});

describe('cadaUnoEnSerie', () => {
  it('recorre todos de a uno y en orden', async () => {
    const pasos: string[] = [];
    await cadaUnoEnSerie([1, 2], async (n) => {
      pasos.push(`empieza ${n}`);
      await Promise.resolve();
      pasos.push(`termina ${n}`);
    });
    expect(pasos).toEqual(['empieza 1', 'termina 1', 'empieza 2', 'termina 2']);
  });
});
