'use client';

import { esquemaResumenDashboard } from '@corexa/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina, Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

const ESTADOS = [
  'al_dia',
  'por_vencer',
  'vencido',
  'moroso',
  'congelado',
  'sin_membresia',
] as const;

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
        titulo="Dashboard"
        descripcion="Estado de cobranza de los socios activos, calculado al día de hoy. Los inactivos se cuentan aparte."
      />
      {cargando && <Esqueleto filas={3} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && (
        <div className="flex flex-col gap-6">
          <Tarjeta>
            <p className="text-sm text-text-muted">Socios activos</p>
            <p className="cifras mt-1 font-display text-4xl font-bold text-text-titulo">
              {datos.sociosActivos}
            </p>
          </Tarjeta>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {ESTADOS.map((estado) => (
              <Link
                key={estado}
                href={`/socios?estado=${estado}`}
                className="flex flex-col items-start gap-3 rounded-tarjeta bg-white p-4 shadow-tarjeta transition-shadow hover:shadow-flotante"
              >
                <EtiquetaEstado estado={estado} />
                <span className="cifras font-display text-3xl font-bold text-text-titulo">
                  {datos.porEstado[estado]}
                </span>
              </Link>
            ))}
            <Link
              href="/socios?activo=no"
              className="flex flex-col items-start gap-3 rounded-tarjeta bg-white p-4 shadow-tarjeta transition-shadow hover:shadow-flotante"
            >
              <EtiquetaEstado estado="inactivo" />
              <span className="cifras font-display text-3xl font-bold text-text-titulo">
                {datos.sociosInactivos}
              </span>
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
