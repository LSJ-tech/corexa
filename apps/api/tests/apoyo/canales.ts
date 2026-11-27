import type { Canales } from '../../src/modules/mensajeria/fabrica.js';
import { CanalFake } from '../../src/modules/mensajeria/fake.js';

export interface CanalesFake extends Canales {
  whatsapp: CanalFake;
  correo: CanalFake;
}

/** Los dos canales simulados: nunca sale un mensaje real. */
export function canalesFake(): CanalesFake {
  return {
    whatsapp: new CanalFake('whatsapp'),
    correo: new CanalFake('correo'),
    correoPermitido: () => true,
  };
}
