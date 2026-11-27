import type {
  CanalCorreo,
  CorreoSimple,
  EnvioFallido,
  MensajeSaliente,
  NombreCanal,
  ResultadoEnvio,
} from './canal.js';

type Fallo = Omit<EnvioFallido, 'ok'>;

/** Canal simulado: no envía nada. Guarda los envíos en memoria y permite programar fallos. */
export class CanalFake implements CanalCorreo {
  readonly enviados: MensajeSaliente[] = [];
  /** Correos sin plantilla. */
  readonly correos: CorreoSimple[] = [];
  private readonly fallos: Fallo[] = [];

  constructor(readonly canal: NombreCanal) {}

  /** Los próximos `veces` envíos fallan así, en el orden en que se programaron. */
  programarFallo(fallo: Fallo, veces = 1): void {
    for (let i = 0; i < veces; i += 1) this.fallos.push(fallo);
  }

  enviar(mensaje: MensajeSaliente): Promise<ResultadoEnvio> {
    return this.registrar(this.enviados, mensaje);
  }

  enviarCorreo(correo: CorreoSimple): Promise<ResultadoEnvio> {
    return this.registrar(this.correos, correo);
  }

  private registrar<T>(destino: T[], envio: T): Promise<ResultadoEnvio> {
    const fallo = this.fallos.shift();
    if (fallo) return Promise.resolve({ ok: false, ...fallo });
    destino.push(envio);
    return Promise.resolve({
      ok: true,
      proveedorId: `fake-${this.canal}-${this.enviados.length + this.correos.length}`,
    });
  }
}
