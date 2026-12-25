'use client';

import { esquemaCantidadEnvios, tienePermiso } from '@corexa/shared';
import Link from 'next/link';
import { clasesBoton } from '@/components/ui/boton';
import { pedir } from '@/lib/api';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

function EnlaceConContador() {
  // Si el contador no carga, el enlace queda sin número.
  const { datos } = useConsulta(
    () => pedir('/v1/datos-socio/cantidad', { esquema: esquemaCantidadEnvios }),
    'datos-por-aprobar',
  );
  return (
    // En celular va al final, para que los otros botones sigan juntos en su fila.
    <Link href="/socios/datos" className={clasesBoton('secundario', 'order-last sm:order-none')}>
      <span>Datos por aprobar</span>{' '}
      {datos !== null && (
        <span className="cifras rounded-full bg-brand-tinte px-2 py-0.5 text-xs text-brand-primary">
          {datos.porAprobar}
        </span>
      )}
    </Link>
  );
}

/** En Socios, solo con la función encendida y para quien puede revisar. */
export function EnlaceDatosPorAprobar() {
  const { usuario } = useSesion();
  const visible =
    usuario?.gimnasio?.actualizarDatos === true && tienePermiso(usuario.rol, 'datos_socio.revisar');
  return visible ? <EnlaceConContador /> : null;
}
