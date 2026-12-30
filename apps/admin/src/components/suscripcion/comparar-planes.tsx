import { formatearPesos, type MiSuscripcion, type OfertaPro } from '@corexa/shared';
import { Boton } from '@/components/ui/boton';
import { Tarjeta, TituloPanel } from '@/components/ui/tarjeta';

interface Fila {
  texto: string;
  soloPro: boolean;
}

/**
 * El asterisco marca lo que se activa a pedido (ver la nota bajo la tabla). Va con un espacio que
 * no se corta, para que nunca quede solo en otra línea.
 */
const FILAS: readonly Fila[] = [
  { texto: 'Socios, planes y pagos', soloPro: false },
  { texto: 'Morosos y meses atrasados', soloPro: false },
  { texto: 'Avisos por correo a tus socios', soloPro: false },
  { texto: 'WhatsApp con el mensaje listo para enviar', soloPro: false },
  { texto: 'Asistencia con QR: cartel, tablet y recepción', soloPro: false },
  { texto: 'Rechazo del ingreso a quien tiene deuda', soloPro: false },
  { texto: 'Cuentas para tu equipo, con permisos por rol', soloPro: false },
  { texto: 'Ingresos, reportes y Excel', soloPro: false },
  { texto: 'Actualiza tus datos: el socio completa su ficha con un QR\u00a0*', soloPro: false },
  { texto: 'Mi carnet: el QR del socio en su celular, con tu logo\u00a0*', soloPro: false },
  { texto: 'Lista de rescate: quién dejó de venir\u00a0*', soloPro: false },
  { texto: 'Tus socios pagan en línea con Mercado Pago', soloPro: true },
  { texto: 'El pago se registra solo y actualiza el vencimiento', soloPro: true },
  { texto: 'Botón de pago en los correos y en el WhatsApp', soloPro: true },
  { texto: 'Cobro automático cada mes a los socios que lo acepten\u00a0*', soloPro: true },
];

interface Plan {
  nombre: string;
  precioMensual?: number;
  esTuPlan: boolean;
}

function EncabezadoPlan({ plan, className = '' }: Readonly<{ plan: Plan; className?: string }>) {
  return (
    <th scope="col" className={`break-words px-1 py-2 text-center align-top ${className}`}>
      <span className="block font-bold text-text-titulo">{plan.nombre}</span>
      {plan.esTuPlan && (
        <span className="mt-1 inline-block rounded-full border border-brand-accent bg-white px-2 py-0.5 text-xs font-semibold text-text-titulo">
          Tu plan
        </span>
      )}
      {plan.precioMensual !== undefined && (
        <span className="cifras mt-1 block font-bold text-text-titulo">
          {formatearPesos(plan.precioMensual)}{' '}
          <span className="inline-block text-xs font-normal">al mes</span>
        </span>
      )}
    </th>
  );
}

/** La marca se ve y además se lee: nunca solo color. */
function Celda({ incluido, className = '' }: Readonly<{ incluido: boolean; className?: string }>) {
  return (
    <td className={`px-1 py-2 text-center ${className}`}>
      <span
        aria-hidden="true"
        className={incluido ? 'font-bold text-brand-primary' : 'text-text-muted'}
      >
        {incluido ? '✓' : '–'}
      </span>
      <span className="sr-only">{incluido ? 'Incluido' : 'No incluido'}</span>
    </td>
  );
}

/** La comparación de los dos planes, con la columna del Pro destacada. */
function TablaPlanes({ basico, pro }: Readonly<{ basico: Plan; pro: Plan }>) {
  return (
    <>
      <table className="mt-3 w-full table-fixed border-collapse text-sm text-text-strong">
        <caption className="sr-only">
          Qué incluye el plan {basico.nombre} y qué incluye el plan {pro.nombre}
        </caption>
        <colgroup>
          <col />
          <col className="w-20 sm:w-36" />
          <col className="w-20 sm:w-36" />
        </colgroup>
        <thead>
          <tr className="border-b border-borde">
            <th scope="col" className="py-2 pr-2 text-left align-bottom font-semibold">
              Lo que incluye
            </th>
            <EncabezadoPlan plan={basico} />
            <EncabezadoPlan plan={pro} className="bg-brand-tinte" />
          </tr>
        </thead>
        <tbody className="divide-y divide-borde">
          {FILAS.map(({ texto, soloPro }) => (
            <tr key={texto}>
              <th
                scope="row"
                className={`break-words py-2 pr-2 text-left ${soloPro ? 'font-semibold' : 'font-normal'}`}
              >
                {texto}
              </th>
              <Celda incluido={!soloPro} />
              <Celda incluido className="bg-brand-tinte" />
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex flex-col gap-1 text-xs text-text-muted">
        <p>* La activamos en tu gimnasio cuando la pidas.</p>
        <p>La comisión de Mercado Pago va aparte.</p>
      </div>
    </>
  );
}

/** Básico y Pro en una misma tabla. Sin `alPedir` no se muestra el botón. */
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
      <TablaPlanes
        basico={{
          nombre: suscripcion.plan.nombre,
          precioMensual: suscripcion.precioMensual,
          esTuPlan: true,
        }}
        pro={{ nombre: ofertaPro.nombre, precioMensual: ofertaPro.precioMensual, esTuPlan: false }}
      />
      {alPedir !== null && (
        <div className="mt-4 flex flex-col sm:items-start">
          <Boton onClick={alPedir}>Pedir Pro</Boton>
        </div>
      )}
    </Tarjeta>
  );
}

/**
 * La misma tabla para un gimnasio que ya cobra en línea (Pro). Sin precios (el suyo ya está
 * arriba en la página) y sin botón.
 */
export function LoQueIncluyeTuPlan({
  suscripcion,
}: Readonly<{ suscripcion: NonNullable<MiSuscripcion['suscripcion']> }>) {
  return (
    <Tarjeta>
      <TituloPanel titulo={`Lo que incluye tu plan ${suscripcion.plan.nombre}`} />
      <TablaPlanes
        basico={{ nombre: 'Básico', esTuPlan: false }}
        pro={{ nombre: suscripcion.plan.nombre, esTuPlan: true }}
      />
    </Tarjeta>
  );
}
