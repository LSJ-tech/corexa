import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { esPedidoDeBaja } from '../../src/modules/whatsapp/baja.js';
import { mismaClave, verificarFirmaMeta } from '../../src/modules/whatsapp/firma.js';
import { leerAvisos } from '../../src/modules/whatsapp/lectura.js';

const SECRETO = 'secreto-de-prueba-de-meta';
const cuerpo = Buffer.from('{"entry":[]}');
const firma = (contenido: Buffer, secreto = SECRETO) =>
  `sha256=${createHmac('sha256', secreto).update(contenido).digest('hex')}`;

describe('firma de Meta', () => {
  it('acepta solo la firma de esos bytes con ese secreto', () => {
    expect(verificarFirmaMeta(firma(cuerpo), cuerpo, SECRETO)).toBe(true);
    expect(verificarFirmaMeta(firma(cuerpo, 'otro'), cuerpo, SECRETO)).toBe(false);
    expect(verificarFirmaMeta(firma(cuerpo), Buffer.from('{"entry":[1]}'), SECRETO)).toBe(false);
  });

  it.each([undefined, '', 'sha256=', 'sha256=abc', 'sha1=aaaa', `sha256=${'z'.repeat(64)}`])(
    'rechaza %j sin lanzar',
    (cabecera) => {
      expect(verificarFirmaMeta(cabecera, cuerpo, SECRETO)).toBe(false);
    },
  );

  it('compara la clave de verificación aunque los largos difieran', () => {
    expect(mismaClave('clave', 'clave')).toBe(true);
    expect(mismaClave('clave', 'clave-mas-larga')).toBe(false);
    expect(mismaClave(undefined, 'clave')).toBe(false);
  });
});

describe('BAJA', () => {
  it.each(['BAJA', 'baja.', ' Bájá ', '¡Baja!', 'B A J A', 'Baja 👍'])('%j es baja', (texto) => {
    expect(esPedidoDeBaja(texto)).toBe(true);
  });

  it.each(['quiero darme de baja', 'bajas', 'baja 1', 'abajo', '', 'no', 5, undefined])(
    '%j no lo es',
    (texto) => {
      expect(esPedidoDeBaja(texto)).toBe(false);
    },
  );
});

const lote = (field: string, value: object, id = '1000') => ({
  object: 'whatsapp_business_account',
  entry: [{ id, changes: [{ field, value }] }],
});

describe('lectura de los avisos', () => {
  it('no conserva nada de un mensaje que no sea BAJA', () => {
    const value = {
      metadata: { phone_number_id: '200' },
      messages: [{ from: '56912345678', type: 'text', text: { body: 'Hola, ¿a qué hora abren?' } }],
    };
    expect(leerAvisos(lote('messages', value))).toEqual([]);
  });

  it.each([
    null,
    [],
    'texto',
    {},
    { entry: 'no' },
    { entry: [null] },
    lote('messages', { statuses: [{ status: 'delivered', id: 'wamid.1' }] }),
    lote('history', { metadata: { phone_number_id: '200' }, history: [] }),
    lote('smb_message_echoes', { message_echoes: [{ text: { body: 'baja' } }] }),
  ])('%j no produce avisos', (entrada) => {
    expect(leerAvisos(entrada)).toEqual([]);
  });

  it('un valor con caracteres que la base no admite se descarta', () => {
    const value = {
      metadata: { phone_number_id: '200' },
      statuses: [{ status: 'delivered', id: 'wamid.\u0000' }],
    };
    expect(leerAvisos(lote('messages', value))).toEqual([]);
  });
});
