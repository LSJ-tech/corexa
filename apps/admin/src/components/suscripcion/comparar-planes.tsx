import { formatearPesos, type MiSuscripcion, type OfertaPro } from '@corexa/shared';
import type { ReactNode } from 'react';
import { Boton } from '@/components/ui/boton';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';

const INCLUYE_BASICO = [
  'Socios y membresías',
  'Pagos y morosos',
  'Recordatorios por correo',
  'Asistencia con QR',
  'Reportes e importación desde Excel',
];

const INCLUYE_PRO_EXTRA = [
  'Tus socios pagan en línea con un enlace (Mercado Pago)',
  'Botón de pago en los avisos y en el WhatsApp manual',
  'La comisión de Mercado Pago va aparte',
];

const INCLUYE_PRO = ['Todo lo de Básico', ...INCLUYE_PRO_EXTRA];

function Columna({
  nombre,
  precioMensual,
  incluye,
  etiqueta,
  children,
}: Readonly<{
  nombre: string;
  precioMensual: number;
  incluye: string[];
  etiqueta?: string;
  children?: ReactNode;
}>) {
  return (
    <div className="flex min-w-0 flex-col rounded-control border border-borde p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-bold text-text-titulo">{nombre}</h3>
        {etiqueta !== undefined && (
          <span className="rounded-full bg-brand-tinte px-2 py-0.5 text-xs font-semibold text-text-titulo">
            {etiqueta}
          </span>
        )}
      </div>
      <p className="cifras mt-1 text-lg font-bold text-text-titulo">
        {formatearPesos(precioMensual)} <span className="text-sm font-normal">al mes</span>
      </p>
      <ul className="mt-3 flex flex-col gap-1.5 text-sm text-text-strong">
        {incluye.map((texto) => (
          <li key={texto} className="break-words">
            {texto}
          </li>
        ))}
      </ul>
      {children !== undefined && <div className="mt-4">{children}</div>}
    </div>
  );
}

/** Básico y Pro lado a lado (uno sobre otro en el celular). Sin `alPedir` no se muestra el botón. */
export function CompararPlanes({
  suscripcion,
  ofertaPro,
  alPedir,
}: Readonly<{
  suscripcion: NonNullable<MiSuscripcion['suscripcion']>;
  ofertaPro: OfertaPro;
  alPedir: (() => void) | null;
}>) {
  return (
    <Tarjeta>
      <TituloPanel titulo="Planes" />
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Columna
          nombre={suscripcion.plan.nombre}
          precioMensual={suscripcion.precioMensual}
          incluye={INCLUYE_BASICO}
          etiqueta="Tu plan"
        />
        <Columna
          nombre={ofertaPro.nombre}
          precioMensual={ofertaPro.precioMensual}
          incluye={INCLUYE_PRO}
        >
          {alPedir !== null && <Boton onClick={alPedir}>Pedir Pro</Boton>}
        </Columna>
      </div>
    </Tarjeta>
  );
}

/** Lo que incluye el plan de un gimnasio que ya cobra en línea (Pro). Sin botón. */
export function LoQueIncluyeTuPlan({
  suscripcion,
}: Readonly<{ suscripcion: NonNullable<MiSuscripcion['suscripcion']> }>) {
  return (
    <Tarjeta>
      <TituloPanel titulo={`Lo que incluye tu plan ${suscripcion.plan.nombre}`} />
      <ul className="mt-3 flex min-w-0 flex-col gap-1.5 text-sm text-text-strong">
        {[...INCLUYE_BASICO, ...INCLUYE_PRO_EXTRA].map((texto) => (
          <li key={texto} className="break-words">
            {texto}
          </li>
        ))}
      </ul>
    </Tarjeta>
  );
}
