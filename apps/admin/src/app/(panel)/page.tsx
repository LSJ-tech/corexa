'use client';

import { esquemaResumenDashboard, tienePermiso, type ResumenDashboard } from '@corexa/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Atencion } from '@/components/dashboard/atencion';
import { EstadoDeCobranza } from '@/components/dashboard/cartera';
import { EsqueletoResumen } from '@/components/dashboard/esqueleto';
import { fechaLarga } from '@/components/dashboard/formato';
import { Indicadores } from '@/components/dashboard/indicadores';
import { GraficoIngresos, PagosPorMedio } from '@/components/dashboard/ingresos';
import { UltimasLlegadas } from '@/components/dashboard/llegadas';
import { ProximosVencimientos } from '@/components/dashboard/vencimientos';
import { clasesBoton } from '@/components/ui/boton';
import { ErrorCarga } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

const ACCIONES = (
  <>
    <Link href="/socios" className={clasesBoton('secundario')}>
      Registrar pago
    </Link>
    <Link href="/socios/nuevo" className={clasesBoton('primario')}>
      Nuevo socio
    </Link>
  </>
);

/**
 * De arriba hacia abajo por urgencia: las cifras y la cartera, lo que hay que resolver y
 * después el detalle.
 */
function Resumen({
  datos,
  conAsistencia,
}: Readonly<{ datos: ResumenDashboard; conAsistencia: boolean }>) {
  const { finanzas } = datos;
  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-hidden rounded-tarjeta border border-borde bg-white">
        <Indicadores datos={datos} />
        <EstadoDeCobranza datos={datos} />
      </div>
      <Atencion datos={datos} />
      <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-2">
          {finanzas !== null && <GraficoIngresos meses={finanzas.meses} />}
          <ProximosVencimientos datos={datos} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {conAsistencia && <UltimasLlegadas />}
          {finanzas !== null && <PagosPorMedio porMedio={finanzas.porMedio} hoy={datos.hoy} />}
        </div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { usuario } = useSesion();
  const router = useRouter();
  const esSuperadmin = usuario?.rol === 'superadmin';

  useEffect(() => {
    document.title = 'Dashboard · COREXA Gym';
    if (esSuperadmin) router.replace('/gimnasios');
  }, [esSuperadmin, router]);

  const { datos, error, cargando, recargar } = useConsulta(
    () =>
      esSuperadmin
        ? Promise.resolve(null)
        : pedir('/v1/dashboard', { esquema: esquemaResumenDashboard }),
    `dashboard-${String(esSuperadmin)}`,
  );

  return (
    <>
      <EncabezadoPagina
        titulo="Resumen del gimnasio"
        descripcion={
          datos === null
            ? 'Calculado al día de hoy.'
            : `${fechaLarga(datos.hoy)}. Cobranza y actividad de hoy.`
        }
        acciones={ACCIONES}
      />
      {cargando && <EsqueletoResumen />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <Resumen
          datos={datos}
          conAsistencia={usuario !== null && tienePermiso(usuario.rol, 'asistencia.ver')}
        />
      )}
    </>
  );
}
