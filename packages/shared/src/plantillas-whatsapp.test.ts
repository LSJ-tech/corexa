import { describe, expect, it } from 'vitest';
import {
  CATEGORIA_WHATSAPP,
  IDIOMA_WHATSAPP,
  MENSAJES_NECESARIOS,
  MENSAJES_WHATSAPP,
  mensajePara,
  mensajeWhatsapp,
} from './plantillas-whatsapp.js';

const CUERPOS = {
  refuerzo_vence_hoy:
    'Hola {{1}}, tu plan en {{2}} vence hoy. Si ya lo renovaste, ignora este mensaje. Este número no recibe consultas.',
  refuerzo_pendiente:
    'Hola {{1}}, la renovación de tu plan en {{2}} sigue pendiente. Si ya pagaste, ignora este mensaje. Este número no recibe consultas.',
} as const;

describe('MENSAJES_WHATSAPP', () => {
  it('son 4, con sus nombres exactos, en español y de utilidad', () => {
    expect(MENSAJES_WHATSAPP.map((m) => [m.nombre, m.tipo, m.conPago]).sort()).toEqual(
      [
        ['corexa_vence_hoy_v1', 'refuerzo_vence_hoy', false],
        ['corexa_vence_hoy_pago_v1', 'refuerzo_vence_hoy', true],
        ['corexa_pendiente_v1', 'refuerzo_pendiente', false],
        ['corexa_pendiente_pago_v1', 'refuerzo_pendiente', true],
      ].sort(),
    );
    expect(IDIOMA_WHATSAPP).toBe('es');
    expect(CATEGORIA_WHATSAPP).toBe('UTILITY');
  });

  it('para encender se necesitan solo los dos sin botón', () => {
    expect([...MENSAJES_NECESARIOS].sort()).toEqual(['corexa_pendiente_v1', 'corexa_vence_hoy_v1']);
  });

  it('cada uno lleva el texto del diseño, el pie y el botón solo si es con pago', () => {
    for (const mensaje of MENSAJES_WHATSAPP) {
      expect(mensaje.cuerpo).toBe(CUERPOS[mensaje.tipo]);
      expect(mensaje.pie).toBe('Responde BAJA para no recibir más avisos.');
      expect(mensaje.pie.length).toBeLessThanOrEqual(60);
      if (mensaje.conPago) {
        expect(mensaje.boton).toMatchObject({ texto: 'Pagar', ruta: '/pagar/{{1}}' });
        expect(mensaje.boton?.ejemplo).toBeTruthy();
      } else {
        expect(mensaje.boton).toBeNull();
      }
    }
  });

  it('ningún cuerpo empieza ni termina con una variable, y trae un ejemplo por variable', () => {
    for (const { cuerpo, ejemplo } of MENSAJES_WHATSAPP) {
      expect(cuerpo).not.toMatch(/^\s*\{\{/);
      expect(cuerpo).not.toMatch(/\}\}\s*$/);
      expect(cuerpo.match(/\{\{\d\}\}/g)).toEqual(['{{1}}', '{{2}}']);
      expect(ejemplo).toHaveLength(2);
      expect(ejemplo).not.toContain('');
    }
  });

  it('mensajeWhatsapp busca por nombre', () => {
    expect(mensajeWhatsapp('corexa_pendiente_pago_v1')?.conPago).toBe(true);
    expect(mensajeWhatsapp('corexa_moroso_v1')).toBeUndefined();
  });
});

describe('mensajePara', () => {
  const ambos = new Set(['corexa_vence_hoy_v1', 'corexa_vence_hoy_pago_v1']);

  it('con pago usa la versión con botón si está aprobada', () => {
    expect(mensajePara('refuerzo_vence_hoy', { conPago: true, aprobados: ambos })).toBe(
      'corexa_vence_hoy_pago_v1',
    );
  });

  it('si no, o sin pago, usa la simple', () => {
    const simple = new Set(['corexa_vence_hoy_v1']);
    expect(mensajePara('refuerzo_vence_hoy', { conPago: true, aprobados: simple })).toBe(
      'corexa_vence_hoy_v1',
    );
    expect(mensajePara('refuerzo_vence_hoy', { conPago: false, aprobados: ambos })).toBe(
      'corexa_vence_hoy_v1',
    );
  });

  it('sin ninguna aprobada que sirva, null', () => {
    expect(mensajePara('refuerzo_pendiente', { conPago: true, aprobados: ambos })).toBeNull();
    expect(
      mensajePara('refuerzo_vence_hoy', {
        conPago: false,
        aprobados: new Set(['corexa_vence_hoy_pago_v1']),
      }),
    ).toBeNull();
  });
});
