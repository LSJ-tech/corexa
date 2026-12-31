'use client';

import {
  esquemaListaSolicitudes,
  esquemaResolverSolicitud,
  esquemaSolicitud,
  puedeResolver as rolPuedeResolver,
  TIPOS_DE_VENCIMIENTO,
  type Rol,
  type Solicitud,
} from '@corexa/shared';
import { useCallback, useEffect, useRef, useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, EstadoVacio, Esqueleto } from '@/components/ui/estados';
import { CLASE_LISTA } from '@/components/ui/lista';
import { ErrorApi, pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';
import { resumenDeSolicitud, TEXTO_ESTADO_SOLICITUD, tiempoRestante } from './resumen';

type Pestana = 'pendientes' | 'resueltas';

/** Cada cuánto se refresca la lista mientras está abierta. */
const CADA_MS = 30_000;

const respuestaResolver = z.object({ solicitud: esquemaSolicitud });

function formatearHora(iso: string): string {
  return new Date(iso).toLocaleString('es-CL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Santiago',
  });
}

function FormularioRechazo({
  enviando,
  alRechazar,
  alCancelar,
}: Readonly<{
  enviando: boolean;
  alRechazar: (motivo: string) => void;
  alCancelar: () => void;
}>) {
  const [motivo, setMotivo] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});

  function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaResolverSolicitud, { decision: 'rechazar', motivo });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    alRechazar(motivo.trim());
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4" noValidate>
      <Entrada
        etiqueta="Motivo del rechazo"
        ayuda="Lo verá quien hizo la solicitud."
        autoComplete="off"
        maxLength={300}
        value={motivo}
        error={errores.motivo}
        onChange={(e) => {
          setMotivo(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" disabled={enviando} onClick={alCancelar}>
          Cancelar
        </Boton>
        <Boton type="submit" variante="peligro" cargando={enviando}>
          Rechazar solicitud
        </Boton>
      </div>
    </form>
  );
}

/** Los tipos que solo resuelve el administrador: a los demás se les dice, en vez de botones. */
const SOLO_ADMINISTRADOR: ReadonlySet<Solicitud['tipo']> = new Set(TIPOS_DE_VENCIMIENTO);

function FilaSolicitud({
  s,
  quien,
  ahora,
  ocupada,
  alAprobar,
  alRechazar,
}: Readonly<{
  s: Solicitud;
  quien: { id: string; rol: Rol } | null;
  ahora: number;
  ocupada: boolean;
  alAprobar: (s: Solicitud) => void;
  alRechazar: (s: Solicitud) => void;
}>) {
  const { titulo, detalle } = resumenDeSolicitud(s);
  const pendiente = s.estado === 'pendiente';
  const resuelveElTipo = quien !== null && rolPuedeResolver(quien.rol, s.tipo);
  const conBotones = pendiente && resuelveElTipo && s.solicitante.id !== quien.id;
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-semibold text-text-titulo">{titulo}</span>
        {detalle !== null && <span className="text-sm text-text-strong">{detalle}</span>}
        <span className="text-sm text-text-muted">
          Pidió {s.solicitante.nombre} · motivo: {s.motivo}
        </span>
        {pendiente ? (
          <span className="text-sm text-text-muted">{tiempoRestante(s.venceEn, ahora)}</span>
        ) : (
          <span className="text-sm font-medium text-text-strong">
            {TEXTO_ESTADO_SOLICITUD[s.estado]}
            {s.resolvio !== null && ` por ${s.resolvio.nombre}`}
            {s.resueltaEn !== null && ` · ${formatearHora(s.resueltaEn)}`}
          </span>
        )}
        {s.motivoRechazo !== null && (
          <span className="text-sm text-text-strong">Motivo del rechazo: {s.motivoRechazo}</span>
        )}
        {s.resultado !== null && <span className="text-sm text-text-strong">{s.resultado}</span>}
        {pendiente && !resuelveElTipo && SOLO_ADMINISTRADOR.has(s.tipo) && (
          <span className="text-sm font-medium text-text-strong">
            La resuelve un administrador.
          </span>
        )}
      </div>
      {conBotones && (
        <div className="flex shrink-0 gap-2">
          <Boton
            variante="secundario"
            disabled={ocupada}
            onClick={() => {
              alRechazar(s);
            }}
          >
            Rechazar
          </Boton>
          <Boton
            cargando={ocupada}
            onClick={() => {
              alAprobar(s);
            }}
          >
            Aprobar
          </Boton>
        </div>
      )}
    </li>
  );
}

