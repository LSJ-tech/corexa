'use client';

import {
  calcularEstadoCobranza,
  deudaDeMembresia,
  esquemaConfiguracion,
  esquemaIngresosDelTramo,
  esquemaSocioDetalle,
  formatearFecha,
  formatearPesos,
  tienePermiso,
  type DatosAjustarVencimiento,
  type FechaISO,
  type MembresiaAjustable,
  type Plan,
  type PrevisionDeAjuste,
  type SocioDetalle,
} from '@corexa/shared';
import { useState } from 'react';
import { z } from 'zod';
import { tieneCobroAutomatico } from '@/components/pagos/dialogo-registrar-pago';
import { Boton } from '@/components/ui/boton';
import { pedir } from '@/lib/api';
import { erroresDeApi, type ErroresCampos } from '@/lib/formularios';
import { erroresDePedido } from '@/lib/pedir-aprobacion';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';

/** Lo común de las ventanas que mueven un vencimiento o congelan a quien debe. */

const respuestaSocio = z.object({ socio: esquemaSocioDetalle });
const respuestaConfiguracion = z.object({ configuracion: esquemaConfiguracion });
type Membresia = NonNullable<SocioDetalle['membresia']>;
type Configuracion = z.infer<typeof esquemaConfiguracion>;
type Prevision = Extract<PrevisionDeAjuste, { ok: true }>;

export interface Tramo {
  desde: FechaISO;
  hasta: FechaISO;
}

export interface PropsVentana {
  socio: SocioDetalle;
  membresia: Membresia;
  plan: Plan;
  /** Staff y entrenador piden; el administrador lo hace directo. */
  pide: boolean;
  alCambiar: (socio: SocioDetalle) => void;
  alPedir: () => void;
  alCerrar: () => void;
}

export const diaYMes = (fecha: FechaISO) => formatearFecha(fecha).slice(0, 5);

/** Lo que debe, en palabras: solo en un plan de un mes cada periodo es un mes. */
export function textoDePeriodos(n: number, plan: Plan): string {
  if (plan.duracionMeses === 1) return n === 1 ? '1 mes' : `${String(n)} meses`;
  return n === 1 ? '1 periodo' : `${String(n)} periodos`;
}

export function comoAjustable(membresia: Membresia, plan: Plan): MembresiaAjustable {
  return {
    plan,
    inicio: membresia.inicio as FechaISO,
    vencimiento: membresia.vencimiento as FechaISO,
    diaPago: membresia.diaPago ?? null,
    congelada: membresia.estado === 'congelada',
  };
}

export async function guardarAjuste(
  socioId: string,
  datos: DatosAjustarVencimiento,
): Promise<SocioDetalle> {
  const { socio } = await pedir(`/v1/socios/${socioId}/vencimiento`, {
    metodo: 'PUT',
    cuerpo: datos,
    esquema: respuestaSocio,
  });
  return socio;
}

/** La API nombra los campos como "ajuste.desde" u "opcion.desde": aquí van sin el prefijo. */
function sinPrefijo(campos: ErroresCampos): ErroresCampos {
  return Object.fromEntries(
    Object.entries(campos).map(([campo, mensaje]) => [
      campo.replace(/^(ajuste|opcion)\./, ''),
      mensaje,
    ]),
  );
}

/** Errores y estado del envío. Un error deja la ventana abierta. */
export function useEnvio(pide: boolean) {
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  function rechazar(campos: ErroresCampos) {
    setErrores(sinPrefijo(campos));
    setGeneral(null);
  }

  async function enviar(accion: () => Promise<void>) {
    setErrores({});
    setGeneral(null);
    setEnviando(true);
    try {
      await accion();
    } catch (error_) {
      const { campos, general: mensaje } = pide ? erroresDePedido(error_) : erroresDeApi(error_);
      setErrores(sinPrefijo(campos));
      setGeneral(mensaje);
      setEnviando(false);
    }
  }

  return { errores, general, enviando, rechazar, enviar };
}

/** Los días de aviso y de gracia: el entrenador no ve la configuración. */
export function useConfiguracionDeCobranza(): Configuracion | null {
  const { usuario } = useSesion();
  const puedeVer = usuario !== null && tienePermiso(usuario.rol, 'configuracion.gestionar');
  const { datos } = useConsulta(
    () =>
      puedeVer
        ? pedir('/v1/configuracion', { esquema: respuestaConfiguracion })
        : Promise.resolve(null),
    `configuracion-ajuste-${String(puedeVer)}`,
  );
  return datos?.configuracion ?? null;
}

