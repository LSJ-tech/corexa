import { describe, expect, it } from 'vitest';
import {
  CATEGORIA_WHATSAPP,
  IDIOMA_WHATSAPP,
  MENSAJES_WHATSAPP,
  mensajePara,
  mensajeWhatsapp,
} from './plantillas-whatsapp.js';

const CUERPOS = {
  aviso_vencimiento:
    'Hola {{1}}, tu plan en {{2}} vence el {{3}}. Si ya lo renovaste, ignora este mensaje. Este número no recibe consultas.',
  plan_vencido:
    'Hola {{1}}, tu plan en {{2}} venció el {{3}}. Si ya pagaste, ignora este mensaje. Este número no recibe consultas.',
  recordatorio_moroso:
    'Hola {{1}}, tienes pendiente la renovación de tu plan en {{2}}, vencido el {{3}}. Si ya pagaste, ignora este mensaje. Este número no recibe consultas.',
  pago_recibido:
    'Hola {{1}}, recibimos tu pago de {{2}}. Tu plan queda vigente hasta el {{3}}. ¡Gracias! Este número no recibe consultas.',
} as const;

describe('MENSAJES_WHATSAPP', () => {
  it('son 7, con sus nombres exactos, en español y de utilidad', () => {
    expect(MENSAJES_WHATSAPP.map((m) => [m.nombre, m.tipo, m.conPago]).sort()).toEqual(
      [
        ['corexa_por_vencer_v1', 'aviso_vencimiento', false],
        ['corexa_por_vencer_pago_v1', 'aviso_vencimiento', true],
        ['corexa_vencido_v1', 'plan_vencido', false],
        ['corexa_vencido_pago_v1', 'plan_vencido', true],
        ['corexa_moroso_v1', 'recordatorio_moroso', false],
        ['corexa_moroso_pago_v1', 'recordatorio_moroso', true],
        ['corexa_pago_recibido_v1', 'pago_recibido', false],
      ].sort(),
    );
    expect(IDIOMA_WHATSAPP).toBe('es');
    expect(CATEGORIA_WHATSAPP).toBe('UTILITY');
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
      expect(cuerpo.match(/\{\{\d\}\}/g)).toEqual(['{{1}}', '{{2}}', '{{3}}']);
      expect(ejemplo).toHaveLength(3);
      expect(ejemplo).not.toContain('');
    }
  });

  it('mensajeWhatsapp busca por nombre', () => {
    expect(mensajeWhatsapp('corexa_moroso_pago_v1')?.conPago).toBe(true);
    expect(mensajeWhatsapp('otro')).toBeUndefined();
  });
});

describe('mensajePara', () => {
  const ambos = new Set(['corexa_vencido_v1', 'corexa_vencido_pago_v1']);

  it('con pago usa la versión con botón si está aprobada', () => {
    expect(mensajePara('plan_vencido', { conPago: true, aprobados: ambos })).toBe(
      'corexa_vencido_pago_v1',
    );
  });

  it('si no, o sin pago, usa la simple', () => {
    const simple = new Set(['corexa_vencido_v1']);
    expect(mensajePara('plan_vencido', { conPago: true, aprobados: simple })).toBe(
      'corexa_vencido_v1',
    );
    expect(mensajePara('plan_vencido', { conPago: false, aprobados: ambos })).toBe(
      'corexa_vencido_v1',
    );
    expect(
      mensajePara('pago_recibido', {
        conPago: true,
        aprobados: new Set(['corexa_pago_recibido_v1']),
      }),
    ).toBe('corexa_pago_recibido_v1');
  });

  it('sin ninguna aprobada que sirva, null', () => {
    expect(mensajePara('plan_vencido', { conPago: true, aprobados: new Set() })).toBeNull();
    expect(
      mensajePara('plan_vencido', {
        conPago: false,
        aprobados: new Set(['corexa_vencido_pago_v1']),
      }),
    ).toBeNull();
  });
});
