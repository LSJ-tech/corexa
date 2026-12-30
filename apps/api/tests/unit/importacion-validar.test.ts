import { describe, expect, it } from 'vitest';
import {
  COLUMNAS_IMPORTACION,
  esLaMismaPersona,
  MAX_BYTES_IMPORTACION,
  MAX_FILAS_IMPORTACION,
  validarImportacion,
} from '../../src/modules/importaciones/validar.js';
import { ENCABEZADOS, type Celda } from '../apoyo/excel.js';

const contexto = {
  planesActivos: [{ id: 'plan-mensual', nombre: 'Plan Mensual', duracionDias: 30 }],
  rutsExistentes: new Set(['11111111-1']),
  sociosExistentes: [
    { nombre: 'José', apellido: 'Núñez', telefono: '+56911112222', rutPendiente: false },
    { nombre: 'Rosa', apellido: 'Díaz', telefono: '+56933334444', rutPendiente: true },
  ],
};

const base: Record<string, Celda> = {
  RUT: '12.345.678-5',
  Nombre: 'Ana',
  Apellido: 'Pérez',
  Teléfono: '9 1234 5678',
  Correo: 'Ana@Example.com',
  Plan: '  plan   MENSUAL ',
  'Fecha de vencimiento': '31-12-2026',
  'Acepta WhatsApp': 'Sí',
  'Acepta correo': 'no',
};

/** Una fila válida en el orden de la plantilla, con los cambios indicados. */
const fila = (cambios: Record<string, Celda> = {}) =>
  ENCABEZADOS.map((columna) => {
    const valor = columna in cambios ? cambios[columna] : base[columna];
    return valor ?? null;
  });

const validar = (...filas: Celda[][]) => validarImportacion([ENCABEZADOS, ...filas], contexto);

const primera = (cambios: Record<string, Celda> = {}) => {
  const [revisada] = validar(fila(cambios)).filas;
  if (revisada === undefined) throw new Error('No hay filas revisadas.');
  return revisada;
};

const columnas = (cambios: Record<string, Celda>) =>
  primera(cambios).errores.map((error) => error.columna);

/** Una fila que solo trae el nombre. */
const VACIA: Record<string, Celda> = {
  RUT: null,
  Apellido: null,
  Teléfono: '   ',
  Correo: null,
  Plan: null,
  'Fecha de vencimiento': null,
  'Acepta WhatsApp': null,
};

describe('límites y columnas', () => {
  it('usa los límites aprobados y las columnas de la plantilla en orden', () => {
    expect(MAX_BYTES_IMPORTACION).toBe(2 * 1024 * 1024);
    expect(MAX_FILAS_IMPORTACION).toBe(2000);
    expect([...COLUMNAS_IMPORTACION]).toEqual(ENCABEZADOS);
  });
});

describe('una fila válida', () => {
  it('queda normalizada como en el alta manual', () => {
    expect(primera()).toEqual({
      fila: 2,
      estado: 'valida',
      errores: [],
      datos: {
        rut: '12345678-5',
        nombre: 'Ana',
        apellido: 'Pérez',
        telefono: '+56912345678',
        email: 'ana@example.com',
        planId: 'plan-mensual',
        plan: 'Plan Mensual',
        vencimiento: '2026-12-31',
        activo: true,
        sexo: null,
        fechaIngreso: null,
        aceptaWhatsapp: true,
        aceptaCorreo: false,
      },
    });
  });

  it('acepta un teléfono numérico, un correo vacío y consentimientos vacíos (cuentan como No)', () => {
    const revisada = primera({
      Teléfono: 912345678,
      Correo: '',
      'Acepta WhatsApp': null,
      'Acepta correo': '  ',
    });
    expect(revisada.datos).toMatchObject({
      telefono: '+56912345678',
      email: null,
      aceptaWhatsapp: false,
      aceptaCorreo: false,
    });
  });

  it.each([
    ['Sí', true],
    ['si', true],
    ['SI', true],
    [true, true],
    ['No', false],
    ['no', false],
    [false, false],
  ])('lee el consentimiento %s', (valor, esperado) => {
    expect(primera({ 'Acepta correo': valor }).datos?.aceptaCorreo).toBe(esperado);
  });

  it.each([
    ['una celda de fecha', new Date(Date.UTC(2026, 0, 5))],
    ['una celda de fecha con hora', new Date(Date.UTC(2026, 0, 5, 23, 59))],
    ['texto con guiones', '05-01-2026'],
    ['texto con barras', '5/1/2026'],
  ])('lee la fecha desde %s, aunque esté en el pasado', (_caso, valor) => {
    expect(primera({ 'Fecha de vencimiento': valor }).datos?.vencimiento).toBe('2026-01-05');
  });
});

