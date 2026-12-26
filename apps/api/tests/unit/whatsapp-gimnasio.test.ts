import { PROBLEMAS_WHATSAPP } from '@corexa/shared';
import { describe, expect, it } from 'vitest';
import { cargarConfig } from '../../src/config/env.js';
import { crearEnvioWhatsapp } from '../../src/modules/whatsapp/canal-gimnasio.js';
import { problemaDeCuenta } from '../../src/modules/whatsapp/problema.js';
import { CLAVE_CIFRADO_PRUEBA, CONFIG_MINIMA } from '../apoyo/config.js';

describe('problemaDeCuenta', () => {
  it.each([
    [131042, 'pago'],
    [190, 'clave'],
    [131031, 'restringida'],
    [368, 'restringida'],
    [131048, 'restringida'],
    [null, 'restringida'],
  ])('el código %s es %s', (codigo, problema) => {
    expect(problemaDeCuenta(codigo)).toBe(problema);
    expect(PROBLEMAS_WHATSAPP).toContain(problema);
  });
});

describe('crearEnvioWhatsapp', () => {
  const conClave = { ...CONFIG_MINIMA, WHATSAPP_CLAVE_CIFRADO: CLAVE_CIFRADO_PRUEBA };

  it('sin la clave de cifrado no envía, ni en modo simulado', () => {
    expect(crearEnvioWhatsapp(cargarConfig(CONFIG_MINIMA))).toBeNull();
    expect(crearEnvioWhatsapp(cargarConfig(conClave))).toMatchObject({
      clave: CLAVE_CIFRADO_PRUEBA,
      appUrl: 'https://panel.example.com',
    });
  });

  it('apagado no envía', () => {
    expect(crearEnvioWhatsapp(cargarConfig({ ...conClave, WHATSAPP_MODO: 'apagado' }))).toBeNull();
  });
});
