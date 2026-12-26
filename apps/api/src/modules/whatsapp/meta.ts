import { CATEGORIA_WHATSAPP, IDIOMA_WHATSAPP, type MensajeWhatsapp } from '@corexa/shared';
import { ESPERA_MAXIMA_MS, esExito, propiedad } from '../mensajeria/canal.js';
import { clasificarErrorMeta, ErrorProveedorWhatsapp } from './errores.js';
import {
  envioFallido,
  mensajeDelEnvio,
  type DatosEnvio,
  type EstadoMensajeWhatsapp,
  type MensajeEnCuenta,
  type NumeroWhatsapp,
  type ProveedorWhatsapp,
  type ResultadoEnvioWhatsapp,
} from './proveedor.js';

const BASE = 'https://graph.facebook.com';
/** Tope de páginas de una lista: una cuenta normal cabe en la primera. */
const MAXIMO_PAGINAS = 20;

/** Los que no están aquí quedan `pendiente`: no se usan hasta saber que están aprobados. */
const ESTADOS: Readonly<Record<string, EstadoMensajeWhatsapp>> = {
  APPROVED: 'aprobado',
  REJECTED: 'rechazado',
  PAUSED: 'pausado',
  LIMIT_EXCEEDED: 'pausado',
  DISABLED: 'deshabilitado',
  ARCHIVED: 'deshabilitado',
  DELETED: 'deshabilitado',
  PENDING_DELETION: 'deshabilitado',
};

interface Respuesta {
  /** `null` si no hubo respuesta. */
  estado: number | null;
  datos: unknown;
}

function texto(valor: unknown): string | null {
  return typeof valor === 'string' && valor !== '' ? valor : null;
}

/** Solo el código numérico: el resto del error de Meta puede traer el teléfono o la clave. */
function codigoDe(datos: unknown): number | null {
  const codigo = propiedad(propiedad(datos, 'error'), 'code');
  return Number.isInteger(codigo) ? (codigo as number) : null;
}

function errorDe({ estado, datos }: Respuesta): ErrorProveedorWhatsapp {
  const codigo = codigoDe(datos);
  return new ErrorProveedorWhatsapp(clasificarErrorMeta(estado, codigo), codigo);
}

/** Los identificadores de Meta son números: otra cosa no se pone en una URL. */
function id(valor: string): string {
  if (!/^\d+$/.test(valor)) throw new ErrorProveedorWhatsapp('rechazado', null);
  return valor;
}

/**
 * WhatsApp Cloud API oficial, con la clave de cada gimnasio. No tiene clave de idempotencia:
 * ante la duda (`dudoso`) no se repite un envío. Ningún error lleva la URL: en el canje del
 * código lleva la clave secreta de la aplicación.
 */
export class MetaWhatsapp implements ProveedorWhatsapp {
  constructor(
    private readonly opciones: {
      appId: string;
      appSecret: string;
      version: string;
      /** Dirección del panel, para el botón "Pagar". */
      appUrl: string;
      fetch?: typeof fetch;
      esperaMs?: number;
    },
  ) {}

  async canjearCodigo(code: string): Promise<string> {
    const parametros = new URLSearchParams({
      client_id: this.opciones.appId,
      client_secret: this.opciones.appSecret,
      code,
    });
    const datos = await this.exigir('GET', `oauth/access_token?${parametros.toString()}`);
    const token = texto(propiedad(datos, 'access_token'));
    if (token === null) throw new ErrorProveedorWhatsapp('dudoso', null);
    return token;
  }

