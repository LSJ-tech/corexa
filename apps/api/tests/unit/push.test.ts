import { generateVAPIDKeys, WebPushError } from 'web-push';
import { describe, expect, it } from 'vitest';
import type {
  AvisoPush,
  CanalPush,
  DestinoPush,
  OpcionesPush,
} from '../../src/modules/avisos/canal-push.js';
import { CanalPushApagado, CanalPushFake } from '../../src/modules/avisos/push-fake.js';
import { CanalWebPush, validarClavesVapid } from '../../src/modules/avisos/push-web.js';
import { ErrorConfiguracion } from '../../src/config/env.js';

const DESTINO: DestinoPush = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/secreto-del-aparato',
  p256dh: 'clave-publica-del-aparato',
  auth: 'secreto-de-autenticacion',
};
const AVISO: AvisoPush = {
  titulo: 'COREXA Gym',
  cuerpo: 'Hay una solicitud por aprobar',
  ruta: '/solicitudes',
  etiqueta: 'solicitudes',
};
const OPCIONES: OpcionesPush = { vigenciaSegundos: 600, urgencia: 'high' };

function canalConRespuesta(respuesta: () => Promise<unknown>) {
  const llamadas: unknown[][] = [];
  const canal = new CanalWebPush({
    clavePublica: 'publica',
    clavePrivada: 'privada',
    contacto: 'mailto:avisos@example.com',
    enviar: (...argumentos: unknown[]) => {
      llamadas.push(argumentos);
      return respuesta();
    },
  });
  return { canal, llamadas };
}

describe('CanalWebPush', () => {
  it('envía el aviso con la vigencia, la urgencia y la etiqueta pedidas', async () => {
    const { canal, llamadas } = canalConRespuesta(() => Promise.resolve({ statusCode: 201 }));
    expect(await canal.enviar(DESTINO, AVISO, OPCIONES)).toEqual({ ok: true });
    const [suscripcion, carga, opciones] = llamadas[0] ?? [];
    expect(suscripcion).toEqual({
      endpoint: DESTINO.endpoint,
      keys: { p256dh: DESTINO.p256dh, auth: DESTINO.auth },
    });
    expect(JSON.parse(String(carga))).toEqual(AVISO);
    expect(opciones).toMatchObject({
      TTL: 600,
      urgency: 'high',
      topic: 'solicitudes',
      vapidDetails: { subject: 'mailto:avisos@example.com' },
    });
  });

  it.each([404, 410])('un %i significa que el aparato ya no existe', async (codigo) => {
    const { canal } = canalConRespuesta(() =>
      Promise.reject(new WebPushError('x', codigo, {}, '', DESTINO.endpoint)),
    );
    expect(await canal.enviar(DESTINO, AVISO, OPCIONES)).toMatchObject({
      ok: false,
      caducada: true,
    });
  });

  it('un 500 o una caída de red no desactivan el aparato y no filtran el endpoint ni las claves', async () => {
    const fallos = [
      new WebPushError('x', 500, {}, 'cuerpo', DESTINO.endpoint),
      new Error(`connect ECONNREFUSED ${DESTINO.endpoint}`),
    ];
    for (const fallo of fallos) {
      const { canal } = canalConRespuesta(() => Promise.reject(fallo));
      const resultado = await canal.enviar(DESTINO, AVISO, OPCIONES);
      expect(resultado).toMatchObject({ ok: false, caducada: false });
      const texto = JSON.stringify(resultado);
      for (const secreto of [DESTINO.endpoint, DESTINO.auth, DESTINO.p256dh]) {
        expect(texto).not.toContain(secreto);
      }
    }
  });
});

describe('canales simulado y apagado', () => {
  it('el simulado guarda lo enviado y permite programar fallos', async () => {
    const canal = new CanalPushFake();
    canal.programarFallo({ caducada: true, error: 'estado 410' });
    expect(await canal.enviar(DESTINO, AVISO, OPCIONES)).toMatchObject({ caducada: true });
    expect(await canal.enviar(DESTINO, AVISO, OPCIONES)).toEqual({ ok: true });
    expect(canal.enviados).toHaveLength(1);
    expect(canal.enviados[0]).toMatchObject({ destino: DESTINO, aviso: AVISO, opciones: OPCIONES });
  });

  it('el apagado no entrega clave y nunca envía', async () => {
    const canal: CanalPush = new CanalPushApagado();
    expect(canal.clavePublica).toBeNull();
    expect(await canal.enviar(DESTINO, AVISO, OPCIONES)).toMatchObject({ ok: false });
  });
});

describe('validarClavesVapid', () => {
  it('acepta un par generado por la librería', () => {
    const { publicKey, privateKey } = generateVAPIDKeys();
    expect(() => {
      validarClavesVapid(publicKey, privateKey);
    }).not.toThrow();
  });

  it('rechaza una privada que no corresponde a la pública, sin mostrar las claves', () => {
    const uno = generateVAPIDKeys();
    const otro = generateVAPIDKeys();
    const intento = () => {
      validarClavesVapid(uno.publicKey, otro.privateKey);
    };
    expect(intento).toThrow(ErrorConfiguracion);
    expect(intento).toThrow(/VAPID_PRIVATE_KEY/);
    expect(intento).not.toThrow(new RegExp(otro.privateKey));
  });

  it.each([
    ['vacías', '', ''],
    ['texto cualquiera', 'publica', 'privada'],
    ['pública de largo incorrecto', 'AAAA', generateVAPIDKeys().privateKey],
  ])('rechaza claves %s', (_nombre, publica, privada) => {
    expect(() => {
      validarClavesVapid(publica, privada);
    }).toThrow(ErrorConfiguracion);
  });
});
