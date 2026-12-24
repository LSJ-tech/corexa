import { parsearFechaISO, type FechaISO } from '@corexa/shared';
import { describe, expect, it } from 'vitest';
import { correoDeAviso, correoDeResumen } from '../../src/modules/avisos-corexa/textos.js';

const APP = 'https://panel.example.com';
const fecha = (texto: string) => parsearFechaISO(texto) as FechaISO;
const VENCE = fecha('2027-01-25');

const aviso = (cambios: Partial<Parameters<typeof correoDeAviso>[0]> = {}) =>
  correoDeAviso(
    {
      tipo: 'por_vencer',
      fecha: VENCE,
      hoy: fecha('2027-01-20'),
      nombre: 'Ana',
      gimnasio: 'Gimnasio Ejemplo',
      plan: 'Básico',
      monto: 39_990,
      cubreHasta: fecha('2027-02-25'),
      ...cambios,
    },
    APP,
  );

const CIERRE =
  'Si ya pagaste, no tienes que hacer nada. COREXA nunca te pide contraseñas ni datos de tu ' +
  'tarjeta por correo.';

describe('correo de aviso al gimnasio', () => {
  it.each([
    [
      'por vencer',
      { tipo: 'por_vencer', hoy: fecha('2027-01-20') },
      'Tu mensualidad de COREXA vence el 25-01-2027',
      'la mensualidad de COREXA de Gimnasio Ejemplo vence el 25-01-2027.',
    ],
    [
      'vence hoy',
      { tipo: 'vencimiento', hoy: VENCE },
      'Tu mensualidad de COREXA vence hoy',
      'la mensualidad de COREXA de Gimnasio Ejemplo vence hoy.',
    ],
    [
      'ya venció',
      { tipo: 'vencimiento', hoy: fecha('2027-01-26') },
      'Tu mensualidad de COREXA venció el 25-01-2027',
      'la mensualidad de COREXA de Gimnasio Ejemplo venció el 25-01-2027.',
    ],
    [
      'prueba',
      { tipo: 'prueba', hoy: fecha('2027-01-22') },
      'Tu prueba de COREXA termina el 25-01-2027',
      'la prueba gratis de COREXA de Gimnasio Ejemplo termina el 25-01-2027. Para seguir usándolo, paga tu primera mensualidad.',
    ],
    [
      'prueba que termina hoy',
      { tipo: 'prueba', hoy: VENCE },
      'Tu prueba de COREXA termina hoy',
      'la prueba gratis de COREXA de Gimnasio Ejemplo termina hoy. Para seguir usándolo, paga tu primera mensualidad.',
    ],
  ] as const)('%s: asunto y primera frase', (_caso, cambios, asunto, frase) => {
    const correo = aviso(cambios);

    expect(correo.asunto).toBe(asunto);
    expect(correo.texto.split('\n')[0]).toBe(`Hola Ana, ${frase}`);
    expect(correo.html).toContain(`Hola Ana, ${frase}`);
  });

  it('el texto plano y el HTML dicen lo mismo: filas, botón con enlace y cierre', () => {
    const { texto, html } = aviso();

    expect(texto).toBe(
      [
        'Hola Ana, la mensualidad de COREXA de Gimnasio Ejemplo vence el 25-01-2027.',
        '',
        'Plan: Básico',
        'Monto: $39.990',
        'Cubre hasta: 25-02-2027',
        '',
        `Ir a Mi suscripción: ${APP}/suscripcion`,
        '',
        CIERRE,
      ].join('\n'),
    );
    for (const parte of ['Plan', 'Básico', 'Monto', '$39.990', 'Cubre hasta', '25-02-2027']) {
      expect(html).toContain(`>${parte}</td>`);
    }
    expect(html).toContain(`href="${APP}/suscripcion"`);
    expect(html).toContain('>Ir a Mi suscripción</a>');
    expect(html).toContain(CIERRE);
    expect(html).not.toContain('Pago confirmado');
  });

  it('pasada la fecha, el monto se rotula "Si pagas hoy"', () => {
    const vencido = aviso({ tipo: 'vencimiento', hoy: fecha('2027-01-26') });
    const hoy = aviso({ tipo: 'vencimiento', hoy: VENCE });

    expect(vencido.texto).toContain('Si pagas hoy: $39.990');
    expect(vencido.html).toContain('>Si pagas hoy</td>');
    expect(hoy.texto).toContain('Monto: $39.990');
    expect(hoy.html).not.toContain('Si pagas hoy');
  });

  it('escapa el nombre del gimnasio en el HTML', () => {
    const { html } = aviso({ gimnasio: '<b>Gimnasio & Cía</b>' });

    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;b&gt;Gimnasio &amp; Cía&lt;/b&gt;');
  });
});

describe('correo del resumen', () => {
  const lineas = (cuantas: number, prefijo = 'Línea') =>
    Array.from({ length: cuantas }, (_, i) => `${prefijo} ${String(i + 1)}.`);

  it('cuenta en singular o plural y muestra solo las secciones con algo', () => {
    const uno = correoDeResumen({ espera: ['Algo por responder.'], fallas: [] }, APP);
    const tres = correoDeResumen({ espera: ['A.'], fallas: ['B.', 'C.'] }, APP);

    expect(uno.asunto).toBe('COREXA: 1 cosa que revisar');
    expect(tres.asunto).toBe('COREXA: 3 cosas que revisar');
    for (const cuerpo of [uno.texto, uno.html]) {
      expect(cuerpo).toContain('Espera tu respuesta');
      expect(cuerpo).toContain('Algo por responder.');
      expect(cuerpo).not.toContain('Falló desde el último resumen');
    }
    for (const cuerpo of [tres.texto, tres.html]) {
      expect(cuerpo).toContain('Espera tu respuesta');
      expect(cuerpo).toContain('Falló desde el último resumen');
      expect(cuerpo).toContain('C.');
    }
    expect(correoDeResumen({ espera: [], fallas: ['B.'] }, APP).texto).not.toContain(
      'Espera tu respuesta',
    );
  });

  it('lleva el botón para entrar, también en el texto plano', () => {
    const { texto, html } = correoDeResumen({ espera: ['A.'], fallas: [] }, APP);

    expect(texto).toContain(`Entrar a COREXA: ${APP}/gimnasios`);
    expect(html).toContain(`href="${APP}/gimnasios"`);
    expect(html).toContain('>Entrar a COREXA</a>');
  });

  it('con 25 líneas deja 20 y "y 5 más", cada sección por su cuenta', () => {
    const correo = correoDeResumen(
      { espera: lineas(25, 'Espera'), fallas: lineas(22, 'Falla') },
      APP,
    );

    expect(correo.asunto).toBe('COREXA: 47 cosas que revisar');
    for (const cuerpo of [correo.texto, correo.html]) {
      expect(cuerpo).toContain('Espera 20.');
      expect(cuerpo).not.toContain('Espera 21.');
      expect(cuerpo).toContain('Falla 20.');
      expect(cuerpo).not.toContain('Falla 21.');
      expect(cuerpo).toContain('y 5 más');
      expect(cuerpo).toContain('y 2 más');
    }
    expect(correoDeResumen({ espera: lineas(20), fallas: [] }, APP).texto).not.toMatch(/y \d+ más/);
  });

  it('escapa las líneas en el HTML', () => {
    const { html } = correoDeResumen({ espera: ['<script>x</script>'], fallas: [] }, APP);

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
