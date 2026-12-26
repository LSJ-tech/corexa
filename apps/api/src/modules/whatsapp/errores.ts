/**
 * Errores de Meta (diseño 2026-12-25, §6): se decide por el código y no por el número HTTP.
 * Nunca se guarda ni se muestra el texto de Meta: puede traer el teléfono.
 */
export type TipoErrorMeta = 'socio' | 'ritmo' | 'cuenta' | 'mensaje' | 'dudoso' | 'rechazado';

const CODIGOS: ReadonlyMap<number, TipoErrorMeta> = new Map(
  (
    [
      ['socio', [131026, 131049]],
      ['ritmo', [4, 130429, 131056, 80007]],
      ['cuenta', [131042, 190, 131031, 368, 131048]],
      ['mensaje', [132001, 132015, 132016]],
    ] as const
  ).flatMap(([tipo, codigos]) => codigos.map((codigo) => [codigo, tipo] as const)),
);

const MOTIVOS: Record<TipoErrorMeta, string> = {
  socio: 'No se puede entregar el mensaje a este número',
  ritmo: 'WhatsApp pide enviar más despacio',
  cuenta: 'La cuenta de WhatsApp tiene un problema',
  mensaje: 'El mensaje no está disponible en Meta',
  dudoso: 'WhatsApp no dio una respuesta clara',
  rechazado: 'WhatsApp rechazó la solicitud',
};

/**
 * `estadoHttp` es `null` si no hubo respuesta. Los códigos conocidos mandan sobre el estado;
 * `dudoso` significa que el mensaje pudo haber salido.
 */
export function clasificarErrorMeta(
  estadoHttp: number | null,
  codigo: number | null,
): TipoErrorMeta {
  const conocido = codigo === null ? undefined : CODIGOS.get(codigo);
  if (conocido !== undefined) return conocido;
  if (estadoHttp === 429) return 'ritmo';
  if (estadoHttp !== null && estadoHttp >= 400 && estadoHttp < 500) return 'rechazado';
  return 'dudoso';
}

export class ErrorProveedorWhatsapp extends Error {
  override name = 'ErrorProveedorWhatsapp';

  constructor(
    readonly tipo: TipoErrorMeta,
    readonly codigo: number | null,
  ) {
    super(codigo === null ? MOTIVOS[tipo] : `${MOTIVOS[tipo]} (${String(codigo)})`);
  }
}
