import type { CrearSolicitud } from '@corexa/shared';
import { pedir, resultadoIncierto } from '@/lib/api';
import { erroresDeApi, type ErroresCampos } from '@/lib/formularios';

/** Lo que ve quien pidió algo que necesita aprobación y quedó enviado. */
export const AVISO_PEDIDO = 'Pedimos la aprobación al administrador.';

/** Cuando no se sabe si el pedido llegó (corte de red, error del servidor): no reintentar a ciegas. */
export const MENSAJE_PEDIDO_INCIERTO =
  'No pudimos confirmar si quedó enviado. Cierra esta ventana y revisa "Mis solicitudes" antes de reintentar.';

/** Pide al administrador que apruebe un cambio que el entrenador no puede hacer directo. */
export async function pedirAprobacion(cuerpo: CrearSolicitud): Promise<void> {
  await pedir('/v1/solicitudes', { metodo: 'POST', cuerpo });
}

/** Los errores de un pedido: por campo, y un resultado incierto avisa que no se sabe si llegó. */
export function erroresDePedido(causa: unknown): {
  campos: ErroresCampos;
  general: string | null;
} {
  const { campos, general } = erroresDeApi(causa);
  return { campos, general: resultadoIncierto(causa) ? MENSAJE_PEDIDO_INCIERTO : general };
}
