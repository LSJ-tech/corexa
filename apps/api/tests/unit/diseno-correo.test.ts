import { textoPlantilla } from '@corexa/shared';
import { describe, expect, it } from 'vitest';
import {
  boton,
  carnet,
  credencial,
  fechaGrande,
  paginaCorreo,
} from '../../src/modules/mensajeria/diseno.js';
import { htmlDePlantilla } from '../../src/modules/mensajeria/plantillas-correo.js';

const MALICIOSO = '<script>alert(1)</script>"&';

describe('piezas del correo', () => {
  it('escapan todo lo que viene de los datos', () => {
    const html = paginaCorreo({ gimnasio: MALICIOSO, titular: MALICIOSO, bajada: MALICIOSO }, [
      credencial(MALICIOSO, [{ rotulo: MALICIOSO, valor: MALICIOSO }]),
      carnet({ gimnasio: MALICIOSO, nombre: MALICIOSO, datos: [[MALICIOSO, MALICIOSO]] }),
      boton(MALICIOSO, 'https://panel.example.com/a?b=1&c="2"'),
    ]);

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('href="https://panel.example.com/a?b=1&amp;c=&quot;2&quot;"');
  });

  it('al administrador le muestran COREXA con el isotipo; al socio, su gimnasio', () => {
    const base = { titular: 'T', bajada: 'B' };
    const admin = paginaCorreo(
      { ...base, gimnasio: null, logoUrl: 'https://panel.example.com/brand/icono-192.png' },
      [],
    );
    const socio = paginaCorreo({ ...base, gimnasio: 'Gimnasio Cosmos' }, []);

    expect(admin).toContain('src="https://panel.example.com/brand/icono-192.png"');
    expect(socio).toContain('Gimnasio Cosmos');
    expect(socio).not.toContain('icono-192.png');
    for (const html of [admin, socio]) {
      expect(html).toContain('un producto de');
      expect(html).toContain('https://devquad.cl');
    }
  });

  it('la fecha en grande separa día y mes, y se omite si no la entiende', () => {
    const html = fechaGrande({ fecha: '02-12-2026', rotulo: 'Vence', tono: 'amarillo' });

    expect(html).toContain('>2<');
    expect(html).toContain('>diciembre<');
    expect(fechaGrande({ fecha: 'pronto', rotulo: 'Vence', tono: 'amarillo' })).toBe('');
  });
});

describe('correos de los avisos', () => {
  const variables = ['Camila', 'Gimnasio Cosmos', '02-12-2026'];

  it.each([
    ['aviso_vencimiento', 'Tu plan está por vencer'],
    ['plan_vencido', 'Tu plan venció'],
    ['recordatorio_moroso', 'Tu renovación está pendiente'],
  ] as const)('%s: titular, fecha grande y el mismo texto de la plantilla', (nombre, titular) => {
    const html = htmlDePlantilla(nombre, variables);

    expect(html).toContain(titular);
    expect(html).toContain('>diciembre<');
    expect(html).toContain('Gimnasio Cosmos');
    expect(html).toContain(textoPlantilla(nombre, variables));
    expect(html).not.toMatch(/moros/i);
  });

  it('el pago recibido es un comprobante con monto, gimnasio y vigencia', () => {
    const html = htmlDePlantilla(
      'pago_recibido',
      ['Camila', '$25.000', '29-12-2026'],
      'Gimnasio Cosmos',
    );

    expect(html).toContain('Pago confirmado');
    expect(html).toContain('$25.000');
    expect(html).toContain('29-12-2026');
    expect(html).toContain('Gimnasio Cosmos');
    expect(htmlDePlantilla('pago_recibido', ['Camila', '$25.000', '29-12-2026'])).toContain(
      '$25.000',
    );
  });
});
