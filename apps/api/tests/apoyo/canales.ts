import type { Canales } from '../../src/modules/mensajeria/fabrica.js';
import { CanalPushFake } from '../../src/modules/avisos/push-fake.js';
import { CanalFake } from '../../src/modules/mensajeria/fake.js';

export interface CanalesFake extends Canales {
  correo: CanalFake;
  push: CanalPushFake;
}

/** Los canales simulados: nunca sale un mensaje real. */
export function canalesFake(): CanalesFake {
  return {
    correo: new CanalFake('correo'),
    push: new CanalPushFake(),
    correoPermitido: () => true,
  };
}
