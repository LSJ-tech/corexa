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
import { Icono, TRAZOS } from '@/components/ui/icono';

/** Lo que se necesita del socio: lo entregan la ficha y la lista de morosos. */
type SocioWhatsapp = Pick<
  SocioDetalle,
  'nombre' | 'apellido' | 'telefono' | 'aceptaWhatsapp' | 'activo' | 'estadoCobranza'
> & { membresia: { vencimiento: string } | null };

/** Estados de cobranza con aviso manual y la plantilla que corresponde a cada uno. */
const PLANTILLAS: Partial<Record<NonNullable<SocioDetalle['estadoCobranza']>, TipoWhatsappManual>> =
  {
    vencido: 'plan_vencido',
    moroso: 'recordatorio_moroso',
  };

/**
 * El número al que se le puede escribir a mano: el de un socio activo, con celular y
 * consentimiento registrado (Ley 21.719). Si no corresponde, null.
 */
export function celularParaWhatsapp(
  socio: Pick<SocioDetalle, 'telefono' | 'aceptaWhatsapp' | 'activo'>,
): string | null {
  const { telefono } = socio;
  if (!socio.activo || !socio.aceptaWhatsapp || telefono === null || !esCelular(telefono)) {
    return null;
  }
  return telefono;
}

/**
 * WhatsApp manual (CLAUDE.md §13): abre el mensaje listo y la persona decide si lo envía.
 * Solo para socios activos, vencidos o morosos, con celular y consentimiento registrado
 * (Ley 21.719). Si no corresponde, no muestra nada. Con `urlPago`, el mensaje incluye el
 * enlace de pago del socio.
 */
export function BotonWhatsapp({
  socio,
  gimnasio,
  enLista = false,
  compacto = false,
  urlPago,
}: Readonly<{
  socio: SocioWhatsapp;
  gimnasio: string;
  enLista?: boolean;
  /** Solo el ícono, para filas angostas. El nombre queda para lectores de pantalla. */
  compacto?: boolean;
  urlPago?: string;
}>) {
  // En una lista la explicación va una sola vez arriba; en cada fila queda para lectores
  // de pantalla y el botón es secundario.
  const idAyuda = useId();
  const tipo = socio.estadoCobranza === null ? undefined : PLANTILLAS[socio.estadoCobranza];
  const { membresia } = socio;
  const telefono = celularParaWhatsapp(socio);
  if (tipo === undefined || membresia === null || telefono === null) {
    return null;
  }
  const texto = textoWhatsappManual(tipo, {
    nombre: socio.nombre,
    gimnasio,
    vencimiento: membresia.vencimiento as FechaISO,
    urlPago,
  });

  if (compacto) {
    return (
      <a
        href={enlaceWhatsapp(telefono, texto)}
        target="_blank"
        rel="noopener noreferrer"
        title="Enviar por WhatsApp"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-control border border-borde bg-white text-estado-al-dia hover:bg-surface"
      >
        <Icono trazo={TRAZOS.mensaje} className="size-5" />
        <span className="sr-only">
          Enviar por WhatsApp a {socio.nombre} {socio.apellido} (se abre en una pestaña nueva)
        </span>
      </a>
    );
  }

  return (
    <div className={`flex flex-col items-start gap-2 ${enLista ? '' : 'mt-4'}`}>
      <a
        href={enlaceWhatsapp(telefono, texto)}
        target="_blank"
        rel="noopener noreferrer"
        aria-describedby={idAyuda}
        className={`inline-flex min-h-11 w-full items-center justify-center rounded-control px-4 text-sm font-semibold ${
          enLista
            ? 'bg-white text-text-titulo ring-1 ring-borde hover:bg-surface'
            : 'bg-brand-primary text-white hover:bg-brand-primary-hover sm:w-auto'
        }`}
      >
        <span>Enviar por WhatsApp</span>
        <span className="sr-only">
          {enLista ? ` a ${socio.nombre} ${socio.apellido}` : ''} (se abre en una pestaña nueva)
        </span>
      </a>
      <p id={idAyuda} className={enLista ? 'sr-only' : 'text-sm text-text-muted'}>
        Se abrirá WhatsApp con el mensaje listo; revísalo y envíalo tú.
      </p>
    </div>
  );
}
