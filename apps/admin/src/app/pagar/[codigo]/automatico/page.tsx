'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PagoRechazado, revisarInscripcion } from '@/components/cobro-en-linea/pagar-api';
import { CLASE_ENLACE, PaginaPublica } from '@/components/pagina-publica';

/** Mientras se confirma, se vuelve a consultar cada 5 segundos, hasta 1 minuto. */
const MS_ENTRE_CONSULTAS = 5_000;
const CONSULTAS_MAXIMAS = 1 + 60_000 / MS_ENTRE_CONSULTAS;

type Vista = 'activado' | 'confirmando' | 'no_activado' | 'no_disponible';

const TITULOS: Record<Vista, string> = {
  activado: 'Cobro automático activado',
  confirmando: 'Estamos confirmando tu inscripción',
  no_activado: 'No se pudo activar',
  no_disponible: 'El pago en línea no está disponible.',
};

/**
 * A donde vuelve el socio desde Mercado Pago después de inscribir su tarjeta. Nada de lo que diga
 * la dirección se da por cierto: la API le pregunta a Mercado Pago cómo quedó la inscripción antes
 * de responder. Mientras Mercado Pago no lo confirme no se dice que falló: se sigue confirmando.
 */
export default function PaginaResultadoAutomatico() {
  const { codigo } = useParams<{ codigo: string }>();
  const [vista, setVista] = useState<Vista>('confirmando');
  const [agotado, setAgotado] = useState(false);

  useEffect(() => {
    document.title = 'Cobro automático · Corexa Gym';
    let vigente = true;
    let espera: ReturnType<typeof setTimeout> | undefined;

    async function consultar(numero: number) {
      let siguiente: Vista = 'confirmando';
      try {
        siguiente = await revisarInscripcion(codigo);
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
      espera = setTimeout(() => void consultar(numero + 1), MS_ENTRE_CONSULTAS);
    }

    void consultar(1);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [codigo]);

  const enlace = `/pagar/${encodeURIComponent(codigo)}`;
  return (
    <PaginaPublica titulo={TITULOS[vista]}>
      <div aria-live="polite">
        {vista === 'activado' && (
          <p>
            Listo. Se cobrará solo en tu tarjeta en cada vencimiento, hasta que lo canceles. Puedes
            hacerlo cuando quieras desde tu enlace de pago.
          </p>
        )}
        {vista === 'confirmando' && (
          <p aria-busy={!agotado}>
            {agotado
              ? 'Todavía no vemos tu inscripción. Si ya autorizaste tu tarjeta en Mercado Pago, espera unos minutos y revisa tu enlace de pago: no la inscribas de nuevo. Si no la autorizaste, puedes volver a intentarlo desde ahí.'
              : 'Puede tardar hasta un minuto.'}
          </p>
        )}
        {vista === 'no_activado' && (
          <p>No quedó inscrita tu tarjeta, así que no se cobrará nada automáticamente.</p>
        )}
      </div>
      {vista === 'activado' && (
        <Link href={enlace} className={CLASE_ENLACE}>
          Ver mi cobro automático
        </Link>
      )}
      {vista === 'no_activado' && (
        <Link href={enlace} className={CLASE_ENLACE}>
          Volver a intentar
        </Link>
      )}
      {vista === 'confirmando' && agotado && (
        <Link href={enlace} className={CLASE_ENLACE}>
          Volver a mi enlace de pago
        </Link>
      )}
    </PaginaPublica>
  );
}
