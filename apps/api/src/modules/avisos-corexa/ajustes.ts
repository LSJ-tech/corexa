import { enContexto, type ClienteBD } from '../../lib/db/index.js';
import { contextoDeCorexa } from '../pago-corexa/contexto.js';

/**
 * Los ajustes de los avisos de COREXA en `ajustes_plataforma`, que guarda texto. Que falte la
 * fila vale por apagado y sin correo.
 */
export const CLAVE_AVISOS_VENCIMIENTO = 'avisos_vencimiento';
export const CLAVE_CORREO_ALERTAS = 'correo_alertas';

export const avisosDeAjuste = (valor: string | null | undefined): boolean => valor === 'si';
export const ajusteDeAvisos = (activos: boolean): string => (activos ? 'si' : 'no');

/** Vacío = sin correo. */
export const correoDeAjuste = (valor: string | null | undefined): string | null =>
  valor === null || valor === undefined || valor === '' ? null : valor;
export const ajusteDeCorreo = (correo: string | null): string => correo ?? '';

/** Lo que vale cada ajuste sin fila: el primer guardado también puede no cambiar nada. */
export const AJUSTES_SIN_FILA: Readonly<Record<string, string>> = {
  [CLAVE_AVISOS_VENCIMIENTO]: ajusteDeAvisos(false),
  [CLAVE_CORREO_ALERTAS]: ajusteDeCorreo(null),
};

export async function leerAjustesAvisos(
  prisma: ClienteBD,
): Promise<{ avisosVencimiento: boolean; correoAlertas: string | null }> {
  const filas = await enContexto(prisma, contextoDeCorexa(null), (tx) =>
    tx.ajustePlataforma.findMany({
      where: { clave: { in: [CLAVE_AVISOS_VENCIMIENTO, CLAVE_CORREO_ALERTAS] } },
    }),
  );
  const valorDe = (clave: string) => filas.find((f) => f.clave === clave)?.valor;
  return {
    avisosVencimiento: avisosDeAjuste(valorDe(CLAVE_AVISOS_VENCIMIENTO)),
    correoAlertas: correoDeAjuste(valorDe(CLAVE_CORREO_ALERTAS)),
  };
}
