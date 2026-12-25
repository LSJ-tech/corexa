import { describe, expect, it } from 'vitest';
import { esquemaEnviarDatos, MENSAJE_DATOS_ENVIADOS } from './datos-socio.js';

const ENVIO = {
  rut: '12.345.678-5',
  nombre: 'ana maría',
  apellido: 'EJEMPLO DE PRUEBA',
  telefono: '9 1234 5678',
  email: ' Ana@Ejemplo.CL ',
  aceptaWhatsapp: true,
  aceptaCorreo: true,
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
    });
  });

  it('el correo es opcional', () => {
    const sinCorreo = { ...ENVIO, email: undefined, aceptaCorreo: false };
    expect(esquemaEnviarDatos.parse(sinCorreo).email).toBeNull();
    expect(esquemaEnviarDatos.parse({ ...sinCorreo, email: null }).email).toBeNull();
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

  it('aceptar avisos por correo exige un correo', () => {
    expect(errores({ email: null })).toEqual([
      { campo: 'email', mensaje: 'Para aceptar avisos por correo, ingresa un correo.' },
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

  it('la respuesta es una sola', () => {
    expect(MENSAJE_DATOS_ENVIADOS).toBe('Listo. El gimnasio revisará tus datos.');
  });
});
