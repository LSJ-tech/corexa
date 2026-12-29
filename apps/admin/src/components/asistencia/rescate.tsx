'use client';

import {
  DIAS_CONTACTADOS,
  enlaceWhatsapp,
  esquemaContactadoRescate,
  esquemaListaRescate,
  formatearFecha,
  GRUPOS_RESCATE,
  hoyEnChile,
  textoWhatsappRescate,
  type ContactadoRescate,
  type FechaISO,
  type GrupoRescate,
  type ListaRescate,
  type SocioRescate,
} from '@corexa/shared';
import Link from 'next/link';
import { useId, useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { pedir, pedirConEstado } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

const TITULO_GRUPO: Record<GrupoRescate, string> = {
  '7_14': '7 a 14 días',
  '15_29': '15 a 29 días',
  '30_mas': '30 días o más',
};

const CLASE_NOMBRE =
  'inline-flex min-h-11 items-center text-base font-semibold text-text-titulo hover:underline';
const CLASE_FILA = 'flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between';

const AYUDA_PERMISO =
  'Si dice "Falta el permiso nuevo", el socio aceptó WhatsApp antes de que el permiso incluyera avisarle si deja de venir. Se renueva cuando completa "Actualiza tus datos".';

const dia = (fecha: string) => formatearFecha(fecha as FechaISO);
/** El día en Chile de un instante. */
const diaDeInstante = (instante: string) => formatearFecha(hoyEnChile(new Date(instante)));

function FilaPorContactar({
  socio,
  gimnasio,
  idAyuda,
  ocupado,
  alContactar,
}: Readonly<{
  socio: SocioRescate;
  gimnasio: string;
  idAyuda: string;
  ocupado: boolean;
  alContactar: () => void;
}>) {
  const nombre = `${socio.nombre} ${socio.apellido}`;
  const sinBoton = socio.permisoAntiguo ? 'Falta el permiso nuevo' : 'Sin permiso de WhatsApp';
  return (
    <li className={CLASE_FILA}>
      <div className="flex min-w-0 flex-col items-start">
        <Link href={`/socios/${socio.socioId}`} className={CLASE_NOMBRE}>
          {nombre}
        </Link>
        <span className="cifras text-sm text-text-muted">
          hace {socio.dias} días · {socio.plan}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        {socio.telefono === null ? (
          <span className="text-sm text-text-muted">{sinBoton}</span>
        ) : (
          <a
            href={enlaceWhatsapp(
              socio.telefono,
              textoWhatsappRescate({ nombre: socio.nombre, gimnasio }),
            )}
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby={idAyuda}
            className={clasesBoton('secundario')}
          >
            <span>WhatsApp</span>
            <span className="sr-only"> a {nombre} (se abre en una pestaña nueva)</span>
          </a>
        )}
        <Boton variante="suave" disabled={ocupado} onClick={alContactar}>
          <span>Ya lo contacté</span>
          <span className="sr-only"> a {nombre}</span>
        </Boton>
      </div>
    </li>
  );
}

function FilaContactado({
  contacto,
  ocupado,
  alDeshacer,
}: Readonly<{ contacto: ContactadoRescate; ocupado: boolean; alDeshacer: () => void }>) {
  const nombre = `${contacto.nombre} ${contacto.apellido}`;
  return (
    <li className={CLASE_FILA}>
      <div className="flex min-w-0 flex-col items-start">
        <Link href={`/socios/${contacto.socioId}`} className={CLASE_NOMBRE}>
          {nombre}
        </Link>
        <span className="cifras text-sm text-text-muted">
          Contacto de {contacto.contactadoPor} el {diaDeInstante(contacto.contactadoEn)}
        </span>
        {contacto.volvioEl !== null && (
          <span className="cifras text-sm font-semibold text-estado-al-dia">
            Volvió el {dia(contacto.volvioEl)}
          </span>
        )}
      </div>
      {contacto.sePuedeDeshacer && (
        <Boton
          variante="secundario"
          className="self-start sm:self-center"
          disabled={ocupado}
          onClick={alDeshacer}
        >
          <span>Deshacer</span>
          <span className="sr-only"> el contacto de {nombre}</span>
        </Boton>
      )}
    </li>
  );
}

/** Los grupos con alguien, del más recuperable al más antiguo. */
function Grupos({
  socios,
  hayContactados,
  gimnasio,
  ocupado,
  alContactar,
}: Readonly<{
  socios: SocioRescate[];
  hayContactados: boolean;
  gimnasio: string;
  ocupado: boolean;
  alContactar: (socio: SocioRescate) => void;
}>) {
  const idAyuda = useId();
  if (socios.length === 0) {
    // Con contactados recientes puede haber ausentes: solo que ya se les escribió.
    return (
      <EstadoVacio
        titulo={hayContactados ? 'No queda nadie por contactar.' : 'Nadie lleva 7 días sin venir.'}
      />
    );
  }
  const grupos = GRUPOS_RESCATE.map((grupo) => ({
    grupo,
    socios: socios.filter((s) => s.grupo === grupo),
  })).filter((g) => g.socios.length > 0);
  return (
    <>
      <p id={idAyuda} className="text-sm text-text-strong">
        Se abrirá WhatsApp con el mensaje listo; revísalo y envíalo tú.
      </p>
      {socios.some((s) => s.permisoAntiguo) && (
        <p className="text-sm text-text-strong">{AYUDA_PERMISO}</p>
      )}
      {grupos.map((g) => (
        <div key={g.grupo} className="flex flex-col gap-2">
          <h3 className="text-sm font-bold text-text-titulo">
            {`${TITULO_GRUPO[g.grupo]} (${String(g.socios.length)})`}
          </h3>
          <ul className={CLASE_LISTA}>
            {g.socios.map((socio) => (
              <FilaPorContactar
                key={socio.socioId}
                socio={socio}
                gimnasio={gimnasio}
                idAyuda={idAyuda}
                ocupado={ocupado}
                alContactar={() => {
                  alContactar(socio);
                }}
              />
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

function PorContactar({
  lista,
  gimnasio,
  ocupado,
  alContactar,
}: Readonly<{
  lista: ListaRescate;
  gimnasio: string;
  ocupado: boolean;
  alContactar: (socio: SocioRescate) => void;
}>) {
  return (
    <section className="flex flex-col gap-3">
      {lista.confiable ? (
        <>
          <h2 className="cifras text-xl font-bold">{lista.porContactar.length} por contactar</h2>
          <Grupos
            socios={lista.porContactar}
            hayContactados={lista.contactados.length > 0}
            gimnasio={gimnasio}
            ocupado={ocupado}
            alContactar={alContactar}
          />
        </>
      ) : (
        <p className="rounded-control bg-estado-por-vencer-fondo px-3 py-2 text-sm font-medium text-estado-por-vencer">
          Hace 7 días o más que no se registran ingresos, así que esta lista no sería confiable.
        </p>
      )}
      {lista.sinMarcar > 0 && (
        <p className="text-sm text-text-muted">
          {lista.sinMarcar === 1
            ? '1 socio con plan nunca ha marcado su ingreso.'
            : `${String(lista.sinMarcar)} socios con plan nunca han marcado su ingreso.`}
        </p>
      )}
    </section>
  );
}

/**
 * Lista de rescate (diseño 2026-12-25): quién dejó de venir, a quién ya se contactó y quién
 * volvió. Abrir WhatsApp no anota nada: el contacto se marca a mano.
 */
export function Rescate({ gimnasio }: Readonly<{ gimnasio: string }>) {
  const { avisar } = useAvisos();
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir('/v1/rescate', { esquema: esquemaListaRescate }),
    'rescate',
  );
  const [guardando, setGuardando] = useState(false);
  // La lista anterior sigue a la vista mientras se recarga: no se pierde el lugar.
  const [anterior, setAnterior] = useState<ListaRescate | null>(null);
  if (datos !== null && datos !== anterior) setAnterior(datos);
  const lista = datos ?? anterior;
  const ocupado = guardando || cargando;

  /** Guarda un cambio, avisa cómo resultó y recarga, también si falló. */
  async function guardar(cambio: () => Promise<string>) {
    setGuardando(true);
    try {
      avisar(await cambio());
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo guardar.', 'error');
    } finally {
      setGuardando(false);
      recargar();
    }
  }

  function contactar(socio: SocioRescate) {
    void guardar(async () => {
      const { estado, datos: contacto } = await pedirConEstado(
        `/v1/rescate/${socio.socioId}/contactos`,
        { metodo: 'POST', esquema: esquemaContactadoRescate },
      );
      // 200: no se creó nada, alguien ya lo había anotado.
      return estado === 200
        ? `Ya lo había contactado ${contacto.contactadoPor} el ${diaDeInstante(contacto.contactadoEn)}.`
        : `Quedó anotado el contacto con ${socio.nombre} ${socio.apellido}.`;
    });
  }

  function deshacer(contacto: ContactadoRescate) {
    void guardar(async () => {
      await pedir(`/v1/rescate/contactos/${contacto.id}`, { metodo: 'DELETE' });
      return `Se deshizo el contacto con ${contacto.nombre} ${contacto.apellido}.`;
    });
  }

  if (error !== null) return <ErrorCarga mensaje={error.message} reintentar={recargar} />;
  if (lista === null) return <Esqueleto filas={5} />;
  return (
    <div className="flex flex-col gap-6">
      <PorContactar lista={lista} gimnasio={gimnasio} ocupado={ocupado} alContactar={contactar} />
      {lista.contactados.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-bold">
            Contactados en los últimos {DIAS_CONTACTADOS} días
          </h2>
          <ul className={CLASE_LISTA}>
            {lista.contactados.map((contacto) => (
              <FilaContactado
                key={contacto.id}
                contacto={contacto}
                ocupado={ocupado}
                alDeshacer={() => {
                  deshacer(contacto);
                }}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
