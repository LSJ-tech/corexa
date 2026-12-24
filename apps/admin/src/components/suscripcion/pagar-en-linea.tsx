'use client';

import {
  esquemaRevisionPagoCorexa,
  esquemaUrlPago,
  formatearFecha,
  TEXTO_PAGO_EN_REVISION,
  type FechaISO,
  type RevisionPagoCorexa,
} from '@corexa/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { datoDeMercadoPago } from '@/components/cobro-en-linea/pagar-api';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { ErrorApi, pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';

/** Pagar COREXA desde Mi suscripción: el botón y lo que pasa al volver de Mercado Pago. */

const MS_ENTRE_CONSULTAS = 3_000;
const CONSULTAS_MAXIMAS = 5;

/** `sin_pago`: volvió sin número de pago (canceló) y no se vio ninguno tras consultar. */
type EstadoPago = RevisionPagoCorexa['estado'] | 'sin_pago';

export function BotonPagarEnLinea({
  variante,
  alConflicto,
}: Readonly<{ variante: 'primario' | 'secundario'; alConflicto: () => void }>) {
  const { avisar } = useAvisos();
  const [abriendo, setAbriendo] = useState(false);

  async function pagar() {
    setAbriendo(true);
    try {
      const { urlPago } = await pedir('/v1/suscripcion/pago-en-linea', {
        metodo: 'POST',
        esquema: esquemaUrlPago,
      });
      // Se sale del panel: el botón sigue ocupado para que no se apriete dos veces.
      window.location.assign(urlPago);
    } catch (error) {
      avisar(erroresDeApi(error).general ?? 'No se pudo abrir Mercado Pago.', 'error');
      setAbriendo(false);
      // 409: lo que se ve ya no es lo que hay (se apagó, avisó una transferencia, está en revisión).
      if (error instanceof ErrorApi && error.estado === 409) alConflicto();
    }
  }

  return (
    <Boton variante={variante} cargando={abriendo} onClick={() => void pagar()}>
      Pagar con Mercado Pago
    </Boton>
  );
}

interface Vuelta {
  cobroId: string;
  pagoId: string | null;
  /** Mercado Pago dijo en la dirección que se aprobó. */
  dicePagado: boolean;
}

function leerVuelta(parametros: URLSearchParams): Vuelta | null {
  const cobroId = datoDeMercadoPago(parametros.get('cobro'));
  if (cobroId === null) return null;
  return {
    cobroId,
    pagoId: datoDeMercadoPago(parametros.get('payment_id')),
    dicePagado: [parametros.get('status'), parametros.get('collection_status')].includes(
      'approved',
    ),
  };
}

/** Cómo va el pago según la API. `null`: ese cobro no existe y no hay nada que contar. */
async function consultarPago({ cobroId, pagoId, dicePagado }: Vuelta): Promise<EstadoPago | null> {
  try {
    const { estado } = await pedir(
      `/v1/suscripcion/pago-en-linea/${encodeURIComponent(cobroId)}/revisar`,
      {
        metodo: 'POST',
        cuerpo: pagoId === null ? {} : { pagoProveedorId: pagoId },
        esquema: esquemaRevisionPagoCorexa,
      },
    );
    // La confirmación puede ir atrasada respecto de lo que acaba de ver quien pagó.
    return dicePagado && estado === 'rechazado' ? 'confirmando' : estado;
  } catch (error) {
    if (error instanceof ErrorApi && (error.estado === 400 || error.estado === 404)) return null;
    // Sin conexión o con demasiados intentos se sigue confirmando.
    return 'confirmando';
  }
}

/**
 * Al volver de Mercado Pago (`?cobro=…`) consulta el pago, hasta 5 veces mientras siga sin
 * confirmar, y deja la dirección limpia. `null` si no se viene de pagar.
 */
export function usePagoDeVuelta(alPagar: () => void): EstadoPago | null {
  const parametros = useSearchParams();
  const router = useRouter();
  // Se lee una sola vez: limpiar la dirección no corta ni repite la consulta.
  const [vuelta] = useState(() => leerVuelta(parametros));
  const [estado, setEstado] = useState<EstadoPago | null>(vuelta === null ? null : 'confirmando');

  useEffect(() => {
    if (vuelta === null) return;
    let vigente = true;
    let espera: ReturnType<typeof setTimeout>;

    async function consultar(datos: Vuelta, numero: number) {
      const respuesta = await consultarPago(datos);
      if (!vigente) return;
      setEstado(respuesta);
      if (respuesta === 'pagado') alPagar();
      if (respuesta !== 'confirmando') return;
      if (numero >= CONSULTAS_MAXIMAS) {
        // Sin número de pago y sin aprobación no hay nada que esperar: puede intentarlo de nuevo.
        if (datos.pagoId === null && !datos.dicePagado) setEstado('sin_pago');
        return;
      }
      espera = setTimeout(() => void consultar(datos, numero + 1), MS_ENTRE_CONSULTAS);
    }

    // En un temporizador: si React repite el efecto (desarrollo), la primera vez se cancela
    // antes de consultar.
    espera = setTimeout(() => {
      router.replace('/suscripcion', { scroll: false });
      void consultar(vuelta, 1);
    });
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [vuelta, alPagar, router]);

  return estado;
}

const TEXTOS: Record<Exclude<EstadoPago, 'pagado' | 'rechazado'>, string> = {
  confirmando: 'Estamos confirmando tu pago. Puedes cerrar esta página: lo registraremos igual.',
  en_revision: TEXTO_PAGO_EN_REVISION,
  sin_pago:
    'No vimos un pago todavía. Si pagaste, lo registraremos igual; si no, puedes intentarlo de nuevo.',
};

export function ResultadoPago({
  estado,
  vigenteHasta,
}: Readonly<{ estado: EstadoPago; vigenteHasta: string | null }>) {
  if (estado === 'rechazado') {
    return (
      <p
        role="alert"
        className="rounded-control bg-estado-vencido-fondo px-3 py-2 text-sm font-medium text-estado-vencido"
      >
        Mercado Pago no aprobó el pago. Puedes intentarlo de nuevo.
      </p>
    );
  }
  return (
    <output className="block rounded-control bg-brand-tinte px-3 py-2 text-sm font-medium text-text-titulo">
      {estado === 'pagado'
        ? `Recibimos tu pago. Tu plan está pagado hasta el ${formatearFecha(vigenteHasta as FechaISO)}.`
        : TEXTOS[estado]}
    </output>
  );
}
