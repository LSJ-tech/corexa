import { describe, expect, it } from 'vitest';
import { compararDatos, permisosNuevos } from './datos-socio.js';

const ENVIO = {
  nombre: 'Ana',
  apellido: 'Ejemplo',
  rut: '12345678-5',
  telefono: '+56911112222',
  email: 'ana@ejemplo.cl',
  aceptaWhatsapp: true,
  aceptaCorreo: true,
};

const FICHA = {
  nombre: 'Ana',
  apellido: 'Ejemplo',
  rut: '12345678-5',
  telefono: '+56911112222',
  email: 'ana@ejemplo.cl',
};

const estados = (ficha: Parameters<typeof compararDatos>[1], envio = ENVIO) =>
  Object.fromEntries(compararDatos(envio, ficha).map((c) => [c.campo, c.estado]));

describe('compararDatos', () => {
  it('con todo igual, no hay nada que cambiar', () => {
    expect(estados(FICHA)).toEqual({
      nombre: 'igual',
      apellido: 'igual',
      rut: 'igual',
      telefono: 'igual',
      email: 'igual',
    });
  });

  it('lo que la ficha no tiene se completa', () => {
    const vacia = { nombre: 'Ana', apellido: '', rut: null, telefono: null, email: null };
    expect(estados(vacia)).toEqual({
      nombre: 'igual',
      apellido: 'completa',
      rut: 'completa',
      telefono: 'completa',
      email: 'completa',
    });
  });

  it('un RUT pendiente se completa aunque venga el provisorio', () => {
    expect(estados({ ...FICHA, rut: '99000001-0', rutPendiente: true }).rut).toBe('completa');
  });

  it('mayúsculas, tildes y espacios de un nombre no son una diferencia', () => {
    const ficha = { ...FICHA, nombre: 'ÁNA', apellido: '  ejemplo ' };
    expect(estados(ficha)).toMatchObject({ nombre: 'igual', apellido: 'igual' });
  });

  it('lo que es otra cosa es distinto', () => {
    const otra = {
      nombre: 'Berta',
      apellido: 'Prueba',
      rut: '11111111-1',
      telefono: '+56933334444',
      email: 'otra@ejemplo.cl',
    };
    expect(new Set(Object.values(estados(otra)))).toEqual(new Set(['distinto']));
  });

  it('solo devuelve lo que el socio envió', () => {
    const campos = compararDatos({ ...ENVIO, email: null }, FICHA).map((c) => c.campo);
    expect(campos).toEqual(['nombre', 'apellido', 'rut', 'telefono']);
  });
});

describe('permisosNuevos', () => {
  it('valen para el número y el correo con que se dieron', () => {
    expect(permisosNuevos(ENVIO, FICHA)).toEqual({ whatsapp: true, correo: true });
    expect(permisosNuevos(ENVIO, { telefono: '+56933334444', email: null })).toEqual({
      whatsapp: false,
      correo: false,
    });
  });

  it('sin marcar la casilla no hay permiso', () => {
    const sinMarcar = { ...ENVIO, aceptaWhatsapp: false, aceptaCorreo: false };
    expect(permisosNuevos(sinMarcar, FICHA)).toEqual({ whatsapp: false, correo: false });
  });

  it('sin correo enviado no hay permiso de correo', () => {
    expect(permisosNuevos({ ...ENVIO, email: null }, { ...FICHA, email: null }).correo).toBe(false);
  });
});
