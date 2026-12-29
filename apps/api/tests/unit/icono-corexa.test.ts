import { LADOS_ICONO } from '@corexa/shared';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { iconoDeCorexa } from '../../src/modules/carnet/icono.js';
import { limpiarPng } from '../../src/modules/configuracion/png.js';

const deCarpeta = (ruta: string) => readFileSync(new URL(ruta, import.meta.url));

describe('el ícono de COREXA que entrega la API', () => {
  it.each(LADOS_ICONO)('el de %i es la copia que está en los recursos', (lado) => {
    const copia = deCarpeta(`../../recursos/icono-corexa-${lado}.png`);

    expect(iconoDeCorexa(lado).equals(copia)).toBe(true);
  });

  it('el de 192 es idéntico al del panel', () => {
    const delPanel = deCarpeta('../../../admin/public/brand/icono-192.png');

    expect(iconoDeCorexa(192).equals(delPanel)).toBe(true);
  });

  it('el de 512 es un PNG de 512 propio, para el círculo de Android', () => {
    const delPanel = deCarpeta('../../../admin/public/brand/icono-512.png');

    expect(limpiarPng(iconoDeCorexa(512), 512)).not.toBeNull();
    expect(iconoDeCorexa(512).equals(delPanel)).toBe(false);
  });
});
