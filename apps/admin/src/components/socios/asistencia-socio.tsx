'use client';

import {
  CODIGOS_ERROR,
  esquemaHistorialAsistencia,
  esquemaIngresoRegistrado,
  formatearFecha,
  type FechaISO,
} from '@corexa/shared';
import { useState } from 'react';
import { EtiquetaAlerta } from '@/components/asistencia/alerta';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { ErrorApi, pedir } from '@/lib/api';
import { horaChile, TEXTO_ORIGEN } from '@/lib/formato-asistencia';
import { erroresDeApi } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

/** Asistencia en la ficha: registrar a mano, cuántas veces vino y los últimos ingresos. */
export function AsistenciaDelSocio({ socioId }: Readonly<{ socioId: string }>) {
  const { avisar } = useAvisos();
  const [registrando, setRegistrando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const consulta = useConsulta(
    () => pedir(`/v1/socios/${socioId}/asistencias`, { esquema: esquemaHistorialAsistencia }),
    `asistencias-${socioId}`,
  );

  async function registrar(confirmarInactivo: boolean) {
    setRegistrando(true);
    try {
      const { repetido } = await pedir(`/v1/socios/${socioId}/asistencias`, {
        metodo: 'POST',
        cuerpo: { confirmarInactivo },
        esquema: esquemaIngresoRegistrado,
      });
      avisar(repetido ? 'Ya tenía un ingreso hace pocos minutos.' : 'Ingreso registrado.');
      setConfirmar(false);
      consulta.recargar();
    } catch (error_) {
      if (error_ instanceof ErrorApi && error_.codigo === CODIGOS_ERROR.SOCIO_INACTIVO) {
        setConfirmar(true);
      } else {
        avisar(erroresDeApi(error_).general ?? 'No se pudo registrar el ingreso.', 'error');
        setConfirmar(false);
      }
    } finally {
      setRegistrando(false);
    }
  }

  const datos = consulta.datos;
  return (
    <Tarjeta>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-bold">Asistencia</h2>
        <Boton variante="secundario" cargando={registrando} onClick={() => void registrar(false)}>
          Registrar ingreso
        </Boton>
      </div>
      {consulta.cargando && <Esqueleto filas={2} />}
      {consulta.error !== null && (
        <ErrorCarga mensaje={consulta.error.message} reintentar={consulta.recargar} />
      )}
      {datos !== null && (
        <>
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
                  <EtiquetaAlerta alerta={a.alerta} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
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
          <Boton cargando={registrando} onClick={() => void registrar(true)}>
            Sí, registrar
          </Boton>
        </div>
      </Dialogo>
    </Tarjeta>
  );
}