  async numerosDeLaCuenta(token: string, wabaId: string): Promise<NumeroWhatsapp[]> {
    const filas = await this.listar(token, `${id(wabaId)}/phone_numbers`);
    const numeros: NumeroWhatsapp[] = [];
    for (const fila of filas) {
      const numeroId = id(texto(propiedad(fila, 'id')) ?? '');
      const campos = new URLSearchParams({ fields: 'is_on_biz_app,platform_type' });
      const detalle = await this.exigir('GET', `${numeroId}?${campos.toString()}`, token);
      const enApp = propiedad(detalle, 'is_on_biz_app');
      // Sin saberlo no se sigue: registrar un número que está en el celular lo sacaría de ahí.
      if (typeof enApp !== 'boolean') throw new ErrorProveedorWhatsapp('dudoso', null);
      numeros.push({
        id: numeroId,
        numeroVisible: texto(propiedad(fila, 'display_phone_number')) ?? '',
        nombreVerificado: texto(propiedad(fila, 'verified_name')) ?? '',
        enAppDelCelular: enApp,
      });
    }
    return numeros;
  }

  async registrarNumero(token: string, phoneNumberId: string, pin: string): Promise<void> {
    await this.confirmar('POST', `${id(phoneNumberId)}/register`, token, {
      messaging_product: 'whatsapp',
      pin,
    });
  }

  async suscribir(token: string, wabaId: string): Promise<void> {
    await this.confirmar('POST', `${id(wabaId)}/subscribed_apps`, token);
  }

  async desuscribir(token: string, wabaId: string): Promise<void> {
    await this.confirmar('DELETE', `${id(wabaId)}/subscribed_apps`, token);
  }

  async mensajes(token: string, wabaId: string): Promise<MensajeEnCuenta[]> {
    const parametros = new URLSearchParams({
      fields: 'id,name,language,status,category,rejected_reason',
      limit: '100',
    });
    const filas = await this.listar(
      token,
      `${id(wabaId)}/message_templates?${parametros.toString()}`,
    );
    return filas.flatMap((fila) => {
      const metaId = texto(propiedad(fila, 'id'));
      const nombre = texto(propiedad(fila, 'name'));
      if (metaId === null || nombre === null) return [];
      if (propiedad(fila, 'language') !== IDIOMA_WHATSAPP) return [];
      const motivo = texto(propiedad(fila, 'rejected_reason'));
      return [
        {
          metaId,
          nombre,
          estado: ESTADOS[texto(propiedad(fila, 'status')) ?? ''] ?? 'pendiente',
          categoria: texto(propiedad(fila, 'category')),
          motivo: motivo === 'NONE' ? null : motivo,
        },
      ];
    });
  }

  async crearMensaje(
    token: string,
    wabaId: string,
    mensaje: MensajeWhatsapp,
  ): Promise<MensajeEnCuenta> {
    const { nombre, cuerpo, ejemplo, pie, boton } = mensaje;
    const botones = boton && {
      type: 'BUTTONS',
      buttons: [
        {
          type: 'URL',
          text: boton.texto,
          url: `${this.opciones.appUrl}${boton.ruta}`,
          example: [boton.ejemplo],
        },
      ],
    };
    const datos = await this.exigir('POST', `${id(wabaId)}/message_templates`, token, {
      name: nombre,
      language: IDIOMA_WHATSAPP,
      category: CATEGORIA_WHATSAPP,
      components: [
        { type: 'BODY', text: cuerpo, example: { body_text: [ejemplo] } },
        { type: 'FOOTER', text: pie },
        ...(botones ? [botones] : []),
      ],
    });
    const metaId = texto(propiedad(datos, 'id'));
    if (metaId === null) throw new ErrorProveedorWhatsapp('dudoso', null);
    return {
      metaId,
      nombre,
      estado: ESTADOS[texto(propiedad(datos, 'status')) ?? ''] ?? 'pendiente',
      categoria: texto(propiedad(datos, 'category')),
      motivo: null,
    };
  }

