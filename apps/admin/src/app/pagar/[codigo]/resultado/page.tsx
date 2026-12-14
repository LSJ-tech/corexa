'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { PagoRechazado, revisarPago } from '@/components/cobro-en-linea/pagar-api';
import { CLASE_ENLACE, PaginaPublica } from '@/components/pagina-publica';

/** Mientras se confirma, se vuelve a consultar cada 5 segundos, hasta 1 minuto. */
const MS_ENTRE_CONSULTAS = 5_000;
const CONSULTAS_MAXIMAS = 1 + 60_000 / MS_ENTRE_CONSULTAS;

type Vista = 'aplicado' | 'confirmando' | 'rechazado' | 'no_disponible';

const TITULOS: Record<Vista, string> = {
  aplicado: 'Pago recibido',
  confirmando: 'Estamos confirmando tu pago',
  rechazado: 'No se pudo cobrar',
  no_disponible: 'El pago en línea no está disponible.',
};

/** Mercado Pago escribe "null" cuando no tiene el dato. */
const dato = (valor: string | null) => (valor === 'null' || valor === '' ? null : valor);

/**
 * A donde vuelve el socio desde Mercado Pago. Lo que diga la dirección no se da por cierto: la
 * API consulta el pago del cobro (`external_reference`, con `payment_id` como pista) antes de
 * responder. Lo único que se toma de ella: si dice que se aprobó, no se le dice que no se pudo
 * cobrar ni se le invita a pagar de nuevo.
 */
function Resultado() {
  const { codigo } = useParams<{ codigo: string }>();
  // Sin un cobro en la dirección (o con "null", si no se llegó a pagar) no hay qué consultar.
  const parametros = useSearchParams();
  const cobroId = dato(parametros.get('external_reference'));
  const pagoId = dato(parametros.get('payment_id'));
  const dicePagado = [parametros.get('status'), parametros.get('collection_status')].includes(
    'approved',
  );
  const [vista, setVista] = useState<Vista>('confirmando');
  const [agotado, setAgotado] = useState(false);

  useEffect(() => {
    document.title = 'Resultado de mi pago · Corexa Gym';
    if (cobroId === null) return;
    let vigente = true;
    let espera: ReturnType<typeof setTimeout> | undefined;

    async function consultar(id: string, numero: number) {
      let siguiente: Vista = 'confirmando';
      try {
        siguiente = await revisarPago(codigo, id, pagoId);
      } catch (error) {
        // Sin conexión o con demasiados intentos se sigue confirmando.
        if (error instanceof PagoRechazado && error.estado === 404) siguiente = 'no_disponible';
      }
      // La confirmación puede ir atrasada respecto de lo que acaba de ver el socio.
      if (dicePagado && siguiente === 'rechazado') siguiente = 'confirmando';
      if (!vigente) return;
      setVista(siguiente);
      if (siguiente !== 'confirmando') return;
      if (numero >= CONSULTAS_MAXIMAS) {
        setAgotado(true);
        return;
      }
      espera = setTimeout(() => void consultar(id, numero + 1), MS_ENTRE_CONSULTAS);
    }

    void consultar(cobroId, 1);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [codigo, cobroId, pagoId, dicePagado]);

  const sinCobro: Vista = dicePagado ? 'confirmando' : 'rechazado';
  const actual: Vista = cobroId === null ? sinCobro : vista;
  // Sin un cobro no hay nada que esperar.
  const sinEspera = agotado || cobroId === null;

  return (
    <PaginaPublica titulo={TITULOS[actual]}>
      <div aria-live="polite">
        {actual === 'aplicado' && <p>Gracias. Tu pago quedó registrado.</p>}
        {actual === 'confirmando' && (
          <p aria-busy={!sinEspera}>
            {sinEspera
              ? 'Si ya pagaste, no pagues de nuevo. Tu gimnasio puede revisarlo.'
              : 'Puede tardar hasta un minuto.'}
          </p>
        )}
      </div>
      {actual === 'rechazado' && (
        <Link href={`/pagar/${encodeURIComponent(codigo)}`} className={CLASE_ENLACE}>
          Volver a intentar
        </Link>
      )}
    </PaginaPublica>
  );
}

export default function PaginaResultado() {
  return (
    <Suspense fallback={<PaginaPublica titulo={TITULOS.confirmando}>{null}</PaginaPublica>}>
      <Resultado />
    </Suspense>
  );
}
