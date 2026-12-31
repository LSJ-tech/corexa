import { formatearFecha, type FechaISO, type UltimoRecordatorio } from '@corexa/shared';

/** El último aviso automático de un socio, igual en Morosos y en su ficha. */

const TIPO_AVISO: Record<UltimoRecordatorio['tipo'], string> = {
  preventivo: 'Por vencer',
  vencido: 'Plan vencido',
  moroso: 'Morosidad',
  pago_recibido: 'Pago recibido',
  refuerzo_vence_hoy: 'Vence hoy',
  refuerzo_pendiente: 'Renovación pendiente',
};

const ESTADO_AVISO: Record<UltimoRecordatorio['estado'], string> = {
  pendiente: 'pendiente',
  enviando: 'enviando',
  enviado: 'enviado',
  fallido: 'falló',
  omitido: 'no se envió',
};

const CANAL_AVISO = { whatsapp: 'WhatsApp', correo: 'correo' } as const;

const ENTREGA_AVISO = {
  entregado: 'WhatsApp · entregado',
  no_llego: 'WhatsApp · no llegó',
} as const;

/** Por qué no salió un aviso, en palabras de recepción (el motivo técnico queda en la base). */
function motivoLegible(motivo: string | null, tieneCorreo: boolean): string | null {
  switch (motivo) {
    case 'sin canal autorizado':
      return tieneCorreo ? 'no aceptó recibir correos' : 'sin correo registrado';
    case 'WhatsApp no configurado':
      return 'WhatsApp aún no está activo';
    case 'fuera de la lista de prueba':
      return 'correo en modo de prueba';
    case 'ya no corresponde':
      return 'ya no correspondía';
    case 'pago anulado':
      return 'el pago fue anulado';
    default:
      return null;
  }
}

/** Qué pasó con el aviso: lo que avisó Meta manda sobre lo que anotó el envío. */
function situacion(
  { estado, canal, motivoOmision, entrega }: UltimoRecordatorio,
  tieneCorreo: boolean,
): string {
  if (entrega !== null) return ENTREGA_AVISO[entrega];
  // WhatsApp no podía enviarlo en ese momento: no es una falla.
  if (estado === 'pendiente' && canal === 'whatsapp') return 'en espera de WhatsApp';
  const porCanal = canal === null ? '' : ` por ${CANAL_AVISO[canal]}`;
  const motivo = estado === 'omitido' ? motivoLegible(motivoOmision, tieneCorreo) : null;
  const detalle = motivo === null ? '' : ` (${motivo})`;
  return `${ESTADO_AVISO[estado]}${porCanal}${detalle}`;
}

export function UltimoAviso({
  aviso,
  tieneCorreo,
}: Readonly<{ aviso: UltimoRecordatorio | null; tieneCorreo: boolean }>) {
  if (aviso === null) return <span className="font-normal text-text-muted">Sin avisos</span>;
  return (
    <span className="flex flex-col">
      <span>{formatearFecha(aviso.fecha as FechaISO)}</span>
      <span className="font-normal text-text-muted">
        {TIPO_AVISO[aviso.tipo]}: {situacion(aviso, tieneCorreo)}
      </span>
    </span>
  );
}