function tituloSinSolicitudes(pestana: string, puedeResolver: boolean): string {
  if (pestana !== 'pendientes') return 'Todavía no hay solicitudes resueltas';
  return puedeResolver ? 'No hay solicitudes por aprobar' : 'No tienes solicitudes pendientes';
}

/**
 * Bandeja de solicitudes. Quien resuelve (administrador y staff) ve las de todo el gimnasio y
 * aprueba o rechaza las de su permiso; el entrenador ve solo las que pidió y cómo terminaron.
 */
export function Bandeja({ puedeResolver }: Readonly<{ puedeResolver: boolean }>) {
  const { avisar } = useAvisos();
  const { usuario } = useSesion();
  const [pestana, setPestana] = useState<Pestana>('pendientes');
  // Cada respuesta lleva la pestaña que la pidió. Una tardía de la otra pestaña se descarta al
  // llegar: si se guardara, taparía la de esta y la página quedaría en "Cargando…".
  const pestanaVigente = useRef<Pestana>('pendientes');
  const [respuesta, setRespuesta] = useState<{
    pestana: Pestana;
    solicitudes: Solicitud[] | null;
    error: string | null;
  } | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [ocupada, setOcupada] = useState<string | null>(null);
  const [rechazando, setRechazando] = useState<Solicitud | null>(null);
  // Anular un pago no se deshace: se confirma antes. Autorizar un ingreso corre, vence en 10 minutos.
  const [confirmando, setConfirmando] = useState<Solicitud | null>(null);
  const [enviandoRechazo, setEnviandoRechazo] = useState(false);
  const delMomento = respuesta?.pestana === pestana ? respuesta : null;
  const lista = delMomento?.solicitudes ?? null;
  const error = delMomento?.error ?? null;

  const cargar = useCallback(async (cual: Pestana) => {
    try {
      const { solicitudes } = await pedir(`/v1/solicitudes?estado=${cual}`, {
        esquema: esquemaListaSolicitudes,
      });
      if (pestanaVigente.current !== cual) return;
      setRespuesta({ pestana: cual, solicitudes, error: null });
      setAhora(Date.now());
    } catch (error_) {
      if (pestanaVigente.current !== cual) return;
      setRespuesta((anterior) => ({
        pestana: cual,
        // Si ya había una lista de esta pestaña, se conserva y se avisa en el próximo intento.
        solicitudes: anterior?.pestana === cual ? anterior.solicitudes : null,
        error: erroresDeApi(error_).general ?? 'No se pudo cargar.',
      }));
    }
  }, []);

  useEffect(() => {
    pestanaVigente.current = pestana;
    void cargar(pestana);
    const reloj = setInterval(() => {
      void cargar(pestana);
    }, CADA_MS);
    return () => {
      clearInterval(reloj);
    };
  }, [pestana, cargar]);

  async function resolver(s: Solicitud, cuerpo: object): Promise<Solicitud | null> {
    try {
      const { solicitud } = await pedir(`/v1/solicitudes/${s.id}/resolver`, {
        metodo: 'POST',
        cuerpo,
        esquema: respuestaResolver,
      });
      return solicitud;
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo resolver la solicitud.', 'error');
      // Otro la resolvió o venció: se vuelve a leer para mostrar cómo quedó.
      if (error_ instanceof ErrorApi && error_.estado === 409) void cargar(pestana);
      return null;
    }
  }

  async function aprobar(s: Solicitud) {
    setOcupada(s.id);
    const resultado = await resolver(s, { decision: 'aprobar' });
    setOcupada(null);
    if (resultado === null) return;
    if (resultado.estado === 'no_aplicable') {
      avisar(`No se pudo aplicar: ${resultado.resultado ?? 'ya no corresponde.'}`, 'error');
    } else {
      avisar('Solicitud aprobada.');
    }
    void cargar(pestana);
  }

  function pedirAprobar(s: Solicitud) {
    if (s.tipo === 'anular_pago') setConfirmando(s);
    else void aprobar(s);
  }

  async function rechazar(s: Solicitud, motivo: string) {
    setEnviandoRechazo(true);
    const resultado = await resolver(s, { decision: 'rechazar', motivo });
    setEnviandoRechazo(false);
    if (resultado === null) return;
    setRechazando(null);
    avisar('Solicitud rechazada.');
    void cargar(pestana);
  }

  const tituloVacio = tituloSinSolicitudes(pestana, puedeResolver);

  return (
    <>
      <fieldset className="mb-4 flex min-w-0 gap-2">
        <legend className="sr-only">Qué solicitudes ver</legend>
        <Boton
          variante={pestana === 'pendientes' ? 'primario' : 'secundario'}
          aria-pressed={pestana === 'pendientes'}
          onClick={() => {
            setPestana('pendientes');
          }}
        >
          {puedeResolver ? 'Por aprobar' : 'Pendientes'}
        </Boton>
        <Boton
          variante={pestana === 'resueltas' ? 'primario' : 'secundario'}
          aria-pressed={pestana === 'resueltas'}
          onClick={() => {
            setPestana('resueltas');
          }}
        >
          Resueltas
        </Boton>
      </fieldset>

      {error !== null && lista === null && (
        <ErrorCarga
          mensaje={error}
          reintentar={() => {
            void cargar(pestana);
          }}
        />
      )}
      {error === null && lista === null && <Esqueleto filas={3} />}
      {lista?.length === 0 && <EstadoVacio titulo={tituloVacio} />}
      {lista !== null && lista.length > 0 && (
        <ul className={CLASE_LISTA}>
          {lista.map((s) => (
            <FilaSolicitud
              key={s.id}
              s={s}
              quien={usuario}
              ahora={ahora}
              ocupada={ocupada === s.id}
              alAprobar={pedirAprobar}
              alRechazar={setRechazando}
            />
          ))}
        </ul>
      )}

      <Dialogo
        abierto={confirmando !== null}
        titulo="¿Aprobar esta solicitud?"
        alCerrar={() => {
          setConfirmando(null);
        }}
      >
        {confirmando !== null && (
          <>
            <p className="font-semibold text-text-titulo">
              {resumenDeSolicitud(confirmando).titulo}
            </p>
            <p className="mb-4 mt-1 text-text-strong">{resumenDeSolicitud(confirmando).detalle}</p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Boton
                variante="secundario"
                onClick={() => {
                  setConfirmando(null);
                }}
              >
                Cancelar
              </Boton>
              <Boton
                variante="peligro"
                onClick={() => {
                  const s = confirmando;
                  setConfirmando(null);
                  void aprobar(s);
                }}
              >
                Sí, anular el pago
              </Boton>
            </div>
          </>
        )}
      </Dialogo>
      <Dialogo
        abierto={rechazando !== null}
        titulo="¿Rechazar esta solicitud?"
        alCerrar={() => {
          setRechazando(null);
        }}
        bloqueado={enviandoRechazo}
      >
        {rechazando !== null && (
          <>
            <p className="mb-4 text-text-strong">{resumenDeSolicitud(rechazando).titulo}</p>
            <FormularioRechazo
              enviando={enviandoRechazo}
              alRechazar={(motivo) => {
                void rechazar(rechazando, motivo);
              }}
              alCancelar={() => {
                setRechazando(null);
              }}
            />
          </>
        )}
      </Dialogo>
    </>
  );
}
