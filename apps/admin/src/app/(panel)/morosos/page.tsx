'use client';

import {
  esquemaListaMorosos,
  formatearFecha,
  formatearPesos,
  formatearTelefono,
  MAXIMO_PAGINA,
  type FechaISO,
  type Moroso,
  type UltimoRecordatorio,
} from '@corexa/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, type ReactNode } from 'react';
import { BotonWhatsapp } from '@/components/boton-whatsapp';
import { Boton } from '@/components/ui/boton';
import { EtiquetaEstado } from '@/components/ui/estado-cobranza';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina } from '@/components/ui/tarjeta';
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

function textoAviso({ tipo, estado, canal }: UltimoRecordatorio): string {
  const porCanal = canal === null ? '' : ` por ${CANAL_AVISO[canal]}`;
  return `${TIPO_AVISO[tipo]}: ${ESTADO_AVISO[estado]}${porCanal}`;
}

function Dato({
  etiqueta,
  className = '',
  children,
}: Readonly<{ etiqueta: string; className?: string; children: ReactNode }>) {
  return (
    <div className={`flex flex-col gap-0.5 ${className}`}>
      <dt className="text-sm text-text-muted">{etiqueta}</dt>
      <dd className="cifras flex flex-col text-sm font-medium text-text-titulo">{children}</dd>
    </div>
  );
}

function TarjetaMoroso({ moroso, gimnasio }: Readonly<{ moroso: Moroso; gimnasio: string }>) {
  const nombre = `${moroso.nombre} ${moroso.apellido}`;
  const { ultimoRecordatorio: aviso, diasAtraso } = moroso;
  return (
    <li className="flex flex-col gap-3 rounded-tarjeta bg-white p-4 shadow-tarjeta lg:grid lg:grid-cols-[1.2fr_2.6fr_12rem] lg:items-center lg:gap-4">
      <div className="flex min-w-0 flex-col items-start gap-1">
        <h2 className="text-base font-semibold">{nombre}</h2>
        <EtiquetaEstado estado="moroso" />
        <a
          href={`tel:${moroso.telefono}`}
          className="cifras inline-flex min-h-11 items-center text-sm font-medium text-brand-primary hover:underline"
        >
          {formatearTelefono(moroso.telefono)}
        </a>
        {moroso.email !== null && (
          <a
            href={`mailto:${moroso.email}`}
            className="inline-flex min-h-11 max-w-full items-center text-sm font-medium wrap-anywhere text-brand-primary hover:underline"
          >
            {moroso.email}
          </a>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-[1fr_1fr_1.2fr]">
        <Dato etiqueta="Plan">
          <span>{moroso.plan.nombre}</span>
          <span className="font-normal text-text-strong">
            Venció el{' '}
            <span className="whitespace-nowrap">
              {formatearFecha(moroso.vencimiento as FechaISO)}
            </span>
          </span>
          <span className="font-semibold text-estado-moroso">
            {diasAtraso} {diasAtraso === 1 ? 'día' : 'días'} de atraso
          </span>
        </Dato>
        <Dato etiqueta="Renovación pendiente">
          <span className="text-base font-bold">{formatearPesos(moroso.renovacionPendiente)}</span>
        </Dato>
        <Dato etiqueta="Último aviso automático" className="col-span-2 lg:col-span-1">
          {aviso === null ? (
            <span className="font-normal text-text-strong">Sin avisos</span>
          ) : (
            <>
              <span>{formatearFecha(aviso.fecha as FechaISO)}</span>
              <span className="font-normal text-text-strong">{textoAviso(aviso)}</span>
            </>
          )}
        </Dato>
      </dl>
      <div className="flex flex-col gap-2">
        <Link
          href={`/socios/${moroso.id}`}
          className="inline-flex min-h-11 items-center justify-center rounded-control bg-brand-primary px-4 text-sm font-semibold text-white hover:bg-brand-primary-hover"
        >
          <span>Registrar pago</span>
          <span className="sr-only"> de {nombre}</span>
        </Link>
        <BotonWhatsapp
          enLista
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

function ListaMorosos() {
  const router = useRouter();
  const parametros = useSearchParams();
  const { usuario } = useSesion();
  const pedida = Number(parametros.get('pagina') ?? '1');
  const pagina = Number.isInteger(pedida) && pedida > 1 && pedida <= MAXIMO_PAGINA ? pedida : 1;

  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(`/v1/morosos?pagina=${String(pagina)}`, { esquema: esquemaListaMorosos }),
    `morosos-${String(pagina)}`,
  );

  // Una página que quedó fuera de rango (por ejemplo, tras cobrar al último de ella)
  // llega vacía y con total 0: se vuelve a la primera.
  const fueraDeRango = datos !== null && pagina > 1 && datos.morosos.length === 0;

  useEffect(() => {
    document.title = 'Morosos · COREXA Gym';
  }, []);

  useEffect(() => {
    if (fueraDeRango) router.replace('/morosos');
  }, [fueraDeRango, router]);

  const totalPaginas = datos === null ? 1 : Math.max(1, Math.ceil(datos.total / datos.porPagina));

  function irAPagina(destino: number) {
    router.replace(destino === 1 ? '/morosos' : `/morosos?pagina=${String(destino)}`);
  }

  return (
    <>
      <EncabezadoPagina
        titulo="Morosos"
        descripcion="Socios que pasaron los días de gracia, los más atrasados primero. El monto es el precio vigente del plan."
      />
      {(cargando || fueraDeRango) && <Esqueleto filas={5} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !fueraDeRango && datos.morosos.length === 0 && (
        <EstadoVacio
          titulo="No hay socios morosos"
          descripcion="Cuando un socio pase los días de gracia sin renovar, aparecerá aquí."
        />
      )}
      {datos !== null && datos.morosos.length > 0 && (
        <>
          <p className="mb-1 text-sm font-semibold text-text-titulo">
            {datos.total} {datos.total === 1 ? 'socio moroso' : 'socios morosos'}
          </p>
          <p className="mb-3 text-sm text-text-strong">
            WhatsApp abre el mensaje listo para que lo revises y lo envíes tú. Solo aparece si el
            socio dio su consentimiento y tiene celular.
          </p>
          <ul className="flex flex-col gap-2">
            {datos.morosos.map((moroso) => (
              <TarjetaMoroso
                key={moroso.id}
                moroso={moroso}
                gimnasio={usuario?.gimnasio?.nombre ?? ''}
              />
            ))}
          </ul>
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
