import { LADOS_ICONO } from '@corexa/shared';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { iconoDeCorexa } from '../../src/modules/carnet/icono.js';

const deCarpeta = (ruta: string) => readFileSync(new URL(ruta, import.meta.url));

describe('el ícono de COREXA que entrega la API', () => {
  it.each(LADOS_ICONO)('el de %i es idéntico al del panel', (lado) => {
    const delPanel = deCarpeta(`../../../admin/public/brand/icono-${lado}.png`);

    expect(deCarpeta(`../../recursos/icono-corexa-${lado}.png`).equals(delPanel)).toBe(true);
    expect(iconoDeCorexa(lado).equals(delPanel)).toBe(true);
  });
});
