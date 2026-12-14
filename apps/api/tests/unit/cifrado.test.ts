import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cifrar, descifrar } from '../../src/lib/cifrado.js';
import { CLAVE_CIFRADO_PRUEBA } from '../apoyo/config.js';

const OTRA_CLAVE = randomBytes(32).toString('base64');
const TEXTO = 'APP_USR-token-de-prueba-ñandú';

describe('cifrado de credenciales', () => {
  it('descifrar(cifrar(x)) === x', () => {
    expect(descifrar(cifrar(TEXTO, CLAVE_CIFRADO_PRUEBA), CLAVE_CIFRADO_PRUEBA)).toBe(TEXTO);
    expect(descifrar(cifrar('', CLAVE_CIFRADO_PRUEBA), CLAVE_CIFRADO_PRUEBA)).toBe('');
  });

  it('usa el formato v1.<iv>.<tag>.<datos> en base64url y no deja el texto a la vista', () => {
    const cifrado = cifrar(TEXTO, CLAVE_CIFRADO_PRUEBA);
    const partes = cifrado.split('.');
    expect(partes).toHaveLength(4);
    expect(partes[0]).toBe('v1');
    expect(Buffer.from(partes[1] ?? '', 'base64url')).toHaveLength(12);
    expect(Buffer.from(partes[2] ?? '', 'base64url')).toHaveLength(16);
    for (const parte of partes.slice(1)) expect(parte).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(cifrado).not.toContain(TEXTO);
  });

  it('dos cifrados del mismo texto son distintos', () => {
    expect(cifrar(TEXTO, CLAVE_CIFRADO_PRUEBA)).not.toBe(cifrar(TEXTO, CLAVE_CIFRADO_PRUEBA));
  });

  it('con un byte alterado, descifrar lanza', () => {
    const [version, iv, tag, datos] = cifrar(TEXTO, CLAVE_CIFRADO_PRUEBA).split('.') as [
      string,
      string,
      string,
      string,
    ];
    const alterar = (parte: string): string => {
      const bytes = Buffer.from(parte, 'base64url');
      bytes[0] = (bytes[0] ?? 0) ^ 0xff;
      return bytes.toString('base64url');
    };
    for (const alterado of [
      [version, alterar(iv), tag, datos],
      [version, iv, alterar(tag), datos],
      [version, iv, tag, alterar(datos)],
    ]) {
      expect(() => descifrar(alterado.join('.'), CLAVE_CIFRADO_PRUEBA)).toThrow();
    }
  });

  it('con otra clave, descifrar lanza', () => {
    const cifrado = cifrar(TEXTO, CLAVE_CIFRADO_PRUEBA);
    expect(() => descifrar(cifrado, OTRA_CLAVE)).toThrow();
  });

  it('rechaza un formato o una versión desconocida', () => {
    expect(() => descifrar('texto-cualquiera', CLAVE_CIFRADO_PRUEBA)).toThrow();
    const cifrado = cifrar(TEXTO, CLAVE_CIFRADO_PRUEBA);
    expect(() => descifrar(cifrado.replace(/^v1/, 'v2'), CLAVE_CIFRADO_PRUEBA)).toThrow();
  });

  it('rechaza una clave que no mide 32 bytes', () => {
    const corta = randomBytes(16).toString('base64');
    expect(() => cifrar(TEXTO, corta)).toThrow();
    expect(() => descifrar(cifrar(TEXTO, CLAVE_CIFRADO_PRUEBA), corta)).toThrow();
  });

  it('los errores no incluyen el texto ni la clave', () => {
    const capturar = (accion: () => unknown): string => {
      try {
        accion();
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      return '';
    };
    const cifrado = cifrar(TEXTO, CLAVE_CIFRADO_PRUEBA);
    const mensajes = [
      capturar(() => descifrar(cifrado, OTRA_CLAVE)),
      capturar(() => descifrar('texto-cualquiera', CLAVE_CIFRADO_PRUEBA)),
      capturar(() => cifrar(TEXTO, 'clave-corta')),
    ];
    for (const mensaje of mensajes) {
      expect(mensaje).not.toBe('');
      expect(mensaje).not.toContain(TEXTO);
      expect(mensaje).not.toContain(CLAVE_CIFRADO_PRUEBA);
      expect(mensaje).not.toContain(OTRA_CLAVE);
      expect(mensaje).not.toContain('clave-corta');
    }
  });
});
