import { describe, expect, it } from 'vitest';
import {
  AVISO_SOLICITUD,
  esEndpointDePush,
  esquemaBajaPush,
  esquemaClavePush,
  esquemaSuscripcionPush,
} from './avisos.js';

const P256DH = 'B'.repeat(87);
const AUTH = 'a'.repeat(22);
const CLAVES = { p256dh: P256DH, auth: AUTH };

const ENDPOINTS_BUENOS = [
  'https://fcm.googleapis.com/fcm/send/abc123',
  'https://web.push.apple.com/QGxyz',
  'https://updates.push.services.mozilla.com/wpush/v2/abc',
  'https://wns2-par02p.notify.windows.com/w/?token=abc',
];

const ENDPOINTS_MALOS = [
  'http://fcm.googleapis.com/fcm/send/abc',
  'https://localhost/x',
  'https://127.0.0.1/x',
  'https://169.254.169.254/latest/meta-data',
  'https://10.0.0.5/x',
  'https://fcm.googleapis.com.malo.com/x',
  'https://malo.com/fcm.googleapis.com',
  'https://notpush.apple.com.malo.com/x',
  'https://apple.com/x',
  'https://usuario:clave@fcm.googleapis.com/x',
  'https://fcm.googleapis.com:8443/x',
  'https://FCM.googleapis.com@malo.com/x',
  'javascript:alert(1)',
  'no es una url',
];

describe('esEndpointDePush', () => {
  it.each(ENDPOINTS_BUENOS)('acepta %s', (endpoint) => {
    expect(esEndpointDePush(endpoint)).toBe(true);
  });

  it.each(ENDPOINTS_MALOS)('rechaza %s', (endpoint) => {
    expect(esEndpointDePush(endpoint)).toBe(false);
  });
});

describe('esquemaSuscripcionPush', () => {
  const valida = { endpoint: ENDPOINTS_BUENOS[0], claves: CLAVES };

  it('acepta una suscripción de cada servicio, con o sin nombre de aparato', () => {
    for (const endpoint of ENDPOINTS_BUENOS) {
      expect(esquemaSuscripcionPush.safeParse({ endpoint, claves: CLAVES }).success).toBe(true);
    }
    const con = esquemaSuscripcionPush.parse({ ...valida, aparato: '  iPhone de la Pauli  ' });
    expect(con.aparato).toBe('iPhone de la Pauli');
  });

  it.each(ENDPOINTS_MALOS)('rechaza el endpoint %s', (endpoint) => {
    expect(esquemaSuscripcionPush.safeParse({ ...valida, endpoint }).success).toBe(false);
  });

  it('rechaza un endpoint de más de 2048 caracteres', () => {
    const largo = `https://fcm.googleapis.com/${'a'.repeat(2048)}`;
    expect(esquemaSuscripcionPush.safeParse({ ...valida, endpoint: largo }).success).toBe(false);
  });

  it('rechaza claves con caracteres fuera de base64url o de largo incorrecto', () => {
    const malas = [
      { p256dh: `${'B'.repeat(86)}+`, auth: AUTH },
      { p256dh: `${'B'.repeat(86)}=`, auth: AUTH },
      { p256dh: 'B'.repeat(79), auth: AUTH },
      { p256dh: 'B'.repeat(101), auth: AUTH },
      { p256dh: P256DH, auth: 'a'.repeat(15) },
      { p256dh: P256DH, auth: 'a'.repeat(33) },
      { p256dh: P256DH, auth: `${'a'.repeat(21)} ` },
    ];
    for (const claves of malas) {
      expect(esquemaSuscripcionPush.safeParse({ ...valida, claves }).success).toBe(false);
    }
  });

  it('rechaza campos de más, en la raíz y en las claves', () => {
    expect(esquemaSuscripcionPush.safeParse({ ...valida, gimnasioId: 'x' }).success).toBe(false);
    expect(
      esquemaSuscripcionPush.safeParse({ ...valida, claves: { ...CLAVES, otra: 'x' } }).success,
    ).toBe(false);
  });

  it('rechaza un nombre de aparato de más de 80 caracteres', () => {
    expect(esquemaSuscripcionPush.safeParse({ ...valida, aparato: 'a'.repeat(81) }).success).toBe(
      false,
    );
  });
});

describe('esquemaBajaPush', () => {
  it('acepta cualquier texto propio (no valida el servicio) y rechaza campos de más', () => {
    expect(esquemaBajaPush.safeParse({ endpoint: 'https://otro.example/x' }).success).toBe(true);
    expect(esquemaBajaPush.safeParse({ endpoint: 'x', usuarioId: 'y' }).success).toBe(false);
    expect(esquemaBajaPush.safeParse({ endpoint: 'a'.repeat(2049) }).success).toBe(false);
  });
});

describe('esquemaClavePush y AVISO_SOLICITUD', () => {
  it('la clave puede faltar cuando los avisos no están disponibles', () => {
    expect(esquemaClavePush.safeParse({ disponible: false, clave: null }).success).toBe(true);
    expect(esquemaClavePush.safeParse({ disponible: true, clave: 'abc' }).success).toBe(true);
  });

  it('el aviso es fijo y no lleva datos de nadie', () => {
    expect(AVISO_SOLICITUD).toEqual({
      titulo: 'COREXA Gym',
      cuerpo: 'Hay una solicitud por aprobar',
      ruta: '/solicitudes',
      etiqueta: 'solicitudes',
    });
  });
});
