import { CATEGORIA_WHATSAPP, type MensajeWhatsapp } from '@corexa/shared';
import { clasificarErrorMeta, ErrorProveedorWhatsapp } from './errores.js';
import {
  envioFallido,
  mensajeDelEnvio,
  type DatosEnvio,
  type MensajeEnCuenta,
  type NumeroWhatsapp,
  type ProveedorWhatsapp,
  type ResultadoEnvioWhatsapp,
} from './proveedor.js';

/** Lo que responderá Meta en la próxima llamada. */
export type FallaSimulada = { codigo?: number; estado?: number } | 'sin_respuesta';

export interface EnvioSimulado extends DatosEnvio {
  token: string;
  phoneNumberId: string;
  proveedorId: string;
}

export type NumeroSimulado = NumeroWhatsapp & { enAppDelCelular: boolean };

/** Tope del historial: la demo puede correr en modo simulado. */
const MAXIMO_GUARDADOS = 100;

/**
 * Meta simulado, determinista y en memoria. Sirve para desarrollo, E2E y tests: nunca sale a
 * internet. Los tests guían las respuestas con `agregarNumero`, `cambiarMensaje` y
 * `fallarProximo`.
 */
export class ProveedorWhatsappSimulado implements ProveedorWhatsapp {
  readonly enviados: EnvioSimulado[] = [];
  /** Cuentas de las que se reciben avisos. */
  readonly suscritas = new Set<string>();
  /** PIN con que se registró cada número. */
  readonly registrados = new Map<string, string>();
  private readonly numeros = new Map<string, NumeroSimulado[]>();
  private readonly plantillas = new Map<string, Map<string, MensajeEnCuenta>>();
  private falla: FallaSimulada | undefined;
  private creados = 0;
  private aceptados = 0;

  /** Agrega un número a una cuenta. Sin esto, cada cuenta tiene uno inventado. */
  agregarNumero(wabaId: string, datos: Partial<NumeroSimulado> = {}): NumeroSimulado {
    const numeros = this.numeros.get(wabaId) ?? [];
    const orden = String(numeros.length + 1).padStart(2, '0');
    const numero: NumeroSimulado = {
      id: `${wabaId}${orden}`,
      numeroVisible: `+56 9 0000 00${orden}`,
      nombreVerificado: 'Gimnasio Ejemplo',
      enAppDelCelular: false,
      ...datos,
    };
    this.numeros.set(wabaId, [...numeros, numero]);
    return numero;
  }

  /** Meta aprobó, rechazó, pausó o cambió de categoría un mensaje. */
  cambiarMensaje(wabaId: string, nombre: string, cambios: Partial<MensajeEnCuenta>): void {
    const mensaje = this.plantillas.get(wabaId)?.get(nombre);
    if (!mensaje) throw new Error(`No existe el mensaje ${nombre}`);
    this.plantillas.get(wabaId)?.set(nombre, { ...mensaje, ...cambios });
  }

  /** La próxima llamada a Meta falla así (solo esa). */
  fallarProximo(falla: FallaSimulada): void {
    this.falla = falla;
  }

  canjearCodigo(): Promise<string> {
    return this.responder(() => 'token-whatsapp-simulado');
  }

  numerosDeLaCuenta(_token: string, wabaId: string): Promise<NumeroWhatsapp[]> {
    return this.responder(() => {
      if (!this.numeros.has(wabaId)) this.agregarNumero(wabaId);
      return (this.numeros.get(wabaId) ?? []).map(({ id, numeroVisible, nombreVerificado }) => ({
        id,
        numeroVisible,
        nombreVerificado,
      }));
    });
  }

  estaEnAppDelCelular(_token: string, phoneNumberId: string): Promise<boolean> {
    return this.responder(() =>
      [...this.numeros.values()]
        .flat()
        .some((numero) => numero.id === phoneNumberId && numero.enAppDelCelular),
    );
  }

  registrarNumero(_token: string, phoneNumberId: string, pin: string): Promise<void> {
    return this.responder(() => {
      this.registrados.set(phoneNumberId, pin);
    });
  }

  suscribir(_token: string, wabaId: string): Promise<void> {
    return this.responder(() => {
      this.suscritas.add(wabaId);
    });
  }

  desuscribir(_token: string, wabaId: string): Promise<void> {
    return this.responder(() => {
      this.suscritas.delete(wabaId);
    });
  }

  mensajes(_token: string, wabaId: string): Promise<MensajeEnCuenta[]> {
    return this.responder(() => [...(this.plantillas.get(wabaId)?.values() ?? [])]);
  }

  crearMensaje(
    _token: string,
    wabaId: string,
    { nombre }: MensajeWhatsapp,
  ): Promise<MensajeEnCuenta> {
    return this.responder(() => {
      const cuenta = this.plantillas.get(wabaId) ?? new Map<string, MensajeEnCuenta>();
      // Como Meta: el mismo nombre no se crea dos veces (código 100).
      if (cuenta.has(nombre)) throw new ErrorProveedorWhatsapp('rechazado', 100);
      this.creados += 1;
      const creado: MensajeEnCuenta = {
        metaId: String(this.creados),
        nombre,
        estado: 'pendiente',
        categoria: CATEGORIA_WHATSAPP,
        motivo: null,
      };
      this.plantillas.set(wabaId, cuenta.set(nombre, creado));
      return creado;
    });
  }

  enviar(token: string, phoneNumberId: string, datos: DatosEnvio): Promise<ResultadoEnvioWhatsapp> {
    if (!mensajeDelEnvio(datos)) return Promise.resolve(envioFallido('rechazado', null));
    const error = this.tomarFalla();
    if (error) return Promise.resolve(envioFallido(error.tipo, error.codigo));
    this.aceptados += 1;
    const proveedorId = `wamid.simulado-${String(this.aceptados)}`;
    this.enviados.push({ ...datos, token, phoneNumberId, proveedorId });
    if (this.enviados.length > MAXIMO_GUARDADOS) this.enviados.shift();
    return Promise.resolve({ ok: true, proveedorId });
  }

  private tomarFalla(): ErrorProveedorWhatsapp | undefined {
    const falla = this.falla;
    if (falla === undefined) return undefined;
    this.falla = undefined;
    const sinRespuesta = falla === 'sin_respuesta';
    const codigo = sinRespuesta ? null : (falla.codigo ?? null);
    const estado = sinRespuesta ? null : (falla.estado ?? 400);
    return new ErrorProveedorWhatsapp(clasificarErrorMeta(estado, codigo), codigo);
  }

  private responder<T>(accion: () => T): Promise<T> {
    const falla = this.tomarFalla();
    if (falla) return Promise.reject(falla);
    try {
      return Promise.resolve(accion());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