  async enviar(
    token: string,
    phoneNumberId: string,
    envio: DatosEnvio,
  ): Promise<ResultadoEnvioWhatsapp> {
    const mensaje = mensajeDelEnvio(envio);
    if (!mensaje || !/^\d+$/.test(phoneNumberId)) return envioFallido('rechazado', null);

    const parametros = (valores: string[]) =>
      valores.map((valor) => ({ type: 'text', text: valor }));
    const { estado, datos } = await this.pedir('POST', `${phoneNumberId}/messages`, token, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: envio.destino.replace('+', ''),
      type: 'template',
      biz_opaque_callback_data: envio.referencia,
      template: {
        name: mensaje.nombre,
        language: { code: IDIOMA_WHATSAPP },
        components: [
          { type: 'body', parameters: parametros(envio.variables) },
          ...(mensaje.conPago
            ? [
                {
                  type: 'button',
                  sub_type: 'url',
                  index: '0',
                  parameters: parametros([envio.codigoPago ?? '']),
                },
              ]
            : []),
        ],
      },
    });

    if (estado !== null && esExito(estado)) {
      const enviados = propiedad(datos, 'messages');
      const proveedorId = Array.isArray(enviados) ? texto(propiedad(enviados[0], 'id')) : null;
      if (proveedorId !== null) return { ok: true, proveedorId };
    }
    const codigo = codigoDe(datos);
    return envioFallido(clasificarErrorMeta(estado, codigo), codigo);
  }

  /** Recorre las páginas con el cursor; no sigue la URL `next`, que puede traer la clave. */
  private async listar(token: string, ruta: string): Promise<unknown[]> {
    const filas: unknown[] = [];
    let cursor: string | null = null;
    for (let pagina = 0; pagina < MAXIMO_PAGINAS; pagina += 1) {
      const union = ruta.includes('?') ? '&' : '?';
      const siguiente: string =
        cursor === null
          ? ruta
          : `${ruta}${union}${new URLSearchParams({ after: cursor }).toString()}`;
      const datos = await this.exigir('GET', siguiente, token);
      const data = propiedad(datos, 'data');
      if (!Array.isArray(data)) throw new ErrorProveedorWhatsapp('dudoso', null);
      filas.push(...(data as unknown[]));
      const paginado = propiedad(datos, 'paging');
      cursor =
        propiedad(paginado, 'next') === undefined
          ? null
          : texto(propiedad(propiedad(paginado, 'cursors'), 'after'));
      if (cursor === null) break;
    }
    return filas;
  }

  /** Para las llamadas que solo contestan `{ success: true }`. */
  private async confirmar(
    metodo: 'POST' | 'DELETE',
    ruta: string,
    token: string,
    cuerpo?: unknown,
  ): Promise<void> {
    const datos = await this.exigir(metodo, ruta, token, cuerpo);
    if (propiedad(datos, 'success') !== true) throw new ErrorProveedorWhatsapp('dudoso', null);
  }

  private async exigir(
    metodo: 'GET' | 'POST' | 'DELETE',
    ruta: string,
    token?: string,
    cuerpo?: unknown,
  ): Promise<unknown> {
    const respuesta = await this.pedir(metodo, ruta, token, cuerpo);
    const { estado, datos } = respuesta;
    if (estado === null || !esExito(estado) || codigoDe(datos) !== null) throw errorDe(respuesta);
    return datos;
  }

  /** No devuelve el error original: podría llevar la URL con la clave o datos del socio. */
  private async pedir(
    metodo: 'GET' | 'POST' | 'DELETE',
    ruta: string,
    token?: string,
    cuerpo?: unknown,
  ): Promise<Respuesta> {
    const enviar = this.opciones.fetch ?? fetch;
    try {
      const respuesta = await enviar(`${BASE}/${this.opciones.version}/${ruta}`, {
        method: metodo,
        headers: {
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
          ...(cuerpo === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
        signal: AbortSignal.timeout(this.opciones.esperaMs ?? ESPERA_MAXIMA_MS),
      });
      const datos: unknown = await respuesta.json().catch(() => null);
      return { estado: respuesta.status, datos };
    } catch {
      return { estado: null, datos: null };
    }
  }
}
