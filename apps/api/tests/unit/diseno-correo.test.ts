import { parsearFechaISO, textoPlantilla, type FechaISO } from '@corexa/shared';
import { describe, expect, it } from 'vitest';
import {
  boton,
  carnet,
  credencial,
  fechaGrande,
  paginaCorreo,
} from '../../src/modules/mensajeria/diseno.js';
import {
  correoInvitacion,
  correoReinscripcion,
  correoSubidaDeMonto,
} from '../../src/modules/cobro-automatico/correos.js';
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

const baja = {
  gimnasio: 'Gimnasio Cosmos',
  pagina: 'https://panel.example.com/avisos-correo/codigo',
};

describe('correos del cobro automático', () => {
  const base = {
    destino: 'pagador@example.com',
    nombre: 'Camila',
    gimnasio: 'Gimnasio Cosmos',
    enlace: 'https://panel.example.com/pagar/abc',
    claveIdempotencia: 'clave',
  };

  it('la subida dice desde cuándo, el monto nuevo y el anterior, y lleva el enlace en texto y botón', () => {
    const correo = correoSubidaDeMonto({
      ...base,
      monto: 25_000,
      montoNuevo: 30_000,
      rigeDesde: parsearFechaISO('2026-12-29') as FechaISO,
    });

    expect(correo.texto).toBe(
      'Hola Camila, desde el 29-12-2026 tu cobro automático en Gimnasio Cosmos será de $30.000 ' +
        '(antes $25.000). Si no estás de acuerdo, puedes cancelarlo en: https://panel.example.com/pagar/abc',
    );
    expect(correo.html).toContain('href="https://panel.example.com/pagar/abc"');
    expect(correo.html).toContain('$30.000 (antes $25.000)');
    expect(correo.destino).toBe('pagador@example.com');
    expect(correo.claveIdempotencia).toBe('clave');
  });

  it('la reinscripción cambia el motivo según se detuvo por congelar o por la fecha del plan', () => {
    const porFecha = correoReinscripcion({ ...base, baja, porCongelar: false });
    const porCongelar = correoReinscripcion({ ...base, baja, porCongelar: true });

    expect(porFecha.texto).toContain('se detuvo porque cambió la fecha de tu plan');
    expect(porCongelar.texto).toContain('tu plan en Gimnasio Cosmos se reactivó');
    expect(porCongelar.texto).toContain('se había detenido al congelarlo');
    for (const correo of [porFecha, porCongelar]) {
      expect(correo.texto).toContain('actívalo de nuevo aquí: https://panel.example.com/pagar/abc');
      expect(correo.html).toContain('href="https://panel.example.com/pagar/abc"');
    }
  });

  it('la invitación dice monto, periodo y desde cuándo, con el enlace en texto y botón, sin datos personales', () => {
    const uno = correoInvitacion({
      ...base,
      baja,
      monto: 25_000,
      periodoMeses: 1,
      desde: parsearFechaISO('2027-01-05') as FechaISO,
    });
    const tres = correoInvitacion({
      ...base,
      baja,
      monto: 60_000,
      periodoMeses: 3,
      desde: parsearFechaISO('2027-01-05') as FechaISO,
    });

    expect(uno.texto).toBe(
      'Hola Camila, en Gimnasio Cosmos puedes pagar tu plan de forma automática: se cobrará ' +
        '$25.000 cada mes en tu tarjeta, desde el 05-01-2027. Para activarlo, entra aquí: ' +
        'https://panel.example.com/pagar/abc\n\nSi no lo pediste, ignora este correo.',
    );
    expect(tres.texto).toContain('se cobrará $60.000 cada 3 meses en tu tarjeta');
    expect(uno.html).toContain('href="https://panel.example.com/pagar/abc"');
    expect(uno.html).toContain('Si no lo pediste, ignora este correo.');
    expect(uno.asunto).toBe('Activa el pago automático de tu plan en Gimnasio Cosmos');
    expect(uno.destino).toBe('pagador@example.com');
    expect(uno.claveIdempotencia).toBe('clave');
  });

  it('escapan el nombre y el gimnasio en el HTML', () => {
    const correo = correoReinscripcion({
      ...base,
      baja,
      nombre: MALICIOSO,
      gimnasio: MALICIOSO,
      porCongelar: false,
    });
    const invitacion = correoInvitacion({
      ...base,
      baja,
      nombre: MALICIOSO,
      gimnasio: MALICIOSO,
      monto: 25_000,
      periodoMeses: 1,
      desde: parsearFechaISO('2027-01-05') as FechaISO,
    });

    for (const { html } of [correo, invitacion]) {
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;');
    }
  });
});

describe('pie para dejar de recibir correos', () => {
  const pagina = 'https://app.example.com/avisos-correo/codigo-de-prueba';
  const baja = { gimnasio: 'Gimnasio Ejemplo', pagina };
  const FRASE = 'Te llega este correo porque tienes un plan en';
  const base = {
    destino: 'camila@example.com',
    nombre: 'Camila',
    gimnasio: 'Gimnasio Ejemplo',
    enlace: 'https://app.example.com/pagar/codigo',
    claveIdempotencia: 'clave',
  };

  it('va antes del pie de DevQuad y escapa el nombre del gimnasio', () => {
    const html = paginaCorreo({ gimnasio: 'G', titular: 'T', bajada: 'B' }, [], {
      gimnasio: MALICIOSO,
      pagina,
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain(`${FRASE} &lt;script&gt;`);
    expect(html.indexOf(FRASE)).toBeLessThan(html.indexOf('un producto de'));
  });

  it('lo llevan la invitación al cobro automático y la de volver a inscribirse', () => {
    const invitacion = correoInvitacion({
      ...base,
      baja,
      monto: 25_000,
      periodoMeses: 1,
      desde: parsearFechaISO('2026-12-10') as FechaISO,
    });
    const reinscripcion = correoReinscripcion({ ...base, baja, porCongelar: false });
    for (const correo of [invitacion, reinscripcion]) {
      expect(correo.baja).toEqual(baja);
      expect(correo.html).toContain(`href="${pagina}"`);
    }
  });

  it('no lo lleva el aviso de que cambia el monto del cobro automático', () => {
    const correo = correoSubidaDeMonto({
      ...base,
      monto: 25_000,
      montoNuevo: 30_000,
      rigeDesde: parsearFechaISO('2026-12-10') as FechaISO,
    });
    expect(correo).not.toHaveProperty('baja');
    expect(correo.html).not.toContain(FRASE);
  });
});
