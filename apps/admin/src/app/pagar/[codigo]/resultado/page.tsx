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

/**
 * A donde vuelve el socio desde Mercado Pago. Lo que diga la dirección no se da por cierto: la
 * API consulta el pago del cobro (`external_reference`) antes de responder.
 */
function Resultado() {
  const { codigo } = useParams<{ codigo: string }>();
  // Sin un cobro en la dirección (o con "null", si no se llegó a pagar) no hay qué consultar.
  const referencia = useSearchParams().get('external_reference');
  const cobroId = referencia === 'null' || referencia === '' ? null : referencia;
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
        siguiente = await revisarPago(codigo, id);
      } catch (error) {
        // Sin conexión o con demasiados intentos se sigue confirmando.
        if (error instanceof PagoRechazado && error.estado === 404) siguiente = 'no_disponible';
      }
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
  }, [codigo, cobroId]);

  const actual: Vista = cobroId === null ? 'rechazado' : vista;

  return (
    <PaginaPublica titulo={TITULOS[actual]}>
      <div aria-live="polite">
        {actual === 'aplicado' && <p>Gracias. Tu pago quedó registrado.</p>}
        {actual === 'confirmando' && (
          <p aria-busy={!agotado}>
            {agotado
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