describe('un RUT de 9 cifras', () => {
  it('es válido', () => {
    expect(primera({ RUT: '100.123.456-7' })).toMatchObject({
      estado: 'valida',
      errores: [],
      datos: { rut: '100123456-7' },
    });
  });
});

describe('socios activos e inactivos', () => {
  it.each([
    ['Sí', true],
    ['', true],
    ['No', false],
    [false, false],
  ])('lee Activo %j', (valor, esperado) => {
    expect(primera({ Activo: valor }).datos?.activo).toBe(esperado);
  });

  it('una fila con solo el nombre es válida', () => {
    expect(primera(VACIA)).toMatchObject({
      estado: 'valida',
      errores: [],
      datos: {
        nombre: 'Ana',
        apellido: '',
        telefono: null,
        planId: null,
        plan: null,
        vencimiento: null,
        activo: true,
      },
    });
  });

  it('un inactivo también puede venir sin plan ni fecha', () => {
    expect(primera({ ...VACIA, Activo: 'No' }).datos).toMatchObject({
      activo: false,
      planId: null,
    });
    expect(columnas({ Activo: 'quizás' })).toEqual(['Activo']);
  });

  it.each([
    ['Plan', { Plan: null }],
    ['Fecha de vencimiento', { 'Fecha de vencimiento': null }],
  ])('sin %s pero con el otro es error en esa columna', (columna, cambios) => {
    expect(columnas(cambios)).toEqual([columna]);
    expect(columnas({ ...cambios, Activo: 'No' })).toEqual([columna]);
  });

  it.each(['no tiene', '-'])('un teléfono escrito como %j es error, no vacío', (telefono) => {
    expect(columnas({ Teléfono: telefono, 'Acepta WhatsApp': 'No' })).toEqual(['Teléfono']);
  });

  it('aceptar WhatsApp sin teléfono es error', () => {
    expect(primera({ Teléfono: null }).errores).toEqual([
      {
        columna: 'Acepta WhatsApp',
        mensaje: 'Para aceptar avisos por WhatsApp, ingresa un celular.',
      },
    ]);
  });

  it.each([
    ['F', 'femenino'],
    ['masculino', 'masculino'],
    ['Prefiere no decir', 'no_indica'],
    ['', null],
  ])('lee Sexo %j', (valor, esperado) => {
    expect(primera({ Sexo: valor }).datos?.sexo).toBe(esperado);
  });

  it('lee la fecha de ingreso; vacía queda sin dato y no puede ser futura', () => {
    expect(primera({ 'Fecha de ingreso': '15-03-2024' }).datos?.fechaIngreso).toBe('2024-03-15');
    expect(primera({ 'Fecha de ingreso': null }).datos?.fechaIngreso).toBeNull();
    const futura = primera({ 'Fecha de ingreso': '01-01-2090' });
    expect(futura.errores.map((error) => error.columna)).toEqual(['Fecha de ingreso']);
  });

  it('un sexo que no reconoce es un error', () => {
    expect(primera({ Sexo: 'zz' }).errores.map((error) => error.columna)).toEqual(['Sexo']);
  });

  it('una planilla sin las columnas opcionales sigue sirviendo', () => {
    const queda = ENCABEZADOS.map(
      (columna) => !['Activo', 'Sexo', 'Fecha de ingreso'].includes(columna),
    );
    const sin = ENCABEZADOS.filter((_, i) => queda[i]);
    const datos = fila().filter((_, i) => queda[i]);
    const resultado = validarImportacion([sin, datos], contexto);
    expect(resultado.errorArchivo).toBeNull();
    expect(resultado.filas[0]?.datos?.activo).toBe(true);
  });
});

