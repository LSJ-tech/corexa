'use client';

import { esquemaResumenDashboard } from '@corexa/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { fechaLarga } from '@/components/dashboard/formato';
import { Indicadores } from '@/components/dashboard/indicadores';
import { GraficoIngresos, PagosPorMedio } from '@/components/dashboard/ingresos';
import {
  Alertas,
  EstadoDeCobranza,
  ProximosVencimientos,
} from '@/components/dashboard/seguimiento';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

const ACCIONES = (
  <>
    <Link
      href="/socios"
      className="inline-flex min-h-11 items-center rounded-control border border-borde bg-white px-4 text-sm font-semibold text-text-titulo"
    >
      Registrar pago
    </Link>
    <Link
      href="/socios/nuevo"
      className="inline-flex min-h-11 items-center rounded-control bg-brand-primary px-4 text-sm font-semibold text-white hover:bg-brand-primary-hover"
    >
      + Nuevo socio
    </Link>
  </>
);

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
        descripcion={datos === null ? 'Calculado al día de hoy.' : `Al ${fechaLarga(datos.hoy)}.`}
        acciones={ACCIONES}
      />
      {cargando && <Esqueleto filas={5} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <div className="flex flex-col gap-4">
          <Indicadores datos={datos} />
          <div className="grid gap-4 lg:grid-cols-3">
            {datos.finanzas !== null && <GraficoIngresos meses={datos.finanzas.meses} />}
            <EstadoDeCobranza datos={datos} />
            <ProximosVencimientos datos={datos} />
            <div className="flex flex-col gap-4">
              <Alertas datos={datos} />
              {datos.finanzas !== null && (
                <PagosPorMedio porMedio={datos.finanzas.porMedio} hoy={datos.hoy} />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
