import type {
  CanalCorreo,
  CorreoSimple,
  EnvioFallido,
  MensajeSaliente,
  NombreCanal,
  ResultadoEnvio,
} from './canal.js';

type Fallo = Omit<EnvioFallido, 'ok'>;

/**
 * Tope del historial de cada tipo. La demo puede correr en modo simulado y los correos
 * llevan enlaces de recuperación: no pueden acumularse sin límite en memoria.
 */
const MAXIMO_GUARDADOS = 100;

/** Canal simulado: no envía nada. Guarda los últimos envíos y permite programar fallos. */
export class CanalFake implements CanalCorreo {
  readonly enviados: MensajeSaliente[] = [];
  /** Correos sin plantilla. */
  readonly correos: CorreoSimple[] = [];
  private readonly fallos: Fallo[] = [];
  private aceptados = 0;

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
    if (destino.length > MAXIMO_GUARDADOS) destino.shift();
    this.aceptados += 1;
    return Promise.resolve({ ok: true, proveedorId: `fake-${this.canal}-${this.aceptados}` });
  }
}
