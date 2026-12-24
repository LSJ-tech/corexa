'use client';

import { esquemaEstadoCobroEnLinea, esquemaEstadoCuentaCorexa } from '@corexa/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';

/** La cuenta de un gimnasio y la de COREXA vuelven a la misma dirección, registrada en Mercado Pago. */
const DESTINOS = {
  gimnasio: {
    api: '/v1/cobro-en-linea/conexion/vuelta',
    esquema: esquemaEstadoCobroEnLinea,
    pagina: '/configuracion',
    exito: 'Conectamos tu cuenta de Mercado Pago. Ahora puedes encender el cobro en línea.',
  },
  plataforma: {
    api: '/v1/plataforma/pago-corexa/conexion/vuelta',
    esquema: esquemaEstadoCuentaCorexa,
    pagina: '/planes-comerciales',
    exito: 'Conectamos tu cuenta de Mercado Pago. Ahora puedes encender los pagos en línea.',
  },
};

/** A donde vuelve Mercado Pago: se confirma la conexión y se regresa a donde se pidió. */
function Conectando() {
  const parametros = useSearchParams();
  const router = useRouter();
  const { avisar } = useAvisos();
  const { usuario } = useSesion();
  // El state sirve una sola vez: no se debe enviar dos veces aunque el efecto se repita.
  const enviado = useRef(false);

  useEffect(() => {
    document.title = 'Conectando Mercado Pago · Corexa Gym';
    // Sin la sesión cargada no se sabe de quién es la conexión.
    if (usuario === null || enviado.current) return;
    enviado.current = true;
    const destino = usuario.rol === 'superadmin' ? DESTINOS.plataforma : DESTINOS.gimnasio;
    const code = parametros.get('code');
    const state = parametros.get('state');
    if (code === null || state === null) {
      avisar('No se pudo conectar Mercado Pago. Vuelve a intentarlo.', 'error');
      router.replace(destino.pagina);
      return;
    }
    pedir<unknown>(destino.api, {
      metodo: 'POST',
      cuerpo: { code, state },
      esquema: destino.esquema,
    })
      .then(() => {
        avisar(destino.exito);
      })
      .catch((error: unknown) => {
        avisar(erroresDeApi(error).general ?? 'No se pudo conectar Mercado Pago.', 'error');
      })
      .finally(() => {
        router.replace(destino.pagina);
      });
  }, [parametros, router, avisar, usuario]);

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
