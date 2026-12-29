import { describe, expect, it } from 'vitest';
import {
  esquemaAprobarEnvio,
  esquemaDescartarEnvio,
  esquemaEnviarDatos,
  MENSAJE_ACEPTA_CORREO,
  MENSAJE_DATOS_ENVIADOS,
  MENSAJE_MENOR_DE_14,
} from './datos-socio.js';

const ENVIO = {
  rut: '12.345.678-5',
  nombre: 'ana maría',
  apellido: 'EJEMPLO DE PRUEBA',
  telefono: '9 1234 5678',
  email: ' Ana@Ejemplo.CL ',
  aceptaWhatsapp: true,
  aceptaCorreo: true,
  confirmaEdad: true,
};

function errores(cambios: Record<string, unknown>) {
  const resultado = esquemaEnviarDatos.safeParse({ ...ENVIO, ...cambios });
  return resultado.success
    ? []
    : resultado.error.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message }));
}

describe('lo que envía el socio', () => {
  it('se normaliza como en el alta de socios', () => {
    expect(esquemaEnviarDatos.parse(ENVIO)).toEqual({
      rut: '12345678-5',
      nombre: 'Ana María',
      apellido: 'Ejemplo de Prueba',
      telefono: '+56912345678',
      email: 'ana@ejemplo.cl',
      aceptaWhatsapp: true,
      aceptaCorreo: true,
      confirmaEdad: true,
    });
  });

  it.each([undefined, null, '', '   '])('el correo es obligatorio: %j', (email) => {
    expect(errores({ email })).toEqual([{ campo: 'email', mensaje: 'Ingresa tu correo.' }]);
  });

  it.each([undefined, null, false, 'true', 1])(
    'sin aceptar los avisos por correo no se envía: %j',
    (aceptaCorreo) => {
      expect(errores({ aceptaCorreo })).toEqual([
        { campo: 'aceptaCorreo', mensaje: MENSAJE_ACEPTA_CORREO },
      ]);
    },
  );

  it('el permiso de WhatsApp es opcional', () => {
    expect(errores({ aceptaWhatsapp: false })).toEqual([]);
  });

  it('el mensaje de la casilla del correo dice qué hacer', () => {
    expect(MENSAJE_ACEPTA_CORREO).toBe(
      'Marca esta casilla para enviar tus datos. Si no quieres recibir correos, actualízalos en recepción.',
    );
  });

  it('descarta lo que no corresponde, sin rechazarlo', () => {
    const datos = esquemaEnviarDatos.parse({ ...ENVIO, gimnasioId: 'otro', socioId: 'otro' });
    expect(datos).not.toHaveProperty('gimnasioId');
    expect(datos).not.toHaveProperty('socioId');
  });

  it('pide un celular, no un teléfono fijo', () => {
    expect(errores({ telefono: '+56 2 2123 4567' })).toEqual([
      { campo: 'telefono', mensaje: 'Ingresa un celular, por ejemplo +56 9 1234 5678.' },
    ]);
  });

  it.each([
    ['rut', '12.345.678-9'],
    ['nombre', '   '],
    ['nombre', 'a'.repeat(81)],
    ['apellido', ''],
    ['apellido', 'a'.repeat(81)],
    ['email', 'sin-arroba'],
    ['aceptaWhatsapp', undefined],
    ['aceptaCorreo', 'si'],
  ])('rechaza %s = %j', (campo, valor) => {
    expect(errores({ [campo]: valor }).map((e) => e.campo)).toContain(campo);
  });

  it.each([
    ['nombre', 'Ana\u0000', 'El nombre tiene caracteres no válidos.'],
    ['nombre', 'Ana\nMaría', 'El nombre tiene caracteres no válidos.'],
    ['apellido', 'Ejemplo\tPrueba', 'El apellido tiene caracteres no válidos.'],
    // Con mayúscula inicial, "ß" pasa a ser "SS": 81 caracteres para una columna de 80.
    ['nombre', `ß${'a'.repeat(79)}`, 'El nombre es demasiado largo.'],
    ['apellido', `ß${'a'.repeat(79)}`, 'El apellido es demasiado largo.'],
  ])('rechaza en la ruta pública %s = %j', (campo, valor, mensaje) => {
    expect(errores({ [campo]: valor })).toEqual([{ campo, mensaje }]);
  });

  it('los espacios y saltos de los extremos se recortan', () => {
    const datos = esquemaEnviarDatos.parse({ ...ENVIO, nombre: '\t ana \n', apellido: ' paz\r\n' });
    expect(datos).toMatchObject({ nombre: 'Ana', apellido: 'Paz' });
  });

  it.each([undefined, null, false, 'true', 1])(
    'sin declarar los 14 años o que es su representante no se envía: %j',
    (confirmaEdad) => {
      expect(errores({ confirmaEdad })).toEqual([
        { campo: 'confirmaEdad', mensaje: MENSAJE_MENOR_DE_14 },
      ]);
    },
  );

  it('la respuesta es una sola', () => {
    expect(MENSAJE_DATOS_ENVIADOS).toBe('Listo. El gimnasio revisará tus datos.');
  });
});

describe('lo que manda recepción', () => {
  const APROBAR = { veces: 1, socioId: '0190b7a0-0000-7000-8000-000000000001' };

  it('sin nada que cambiar, la lista va vacía', () => {
    expect(esquemaAprobarEnvio.parse(APROBAR).cambiar).toEqual([]);
  });

  it.each([
    ['un campo desconocido', { cambiar: ['activo'] }],
    ['campos repetidos', { cambiar: ['rut', 'rut'] }],
    ['algo que no corresponde', { gimnasioId: 'otro' }],
    ['un plan sin vencimiento', { membresia: { planId: APROBAR.socioId } }],
    ['sin las veces', { veces: undefined }],
  ])('rechaza %s', (_caso, cambio) => {
    expect(esquemaAprobarEnvio.safeParse({ ...APROBAR, ...cambio }).success).toBe(false);
  });

  it('para descartar, las veces llegan en la dirección y son obligatorias', () => {
    expect(esquemaDescartarEnvio.parse({ veces: '2' })).toEqual({ veces: 2 });
    for (const consulta of [{}, { veces: '' }, { veces: '0' }, { veces: 'x' }]) {
      expect(esquemaDescartarEnvio.safeParse(consulta).success).toBe(false);
    }
  });
});
