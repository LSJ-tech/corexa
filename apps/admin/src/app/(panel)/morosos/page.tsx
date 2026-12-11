'use client';

import {
  esquemaListaMorosos,
  formatearFecha,
  formatearPesos,
  textoTelefono,
  MAXIMO_PAGINA,
  TRAMOS_ATRASO,
  type FechaISO,
  type ListaMorosos as Lista,
  type Moroso,
  type TramoAtraso,
  type UltimoRecordatorio,
} from '@corexa/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, type ReactNode } from 'react';
import { BotonWhatsapp } from '@/components/boton-whatsapp';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { pedir } from '@/lib/api';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

const TIPO_AVISO: Record<UltimoRecordatorio['tipo'], string> = {
  preventivo: 'Por vencer',
  vencido: 'Plan vencido',
  moroso: 'Morosidad',
  pago_recibido: 'Pago recibido',
};

const ESTADO_AVISO: Record<UltimoRecordatorio['estado'], string> = {
  pendiente: 'pendiente',
  enviando: 'enviando',
  enviado: 'enviado',
  fallido: 'falló',
  omitido: 'no se envió',
};

const CANAL_AVISO = { whatsapp: 'WhatsApp', correo: 'correo' } as const;

/** Por qué no salió un aviso, en palabras de recepción (el motivo técnico queda en la base). */
function motivoLegible(motivo: string | null, tieneCorreo: boolean): string | null {
  switch (motivo) {
    case 'sin canal autorizado':
      return tieneCorreo ? 'no aceptó recibir avisos' : 'sin correo registrado';
    case 'WhatsApp no configurado':
      return 'WhatsApp aún no está activo';
    case 'fuera de la lista de prueba':
      return 'correo en modo de prueba';
    case 'ya no corresponde':
      return 'ya no correspondía';
    case 'pago anulado':
      return 'el pago fue anulado';
    default:
      return null;
  }
}

function textoAviso(
  { tipo, estado, canal, motivoOmision }: UltimoRecordatorio,
  tieneCorreo: boolean,
): string {
  const porCanal = canal === null ? '' : ` por ${CANAL_AVISO[canal]}`;
  const motivo = estado === 'omitido' ? motivoLegible(motivoOmision, tieneCorreo) : null;
  const detalle = motivo === null ? '' : ` (${motivo})`;
  return `${TIPO_AVISO[tipo]}: ${ESTADO_AVISO[estado]}${porCanal}${detalle}`;
}

function Dato({
  etiqueta,
  className = '',
  children,
}: Readonly<{ etiqueta: string; className?: string; children: ReactNode }>) {
  return (
    <div className={`flex flex-col gap-0.5 ${className}`}>
      <dt className="text-xs text-text-muted lg:sr-only">{etiqueta}</dt>
      <dd className="cifras flex flex-col text-sm font-medium text-text-titulo">{children}</dd>
    </div>
  );
}

/** Mientras más antiguo el atraso, más oscuro; la cantidad de días va siempre escrita. */
function tonoAtraso(dias: number): string {
  if (dias > 30) return 'bg-solido-moroso-antiguo text-white';
  if (dias > 15) return 'bg-solido-moroso text-white';
  return 'bg-estado-moroso-fondo text-estado-moroso';
}

const COLUMNAS = 'lg:grid-cols-[8.5rem_minmax(0,1.5fr)_minmax(0,1fr)_6.5rem_minmax(0,1.2fr)_12rem]';

/** Encabezados de columna: solo en escritorio y solo a la vista (cada dato conserva su etiqueta). */
function EncabezadoColumnas() {
  return (
    <div
      aria-hidden="true"
      className={`hidden gap-4 border-b border-borde bg-surface px-4 py-2 text-xs font-semibold text-text-muted lg:grid ${COLUMNAS}`}
    >
      <span>Atraso</span>
      <span>Socio</span>
      <span>Plan</span>
      <span>Pendiente</span>
      <span>Último aviso</span>
      <span />
    </div>
  );
}

