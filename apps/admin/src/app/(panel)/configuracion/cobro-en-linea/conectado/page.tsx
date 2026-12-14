'use client';

import { esquemaEstadoCobroEnLinea } from '@corexa/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';

/** A donde vuelve Mercado Pago: se confirma la conexión y se regresa a Configuración. */
function Conectando() {
  const parametros = useSearchParams();
  const router = useRouter();
  const { avisar } = useAvisos();
  // El state sirve una sola vez: no se debe enviar dos veces aunque el efecto se repita.
  const enviado = useRef(false);

  useEffect(() => {
    document.title = 'Conectando Mercado Pago · Corexa Gym';
    if (enviado.current) return;
    enviado.current = true;
    const code = parametros.get('code');
    const state = parametros.get('state');
    if (code === null || state === null) {
      avisar('No se pudo conectar Mercado Pago. Vuelve a intentarlo.', 'error');
      router.replace('/configuracion');
      return;
    }
    pedir('/v1/cobro-en-linea/conexion/vuelta', {
      metodo: 'POST',
      cuerpo: { code, state },
      esquema: esquemaEstadoCobroEnLinea,
    })
      .then(() => {
        avisar('Conectamos tu cuenta de Mercado Pago. Ahora puedes encender el cobro en línea.');
      })
      .catch((error: unknown) => {
        avisar(erroresDeApi(error).general ?? 'No se pudo conectar Mercado Pago.', 'error');
      })
      .finally(() => {
        router.replace('/configuracion');
      });
  }, [parametros, router, avisar]);

  return (
    <>
      <EncabezadoPagina titulo="Conectando Mercado Pago" descripcion="Un momento, por favor." />
      <Esqueleto filas={2} />
    </>
  );
}

export default function PaginaConectado() {
  return (
    <Suspense fallback={<Esqueleto filas={2} />}>
      <Conectando />
    </Suspense>
  );
}
