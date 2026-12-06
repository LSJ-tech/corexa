import type {
  AvisoPush,
  CanalPush,
  DestinoPush,
  OpcionesPush,
  ResultadoPush,
} from './canal-push.js';

/** Máximo de envíos que recuerda el canal simulado, para no crecer sin límite. */
const MAXIMO_GUARDADOS = 100;

export interface EnvioPush {
  destino: DestinoPush;
  aviso: AvisoPush;
  opciones: OpcionesPush;
}

/** Desarrollo y tests: no sale nada a la red; guarda lo que se habría enviado. */
export class CanalPushFake implements CanalPush {
  readonly modo = 'fake' as const;
  readonly clavePublica = 'clave-publica-simulada';
  readonly enviados: EnvioPush[] = [];
  private readonly fallos: { caducada: boolean; error: string }[] = [];

  /** Los próximos `veces` envíos fallan con este resultado. */
  programarFallo(fallo: { caducada: boolean; error: string }, veces = 1): void {
    for (let i = 0; i < veces; i += 1) this.fallos.push(fallo);
  }

  enviar(destino: DestinoPush, aviso: AvisoPush, opciones: OpcionesPush): Promise<ResultadoPush> {
    const fallo = this.fallos.shift();
    if (fallo) return Promise.resolve({ ok: false, ...fallo });
    this.enviados.push({ destino, aviso, opciones });
    if (this.enviados.length > MAXIMO_GUARDADOS) this.enviados.shift();
    return Promise.resolve({ ok: true });
  }
}

/** Producción sin configurar: no entrega clave y nunca envía. */
export class CanalPushApagado implements CanalPush {
  readonly modo = 'apagado' as const;
  readonly clavePublica = null;

  enviar(): Promise<ResultadoPush> {
    return Promise.resolve({ ok: false, caducada: false, error: 'apagado' });
  }
}
