import {
  describirVigencia,
  formatearPesos,
  type FechaISO,
  type FilaPlataforma,
} from '@corexa/shared';
import Link from 'next/link';
import { Boton } from '@/components/ui/boton';
import { Icono, TRAZOS } from '@/components/ui/icono';
import { EtiquetaSuscripcion } from './etiqueta-suscripcion';
import { haceCuanto, haceCuantoInstante, plural } from './formato';
import { BarraPuestaEnMarcha } from './puesta-en-marcha';

const ALERTA: Record<string, string> = {
  alta: 'text-estado-moroso',
  media: 'text-estado-vencido',
  baja: 'text-text-muted',
};

/** Un gimnasio en la lista: cómo paga, cómo lo usa y qué pide atención. */
export function FilaGimnasio({
  fila,
  hoy,
  alEntrar,
}: Readonly<{ fila: FilaPlataforma; hoy: FechaISO; alEntrar: () => void }>) {
  const { gimnasio, suscripcion, uso, alertas, solicitudPlan } = fila;
  return (
    <li className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/gimnasios/${gimnasio.id}`}
              className="text-base font-bold text-text-titulo hover:text-brand-primary hover:underline"
            >
              {gimnasio.nombre}
            </Link>
            <EtiquetaSuscripcion estado={suscripcion?.estado ?? null} />
            {solicitudPlan !== null && (
              <span className="inline-flex items-center rounded-md bg-brand-tinte px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-text-titulo">
                Pidió Pro
              </span>
            )}
            {!gimnasio.activo && (
              <span className="text-xs font-semibold text-text-muted">Acceso cerrado</span>
            )}
          </div>
          <p className="text-sm text-text-strong">
            {suscripcion === null ? (
              'Sin suscripción.'
            ) : (
              <>
                <span className="font-semibold">{suscripcion.plan.nombre}</span>
                <span className="cifras">
                  {' '}
                  · {formatearPesos(suscripcion.precioMensual)} al mes
                </span>
                <span className="text-text-muted">
                  {' · '}
                  {describirVigencia({
                    estado: suscripcion.estado,
                    pruebaHasta: suscripcion.pruebaHasta as FechaISO | null,
                    vigenteHasta: suscripcion.vigenteHasta as FechaISO | null,
                    hoy,
                  })}
                </span>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {gimnasio.activo && (
            <Boton variante="secundario" onClick={alEntrar}>
              <span>Entrar</span>
              <span className="sr-only"> a {gimnasio.nombre}</span>
            </Boton>
          )}
          <Link
            href={`/gimnasios/${gimnasio.id}`}
            className="inline-flex min-h-11 items-center justify-center gap-1 rounded-control border border-borde bg-white px-4 text-sm font-semibold text-text-titulo transition-colors hover:bg-surface"
          >
            <span>Abrir</span>
            <span className="sr-only"> {gimnasio.nombre}</span>
            <Icono trazo={TRAZOS.flecha} className="size-4" />
          </Link>
        </div>
      </div>

      <p className="cifras text-sm text-text-muted">
        {plural(uso.sociosActivos, 'socio activo', 'socios activos')}
        {uso.morosos > 0 && ` · ${plural(uso.morosos, 'moroso', 'morosos')}`}
        {' · '}Último pago de un socio: {haceCuanto(uso.ultimoPago, hoy, 'ninguno')}
        {' · '}Administrador entró: {haceCuantoInstante(uso.adminUltimoLogin, hoy, 'nunca')}
      </p>

      <BarraPuestaEnMarcha pasos={fila.pasos} />

      {alertas.length > 0 && (
        <ul className="flex flex-col gap-1">
          {alertas.map((alerta) => (
            <li
              key={alerta.clave}
              className={`flex items-start gap-1.5 text-sm font-medium ${ALERTA[alerta.gravedad] ?? ''}`}
            >
              <Icono
                trazo={alerta.gravedad === 'baja' ? TRAZOS.reloj : TRAZOS.triangulo}
                className="mt-0.5 size-4"
              />
              <span>{alerta.mensaje}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
