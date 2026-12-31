'use client';

import { esquemaEstadoMisDatos } from '@corexa/shared';
import { useParams } from 'next/navigation';
import { AvisoDeEnlace } from '@/components/legal/aviso-de-enlace';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

/** El aviso de privacidad, abierto desde "Actualiza tus datos". */
export default function PaginaPrivacidadMisDatos() {
  const { codigo } = useParams<{ codigo: string }>();
  const { datos, ...consulta } = useConsulta(
    () => pedir(`/v1/mis-datos/${encodeURIComponent(codigo)}`, { esquema: esquemaEstadoMisDatos }),
    codigo,
  );

  return <AvisoDeEnlace gimnasio={datos?.gimnasio ?? null} {...consulta} />;
}
