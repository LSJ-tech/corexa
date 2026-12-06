import { ErrorConfiguracion, type Config } from '../../config/env.js';
import type { CanalPush } from './canal-push.js';
import { CanalPushApagado, CanalPushFake } from './push-fake.js';
import { CanalWebPush, validarClavesVapid } from './push-web.js';

function exigir(valor: string | undefined, variable: string): string {
  if (valor === undefined) throw new ErrorConfiguracion(`Falta la variable ${variable}.`);
  return valor;
}

export function crearCanalPush(config: Config): CanalPush {
  if (config.PUSH_MODO === 'apagado') return new CanalPushApagado();
  if (config.PUSH_MODO === 'fake') return new CanalPushFake();
  const clavePublica = exigir(config.VAPID_PUBLIC_KEY, 'VAPID_PUBLIC_KEY');
  const clavePrivada = exigir(config.VAPID_PRIVATE_KEY, 'VAPID_PRIVATE_KEY');
  validarClavesVapid(clavePublica, clavePrivada);
  return new CanalWebPush({
    clavePublica,
    clavePrivada,
    contacto: exigir(config.VAPID_CONTACTO, 'VAPID_CONTACTO'),
  });
}
