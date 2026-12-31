'use client';

import {
  compararDatos,
  esquemaAprobarEnvio,
  esquemaEnvioAprobado,
  esquemaSocioDetalle,
  type CampoDatos,
  type EnvioDatos,
  type SocioDetalle,
  MENSAJE_FALTA_AUTORIZACION,
} from '@corexa/shared';
import { useId, useState } from 'react';
import { z } from 'zod';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { NacimientoYEdad } from '@/components/socios/edad';
import { ErrorApi, pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';
import { Autorizacion } from './autorizacion';
import { BuscarSocio } from './buscar-socio';
import { Descartar } from './descartar';
import { Diferencias } from './diferencias';
import { PlanAlAprobar, type PlanElegido } from './plan-al-aprobar';
import { QuienEs } from './quien-es';
import { SinFicha } from './sin-ficha';

const respuestaFicha = z.object({ socio: esquemaSocioDetalle });
const SIN_PLAN: PlanElegido = { planId: '', vencimiento: '' };

/** La ficha elegida. Mientras se vuelve a cargar, sigue a la vista la anterior. */
function useFicha(socioId: string | null) {
  const consulta = useConsulta(
    () =>
      socioId === null
        ? Promise.resolve(null)
        : pedir(`/v1/socios/${socioId}`, { esquema: respuestaFicha }),
    `ficha-${socioId ?? ''}`,
  );
  const [anterior, setAnterior] = useState<SocioDetalle | null>(null);
  const nueva = consulta.datos?.socio;
  if (nueva !== undefined && nueva !== anterior) setAnterior(nueva);
  const ficha = [nueva, anterior].find((socio) => socio?.id === socioId) ?? null;
  return { ficha, cargando: consulta.cargando, error: consulta.error, recargar: consulta.recargar };
}

/** Plan y fecha van juntos: el error se muestra junto al que falta. */
function faltaDelPlan({ planId, vencimiento }: PlanElegido): ErroresCampos {
  if (planId !== '' && vencimiento === '') {
    return { 'membresia.vencimiento': 'Indica cuándo vence.' };
  }
  if (planId === '' && vencimiento !== '') return { 'membresia.planId': 'Elige un plan.' };
  return {};
}

/** El envío ya fue revisado, cambió o choca con lo guardado: hay que volver a mirar. */
const esConflicto = (causa: unknown): causa is ErrorApi =>
  causa instanceof ErrorApi && (causa.estado === 404 || causa.estado === 409);

export interface PropsRevisarEnvio {
  envio: EnvioDatos;
  /** El último conflicto de este envío, para que siga a la vista. */
  conflicto: string | null;
  alIntentar: () => void;
  alConflicto: (mensaje: string) => void;
  alResolver: () => void;
  /** Cambió la petición al adulto. */
  alActualizar: () => void;
}

/** El envío abierto: a quién corresponde, qué cambiaría y los botones. */
export function RevisarEnvio({
  envio,
  conflicto,
  alIntentar,
  alConflicto,
  alResolver,
  alActualizar,
}: Readonly<PropsRevisarEnvio>) {
  const { avisar } = useAvisos();
  const [socioId, setSocioId] = useState(envio.propuesta?.socioId ?? null);
  /** Si la ficha se eligió o se quitó a mano, el foco la sigue. */
  const [aMano, setAMano] = useState(false);
  const [cambiar, setCambiar] = useState<CampoDatos[]>([]);
  const [descartadas, setDescartadas] = useState<string[]>([]);
  const [plan, setPlan] = useState(SIN_PLAN);
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const { ficha, cargando, error, recargar } = useFicha(socioId);
  const propuesta = envio.propuesta;
  const { autorizacion } = envio;
  // Sin la autorización de su adulto no se usan los datos; descartarlos sí se puede.
  const falta = autorizacion !== null && autorizacion.estado !== 'aceptada';
  const idMotivo = useId();
  const motivo = falta ? idMotivo : undefined;

  function limpiar() {
    setErrores({});
    setGeneral(null);
    alIntentar();
  }

  /** Con `deEntrada`, esos datos parten en "Cambiar". */
  function elegir(id: string | null, deEntrada: CampoDatos[] = []) {
    if (id === null && socioId !== null) setDescartadas((antes) => [...antes, socioId]);
    setSocioId(id);
    setAMano(true);
    setCambiar(deEntrada);
    setPlan(SIN_PLAN);
    limpiar();
  }

  /** Un conflicto pide mirar de nuevo; lo demás (sin conexión, datos) se muestra aquí. */
  function fallar(causa: unknown) {
    if (esConflicto(causa)) {
      alConflicto(causa.message);
      recargar();
      return;
    }
    const { campos, general: mensaje } = erroresDeApi(causa);
    setErrores(campos);
    setGeneral(mensaje);
  }

  async function aprobar(socio: SocioDetalle) {
    limpiar();
    const conPlan = socio.membresia === null && (plan.planId !== '' || plan.vencimiento !== '');
    const faltan = conPlan ? faltaDelPlan(plan) : {};
    if (Object.keys(faltan).length > 0) {
      setErrores(faltan);
      return;
    }
    const distintos = new Set(
      compararDatos(envio, socio)
        .filter((c) => c.estado === 'distinto')
        .map((c) => c.campo),
    );
    const resultado = validar(esquemaAprobarEnvio, {
      veces: envio.veces,
      socioId: socio.id,
      cambiar: cambiar.filter((campo) => distintos.has(campo)),
      ...(conPlan ? { membresia: plan } : {}),
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setOcupado(true);
    try {
      const { socio: guardado } = await pedir(`/v1/datos-socio/${envio.id}/aprobar`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: esquemaEnvioAprobado,
      });
      const nombre = `${guardado.nombre} ${guardado.apellido}`.trim();
      avisar(`Se actualizó la ficha de ${nombre}.`);
      alResolver();
    } catch (error_) {
      setOcupado(false);
      fallar(error_);
    }
  }

  async function descartar() {
    limpiar();
    try {
      await pedir(`/v1/datos-socio/${envio.id}?veces=${String(envio.veces)}`, {
        metodo: 'DELETE',
      });
      avisar(`Se descartaron los datos de ${envio.nombre} ${envio.apellido}.`);
      alResolver();
    } catch (error_) {
      fallar(error_);
    }
  }

  return (
    <div className="flex flex-col gap-4 border-t border-borde px-4 py-4">
      <p className="cifras text-sm text-text-strong">
        {envio.fechaNacimiento === null ? (
          'Sin fecha de nacimiento'
        ) : (
          <>
            Nació el <NacimientoYEdad fecha={envio.fechaNacimiento} />
          </>
        )}
      </p>
      {autorizacion !== null && (
        <Autorizacion
          envio={envio}
          autorizacion={autorizacion}
          alActualizar={() => {
            limpiar();
            alActualizar();
          }}
          alConflicto={(mensaje) => {
            alConflicto(mensaje);
            recargar();
          }}
        />
      )}
      {socioId === null && (
        <>
          {propuesta !== null && (
            <Boton
              variante="secundario"
              className="self-start"
              onClick={() => {
                elegir(propuesta.socioId);
              }}
            >
              Volver a la propuesta
            </Boton>
          )}
          {propuesta?.por !== 'rut' && (
            <SinFicha
              envio={envio}
              descartadas={descartadas}
              motivo={motivo}
              alElegir={(id) => {
                // Es esta persona, con otro RUT: el que envió reemplaza al de la ficha.
                elegir(id, ['rut']);
              }}
            />
          )}
          <BuscarSocio enfocar={aMano} alElegir={elegir} />
        </>
      )}
      {socioId !== null && ficha === null && error === null && <Esqueleto filas={3} />}
      {error !== null && (
        <>
          <ErrorCarga mensaje={error.message} reintentar={recargar} />
          <Boton
            variante="secundario"
            className="self-start"
            onClick={() => {
              elegir(null);
            }}
          >
            Es otra persona
          </Boton>
        </>
      )}
      {ficha !== null && (
        <>
          <QuienEs
            ficha={ficha}
            propuesta={propuesta}
            enfocar={aMano}
            alCambiar={() => {
              elegir(null);
            }}
            alVolver={
              propuesta === null || propuesta.socioId === ficha.id
                ? null
                : () => {
                    elegir(propuesta.socioId);
                  }
            }
          />
          <Diferencias
            envio={envio}
            ficha={ficha}
            cambiar={cambiar}
            alElegir={(campo, cambia) => {
              setCambiar((antes) =>
                cambia ? [...antes, campo] : antes.filter((c) => c !== campo),
              );
            }}
          />
          {ficha.membresia === null && (
            <PlanAlAprobar
              elegido={plan}
              errores={errores}
              alCambiar={(elegido) => {
                setPlan(elegido);
                setErrores({});
                setGeneral(null);
              }}
            />
          )}
        </>
      )}
      <AlertaFormulario mensaje={conflicto ?? general} />
      {falta && (
        <p id={idMotivo} className="text-sm font-medium text-text-strong">
          {MENSAJE_FALTA_AUTORIZACION}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Boton
          cargando={ocupado}
          disabled={falta || ficha === null || cargando}
          aria-describedby={motivo}
          onClick={() => {
            if (ficha !== null) void aprobar(ficha);
          }}
        >
          Aprobar
        </Boton>
        <Descartar deshabilitado={ocupado} alDescartar={descartar} />
      </div>
    </div>
  );
}
