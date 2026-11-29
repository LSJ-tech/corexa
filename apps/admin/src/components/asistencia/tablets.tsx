'use client';

import {
  esquemaCodigosEncolados,
  esquemaDispositivo,
  esquemaNuevoDispositivo,
  type Dispositivo,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { CartelDeEntrada } from '@/components/asistencia/cartel';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { cerrarSesionEnApi, pedir } from '@/lib/api';
import { erroresDeApi, validar } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

const lista = z.object({ dispositivos: z.array(esquemaDispositivo) });

function textoDeEnvio(encolados: number): string {
  if (encolados === 0) return 'Todos los socios con correo ya recibieron su código.';
  const socios = encolados === 1 ? 'socio' : 'socios';
  return `Estamos enviando el código a ${String(encolados)} ${socios}.`;
}

const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', hour12: false });

/** Activar este equipo como tablet de entrada, ver las activas y enviar los códigos. */
export function Tablets() {
  const { avisar } = useAvisos();
  const [nombre, setNombre] = useState('Tablet entrada');
  const [error, setError] = useState<string | undefined>(undefined);
  const [confirmando, setConfirmando] = useState(false);
  const [porRevocar, setPorRevocar] = useState<Dispositivo | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const consulta = useConsulta(
    () => pedir('/v1/asistencia/dispositivos', { esquema: lista }),
    'dispositivos',
  );

  function pedirConfirmacion(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaNuevoDispositivo, { nombre });
    setError(resultado.ok ? undefined : resultado.errores.nombre);
    if (resultado.ok) setConfirmando(true);
  }

  async function activar() {
    setOcupado(true);
    try {
      await pedir('/v1/asistencia/dispositivos', { metodo: 'POST', cuerpo: { nombre } });
      // En la entrada no puede quedar abierta la sesión del administrador.
      await cerrarSesionEnApi();
      // Recarga completa a propósito: no debe quedar nada de la sesión en memoria.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/tablet');
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo activar la tablet.', 'error');
      setOcupado(false);
      setConfirmando(false);
    }
  }

  async function revocar(dispositivo: Dispositivo) {
    try {
      await pedir(`/v1/asistencia/dispositivos/${dispositivo.id}/revocar`, { metodo: 'PATCH' });
      avisar(`${dispositivo.nombre} quedó desactivada.`);
      consulta.recargar();
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo desactivar.', 'error');
    } finally {
      setPorRevocar(null);
    }
  }

  async function enviarCodigos() {
    setOcupado(true);
    try {
      const { encolados } = await pedir('/v1/asistencia/enviar-codigos', {
        metodo: 'POST',
        esquema: esquemaCodigosEncolados,
      });
      avisar(textoDeEnvio(encolados));
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo enviar.', 'error');
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Tarjeta>
        <h2 className="mb-2 text-base font-bold">Usar este equipo como tablet de entrada</h2>
        <p className="mb-4 text-sm text-text-strong">
          Abre esta página en la tablet que quedará en la puerta. Al activarla se cerrará tu sesión
          en ella y quedará solo la pantalla de ingreso.
        </p>
        <form onSubmit={pedirConfirmacion} className="flex flex-col gap-3" noValidate>
          <Entrada
            etiqueta="Nombre de la tablet"
            value={nombre}
            error={error}
            onChange={(e) => {
              setNombre(e.target.value);
            }}
          />
          <Boton type="submit">Activar en este equipo</Boton>
        </form>
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-2 text-base font-bold">Códigos de los socios</h2>
        <p className="mb-4 text-sm text-text-strong">
          Envía su código QR a los socios activos que autorizaron correo y todavía no lo reciben.
        </p>
        <Boton variante="secundario" cargando={ocupado} onClick={() => void enviarCodigos()}>
          Enviar a quienes no lo han recibido
        </Boton>
      </Tarjeta>
      <CartelDeEntrada />
      <Tarjeta className="lg:col-span-2">
        <h2 className="mb-3 text-base font-bold">Tablets</h2>
        {consulta.cargando && <Esqueleto filas={2} />}
        {consulta.error !== null && (
          <ErrorCarga mensaje={consulta.error.message} reintentar={consulta.recargar} />
        )}
        {consulta.datos?.dispositivos.length === 0 && (
          <p className="text-sm text-text-strong">Aún no hay ninguna tablet activada.</p>
        )}
        <ul className="divide-y divide-borde">
          {consulta.datos?.dispositivos.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="flex flex-col text-sm">
                <span className="font-semibold text-text-titulo">{d.nombre}</span>
                <span className="text-text-muted">
                  Activada el {fechaHora(d.creadoEn)} ·{' '}
                  {d.ultimoUsoEn === null ? 'sin uso' : `último uso ${fechaHora(d.ultimoUsoEn)}`}
                </span>
              </span>
              {d.revocadoEn === null ? (
                <Boton
                  variante="secundario"
                  onClick={() => {
                    setPorRevocar(d);
                  }}
                >
                  <span>Desactivar</span>
                  <span className="sr-only"> {d.nombre}</span>
                </Boton>
              ) : (
                <span className="text-sm text-text-muted">Desactivada</span>
              )}
            </li>
          ))}
        </ul>
      </Tarjeta>

      <Dialogo
        abierto={confirmando}
        titulo="¿Activar la tablet en este equipo?"
        bloqueado={ocupado}
        alCerrar={() => {
          setConfirmando(false);
        }}
      >
        <p className="mb-6 text-text-strong">
          Se cerrará tu sesión aquí y este equipo quedará mostrando la pantalla de ingreso.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton
            variante="secundario"
            onClick={() => {
              setConfirmando(false);
            }}
          >
            Cancelar
          </Boton>
          <Boton cargando={ocupado} onClick={() => void activar()}>
            Activar y cerrar mi sesión
          </Boton>
        </div>
      </Dialogo>
      <Dialogo
        abierto={porRevocar !== null}
        titulo="¿Desactivar esta tablet?"
        alCerrar={() => {
          setPorRevocar(null);
        }}
      >
        {porRevocar !== null && (
          <>
            <p className="mb-6 text-text-strong">
              {porRevocar.nombre} dejará de registrar ingresos. Para usarla otra vez habrá que
              activarla de nuevo.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Boton
                variante="secundario"
                onClick={() => {
                  setPorRevocar(null);
                }}
              >
                Cancelar
              </Boton>
              <Boton onClick={() => void revocar(porRevocar)}>Desactivar tablet</Boton>
            </div>
          </>
        )}
      </Dialogo>
    </div>
  );
}