describe('errores por columna', () => {
  it.each<[string, Record<string, Celda>, string]>([
    ['RUT inválido', { RUT: '12.345.678-9' }, 'RUT'],
    ['nombre vacío', { Nombre: '' }, 'Nombre'],
    ['nombre de una letra', { Nombre: 'A' }, 'Nombre'],
    ['nombre demasiado largo', { Nombre: 'a'.repeat(81) }, 'Nombre'],
    ['apellido con caracteres de control', { Apellido: 'Pé\u0000rez' }, 'Apellido'],
    ['teléfono inválido', { Teléfono: '123', 'Acepta WhatsApp': 'No' }, 'Teléfono'],
    ['correo inválido', { Correo: 'ana@' }, 'Correo'],
    ['plan inexistente o inactivo', { Plan: 'Plan Anual' }, 'Plan'],
    ['fecha imposible', { 'Fecha de vencimiento': '31-02-2026' }, 'Fecha de vencimiento'],
    ['fecha como número', { 'Fecha de vencimiento': 46000 }, 'Fecha de vencimiento'],
    ['consentimiento inválido', { 'Acepta correo': 'tal vez' }, 'Acepta correo'],
    ['WhatsApp con teléfono fijo', { Teléfono: '22 123 4567' }, 'Acepta WhatsApp'],
    ['correo aceptado sin correo', { Correo: null, 'Acepta correo': 'Sí' }, 'Acepta correo'],
  ])('%s', (_caso, cambios, columna) => {
    const revisada = primera(cambios);
    expect(revisada.estado).toBe('error');
    expect(revisada.datos).toBeNull();
    expect(revisada.errores.map((error) => error.columna)).toEqual([columna]);
    expect(revisada.errores[0]?.mensaje).toMatch(/\S/);
  });

  it('informa todos los errores de una fila', () => {
    const revisada = primera({ RUT: 'x', Plan: 'otro' });
    expect(revisada.errores.map((error) => error.columna)).toEqual(['RUT', 'Plan']);
  });

  it('no adivina entre dos planes activos que solo difieren en mayúsculas', () => {
    const resultado = validarImportacion([ENCABEZADOS, fila()], {
      ...contexto,
      planesActivos: [
        ...contexto.planesActivos,
        { id: 'otro', nombre: 'PLAN MENSUAL', duracionDias: 60 },
      ],
    });
    expect(resultado.filas[0]?.errores[0]?.columna).toBe('Plan');
  });
});

describe('RUT repetidos y socios existentes', () => {
  it('un RUT repetido marca error en todas sus filas, aunque cambie el formato', () => {
    const { filas } = validar(
      fila(),
      fila({ RUT: '11.111.111-1' }),
      fila({ RUT: '12345678-5', Nombre: 'Otra' }),
    );
    expect(filas.map((f) => f.estado)).toEqual(['error', 'existente', 'error']);
    expect(filas[0]?.errores).toEqual([
      { columna: 'RUT', mensaje: 'RUT repetido en las filas 2 y 4.' },
    ]);
    expect(filas[2]?.errores).toEqual(filas[0]?.errores);
    expect(filas[0]?.datos).toBeNull();
  });

  it('enumera las filas cuando un RUT aparece tres veces', () => {
    const { filas } = validar(fila(), fila(), fila());
    expect(filas[1]?.errores[0]?.mensaje).toBe('RUT repetido en las filas 2, 3 y 4.');
  });

  it('un socio que ya existe se omite, incluso si su fila tiene otros errores', () => {
    expect(primera({ RUT: '11.111.111-1' })).toMatchObject({ estado: 'existente', errores: [] });
    expect(primera({ RUT: '11111111-1', Plan: 'otro' })).toMatchObject({
      estado: 'existente',
      errores: [],
      datos: null,
    });
  });
});

