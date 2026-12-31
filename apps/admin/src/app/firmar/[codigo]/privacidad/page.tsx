'use client';

import { esquemaEstadoFirma, MENSAJE_ENLACE_NO_DISPONIBLE } from '@corexa/shared';
import { useParams } from 'next/navigation';
import { AvisoDeEnlace } from '@/components/legal/aviso-de-enlace';
import { ErrorApi, pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

/** El aviso de privacidad, abierto desde la página donde el adulto autoriza. */
export default function PaginaPrivacidadFirmar() {
  const { codigo } = useParams<{ codigo: string }>();
  const { datos, error, ...consulta } = useConsulta(
    () => pedir(`/v1/firmar/${encodeURIComponent(codigo)}`, { esquema: esquemaEstadoFirma }),
    codigo,
  );
  const sinEnlace =
    datos?.tipo === 'no_disponible'
      ? new ErrorApi(404, 'NO_DISPONIBLE', MENSAJE_ENLACE_NO_DISPONIBLE)
      : null;

  return (
    <AvisoDeEnlace
      gimnasio={datos?.tipo === 'pide_rut' ? datos.gimnasio : null}
      error={error ?? sinEnlace}
      {...consulta}
    />
  );
}
