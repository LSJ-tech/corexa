import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import type { EnvioFallido, ResultadoEnvio } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { contextoDeSistema } from '../recordatorios/generar.js';
import type { CanalGimnasio, EnvioWhatsapp } from './canal-gimnasio.js';
import { anotarProblema, problemaDeCuenta } from './problema.js';
import type { DatosEnvio, ResultadoEnvioWhatsapp } from './proveedor.js';
import { envioFallido } from './proveedor.js';

/** El envío de un aviso por el número del gimnasio y qué hacer con cada error de Meta. */

export type IntentoWhatsapp =
  | Extract<ResultadoEnvio, { ok: true }>
  | (EnvioFallido & {
      /** Si no hay respaldo, el aviso espera a WhatsApp sin gastar el intento. */
      espera?: boolean;
      /** Ni siquiera con correo aceptado se usa otro canal: se espera a WhatsApp. */
      sinRespaldo?: boolean;
    });

export interface DependenciasAviso {
  prisma: ClienteBD;
  canales: Pick<Canales, 'correo' | 'correoPermitido'>;
  whatsapp: EnvioWhatsapp;
  /** Para anotar el tipo de una falla al registrar el problema; el aviso sigue igual. */
  alFallar?: (error: unknown) => void;
}

async function llamar(
  deps: DependenciasAviso,
  cuenta: CanalGimnasio,
  datos: DatosEnvio,
): Promise<ResultadoEnvioWhatsapp> {
  try {
    return await deps.whatsapp.proveedor.enviar(cuenta.token, cuenta.phoneNumberId, datos);
  } catch {
    // No se sabe hasta dónde llegó. El error original podría traer datos del destinatario.
    return envioFallido('dudoso', null);
  }
}

/** El mensaje dejó de estar disponible en Meta: no se vuelve a usar. */
async function pausarMensaje(
  deps: DependenciasAviso,
  gimnasioId: string,
  nombre: string,
  ahora: Date,
): Promise<void> {
  await enContexto(deps.prisma, contextoDeSistema(gimnasioId), (tx) =>
    tx.mensajeWhatsapp.updateMany({
      where: { gimnasioId, nombre },
      data: { estado: 'pausado', actualizadoEn: ahora },
    }),
  );
}

export async function enviarAviso(
  deps: DependenciasAviso,
  p: { gimnasioId: string; cuenta: CanalGimnasio; datos: DatosEnvio; reloj: () => Date },
): Promise<IntentoWhatsapp> {
  const resultado = await llamar(deps, p.cuenta, p.datos);
  if (resultado.ok) return resultado;

  const { tipo, codigo, error } = resultado;
  const fallo = { ok: false, error, reintentable: false } as const;
  if (tipo === 'dudoso') return { ...fallo, incierto: true };
  if (tipo === 'ritmo') return { ...fallo, espera: true, sinRespaldo: true };
  if (tipo !== 'cuenta' && tipo !== 'mensaje') return fallo;
  try {
    if (tipo === 'cuenta') {
      const anotar = { ...deps, appUrl: deps.whatsapp.appUrl };
      await anotarProblema(anotar, p.gimnasioId, problemaDeCuenta(codigo), p.reloj());
    } else {
      await pausarMensaje(deps, p.gimnasioId, p.datos.mensaje, p.reloj());
    }
  } catch (error_) {
    // El aviso no puede quedar a medias por no poder anotar el problema.
    deps.alFallar?.(error_);
  }
  return { ...fallo, espera: true };
}