describe('estructura del archivo', () => {
  it('acepta los encabezados en otro orden, sin importar mayúsculas ni tildes', () => {
    const encabezados = [...ENCABEZADOS]
      .reverse()
      .map((columna) => (columna === 'Teléfono' ? '  TELEFONO ' : columna.toUpperCase()));
    const resultado = validarImportacion([encabezados, [...fila()].reverse()], contexto);
    expect(resultado.errorArchivo).toBeNull();
    expect(resultado.filas[0]?.datos).toMatchObject({ rut: '12345678-5', nombre: 'Ana' });
  });

  it('rechaza el archivo si falta una columna', () => {
    const resultado = validarImportacion([ENCABEZADOS.slice(1), fila().slice(1)], contexto);
    expect(resultado).toEqual({ errorArchivo: 'Falta la columna "RUT".', filas: [] });
  });

  it.each(['Dirección', 'RUT'])('rechaza el archivo si además trae la columna %s', (extra) => {
    const resultado = validarImportacion(
      [
        [...ENCABEZADOS, extra],
        [...fila(), 'x'],
      ],
      contexto,
    );
    expect(resultado.errorArchivo).toContain(extra);
    expect(resultado.filas).toEqual([]);
  });

  it('rechaza datos en una columna sin encabezado', () => {
    const resultado = validarImportacion(
      [
        [...ENCABEZADOS, null],
        [...fila(), 'x'],
      ],
      contexto,
    );
    expect(resultado.errorArchivo).toMatch(/sin encabezado/);
  });

  it('ignora las filas vacías y conserva el número de fila de la planilla', () => {
    const vacia = ENCABEZADOS.map(() => null);
    const { filas } = validar(vacia, fila(), vacia);
    expect(filas.map((f) => f.fila)).toEqual([3]);
  });

  it('rechaza un archivo vacío o con solo encabezados', () => {
    expect(validarImportacion([], contexto).errorArchivo).toMatch(/vacío/);
    expect(validarImportacion([ENCABEZADOS], contexto).errorArchivo).toMatch(/vacío/);
  });

  it('admite 2.000 filas y rechaza 2.001', () => {
    const filas = Array.from({ length: 2000 }, () => fila());
    expect(validar(...filas).errorArchivo).toBeNull();
    expect(validar(...filas, fila()).errorArchivo).toMatch(/2\.000/);
  });
});

const JOSE = { Nombre: 'JOSE', Apellido: '  nunez ', Teléfono: '9 1111 2222' };
const ROSA = { Nombre: 'Rosa', Apellido: 'Diaz', Teléfono: '+56 9 3333 4444' };
const PENDIENTE =
  'Ya existe este socio con RUT pendiente. Completa su RUT en el panel (Socios, Sin RUT).';

describe('filas sin RUT', () => {
  it('una celda de RUT vacía deja la fila válida con rut null', () => {
    const revisada = primera({ RUT: '  ' });
    expect(revisada).toMatchObject({ estado: 'valida', errores: [] });
    expect(revisada.datos).toEqual({ ...primera().datos, rut: null });
  });

  it('un RUT mal escrito sigue siendo error, no se toma como vacío', () => {
    const revisada = primera({ RUT: 'sin rut' });
    expect(revisada.estado).toBe('error');
    expect(revisada.errores.map((e) => e.columna)).toEqual(['RUT']);
  });

  it('sigue informando los errores de las otras columnas', () => {
    const revisada = primera({ RUT: null, Plan: 'otro' });
    expect(revisada.estado).toBe('error');
    expect(revisada.errores.map((e) => e.columna)).toEqual(['Plan']);
  });

  it.each([
    ['con RUT', JOSE],
    ['con RUT pendiente', ROSA],
  ])('se omite si ya existe un socio %s con ese nombre, apellido y teléfono', (_caso, quien) => {
    expect(primera({ RUT: null, ...quien })).toMatchObject({ estado: 'existente', errores: [] });
    expect(primera({ RUT: null, ...quien, Plan: 'otro' })).toMatchObject({
      estado: 'existente',
      errores: [],
    });
  });

  it('con otro teléfono es otra persona', () => {
    expect(primera({ RUT: null, ...JOSE, Teléfono: '9 5555 6666' }).estado).toBe('valida');
  });
});

