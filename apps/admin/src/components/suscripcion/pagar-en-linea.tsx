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
import { guardarVuelta, leerVueltaGuardada, olvidarVuelta, type Vuelta } from './vuelta-guardada';

/** Pagar COREXA desde Mi suscripción: el botón y lo que pasa al volver de Mercado Pago. */

const MS_ENTRE_CONSULTAS = 3_000;
const CONSULTAS_MAXIMAS = 5;

/**
 * `sin_pago`: volvió sin número de pago (canceló) y no se vio ninguno tras consultar.
 * `sin_respuesta`: en ese mismo caso, pero no se pudo comprobar.
 */
type EstadoPago = RevisionPagoCorexa['estado'] | 'sin_pago' | 'sin_respuesta';

const TEXTO_AYUDA_BOTON =
  'Con tarjeta de crédito, débito o prepago de cualquier banco. No necesitas cuenta de Mercado Pago.';

/** Con qué se puede pagar con el botón, que la apunta con `aria-describedby`. */
export function AyudaPagarEnLinea({ id }: Readonly<{ id: string }>) {
  return (
    <p id={id} className="mt-2 text-sm text-text-muted">
      {TEXTO_AYUDA_BOTON}
    </p>
  );
}

export function BotonPagarEnLinea({
  variante,
  alConflicto,
  idAyuda,
}: Readonly<{
  variante: 'primario' | 'secundario';
  alConflicto: () => void;
  idAyuda: string;
}>) {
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
    <Boton
      variante={variante}
      cargando={abriendo}
      aria-describedby={idAyuda}
      onClick={() => void pagar()}
    >
      Pagar con Mercado Pago
    </Boton>
  );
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

/**
 * Cómo va el pago según la API. `estado` es `null` si ese cobro no existe y no hay nada que contar;
 * `consultado`, si esta consulta llegó a la API y la API pudo preguntarle a Mercado Pago.
 */
async function consultarPago({
  cobroId,
  pagoId,
  dicePagado,
}: Vuelta): Promise<{ estado: EstadoPago | null; consultado: boolean }> {
  try {
    const { estado, consultado } = await pedir(
      `/v1/suscripcion/pago-en-linea/${encodeURIComponent(cobroId)}/revisar`,
      {
        metodo: 'POST',
        cuerpo: pagoId === null ? {} : { pagoProveedorId: pagoId },
        esquema: esquemaRevisionPagoCorexa,
      },
    );
    // La confirmación puede ir atrasada respecto de lo que acaba de ver quien pagó.
    const visto = dicePagado && estado === 'rechazado' ? 'confirmando' : estado;
    return { estado: visto, consultado };
  } catch (error) {
    if (error instanceof ErrorApi && (error.estado === 400 || error.estado === 404)) {
      return { estado: null, consultado: true };
    }
    // Sin conexión o con demasiados intentos se sigue confirmando.
    return { estado: 'confirmando', consultado: false };
  }
}

/**
 * Al volver de Mercado Pago (`?cobro=…`) consulta el pago, hasta 5 veces mientras siga sin
 * confirmar, y deja la dirección limpia. Sin ella usa la vuelta guardada en el navegador.
 * `estado` es `null` si no se viene de pagar; `comprobarDeNuevo` repite las consultas.
 */
export function usePagoDeVuelta(alPagar: () => void) {
  const parametros = useSearchParams();
  const router = useRouter();
  // Se lee una sola vez: limpiar la dirección no corta ni repite la consulta. No produce
  // diferencias de hidratación: nada de esto se muestra antes de que cargue la suscripción.
  const [vuelta] = useState(() => {
    const nueva = leerVuelta(parametros);
    if (nueva === null) return leerVueltaGuardada();
    guardarVuelta(nueva);
    return nueva;
  });
  const [estado, setEstado] = useState<EstadoPago | null>(vuelta === null ? null : 'confirmando');
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    if (vuelta === null) return;
    let vigente = true;
    let espera: ReturnType<typeof setTimeout>;

    async function consultar(datos: Vuelta, numero: number) {
      const respuesta = await consultarPago(datos);
      if (!vigente) return;
      setEstado(respuesta.estado);
      if (respuesta.estado === 'pagado') alPagar();
      if (respuesta.estado !== 'confirmando') {
        // El resultado es final (o el cobro no existe): no hay nada más que recordar.
        olvidarVuelta(datos.cobroId);
        return;
      }
      if (numero >= CONSULTAS_MAXIMAS) {
        // Sin número de pago y sin aprobación no hay nada que esperar: puede intentarlo de nuevo,
        // pero solo si de verdad se comprobó.
        if (datos.pagoId === null && !datos.dicePagado) {
          setEstado(respuesta.consultado ? 'sin_pago' : 'sin_respuesta');
        }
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
  }, [vuelta, intento, alPagar, router]);

  function comprobarDeNuevo() {
    setEstado('confirmando');
    setIntento((anterior) => anterior + 1);
  }

  return { estado, comprobarDeNuevo };
}

const TEXTOS: Record<Exclude<EstadoPago, 'pagado' | 'rechazado'>, string> = {
  confirmando: 'Estamos confirmando tu pago. Puedes cerrar esta página: lo registraremos igual.',
  en_revision: TEXTO_PAGO_EN_REVISION,
  sin_pago:
    'No vimos un pago todavía. Si pagaste, lo registraremos igual; si no, puedes intentarlo de nuevo.',
  sin_respuesta:
    'No pudimos comprobar tu pago. Si pagaste, no pagues de nuevo: lo registraremos igual.',
};

export function ResultadoPago({
  estado,
  vigenteHasta,
  alComprobar,
}: Readonly<{ estado: EstadoPago; vigenteHasta: string | null; alComprobar?: () => void }>) {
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
      {estado === 'sin_respuesta' && alComprobar !== undefined && (
        <span className="mt-2 block">
          <Boton variante="secundario" onClick={alComprobar}>
            Comprobar de nuevo
          </Boton>
        </span>
      )}
    </output>
  );
}
