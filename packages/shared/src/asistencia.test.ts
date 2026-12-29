import { describe, expect, it } from 'vitest';
import {
  alertaDeIngreso,
  codigoDeQr,
  contenidoQr,
  esCodigoCartel,
  decidirIngreso,
  DIAS_CONTACTADOS,
  DIAS_OCULTO_TRAS_CONTACTO,
  DIAS_RESCATE,
  grupoDeRescate,
  mensajeCartel,
  PERMISO_RESCATE_DESDE,
  permisoValeParaRescate,
  MENSAJES_INGRESO,
  ORIGENES_ASISTENCIA,
} from './asistencia.js';
import { esquemaMarcarCartel } from './esquemas/asistencia.js';

const CODIGO = 'AbCdEfGhIjKlMnOpQr_-12';

describe('contenido del QR', () => {
  it('lleva el prefijo y se vuelve a leer igual', () => {
    expect(contenidoQr(CODIGO)).toBe(`CXA1:${CODIGO}`);
    expect(codigoDeQr(`CXA1:${CODIGO}`)).toBe(CODIGO);
  });

  it.each([
    '',
    CODIGO,
    `CXA2:${CODIGO}`,
    `CXA1:${CODIGO.slice(1)}`,
    `CXA1:${CODIGO}x`,
    `CXA1:${CODIGO.slice(1)}=`,
    'https://example.com/otro-qr',
  ])('rechaza %j', (texto) => {
    expect(codigoDeQr(texto)).toBeNull();
  });
});

describe('alerta de un ingreso', () => {
  it.each([
    ['al_dia', null],
    ['por_vencer', null],
    ['vencido', 'con_deuda'],
    ['moroso', 'con_deuda'],
    ['congelado', 'congelado'],
    [null, 'sin_plan'],
  ] as const)('socio activo %s → %s', (estadoCobranza, alerta) => {
    expect(alertaDeIngreso({ estadoCobranza, activo: true })).toBe(alerta);
  });

  it('inactivo prevalece sobre cualquier estado', () => {
    expect(alertaDeIngreso({ estadoCobranza: 'al_dia', activo: false })).toBe('inactivo');
  });
});

describe('cartel de ingreso', () => {
  it.each([CODIGO, 'abcdefghijklmnopqrstuv'])('acepta el código %s', (codigo) => {
    expect(esCodigoCartel(codigo)).toBe(true);
  });

  it.each(['', CODIGO.slice(1), `${CODIGO}x`, `${CODIGO.slice(1)}/`])('rechaza %j', (codigo) => {
    expect(esCodigoCartel(codigo)).toBe(false);
  });

  it('la respuesta es única y no dice si el RUT es de un socio', () => {
    expect(mensajeCartel('Gimnasio Cosmos')).toBe(
      'Listo. Si estás inscrito en Gimnasio Cosmos, tu ingreso quedó registrado.',
    );
  });

  it('acepta el RUT con puntos y lo normaliza', () => {
    expect(esquemaMarcarCartel.parse({ rut: '12.345.678-5' }).rut).toBe('12345678-5');
    expect(esquemaMarcarCartel.safeParse({ rut: '12.345.678-9' }).success).toBe(false);
  });

  it('el cartel es un origen de asistencia', () => {
    expect(ORIGENES_ASISTENCIA).toContain('cartel');
  });
});

describe('decidirIngreso', () => {
  const con = (
    estadoCobranza: Parameters<typeof decidirIngreso>[0]['estadoCobranza'],
    activo = true,
  ) => ({
    estadoCobranza,
    activo,
  });

  it('con el bloqueo apagado siempre se registra, con su alerta', () => {
    expect(decidirIngreso({ ...con('moroso'), bloquear: false })).toEqual({
      habilitado: true,
      alerta: 'con_deuda',
    });
    expect(decidirIngreso({ ...con('al_dia'), bloquear: false })).toEqual({
      habilitado: true,
      alerta: null,
    });
  });

  it('con el bloqueo encendido no entra quien tiene deuda', () => {
    for (const estado of ['vencido', 'moroso'] as const) {
      expect(decidirIngreso({ ...con(estado), bloquear: true })).toEqual({
        habilitado: false,
        alerta: 'con_deuda',
        motivo: 'con_deuda',
      });
    }
  });

  it('con el bloqueo encendido tampoco entra quien no tiene plan o está inactivo', () => {
    expect(decidirIngreso({ ...con(null), bloquear: true })).toMatchObject({
      habilitado: false,
      motivo: 'sin_vigencia',
    });
    expect(decidirIngreso({ ...con('al_dia', false), bloquear: true })).toMatchObject({
      habilitado: false,
      motivo: 'sin_vigencia',
    });
  });

  it('el que está al día, por vencer o congelado sigue entrando', () => {
    for (const estado of ['al_dia', 'por_vencer', 'congelado'] as const) {
      expect(decidirIngreso({ ...con(estado), bloquear: true }).habilitado, estado).toBe(true);
    }
  });
});

describe('mensajes del ingreso', () => {
  it('el mensaje firme pide regularizar para habilitar el ingreso', () => {
    expect(MENSAJES_INGRESO.noHabilitado).toContain('regularizar tu situación');
    expect(MENSAJES_INGRESO.noHabilitado).toContain('habilitar tu ingreso');
  });

  it('los textos de la pantalla pública no llevan "moroso", montos ni nombres', () => {
    for (const texto of [
      MENSAJES_INGRESO.registrado,
      MENSAJES_INGRESO.noHabilitado,
      MENSAJES_INGRESO.tabletNoHabilitado,
    ]) {
      expect(texto.toLowerCase()).not.toContain('moroso');
      expect(texto).not.toContain('$');
    }
  });

  it('la tablet no dice el motivo: la pantalla la ve cualquiera que esté en la entrada', () => {
    expect(MENSAJES_INGRESO.tabletNoHabilitado).toBe(
      'Ingreso no habilitado. Acércate a recepción.',
    );
  });
});

describe('lista de rescate', () => {
  it('agrupa por días sin venir', () => {
    expect([7, 14, 15, 29, 30, 200].map(grupoDeRescate)).toEqual([
      '7_14',
      '7_14',
      '15_29',
      '15_29',
      '30_mas',
      '30_mas',
    ]);
  });

  it('usa los plazos acordados', () => {
    expect([DIAS_RESCATE, DIAS_OCULTO_TRAS_CONTACTO, DIAS_CONTACTADOS]).toEqual([7, 14, 30]);
  });
});

describe('permiso de WhatsApp para rescate', () => {
  it('vale desde que el texto dice "si dejo de venir": 2026-12-28 a las 11:44 de Chile', () => {
    expect(new Date(PERMISO_RESCATE_DESDE).getTime()).toBe(Date.UTC(2026, 11, 28, 14, 44));
  });

  it.each([
    ['un milisegundo antes', '2026-12-28T14:43:59.999Z', false],
    ['en el instante exacto', '2026-12-28T14:44:00Z', true],
    ['en el instante exacto, con hora de Chile', '2026-12-28T11:44:00-03:00', true],
    ['después', '2026-12-28T14:44:01Z', true],
  ])('%s', (_caso, instante, vale) => {
    expect(permisoValeParaRescate(instante)).toBe(vale);
    expect(permisoValeParaRescate(new Date(instante))).toBe(vale);
  });

  it('sin fecha no vale', () => {
    expect(permisoValeParaRescate(null)).toBe(false);
  });
});
