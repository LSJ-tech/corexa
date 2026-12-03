'use client';

import {
  esquemaResumenDashboard,
  tienePermiso,
  type FechaISO,
  type ResumenDashboard,
} from '@corexa/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Atencion } from '@/components/dashboard/atencion';
import { EstadoDeCobranza } from '@/components/dashboard/cartera';
import { EsqueletoResumen } from '@/components/dashboard/esqueleto';
import { fechaLarga, plural } from '@/components/dashboard/formato';
import { GraficoIngresos, PagosPorMedio } from '@/components/dashboard/ingresos';
import { UltimasLlegadas } from '@/components/dashboard/llegadas';
import {
  ListaPorCobrar,
  TotalesPorCobrar,
  type PestanaPorCobrar,
} from '@/components/dashboard/por-cobrar';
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

/** Primero a quién cobrarle; al costado, lo cobrado, la cartera y las llegadas. */
function Resumen({
  datos,
  conAsistencia,
  puedeCobrar,
  gimnasio,
}: Readonly<{
  datos: ResumenDashboard;
  conAsistencia: boolean;
  puedeCobrar: boolean;
  gimnasio: string;
}>) {
  const { finanzas } = datos;
  const [pestana, setPestana] = useState<PestanaPorCobrar>('todos');
  return (
    <div className="flex flex-col gap-4">
      <TotalesPorCobrar datos={datos} elegida={pestana} alElegir={setPestana} />
      <Atencion datos={datos} />
      <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-2">
          <ListaPorCobrar pestana={pestana} gimnasio={gimnasio} puedeCobrar={puedeCobrar} />
          <ProximosVencimientos datos={datos} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {finanzas !== null && (
            <GraficoIngresos
              finanzas={finanzas}
              hoy={datos.hoy as FechaISO}
              atrasado={datos.renovacionesPendientes}
            />
          )}
          <EstadoDeCobranza datos={datos} />
          {conAsistencia && <UltimasLlegadas asistencia={datos.asistencia} />}
          {finanzas !== null && <PagosPorMedio porMedio={finanzas.porMedio} hoy={datos.hoy} />}
        </div>
      </div>
    </div>
  );
}

function descripcionDe(datos: ResumenDashboard): string {
  const { por_vencer, vencido, moroso } = datos.porEstado;
  const cantidad = por_vencer + vencido + moroso;
  if (cantidad === 0) return 'No hay nadie por cobrar.';
  return `Hay ${plural(cantidad, 'socio', 'socios')} por cobrar.`;
}

export default function Inicio() {
  const { usuario } = useSesion();
  const router = useRouter();
  const esSuperadmin = usuario?.rol === 'superadmin';

  useEffect(() => {
    document.title = 'Inicio · Corexa Gym';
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
        titulo={datos === null ? 'Inicio' : fechaLarga(datos.hoy)}
        descripcion={datos === null ? 'Calculado al día de hoy.' : descripcionDe(datos)}
        acciones={ACCIONES}
      />
      {cargando && <EsqueletoResumen />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <Resumen
          datos={datos}
          conAsistencia={usuario !== null && tienePermiso(usuario.rol, 'asistencia.ver')}
          puedeCobrar={usuario !== null && tienePermiso(usuario.rol, 'pagos.registrar')}
          gimnasio={usuario?.gimnasio?.nombre ?? ''}
        />
      )}
    </>
  );
}
