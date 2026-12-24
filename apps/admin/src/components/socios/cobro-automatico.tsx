'use client';

import {
  esquemaSocioDetalle,
  formatearFecha,
  formatearPesos,
  type CobroAutomaticoSocio,
  type EstadoSuscripcionCobro,
  type SocioDetalle,
} from '@corexa/shared';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { cadaPeriodo } from '@/lib/cada-periodo';
import { erroresDeApi } from '@/lib/formularios';

const respuesta = z.object({ socio: esquemaSocioDetalle });

/** El estado con texto (nunca solo color), con los mismos colores que el resto del panel. */
const ESTADOS: Partial<Record<EstadoSuscripcionCobro, { texto: string; clases: string }>> = {
  activa: {
    texto: 'Activo',
    clases: 'border-solido-al-dia bg-estado-al-dia-fondo text-estado-al-dia',
  },
  pausada: {
    texto: 'Pausado',
    clases: 'border-solido-por-vencer bg-estado-por-vencer-fondo text-estado-por-vencer',
  },
  cancelada: {
    texto: 'Cancelado',
    clases: 'border-solido-neutro bg-estado-neutro-fondo text-estado-neutro',
  },
};

function Dato({ etiqueta, children }: Readonly<{ etiqueta: string; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-0.5 rounded-control border border-borde bg-white p-3">
      <dt className="text-sm text-text-muted">{etiqueta}</dt>
      <dd className="cifras font-medium break-words text-text-titulo">{children}</dd>
    </div>
  );
}

function Datos({ cobro }: Readonly<{ cobro: CobroAutomaticoSocio }>) {
  const vigente = cobro.estado !== 'cancelada';
  return (
    <dl className="mt-3 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
      <Dato etiqueta="Monto">
        {formatearPesos(cobro.monto)} {cadaPeriodo(cobro.periodoMeses)}
      </Dato>
      {vigente && cobro.proximoCargo !== null && (
        <Dato etiqueta="Próximo cargo">{formatearFecha(cobro.proximoCargo)}</Dato>
      )}
      {vigente && cobro.montoNuevo !== null && cobro.rigeDesde !== null && (
        <Dato etiqueta="Subida pendiente">
          {formatearPesos(cobro.montoNuevo)} desde el {formatearFecha(cobro.rigeDesde)}
        </Dato>
      )}
    </dl>
  );
}

/**
 * El cobro automático del socio en su ficha: estado, monto, próximo cargo y, si hay una subida
 * de monto avisada, desde cuándo rige. Cancelarlo lo hace quien puede anular pagos (administrador
 * y staff); el entrenador solo lo ve. El permiso se exige también en la API.
 */
export function TarjetaCobroAutomatico({
  socio,
  puedeCancelar,
  alCancelar,
}: Readonly<{
  socio: SocioDetalle;
  puedeCancelar: boolean;
  /** Ya cancelado: la ficha toma al socio como quedó. */
  alCancelar: (socio: SocioDetalle) => void;
}>) {
  const { avisar } = useAvisos();
  const [confirmando, setConfirmando] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { cobroAutomatico: cobro } = socio;
  if (cobro === null) return null;
  const estado = ESTADOS[cobro.estado];
  const vigente = cobro.estado === 'activa' || cobro.estado === 'pausada';
  const { llegaAMercadoPago } = cobro;

  async function cancelar() {
    setCancelando(true);
    setError(null);
    try {
      const { socio: alDia } = await pedir(`/v1/socios/${socio.id}/cobro-automatico/cancelar`, {
        metodo: 'POST',
        cuerpo: {},
        esquema: respuesta,
      });
      setConfirmando(false);
      avisar(
        llegaAMercadoPago
          ? 'Cobro automático cancelado.'
          : 'Cancelación guardada en Corexa. Mercado Pago la recibirá cuando reconectes tu cuenta.',
      );
      alCancelar(alDia);
    } catch (error_) {
      setError(erroresDeApi(error_).general ?? 'No se pudo cancelar el cobro automático.');
    } finally {
      setCancelando(false);
    }
  }

  return (
    <Tarjeta>
      <TituloPanel titulo="Cobro automático">
        {estado !== undefined && (
          <span
            className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${estado.clases}`}
          >
            {estado.texto}
          </span>
        )}
      </TituloPanel>
      <Datos cobro={cobro} />
      {cobro.desalineada && (
        <p className="mt-3 rounded-control bg-estado-por-vencer-fondo px-3 py-2 text-sm font-medium text-estado-por-vencer">
          {llegaAMercadoPago
            ? 'Hay un cambio que Mercado Pago todavía no recibe. Se reintenta solo.'
            : 'Hay un cambio que Mercado Pago no recibirá hasta que reconectes tu cuenta de Mercado Pago (Configuración, Cobro en línea).'}
        </p>
      )}
      {vigente && puedeCancelar && (
        <Boton
          variante="secundario"
          className="mt-3"
          onClick={() => {
            setError(null);
            setConfirmando(true);
          }}
        >
          Cancelar cobro automático
        </Boton>
      )}
      <Dialogo
        abierto={confirmando}
        titulo="¿Cancelar el cobro automático?"
        bloqueado={cancelando}
        alCerrar={() => {
          setConfirmando(false);
        }}
      >
        {llegaAMercadoPago ? (
          <p className="mb-4 text-text-strong">
            Dejará de cobrarse en la tarjeta de {socio.nombre}. Su vencimiento no cambia. Para
            volver a activarlo, el socio tiene que inscribirse de nuevo desde su enlace de pago.
          </p>
        ) : (
          <p className="mb-4 text-text-strong">
            La cancelación quedará guardada en Corexa, pero hoy no llega a Mercado Pago: tu cuenta
            de Mercado Pago está desconectada o su renovación fue rechazada. Mercado Pago la
            recibirá cuando la reconectes (Configuración, Cobro en línea), y hasta entonces puede
            seguir cobrándole a {socio.nombre}. El socio también puede cancelarlo dentro de su
            cuenta de Mercado Pago. Su vencimiento no cambia.
          </p>
        )}
        <AlertaFormulario mensaje={error} />
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton
            variante="secundario"
            disabled={cancelando}
            onClick={() => {
              setConfirmando(false);
            }}
          >
            Volver
          </Boton>
          <Boton variante="peligro" cargando={cancelando} onClick={() => void cancelar()}>
            Sí, cancelar cobro automático
          </Boton>
        </div>
      </Dialogo>
    </Tarjeta>
  );
}