function TarjetaMoroso({ moroso, gimnasio }: Readonly<{ moroso: Moroso; gimnasio: string }>) {
  const nombre = `${moroso.nombre} ${moroso.apellido}`;
  const { ultimoRecordatorio: aviso, diasAtraso } = moroso;
  return (
    <li className={`flex flex-col gap-3 p-4 lg:grid lg:items-center lg:gap-4 ${COLUMNAS}`}>
      <p
        className={`cifras self-start rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap lg:self-center ${tonoAtraso(diasAtraso)}`}
      >
        {diasAtraso} {diasAtraso === 1 ? 'día' : 'días'} de atraso
      </p>
      <div className="flex min-w-0 flex-col items-start">
        <h2 className="text-base font-semibold">
          <Link href={`/socios/${moroso.id}`} className="hover:underline">
            {nombre}
          </Link>
        </h2>
        {moroso.telefono === null ? (
          <span className="inline-flex min-h-11 items-center text-sm text-text-muted lg:min-h-7">
            {textoTelefono(moroso.telefono)}
          </span>
        ) : (
          <a
            href={`tel:${moroso.telefono}`}
            className="cifras inline-flex min-h-11 items-center text-sm text-text-strong hover:text-brand-primary hover:underline lg:min-h-7"
          >
            {textoTelefono(moroso.telefono)}
          </a>
        )}
        {moroso.email !== null && (
          <a
            href={`mailto:${moroso.email}`}
            title={moroso.email}
            className="inline-flex min-h-11 max-w-full items-center text-sm text-text-strong hover:text-brand-primary hover:underline lg:min-h-7"
          >
            <span className="truncate">{moroso.email}</span>
          </a>
        )}
      </div>
      <dl className="contents">
        <Dato etiqueta="Plan">
          <span>{moroso.plan.nombre}</span>
          <span className="font-normal text-text-muted">
            Venció el{' '}
            <span className="whitespace-nowrap">
              {formatearFecha(moroso.vencimiento as FechaISO)}
            </span>
          </span>
        </Dato>
        <Dato etiqueta="Debe">
          <span className="text-base font-semibold">{formatearPesos(moroso.montoAdeudado)}</span>
          <span className="font-normal text-text-muted">
            {moroso.mesesAdeudados} {moroso.mesesAdeudados === 1 ? 'mes' : 'meses'}
          </span>
        </Dato>
        <Dato etiqueta="Último aviso automático">
          {aviso === null ? (
            <span className="font-normal text-text-muted">Sin avisos</span>
          ) : (
            <>
              <span>{formatearFecha(aviso.fecha as FechaISO)}</span>
              <span className="font-normal text-text-muted">
                {textoAviso(aviso, moroso.email !== null)}
              </span>
            </>
          )}
        </Dato>
      </dl>
      <div className="flex items-center gap-2 lg:justify-end">
        <Link
          href={`/socios/${moroso.id}?cobrar=1`}
          className={clasesBoton('suave', 'whitespace-nowrap')}
        >
          <span>Registrar pago</span>
          <span className="sr-only"> de {nombre}</span>
        </Link>
        <BotonWhatsapp
          compacto
          gimnasio={gimnasio}
          socio={{
            nombre: moroso.nombre,
            apellido: moroso.apellido,
            telefono: moroso.telefono,
            aceptaWhatsapp: moroso.aceptaWhatsapp,
            // La lista solo trae socios activos en estado moroso.
            activo: true,
            estadoCobranza: 'moroso',
            membresia: { vencimiento: moroso.vencimiento },
          }}
        />
      </div>
    </li>
  );
}

const TEXTO_TRAMO: Record<TramoAtraso, string> = {
  todos: 'Todos',
  hasta15: 'Hasta 15 días',
  de16a30: '16 a 30 días',
  mas30: 'Más de 30 días',
};

const TARJETA_TRAMO: Record<TramoAtraso, string> = {
  todos: 'border-borde bg-white text-text-titulo',
  hasta15: 'border-borde bg-estado-moroso-fondo text-estado-moroso',
  de16a30: 'border-solido-moroso bg-estado-moroso-fondo text-estado-moroso',
  mas30: 'border-solido-moroso-antiguo bg-estado-moroso-fondo text-solido-moroso-antiguo',
};

function esTramo(valor: string): valor is TramoAtraso {
  return (TRAMOS_ATRASO as readonly string[]).includes(valor);
}

function rutaDeMorosos(tramo: TramoAtraso, pagina: number): string {
  const filtros = new URLSearchParams();
  if (tramo !== 'todos') filtros.set('atraso', tramo);
  if (pagina > 1) filtros.set('pagina', String(pagina));
  const consulta = filtros.toString();
  return consulta === '' ? '/morosos' : `/morosos?${consulta}`;
}

