'use client';

import {
  CODIGOS_ERROR,
  diasVisitadosEnLaSemana,
  esquemaAnularIngreso,
  esquemaAutorizacionIngreso,
  esquemaHistorialAsistencia,
  esquemaIngresoRegistrado,
  formatearFecha,
  hoyEnChile,
  tienePermiso,
  type Asistencia,
  type FechaISO,
  puedePedir as rolPuedePedir,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { EtiquetaAlerta } from '@/components/asistencia/alerta';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { ErrorApi, pedir } from '@/lib/api';
import { horaChile, TEXTO_ORIGEN } from '@/lib/formato-asistencia';
import { erroresDeApi, validar } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

/** Pide el motivo y anula un ingreso: no se borra, deja de contar. */
function FormularioAnular({
  ingreso,
  alAnular,
  alCerrar,
}: Readonly<{ ingreso: Asistencia; alAnular: () => void; alCerrar: () => void }>) {
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaAnularIngreso, { motivo });
    if (!resultado.ok) {
      setError(resultado.errores.motivo);
      return;
    }
    setGuardando(true);
    try {
      await pedir(`/v1/asistencias/${ingreso.id}/anular`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
      });
      alAnular();
    } catch (error_) {
      setError(erroresDeApi(error_).general ?? 'No se pudo anular.');
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <p className="text-text-strong">
        Ingreso del {formatearFecha(ingreso.fecha as FechaISO)} a las{' '}
        {horaChile(ingreso.registradoEn)}. Quedará marcado como anulado y no contará en los
        reportes.
      </p>
      <Entrada
        etiqueta="Motivo"
        value={motivo}
        error={error}
        onChange={(e) => {
          setMotivo(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          Anular ingreso
        </Boton>
      </div>
    </form>
  );
}

/**
 * El socio no está habilitado a ingresar (deuda, sin plan o inactivo). Recepción ve el motivo;
 * solo un administrador puede autorizar el ingreso, y deja su motivo.
 */
function FormularioNoHabilitado({
  mensaje,
  puedeAutorizar,
  puedePedir,
  autorizando,
  alAutorizar,
  alCerrar,
}: Readonly<{
  mensaje: string;
  puedeAutorizar: boolean;
  /** El entrenador no autoriza: pide la autorización y la aprueba un administrador. */
  puedePedir: boolean;
  autorizando: boolean;
  alAutorizar: (motivo: string) => void;
  alCerrar: () => void;
}>) {
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);

  function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaAutorizacionIngreso, { motivo });
    if (!resultado.ok) {
      setError(resultado.errores.motivo);
      return;
    }
    setError(undefined);
    alAutorizar(resultado.datos.motivo);
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4" noValidate>
      <p role="alert" className="font-semibold text-estado-moroso">
        {mensaje}
      </p>
      {puedeAutorizar || puedePedir ? (
        <>
          <Entrada
            etiqueta={
              puedeAutorizar ? 'Motivo para autorizar su ingreso' : 'Motivo para pedir su ingreso'
            }
            value={motivo}
            error={error}
            onChange={(e) => {
              setMotivo(e.target.value);
            }}
          />
          {puedePedir && (
            <p className="text-sm text-text-strong">
              Un administrador debe aprobarlo y la solicitud vence en 10 minutos.
            </p>
          )}
        </>
      ) : (
        <p className="text-text-strong">
          Cobra o renueva su plan para habilitarlo, o pide a un administrador que lo autorice.
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar}>
          {puedeAutorizar || puedePedir ? 'Cancelar' : 'Entendido'}
        </Boton>
        {(puedeAutorizar || puedePedir) && (
          <Boton type="submit" cargando={autorizando}>
            {puedeAutorizar ? 'Autorizar ingreso' : 'Pedir autorización'}
          </Boton>
        )}
      </div>
    </form>
  );
}

/** Días que vino esta semana, contra el máximo del plan si lo tiene. */
function EstaSemana({ dias, maximo }: Readonly<{ dias: number; maximo: number | null }>) {
  const unidad = dias === 1 ? 'día' : 'días';
  const texto = maximo === null ? `${dias} ${unidad}` : `${dias} de ${maximo}`;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <p className="text-sm text-text-strong">
        Visitas de esta semana: <strong className="cifras text-text-titulo">{texto}</strong>
      </p>
      {maximo !== null && (
        <span aria-hidden="true" className="flex gap-1">
          {Array.from({ length: maximo }, (_, indice) => (
            <span
              key={indice}
              className={`h-2 w-7 rounded-sm ${indice < dias ? 'bg-brand-primary' : 'bg-borde'}`}
            />
          ))}
        </span>
      )}
      {maximo !== null && dias > maximo && (
        <span className="rounded-md bg-solido-vencido px-2 py-0.5 text-xs font-semibold text-brand-deep">
          Pasó su plan
        </span>
      )}
    </div>
  );
}

