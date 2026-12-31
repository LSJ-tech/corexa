import { describe, expect, it } from 'vitest';
import {
  MENSAJE_FALTA_AUTORIZACION,
  textoAutorizacionDatos,
  VERSION_AUTORIZACION_DATOS,
} from '../menores.js';
import {
  esquemaAutorizacionPresencial,
  esquemaEnviarAutorizacion,
  esquemaResponderFirma,
  esquemaVerFirma,
} from './autorizaciones.js';
import { MENSAJE_ACEPTA_CORREO } from './datos-socio.js';

const AUTORIZAR = {
  rut: '12.345.678-5',
  decision: 'autorizar',
  nombre: 'ana ejemplo',
  rutAdulto: '11.111.111-1',
  relacion: 'mama',
  mayorDeEdad: true,
  aceptaCorreo: true,
  aceptaWhatsapp: false,
};
const PRESENCIAL = {
  veces: 1,
  nombre: 'ana ejemplo',
  rut: '11.111.111-1',
  relacion: 'papa',
  correo: ' Ana@Example.COM ',
  aceptaCorreo: false,
  aceptaWhatsapp: false,
};

const fallas = (cambios: Record<string, unknown>) => {
  const resultado = esquemaResponderFirma.safeParse({ ...AUTORIZAR, ...cambios });
  return resultado.success
    ? []
    : resultado.error.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message }));
};

describe('la respuesta del adulto', () => {
  it('se normaliza', () => {
    expect(esquemaResponderFirma.parse(AUTORIZAR)).toMatchObject({
      rut: '12345678-5',
      rutAdulto: '11111111-1',
      nombre: 'Ana Ejemplo',
    });
  });

  it.each([undefined, false, 'true'])(
    'en el enlace la casilla del correo es obligatoria: %j',
    (aceptaCorreo) => {
      expect(fallas({ aceptaCorreo })).toEqual([
        { campo: 'aceptaCorreo', mensaje: MENSAJE_ACEPTA_CORREO },
      ]);
    },
  );

  it('el permiso de WhatsApp es opcional', () => {
    expect(fallas({ aceptaWhatsapp: false })).toEqual([]);
  });

  it.each([
    ['mayorDeEdad', false],
    ['nombre', ''],
    ['rutAdulto', '1'],
    ['relacion', 'tio'],
    ['rut', ''],
  ])('rechaza %s = %j', (campo, valor) => {
    expect(fallas({ [campo]: valor }).map((f) => f.campo)).toEqual([campo]);
  });

  it('para no autorizar basta el RUT', () => {
    expect(esquemaResponderFirma.parse({ rut: '12.345.678-5', decision: 'rechazar' })).toEqual({
      rut: '12345678-5',
      decision: 'rechazar',
    });
    expect(esquemaVerFirma.safeParse({ rut: 'x' }).success).toBe(false);
  });
});

describe('lo que manda recepción', () => {
  it('en recepción el correo es opcional de aceptar, pero obligatorio de anotar', () => {
    expect(esquemaAutorizacionPresencial.parse(PRESENCIAL)).toMatchObject({
      correo: 'ana@example.com',
      aceptaCorreo: false,
    });
    expect(esquemaAutorizacionPresencial.safeParse({ ...PRESENCIAL, correo: '' }).success).toBe(
      false,
    );
    expect(esquemaEnviarAutorizacion.safeParse({ veces: 1 }).success).toBe(false);
  });
});

describe('el texto de la autorización', () => {
  it('es el aprobado, palabra por palabra', () => {
    expect(VERSION_AUTORIZACION_DATOS).toBe('2026-12-31');
    expect(textoAutorizacionDatos({ menor: 'Juan Ejemplo', gimnasio: 'Gimnasio Ejemplo' })).toEqual(
      [
        'Autorizo a que Gimnasio Ejemplo guarde y use los datos de Juan Ejemplo que aparecen en esta página para administrar su membresía, como explica su aviso de privacidad.',
        'El gimnasio guardará mi nombre, mi RUT, mi correo y la fecha para dejar constancia de esta autorización. Puedo retirarla cuando quiera en recepción.',
      ],
    );
    expect(MENSAJE_FALTA_AUTORIZACION).toBe(
      'Falta que su mamá, papá o tutor autorice estos datos.',
    );
  });
});