/** Cuadros por tramo de atraso, con cuántos son y cuánto deben. */
function FiltroAtraso({
  resumen,
  elegido,
  alElegir,
}: Readonly<{
  resumen: NonNullable<Lista['resumen']>;
  elegido: TramoAtraso;
  alElegir: (tramo: TramoAtraso) => void;
}>) {
  return (
    <fieldset className="mb-4 min-w-0">
      <legend className="sr-only">Filtrar por atraso</legend>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {TRAMOS_ATRASO.map((tramo) => (
          <button
            key={tramo}
            type="button"
            aria-pressed={tramo === elegido}
            onClick={() => {
              alElegir(tramo);
            }}
            className={`flex min-h-14 flex-col items-start rounded-tarjeta border-2 px-3 py-2 text-left transition-shadow ${TARJETA_TRAMO[tramo]} ${
              tramo === elegido ? 'ring-2 ring-brand-deep ring-offset-2 ring-offset-surface' : ''
            }`}
          >
            <span className="text-sm font-semibold">{TEXTO_TRAMO[tramo]}</span>
            <span className="cifras text-xl font-bold">{resumen[tramo].socios}</span>
            <span className="cifras text-sm">{formatearPesos(resumen[tramo].monto)}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** Cuántos son en total y cuánto deben, sin importar el filtro. */
function TotalMorosos({ datos }: Readonly<{ datos: Lista }>) {
  const cantidad = datos.resumen?.todos.socios ?? datos.total;
  if (cantidad === 0) return null;
  return (
    <div className="sm:text-right">
      <p className="cifras text-3xl font-semibold tracking-tight text-text-titulo">
        {cantidad} {cantidad === 1 ? 'socio moroso' : 'socios morosos'}
      </p>
      {datos.resumen !== undefined && (
        <p className="cifras text-sm text-text-muted">
          Deuda total: {formatearPesos(datos.resumen.todos.monto)}
        </p>
      )}
    </div>
  );
}

function SinMorosos({ tramo }: Readonly<{ tramo: TramoAtraso }>) {
  if (tramo !== 'todos') return <EstadoVacio titulo="No hay morosos con ese atraso" />;
  return (
    <EstadoVacio
      titulo="No hay socios morosos"
      descripcion="Cuando un socio pase los días de gracia sin renovar, aparecerá aquí."
    />
  );
}

function ListaMorosos() {
  const router = useRouter();
  const parametros = useSearchParams();
  const { usuario } = useSesion();
  const pedida = Number(parametros.get('pagina') ?? '1');
  const pagina = Number.isInteger(pedida) && pedida > 1 && pedida <= MAXIMO_PAGINA ? pedida : 1;
  const atraso = parametros.get('atraso') ?? 'todos';
  const tramo: TramoAtraso = esTramo(atraso) ? atraso : 'todos';

  const { datos, error, cargando, recargar } = useConsulta(
    () =>
      pedir(`/v1/morosos?atraso=${tramo}&pagina=${String(pagina)}`, {
        esquema: esquemaListaMorosos,
      }),
    `morosos-${tramo}-${String(pagina)}`,
  );

  // Una página que quedó fuera de rango (por ejemplo, tras cobrar al último de ella)
  // llega vacía y con total 0: se vuelve a la primera.
  const fueraDeRango = datos !== null && pagina > 1 && datos.morosos.length === 0;

  useEffect(() => {
    document.title = 'Morosos · Corexa Gym';
  }, []);

  useEffect(() => {
    if (fueraDeRango) router.replace(rutaDeMorosos(tramo, 1));
  }, [fueraDeRango, router, tramo]);

  const totalPaginas = datos === null ? 1 : Math.max(1, Math.ceil(datos.total / datos.porPagina));

  function irAPagina(destino: number) {
    router.replace(rutaDeMorosos(tramo, destino));
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4 rounded-tarjeta border border-l-4 border-borde border-l-solido-moroso bg-white p-4 sm:p-5">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Morosos</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">
            Socios que pasaron los días de gracia, los más atrasados primero. El monto es el precio
            vigente del plan.
          </p>
        </div>
        {datos !== null && <TotalMorosos datos={datos} />}
      </div>
      {(cargando || fueraDeRango) && <Esqueleto filas={5} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos?.resumen !== undefined && datos.resumen.todos.socios > 0 && (
        <FiltroAtraso
          resumen={datos.resumen}
          elegido={tramo}
          alElegir={(elegido) => {
            router.replace(rutaDeMorosos(elegido, 1));
          }}
        />
      )}
      {datos !== null && !fueraDeRango && datos.morosos.length === 0 && (
        <SinMorosos tramo={tramo} />
      )}
      {datos !== null && datos.morosos.length > 0 && (
        <>
          <p className="mb-3 text-sm text-text-strong">
            WhatsApp abre el mensaje listo para que lo revises y lo envíes tú. Solo aparece si el
            socio dio su consentimiento y tiene celular.
          </p>
          <div className={CLASE_LISTA}>
            <EncabezadoColumnas />
            <ul className="divide-y divide-borde">
              {datos.morosos.map((moroso) => (
                <TarjetaMoroso
                  key={moroso.id}
                  moroso={moroso}
                  gimnasio={usuario?.gimnasio?.nombre ?? ''}
                />
              ))}
            </ul>
          </div>
          {totalPaginas > 1 && (
            <div className="mt-4 flex items-center justify-between gap-3">
              <Boton
                variante="secundario"
                disabled={pagina <= 1}
                onClick={() => {
                  irAPagina(pagina - 1);
                }}
              >
                Anterior
              </Boton>
              <span className="text-sm text-text-strong">
                Página {pagina} de {totalPaginas}
              </span>
              <Boton
                variante="secundario"
                disabled={pagina >= totalPaginas}
                onClick={() => {
                  irAPagina(pagina + 1);
                }}
              >
                Siguiente
              </Boton>
            </div>
          )}
        </>
      )}
    </>
  );
}

export default function PaginaMorosos() {
  return (
    <Suspense fallback={<Esqueleto filas={5} />}>
      <ListaMorosos />
    </Suspense>
  );
}
