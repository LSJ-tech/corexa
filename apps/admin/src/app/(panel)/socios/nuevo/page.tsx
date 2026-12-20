'use client';

import {
  esquemaInvitacionDisponible,
  esquemaPlan,
  esquemaRespuestaAltaSocio,
} from '@corexa/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { z } from 'zod';
import { FormularioSocio } from '@/components/formulario-socio';
import { useAvisos } from '@/components/ui/avisos';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina, Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { avisoDeInvitacionEnAlta } from '@/lib/invitacion-automatica';
import { useConsulta } from '@/lib/usar-consulta';

export default function NuevoSocio() {
  const router = useRouter();
  const { avisar } = useAvisos();
  const planes = useConsulta(
    () => pedir('/v1/planes', { esquema: z.object({ planes: z.array(esquemaPlan) }) }),
    'planes',
  );

  // Si no se puede saber, la casilla de invitar simplemente no se ofrece.
  const cobroAutomatico = useConsulta(
    () =>
      pedir('/v1/socios/cobro-automatico/disponible', {
        esquema: esquemaInvitacionDisponible,
      }).catch(() => ({ disponible: false })),
    'cobro-automatico-disponible',
  );

  useEffect(() => {
    document.title = 'Nuevo socio · Corexa Gym';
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
            ofreceCobroAutomatico={cobroAutomatico.datos?.disponible === true}
            alCancelar={() => {
              router.push('/socios');
            }}
            alGuardar={async (datos) => {
              const { socio, invitacionCobroAutomatico } = await pedir('/v1/socios', {
                metodo: 'POST',
                cuerpo: datos,
                esquema: esquemaRespuestaAltaSocio,
              });
              avisar(`${socio.nombre} ${socio.apellido} quedó registrado.`);
              if (invitacionCobroAutomatico !== undefined) {
                const { texto, tipo } = avisoDeInvitacionEnAlta(invitacionCobroAutomatico);
                avisar(texto, tipo);
              }
              router.push(`/socios/${socio.id}`);
            }}
          />
        </Tarjeta>
      )}
    </>
  );
}
