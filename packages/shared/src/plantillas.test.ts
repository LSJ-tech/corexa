import { describe, expect, it } from 'vitest';
import { asuntoPlantilla, textoPlantilla } from './plantillas.js';

const aviso = ['Camila', 'Gimnasio Cosmos', '05-12-2026'];

describe('textoPlantilla (textos exactos de CLAUDE.md §13)', () => {
  it.each([
    [
      'aviso_vencimiento',
      'Hola Camila, tu plan en Gimnasio Cosmos vence el 05-12-2026. Puedes renovarlo en recepción. ¡Te esperamos!',
    ],
    [
      'plan_vencido',
      'Hola Camila, tu plan en Gimnasio Cosmos venció el 05-12-2026. Renuévalo para seguir entrenando sin problemas.',
    ],
    [
      'recordatorio_moroso',
      'Hola Camila, en Gimnasio Cosmos tenemos pendiente la renovación de tu plan, vencido el 05-12-2026. Si ya pagaste, ignora este mensaje.',
    ],
  ] as const)('%s', (nombre, esperado) => {
    expect(textoPlantilla(nombre, aviso)).toBe(esperado);
  });

  it('pago_recibido, sin interpretar el "$" del monto', () => {
    expect(textoPlantilla('pago_recibido', ['Camila', '$25.000', '05-01-2027'])).toBe(
      'Hola Camila, recibimos tu pago de $25.000. Tu plan queda vigente hasta el 05-01-2027. ¡Gracias!',
    );
  });

  it('no vuelve a reemplazar marcadores que vengan dentro de una variable', () => {
    expect(textoPlantilla('plan_vencido', ['{{2}}', 'Cosmos', '05-12-2026'])).toContain(
      'Hola {{2}}, tu plan en Cosmos',
    );
  });

  it.each([[[]], [['Camila', 'Cosmos']], [['a', 'b', 'c', 'd']], [['Camila', '', '05-12-2026']]])(
    'rechaza las variables %j',
    (variables) => {
      expect(() => textoPlantilla('plan_vencido', variables)).toThrow(RangeError);
    },
  );
});

describe('asuntoPlantilla', () => {
  it('da el asunto de cada correo', () => {
    expect(asuntoPlantilla('aviso_vencimiento')).toBe('Tu plan está por vencer');
    expect(asuntoPlantilla('plan_vencido')).toBe('Tu plan venció');
    expect(asuntoPlantilla('recordatorio_moroso')).toBe(
      'Tienes pendiente la renovación de tu plan',
    );
    expect(asuntoPlantilla('pago_recibido')).toBe('Recibimos tu pago');
  });
});
