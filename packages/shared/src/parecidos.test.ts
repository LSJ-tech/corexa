import { describe, expect, it } from 'vitest';
import {
  coincidenciasEntre,
  mensajeParecidos,
  textoCoincidencias,
  type DatosDePersona,
} from './parecidos.js';

const persona = (cambios: Partial<DatosDePersona> = {}): DatosDePersona => ({
  nombre: 'Juan',
  apellido: 'Ejemplo',
  telefono: '+56911111111',
  email: 'juan@example.com',
  ...cambios,
});

/** Otra persona: no coincide en nada con la de arriba. */
const otra = persona({
  nombre: 'Ana',
  apellido: 'Prueba',
  telefono: '+56922222222',
  email: 'ana@example.com',
});

describe('coincidenciasEntre', () => {
  it('no encuentra nada entre dos personas distintas', () => {
    expect(coincidenciasEntre(persona(), otra)).toEqual([]);
  });

  it('las entrega en el orden nombre, teléfono y correo', () => {
    expect(coincidenciasEntre(persona(), persona())).toEqual(['nombre', 'telefono', 'correo']);
  });

  it('el nombre no distingue tildes, mayúsculas ni espacios', () => {
    const escrito = persona({ nombre: '  JOSÉ   andrés ', apellido: 'MUÑOZ', telefono: null });
    const guardado = persona({
      nombre: 'Jose Andres',
      apellido: 'Munoz',
      telefono: null,
      email: null,
    });
    expect(coincidenciasEntre(escrito, guardado)).toEqual(['nombre']);
  });

  it('exige el mismo nombre y también el mismo apellido', () => {
    expect(coincidenciasEntre(persona(), { ...otra, nombre: 'Juan' })).toEqual([]);
    expect(coincidenciasEntre(persona(), { ...otra, apellido: 'Ejemplo' })).toEqual([]);
  });

  it('un apellido vacío no coincide con uno escrito', () => {
    expect(coincidenciasEntre(persona(), { ...otra, nombre: 'Juan', apellido: '' })).toEqual([]);
  });

  it('dos teléfonos o dos correos que faltan no coinciden', () => {
    const sinContacto = { telefono: null, email: null };
    expect(coincidenciasEntre(persona(sinContacto), { ...otra, ...sinContacto })).toEqual([]);
  });

  it('el teléfono y el correo coinciden cada uno por su cuenta', () => {
    expect(coincidenciasEntre(persona(), { ...otra, telefono: '+56911111111' })).toEqual([
      'telefono',
    ]);
    expect(coincidenciasEntre(persona(), { ...otra, email: 'juan@example.com' })).toEqual([
      'correo',
    ]);
  });
});

describe('textoCoincidencias', () => {
  it.each([
    [['telefono'], 'mismo teléfono'],
    [['nombre', 'correo'], 'mismo nombre y correo'],
    [['nombre', 'telefono', 'correo'], 'mismo nombre, teléfono y correo'],
  ] as const)('%j', (coincide, texto) => {
    expect(textoCoincidencias([...coincide])).toBe(texto);
  });
});

describe('mensajeParecidos', () => {
  const juan = { nombre: 'Juan', apellido: 'Ejemplo', coincide: ['telefono' as const] };

  it('con un socio parecido', () => {
    expect(mensajeParecidos([juan])).toBe(
      'Ya hay un socio parecido: Juan Ejemplo (mismo teléfono). Si es otra persona, confírmalo.',
    );
  });

  it('con varios', () => {
    const ana = { nombre: 'Ana', apellido: 'Ejemplo', coincide: ['correo' as const] };
    expect(mensajeParecidos([juan, ana])).toBe(
      'Ya hay socios parecidos: Juan Ejemplo (mismo teléfono), Ana Ejemplo (mismo correo). Si es otra persona, confírmalo.',
    );
  });

  it('un socio sin apellido se nombra sin espacios de más', () => {
    expect(mensajeParecidos([{ ...juan, apellido: '' }])).toContain('Juan (mismo teléfono)');
  });
});