/** Alto de la barra por cada día que vino. */
const PIXELES_POR_DIA = 8;

function colorDeSemana(dias: number, maximo: number | null, actual: boolean): string {
  if (maximo !== null && dias > maximo) return 'bg-solido-vencido';
  return actual ? 'bg-brand-accent' : 'bg-brand-primary';
}

/** Días que vino en cada una de las últimas semanas. */
function GraficoSemanas({
  semanas,
  maximo,
}: Readonly<{ semanas: { lunes: string; dias: number }[]; maximo: number | null }>) {
  return (
    <ul aria-label="Días por semana, las últimas 8" className="mb-3 flex items-end gap-1.5">
      {semanas.map(({ lunes, dias }, indice) => {
        const fecha = formatearFecha(lunes as FechaISO).slice(0, 5);
        const unidad = dias === 1 ? 'día' : 'días';
        const pasada = maximo !== null && dias > maximo ? ', pasó su plan' : '';
        return (
          <li key={lunes} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
            <span className="sr-only">
              Semana del {fecha}: {dias} {unidad}
              {pasada}
            </span>
            <span aria-hidden="true" className="cifras text-xs text-text-strong">
              {dias}
            </span>
            <span
              aria-hidden="true"
              className={`w-full max-w-8 rounded-t ${colorDeSemana(dias, maximo, indice === semanas.length - 1)}`}
              style={{ height: dias * PIXELES_POR_DIA + 2 }}
            />
            <span aria-hidden="true" className="cifras text-[0.6875rem] text-text-muted">
              {fecha}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Asistencia en la ficha: registrar a mano, cuántas veces vino y los últimos ingresos. */
export function AsistenciaDelSocio({
  socioId,
  visitasSemana,
}: Readonly<{ socioId: string; visitasSemana: number | null }>) {
  const { avisar } = useAvisos();
  const [registrando, setRegistrando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [noHabilitado, setNoHabilitado] = useState<string | null>(null);
  const [porAnular, setPorAnular] = useState<Asistencia | null>(null);
  const { usuario } = useSesion();
  // Recepción solo anula los del día; la API lo vuelve a comprobar.
  const puedeAnular = (fecha: string) =>
    usuario !== null && (tienePermiso(usuario.rol, 'reportes.ver') || fecha === hoyEnChile());
  const consulta = useConsulta(
    () => pedir(`/v1/socios/${socioId}/asistencias`, { esquema: esquemaHistorialAsistencia }),
    `asistencias-${socioId}`,
  );

  async function registrar(opciones: { confirmarInactivo?: boolean; motivo?: string } = {}) {
    setRegistrando(true);
    try {
      const { repetido } = await pedir(`/v1/socios/${socioId}/asistencias`, {
        metodo: 'POST',
        cuerpo: {
          confirmarInactivo: opciones.confirmarInactivo ?? false,
          ...(opciones.motivo === undefined ? {} : { autorizacion: { motivo: opciones.motivo } }),
        },
        esquema: esquemaIngresoRegistrado,
      });
      avisar(repetido ? 'Ya tenía un ingreso hace pocos minutos.' : 'Ingreso registrado.');
      setConfirmar(false);
      setNoHabilitado(null);
      consulta.recargar();
    } catch (error_) {
      if (error_ instanceof ErrorApi && error_.codigo === CODIGOS_ERROR.SOCIO_INACTIVO) {
        setConfirmar(true);
      } else if (
        error_ instanceof ErrorApi &&
        error_.codigo === CODIGOS_ERROR.INGRESO_NO_HABILITADO
      ) {
        setNoHabilitado(error_.message);
      } else {
        avisar(erroresDeApi(error_).general ?? 'No se pudo registrar el ingreso.', 'error');
        setConfirmar(false);
      }
    } finally {
      setRegistrando(false);
    }
  }

  async function pedirAutorizacion(motivo: string) {
    setRegistrando(true);
    try {
      await pedir('/v1/solicitudes', {
        metodo: 'POST',
        cuerpo: { tipo: 'autorizar_ingreso', socioId, motivo },
      });
      avisar('Pedimos la autorización al administrador. La ves en "Mis solicitudes".');
      setNoHabilitado(null);
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo enviar la solicitud.', 'error');
    } finally {
      setRegistrando(false);
    }
  }

  const datos = consulta.datos;
  return (
    <Tarjeta>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-bold">Asistencia</h2>
        <Boton variante="secundario" cargando={registrando} onClick={() => void registrar()}>
          Registrar ingreso
        </Boton>
      </div>
      {consulta.cargando && <Esqueleto filas={2} />}
      {consulta.error !== null && (
        <ErrorCarga mensaje={consulta.error.message} reintentar={consulta.recargar} />
      )}
      {datos !== null && (
        <>
          <EstaSemana
            dias={
              datos.semanas?.at(-1)?.dias ??
              diasVisitadosEnLaSemana(
                datos.ultimos.filter((a) => !a.anulada).map((a) => a.fecha as FechaISO),
                hoyEnChile(),
              )
            }
            maximo={visitasSemana}
          />
          {datos.semanas !== undefined && (
            <GraficoSemanas semanas={datos.semanas} maximo={visitasSemana} />
          )}
          <p className="mb-2 text-sm text-text-strong">
            Este mes: <strong className="cifras">{datos.esteMes}</strong> · Mes anterior:{' '}
            <strong className="cifras">{datos.mesAnterior}</strong>
          </p>
          {datos.ultimos.length === 0 && (
            <p className="text-sm text-text-muted">Aún no registra ingresos.</p>
          )}
          <ul className="max-h-64 divide-y divide-borde overflow-y-auto">
            {datos.ultimos.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="cifras text-text-titulo">
                  {formatearFecha(a.fecha as FechaISO)} · {horaChile(a.registradoEn)}
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-text-muted">{TEXTO_ORIGEN[a.origen]}</span>
                  {a.anulada ? (
                    <span className="text-xs font-semibold text-text-muted">Anulado</span>
                  ) : (
                    <>
                      <EtiquetaAlerta alerta={a.alerta} />
                      {puedeAnular(a.fecha) && (
                        <Boton
                          variante="fantasma"
                          onClick={() => {
                            setPorAnular(a);
                          }}
                        >
                          Anular
                        </Boton>
                      )}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Dialogo
        abierto={porAnular !== null}
        titulo="Anular ingreso"
        alCerrar={() => {
          setPorAnular(null);
        }}
      >
        {porAnular !== null && (
          <FormularioAnular
            ingreso={porAnular}
            alAnular={() => {
              setPorAnular(null);
              avisar('Ingreso anulado.');
              consulta.recargar();
            }}
            alCerrar={() => {
              setPorAnular(null);
            }}
          />
        )}
      </Dialogo>
      <Dialogo
        abierto={noHabilitado !== null}
        titulo="Ingreso no habilitado"
        alCerrar={() => {
          setNoHabilitado(null);
        }}
      >
        {noHabilitado !== null && (
          <FormularioNoHabilitado
            mensaje={noHabilitado}
            puedeAutorizar={usuario !== null && tienePermiso(usuario.rol, 'asistencia.autorizar')}
            puedePedir={usuario !== null && rolPuedePedir(usuario.rol, 'autorizar_ingreso')}
            autorizando={registrando}
            alAutorizar={(motivo) =>
              void (usuario !== null && tienePermiso(usuario.rol, 'asistencia.autorizar')
                ? registrar({ motivo })
                : pedirAutorizacion(motivo))
            }
            alCerrar={() => {
              setNoHabilitado(null);
            }}
          />
        )}
      </Dialogo>
      <Dialogo
        abierto={confirmar}
        titulo="Este socio está inactivo"
        alCerrar={() => {
          setConfirmar(false);
        }}
      >
        <p className="mb-6 text-text-strong">¿Registrar su ingreso de todos modos?</p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton
            variante="secundario"
            onClick={() => {
              setConfirmar(false);
            }}
          >
            Cancelar
          </Boton>
          <Boton cargando={registrando} onClick={() => void registrar({ confirmarInactivo: true })}>
            Sí, registrar
          </Boton>
        </div>
      </Dialogo>
    </Tarjeta>
  );
}
