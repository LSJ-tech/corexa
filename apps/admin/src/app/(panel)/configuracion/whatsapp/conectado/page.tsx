'use client';

import { esquemaEstadoWhatsapp, esquemaVueltaWhatsapp } from '@corexa/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { clasesBoton } from '@/components/ui/boton';
import { AlertaFormulario, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar } from '@/lib/formularios';

const NO_SE_PUDO = 'No pudimos completar la conexión. Vuelve a intentarlo desde Configuración.';

/**
 * A donde vuelve `conectar.corexa.cl`, con los datos en el fragmento: se termina la conexión con
 * la sesión del administrador y se regresa a Configuración.
 */
export default function PaginaConectadoWhatsapp() {
  const router = useRouter();
  const { avisar } = useAvisos();
  const [error, setError] = useState<string | null>(null);
  // El permiso sirve una sola vez: no se debe enviar dos veces aunque el efecto se repita.
  const enviado = useRef(false);

  useEffect(() => {
    document.title = 'Conectando WhatsApp · Corexa Gym';
    if (enviado.current) return;
    enviado.current = true;
    const datos = Object.fromEntries(new URLSearchParams(globalThis.location.hash.slice(1)));
    // Antes de cualquier llamada: el código de Meta no queda en la dirección ni en el historial.
    globalThis.history.replaceState(null, '', globalThis.location.pathname);

    if (datos.cancelado !== undefined) {
      avisar('Cancelaste la conexión de WhatsApp. Puedes intentarlo cuando quieras.');
      router.replace('/configuracion');
      return;
    }
    const vuelta = validar(esquemaVueltaWhatsapp, datos);
    const conectar = vuelta.ok
      ? pedir('/v1/whatsapp/conexion/vuelta', {
          metodo: 'POST',
          cuerpo: vuelta.datos,
          esquema: esquemaEstadoWhatsapp,
        })
      : Promise.reject(new Error(NO_SE_PUDO));
    conectar
      .then(() => {
        avisar('Conectamos tu número de WhatsApp.');
        router.replace('/configuracion');
      })
      .catch((error_: unknown) => {
        setError(vuelta.ok ? erroresDeApi(error_).general : NO_SE_PUDO);
      });
  }, [router, avisar]);

  if (error === null) {
    return (
      <>
        <EncabezadoPagina titulo="Conectando WhatsApp" descripcion="Un momento, por favor." />
        <Esqueleto filas={2} />
      </>
    );
  }
  return (
    <>
      <EncabezadoPagina titulo="No se conectó WhatsApp" />
      <div className="flex max-w-xl flex-col items-start gap-4">
        <AlertaFormulario mensaje={error} />
        <Link href="/configuracion" className={clasesBoton('secundario')}>
          Volver a Configuración
        </Link>
      </div>
    </>
  );
}
