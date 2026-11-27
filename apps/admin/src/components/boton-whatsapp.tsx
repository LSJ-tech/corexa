'use client';

import {
  enlaceWhatsapp,
  esCelular,
  textoWhatsappManual,
  type FechaISO,
  type SocioDetalle,
  type TipoWhatsappManual,
} from '@corexa/shared';
import { useId } from 'react';

/** Estados de cobranza con aviso manual y la plantilla que corresponde a cada uno. */
const PLANTILLAS: Partial<Record<NonNullable<SocioDetalle['estadoCobranza']>, TipoWhatsappManual>> =
  {
    vencido: 'plan_vencido',
    moroso: 'recordatorio_moroso',
  };

/**
 * WhatsApp manual (CLAUDE.md §13): abre el mensaje listo y la persona decide si lo envía.
 * Solo para socios activos, vencidos o morosos, con celular y consentimiento registrado
 * (Ley 21.719). Si no corresponde, no muestra nada.
 */
export function BotonWhatsapp({
  socio,
  gimnasio,
}: Readonly<{ socio: SocioDetalle; gimnasio: string }>) {
  const idAyuda = useId();
  const tipo = socio.estadoCobranza === null ? undefined : PLANTILLAS[socio.estadoCobranza];
  const { membresia, telefono } = socio;
  if (
    tipo === undefined ||
    membresia === null ||
    !socio.activo ||
    !socio.aceptaWhatsapp ||
    !esCelular(telefono)
  ) {
    return null;
  }
  const texto = textoWhatsappManual(tipo, {
    nombre: socio.nombre,
    gimnasio,
    vencimiento: membresia.vencimiento as FechaISO,
  });

  return (
    <div className="mt-4 flex flex-col items-start gap-2">
      <a
        href={enlaceWhatsapp(telefono, texto)}
        target="_blank"
        rel="noopener noreferrer"
        aria-describedby={idAyuda}
        className="inline-flex min-h-11 w-full items-center justify-center rounded-control bg-brand-primary px-4 text-sm font-semibold text-white hover:bg-brand-primary-hover sm:w-auto"
      >
        Enviar por WhatsApp
        <span className="sr-only"> (se abre en una pestaña nueva)</span>
      </a>
      <p id={idAyuda} className="text-sm text-text-muted">
        Se abrirá WhatsApp con el mensaje listo; revísalo y envíalo tú.
      </p>
    </div>
  );
}
