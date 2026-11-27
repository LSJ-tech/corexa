'use client';

import { esquemaPlan, esquemaSocioDetalle } from '@corexa/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { z } from 'zod';
import { FormularioSocio } from '@/components/formulario-socio';
import { useAvisos } from '@/components/ui/avisos';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina, Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';

export default function NuevoSocio() {
  const router = useRouter();
  const { avisar } = useAvisos();
  const planes = useConsulta(
    () => pedir('/v1/planes', { esquema: z.object({ planes: z.array(esquemaPlan) }) }),
    'planes',
  );

  useEffect(() => {
    document.title = 'Nuevo socio · COREXA Gym';
  }, []);

  const hayPlanes = planes.datos !== null && planes.datos.planes.some((p) => p.activo);

  return (
    <>
      <EncabezadoPagina titulo="Nuevo socio" />
      {planes.cargando && <Esqueleto filas={4} />}
      {planes.error !== null && (
        <ErrorCarga mensaje={planes.error.message} reintentar={planes.recargar} />
      )}
      {planes.datos !== null && !hayPlanes && (
        <EstadoVacio
          titulo="Primero crea un plan"
          descripcion="Cada socio parte con una membresía, y para eso necesitas al menos un plan activo."
          accion={
            <Link href="/planes" className="font-semibold text-brand-primary underline">
              Ir a planes
            </Link>
          }
        />
      )}
      {planes.datos !== null && hayPlanes && (
        <Tarjeta>
          <FormularioSocio
            planes={planes.datos.planes}
            alCancelar={() => {
              router.push('/socios');
            }}
            alGuardar={async (datos) => {
              const { socio } = await pedir('/v1/socios', {
                metodo: 'POST',
                cuerpo: datos,
                esquema: z.object({ socio: esquemaSocioDetalle }),
              });
              avisar(`${socio.nombre} ${socio.apellido} quedó registrado.`);
              router.push(`/socios/${socio.id}`);
            }}
          />
        </Tarjeta>
      )}
    </>
  );
}
