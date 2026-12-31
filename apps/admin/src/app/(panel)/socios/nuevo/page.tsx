'use client';

import {
  esLaDelEnvio,
  esquemaInvitacionDisponible,
  esquemaParamId,
  esquemaPlan,
  esquemaRespuestaAltaSocio,
  esquemaUnEnvio,
  type DatosCrearSocio,
  type EnvioDatos,
} from '@corexa/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { z } from 'zod';
import { FormularioSocio } from '@/components/formulario-socio';
import { useAvisos } from '@/components/ui/avisos';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { EncabezadoPagina, Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { avisoDeInvitacionEnAlta } from '@/lib/invitacion-automatica';
import { useConsulta } from '@/lib/usar-consulta';

/** El envío de "Actualiza tus datos" del que sale el alta. */
interface Origen {
  envio: EnvioDatos;
  /** En "Datos por aprobar" ya se dijo que no es ninguno de los parecidos. */
  otra: boolean;
}

/** Lo que se manda: con el envío del que sale y, si ya se respondió, que es otra persona. */
function conOrigen(datos: DatosCrearSocio, { envio, otra }: Origen): DatosCrearSocio {
  return {
    ...datos,
    envio: { id: envio.id, veces: envio.veces },
    // Si cambió el nombre, el apellido, el teléfono o el correo, la API vuelve a preguntar.
    ...(otra && esLaDelEnvio(datos, envio) ? { confirmaNuevo: true } : {}),
  };
}

/** En un menor, los permisos valen desde que respondió el adulto, no desde el envío. */
function conPermisosVigentes(envio: EnvioDatos): EnvioDatos {
  const respondidaEn = envio.autorizacion?.respondidaEn ?? null;
  return respondidaEn === null ? envio : { ...envio, enviadoEn: respondidaEn };
}

function Alta({ origen }: Readonly<{ origen?: Origen }>) {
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

  const hayPlanes = planes.datos !== null && planes.datos.planes.some((p) => p.activo);

  return (
    <>
      <EncabezadoPagina
        titulo="Nuevo socio"
        descripcion={
          origen === undefined
            ? undefined
            : `Con los datos que envió ${origen.envio.nombre} ${origen.envio.apellido}. Revísalos y elige su plan.`
        }
      />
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
            inicial={origen === undefined ? undefined : conPermisosVigentes(origen.envio)}
            ofreceCobroAutomatico={cobroAutomatico.datos?.disponible === true}
            alCancelar={() => {
              router.push(origen === undefined ? '/socios' : '/socios/datos');
            }}
            alGuardar={async (datos) => {
              const nuevo = datos as DatosCrearSocio;
              const { socio, invitacionCobroAutomatico } = await pedir('/v1/socios', {
                metodo: 'POST',
                cuerpo: origen === undefined ? nuevo : conOrigen(nuevo, origen),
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

const enlaceADatos = (
  <Link href="/socios/datos" className="font-semibold text-brand-primary underline">
    Volver a Datos por aprobar
  </Link>
);

/** El envío no está (ya lo revisaron o la dirección no sirve) o no se pudo cargar. */
function SinEnvio({ mensaje, reintentar }: Readonly<{ mensaje: string; reintentar?: () => void }>) {
  return (
    <>
      <EncabezadoPagina titulo="Nuevo socio" />
      {reintentar === undefined ? (
        <EstadoVacio titulo={mensaje} accion={enlaceADatos} />
      ) : (
        <div className="flex flex-col items-start gap-3">
          <ErrorCarga mensaje={mensaje} reintentar={reintentar} />
          {enlaceADatos}
        </div>
      )}
    </>
  );
}

/** Carga el envío antes de mostrar el formulario, que parte con sus datos. */
function AltaDesdeEnvio({ id, otra }: Readonly<{ id: string; otra: string | null }>) {
  const { datos, error, recargar } = useConsulta(
    () => pedir(`/v1/datos-socio/${id}`, { esquema: esquemaUnEnvio }),
    `envio-${id}`,
  );
  if (error !== null) {
    const noEsta = error.estado === 404;
    return <SinEnvio mensaje={error.message} reintentar={noEsta ? undefined : recargar} />;
  }
  if (datos === null) return <Esqueleto filas={4} />;
  // La respuesta "es otra persona" no vale si el socio reenvió después.
  return <Alta origen={{ envio: datos.envio, otra: otra === String(datos.envio.veces) }} />;
}

function NuevoSocio() {
  const parametros = useSearchParams();
  const id = parametros.get('envio');

  useEffect(() => {
    document.title = 'Nuevo socio · Corexa Gym';
  }, []);

  if (id === null) return <Alta />;
  // Un id mal escrito es como un envío que ya no está.
  if (!esquemaParamId.safeParse({ id }).success) {
    return <SinEnvio mensaje="Este envío ya fue revisado." />;
  }
  return <AltaDesdeEnvio id={id} otra={parametros.get('otra')} />;
}

export default function PaginaNuevoSocio() {
  return (
    <Suspense fallback={<Esqueleto filas={4} />}>
      <NuevoSocio />
    </Suspense>
  );
}
