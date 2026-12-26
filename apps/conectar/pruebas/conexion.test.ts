import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  crearConexion,
  esOrigenDeFacebook,
  leerMensaje,
  leerState,
  URL_VUELTA,
  type Aviso,
} from '../fuente/conexion.ts';

const mensaje = (event: string, data: object) =>
  JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data });
const NUMERO = { waba_id: '111', phone_number_id: '222' };
const conCodigo = { authResponse: { code: 'codigo-de-meta' } };
const sinCodigo = { authResponse: null };

void describe('el permiso que llega en el fragmento', () => {
  void it('se lee solo si tiene la forma de un state', () => {
    assert.equal(leerState('#abc_-1.def'), 'abc_-1.def');
    for (const malo of ['', '#', '#a b', '#a&code=1', `#${'a'.repeat(1025)}`]) {
      assert.equal(leerState(malo), null);
    }
  });
});

void describe('el origen de los mensajes', () => {
  void it('acepta https de facebook.com y sus subdominios', () => {
    for (const origen of ['https://facebook.com', 'https://www.facebook.com']) {
      assert.equal(esOrigenDeFacebook(origen), true, origen);
    }
  });

  void it('rechaza lo que solo se le parece', () => {
    for (const origen of [
      'http://www.facebook.com',
      'https://malfacebook.com',
      'https://facebook.com.ejemplo.cl',
      'https://ejemplo.cl',
      'null',
      '',
    ]) {
      assert.equal(esOrigenDeFacebook(origen), false, origen);
    }
  });
});

void describe('los mensajes de la ventana de Meta', () => {
  void it('toma la cuenta y el número solo si son números', () => {
    assert.deepEqual(leerMensaje(mensaje('FINISH', NUMERO)), {
      tipo: 'numero',
      wabaId: '111',
      phoneNumberId: '222',
    });
    for (const data of [{ waba_id: '111' }, { waba_id: '1a', phone_number_id: '2' }, {}]) {
      assert.deepEqual(leerMensaje(mensaje('FINISH', data)), { tipo: 'sin_numero' });
    }
  });

  void it('distingue cancelar de una falla', () => {
    assert.deepEqual(leerMensaje(mensaje('CANCEL', { current_step: 'X' })), { tipo: 'cancelado' });
    assert.deepEqual(leerMensaje(mensaje('CANCEL', { error_message: 'x' })), { tipo: 'falla' });
    assert.deepEqual(leerMensaje(mensaje('ERROR', {})), { tipo: 'falla' });
  });

  void it('ignora lo demás', () => {
    for (const datos of [
      null,
      12,
      'cb=abc&domain=x',
      '{"type":"otro","event":"FINISH"}',
      mensaje('OTRO', NUMERO),
      { type: 'WA_EMBEDDED_SIGNUP' },
    ]) {
      assert.equal(leerMensaje(datos), null);
    }
  });
});

function intento() {
  const salidas: string[] = [];
  const avisos: Aviso[] = [];
  const conexion = crearConexion('el.state', {
    salir: (url) => salidas.push(url),
    avisar: (aviso) => avisos.push(aviso),
  });
  return { conexion, salidas, avisos };
}

const VUELTA = `${URL_VUELTA}#state=el.state&code=codigo-de-meta&wabaId=111&phoneNumberId=222`;
const CANCELADO = `${URL_VUELTA}#cancelado=1`;

void describe('el recorrido', () => {
  void it('vuelve a la dirección fija del panel', () => {
    assert.equal(URL_VUELTA, 'https://app.corexa.cl/configuracion/whatsapp/conectado');
  });

  void it('el código y el número pueden llegar en cualquier orden, y sale una sola vez', () => {
    const uno = intento();
    uno.conexion.mensaje(mensaje('FINISH', NUMERO));
    assert.deepEqual(uno.salidas, []);
    uno.conexion.respuesta(conCodigo, false);
    uno.conexion.respuesta(conCodigo, false);
    assert.deepEqual(uno.salidas, [VUELTA]);

    const dos = intento();
    dos.conexion.respuesta(conCodigo, false);
    assert.deepEqual(dos.salidas, []);
    dos.conexion.mensaje(mensaje('FINISH', NUMERO));
    dos.conexion.mensaje(mensaje('CANCEL', {}));
    assert.deepEqual(dos.salidas, [VUELTA]);
  });

  void it('si Meta avisa que se canceló, vuelve con la marca', () => {
    const { conexion, salidas, avisos } = intento();
    conexion.mensaje(mensaje('CANCEL', {}));
    conexion.respuesta(sinCodigo, false);
    assert.deepEqual(salidas, [CANCELADO]);
    assert.deepEqual(avisos, []);
  });

  void it('sin código en el primer intento no se sabe si la ventana se bloqueó: se ofrece otra vez', () => {
    const { conexion, salidas, avisos } = intento();
    conexion.respuesta(sinCodigo, false);
    assert.deepEqual(salidas, []);
    assert.deepEqual(avisos, ['reintentar']);
  });

  void it('sin código con la ventana abierta desde el clic es una cancelación', () => {
    const { conexion, salidas } = intento();
    conexion.respuesta(undefined, true);
    assert.deepEqual(salidas, [CANCELADO]);
  });

  void it('un intento nuevo no hereda el número ni el código del anterior', () => {
    const { conexion, salidas } = intento();
    conexion.mensaje(mensaje('FINISH', NUMERO));
    conexion.respuesta(sinCodigo, false);
    conexion.nuevoIntento();
    conexion.respuesta(conCodigo, true);
    assert.deepEqual(salidas, []);
    conexion.mensaje(mensaje('FINISH', { ...NUMERO, phone_number_id: '333' }));
    assert.deepEqual(salidas, [VUELTA.replace('phoneNumberId=222', 'phoneNumberId=333')]);
  });

  void it('avisa las fallas y la falta del número sin salir', () => {
    const { conexion, salidas, avisos } = intento();
    conexion.mensaje(mensaje('ERROR', {}));
    conexion.mensaje(mensaje('FINISH', {}));
    conexion.respuesta(conCodigo, true);
    conexion.esperaVencida();
    assert.deepEqual(avisos, ['falla', 'sin_numero', 'sin_numero']);
    assert.deepEqual(salidas, []);
  });
});