describe('filas con RUT que coinciden con un socio', () => {
  it('si el socio tiene el RUT pendiente, la fila queda en error', () => {
    const revisada = primera(ROSA);
    expect(revisada).toMatchObject({ estado: 'error', datos: null });
    expect(revisada.errores).toEqual([{ columna: 'RUT', mensaje: PENDIENTE }]);
  });

  it('si el socio ya tiene otro RUT, se acepta como hasta ahora', () => {
    expect(primera(JOSE).estado).toBe('valida');
  });
});

describe('la misma persona dos veces en el archivo', () => {
  const repetido = (filas: string) => [
    {
      columna: 'Nombre',
      mensaje: `Socio repetido en las filas ${filas}. Si es la misma persona, deja una sola fila; si son dos, escribe el teléfono de cada una.`,
    },
  ];

  it.each([
    ['las dos sin RUT', null, null],
    ['una con RUT y otra sin', '12.345.678-5', null],
  ])('%s: ambas quedan en error', (_caso, uno, otro) => {
    const { filas } = validar(fila({ RUT: uno }), fila({ RUT: otro, Nombre: 'ANA' }));
    expect(filas.map((f) => f.estado)).toEqual(['error', 'error']);
    expect(filas[0]?.errores).toEqual(repetido('2 y 3'));
    expect(filas[1]?.errores).toEqual(repetido('2 y 3'));
    expect(filas[0]?.datos).toBeNull();
  });

  it('una sin teléfono y otra con teléfono, mismo nombre y apellido: ambas en error', () => {
    const { filas } = validar(
      fila({ RUT: null }),
      fila({ RUT: null, Teléfono: null, 'Acepta WhatsApp': null }),
    );
    expect(filas.map((f) => f.estado)).toEqual(['error', 'error']);
    expect(filas[1]?.errores).toEqual(repetido('2 y 3'));
  });

  it('dos con RUT distinto: ambas válidas', () => {
    const { filas } = validar(fila(), fila({ RUT: '11.111.112-K' }));
    expect(filas.map((f) => f.estado)).toEqual(['valida', 'valida']);
  });
});

describe('esLaMismaPersona', () => {
  const persona = (apellido: string, telefono: string | null, nombre = 'Ana') => ({
    nombre,
    apellido,
    telefono,
  });
  const completa = persona('Pérez', '+56911111111');

  it.each([
    ['con otras mayúsculas y tildes', persona('perez', '+56911111111', 'ANA'), true],
    ['otro teléfono', persona('Pérez', '+56922222222'), false],
    ['sin teléfono, mismo apellido', persona('Pérez', null), true],
    ['sin teléfono ni apellido', persona('', null), false],
    ['mismo teléfono, sin apellido', persona('', '+56911111111'), true],
    ['otro nombre', persona('Pérez', '+56911111111', 'Berta'), false],
  ])('%s', (_caso, otra, esperado) => {
    expect(esLaMismaPersona(completa, otra)).toBe(esperado);
    expect(esLaMismaPersona(otra, completa)).toBe(esperado);
  });

  it('sin apellido ni teléfono solo coincide con quien tampoco tiene apellido', () => {
    expect(esLaMismaPersona(persona('', null), persona('', null))).toBe(true);
    expect(esLaMismaPersona(persona('', null), persona('', '+56911111111'))).toBe(true);
    expect(esLaMismaPersona(persona('', null), persona('Pérez', null))).toBe(false);
  });
});

describe('mayúscula inicial', () => {
  it('guarda el nombre y el apellido con mayúscula inicial', () => {
    expect(primera({ Nombre: 'ANA MARÍA', Apellido: 'de la fuente' }).datos).toMatchObject({
      nombre: 'Ana María',
      apellido: 'De la Fuente',
    });
  });
});
