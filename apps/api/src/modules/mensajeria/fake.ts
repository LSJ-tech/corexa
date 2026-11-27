import type {
  CanalMensajeria,
  EnvioFallido,
  MensajeSaliente,
  NombreCanal,
  ResultadoEnvio,
} from './canal.js';

type Fallo = Omit<EnvioFallido, 'ok'>;

/** Canal simulado: no envía nada. Guarda los envíos en memoria y permite programar fallos. */
export class CanalFake implements CanalMensajeria {
  readonly enviados: MensajeSaliente[] = [];
  private readonly fallos: Fallo[] = [];

  constructor(readonly canal: NombreCanal) {}

  /** Los próximos `veces` envíos fallan así, en el orden en que se programaron. */
  programarFallo(fallo: Fallo, veces = 1): void {
    for (let i = 0; i < veces; i += 1) this.fallos.push(fallo);
  }

  enviar(mensaje: MensajeSaliente): Promise<ResultadoEnvio> {
    const fallo = this.fallos.shift();
    if (fallo) return Promise.resolve({ ok: false, ...fallo });
    this.enviados.push(mensaje);
    return Promise.resolve({
      ok: true,
      proveedorId: `fake-${this.canal}-${this.enviados.length}`,
    });
  }
}