const TEXTO_VIGENTE = { al_dia: 'al día', por_vencer: 'por vencer' } as const;

/** "Quedará: vence el … · …", con las reglas de estado y de precio de `packages/shared`. */
export function textoDeQuedara(p: {
  membresia: Membresia;
  plan: Plan;
  prevision: Prevision;
  hoy: FechaISO;
  configuracion: Configuracion | null;
}): string {
  const { membresia, plan, prevision, hoy, configuracion } = p;
  const { vencimiento, diaPago } = prevision;
  // Sin configuración (entrenador), quien quede debiendo se cuenta como moroso: precio del plan.
  const sinConfiguracion = prevision.periodos > 0 ? 'moroso' : null;
  const estado =
    configuracion === null
      ? sinConfiguracion
      : calcularEstadoCobranza({
          vencimiento,
          hoy,
          estadoMembresia: 'activa',
          diasAviso: configuracion.diasAviso,
          diasGracia: configuracion.diasGracia,
        });
  const inicio = `Quedará: vence el ${formatearFecha(vencimiento)}`;
  if (prevision.periodos > 0) {
    const { total } = deudaDeMembresia({
      vencimiento,
      hoy,
      plan,
      diaPago,
      estado,
      precioPlan: membresia.plan.precio,
      precioEspecial: membresia.precioEspecial?.monto ?? null,
    });
    return `${inicio} · debe ${textoDePeriodos(prevision.periodos, plan)}: ${formatearPesos(total)}`;
  }
  const vigente =
    estado === 'al_dia' || estado === 'por_vencer' ? ` · ${TEXTO_VIGENTE[estado]}` : '';
  return `${inicio}${vigente} · no debe meses atrasados`;
}

const AVISO = 'rounded-control bg-estado-por-vencer-fondo px-3 py-2 text-sm font-medium';

/** Se avisa antes de guardar, sin impedirlo. Si la consulta de ingresos falla, no se muestra. */
export function AvisosDeAjuste({
  socio,
  tramo,
  congela = false,
}: Readonly<{
  socio: SocioDetalle;
  tramo: Tramo | null;
  /** Queda congelada: la invitación a inscribirse sale recién al reactivarla. */
  congela?: boolean;
}>) {
  const { datos } = useConsulta(
    () =>
      tramo === null
        ? Promise.resolve(null)
        : pedir(
            `/v1/socios/${socio.id}/vencimientos/ingresos?desde=${tramo.desde}&hasta=${tramo.hasta}`,
            { esquema: esquemaIngresosDelTramo },
          ),
    `ingresos-${socio.id}-${tramo?.desde ?? ''}-${tramo?.hasta ?? ''}`,
  );
  const ingresos = datos?.ingresos ?? 0;
  return (
    <div className="flex flex-col gap-2 text-text-titulo empty:hidden" aria-live="polite">
      {tramo !== null && ingresos > 0 && (
        <p className={AVISO}>
          Registra {ingresos === 1 ? '1 ingreso' : `${String(ingresos)} ingresos`} entre el{' '}
          {diaYMes(tramo.desde)} y el {diaYMes(tramo.hasta)}.
        </p>
      )}
      {tieneCobroAutomatico(socio) && (
        <p className={AVISO}>
          Tiene cobro automático: se cancelará y{congela ? ', al reactivarla,' : ''} le llegará un
          correo para inscribirse otra vez.
        </p>
      )}
    </div>
  );
}

export function BotonesDeVentana({
  texto,
  pide,
  enviando,
  listo,
  alCerrar,
}: Readonly<{
  /** Lo que dice el botón de quien lo hace directo. */
  texto: string;
  pide: boolean;
  enviando: boolean;
  listo: boolean;
  alCerrar: () => void;
}>) {
  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Boton variante="secundario" disabled={enviando} onClick={alCerrar}>
        Volver
      </Boton>
      <Boton type="submit" cargando={enviando} disabled={!listo}>
        {pide ? 'Pedir aprobación' : texto}
      </Boton>
    </div>
  );
}
