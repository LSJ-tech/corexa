'use client';

import {
  diaDe,
  esquemaAjustarVencimiento,
  formatearFecha,
  MESES_MAXIMOS_ADELANTE,
  parsearFechaISO,
  previsionDeAjuste,
  puedePedir as rolPuedePedir,
  sumarMesesConDia,
  tienePermiso,
  type FechaISO,
  type Plan,
  type SocioDetalle,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import {
  AvisosDeAjuste,
  BotonesDeVentana,
  comoAjustable,
  guardarAjuste,
  textoDeQuedara,
  useConfiguracionDeCobranza,
  useEnvio,
  type PropsVentana,
} from '@/components/socios/ajuste-comun';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { validar } from '@/lib/formularios';
import { AVISO_PEDIDO, pedirAprobacion } from '@/lib/pedir-aprobacion';
import { useSesion } from '@/lib/sesion';
import { useHoy } from '@/lib/usar-hoy';

/** Hacia adelante dice lo que se deja de cobrar; hacia atrás, lo que pasará a deber. */
function textoDelCambio(p: Parameters<typeof textoDeQuedara>[0]): string {
  const { vencimiento, periodos, dias } = p.prevision;
  const queda =
    periodos > 0
      ? `${textoDeQuedara(p)}.`
      : `Quedará al día hasta el ${formatearFecha(vencimiento)}.`;
  if (dias <= 0) return queda;
  const corre = dias === 1 ? '1 día' : `${String(dias)} días`;
  return `${queda} Se dejan de cobrar ${corre}.`;
}

function Formulario({
  socio,
  membresia,
  plan,
  pide,
  alCambiar,
  alPedir,
  alCerrar,
}: Readonly<PropsVentana>) {
  const { avisar } = useAvisos();
  const hoy = useHoy();
  const actual = membresia.vencimiento as FechaISO;
  const [nuevo, setNuevo] = useState('');
  const [motivo, setMotivo] = useState('');
  const { errores, general, enviando, rechazar, enviar } = useEnvio(pide);
  const configuracion = useConfiguracionDeCobranza();

  const fecha = parsearFechaISO(nuevo);
  const prevision =
    fecha === null
      ? null
      : previsionDeAjuste({
          hoy,
          ajuste: { tipo: 'fecha', vencimiento: fecha },
          membresia: comoAjustable(membresia, plan),
        });

  function alEnviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const validado = validar(esquemaAjustarVencimiento, {
      ajuste: { tipo: 'fecha', vencimiento: nuevo },
      vencimientoEsperado: actual,
      motivo,
    });
    if (!validado.ok) {
      rechazar(validado.errores);
      return;
    }
    const { datos } = validado;
    void enviar(async () => {
      if (pide) {
        await pedirAprobacion({
          tipo: 'cambiar_vencimiento',
          socioId: socio.id,
          vencimiento: nuevo as FechaISO,
          vencimientoEsperado: actual,
          motivo: datos.motivo,
        });
        avisar(AVISO_PEDIDO);
        alPedir();
      } else {
        alCambiar(await guardarAjuste(socio.id, datos));
        avisar('Vencimiento cambiado.');
      }
      alCerrar();
    });
  }

  return (
    <form onSubmit={alEnviar} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <p className="cifras text-sm text-text-strong">Hoy vence el {formatearFecha(actual)}</p>
      <Entrada
        etiqueta="Nuevo vencimiento"
        type="date"
        value={nuevo}
        min={membresia.inicio}
        max={sumarMesesConDia(hoy, MESES_MAXIMOS_ADELANTE, diaDe(hoy))}
        error={errores.vencimiento}
        onChange={(e) => {
          setNuevo(e.target.value);
        }}
      />
      <Entrada
        etiqueta="Motivo"
        maxLength={120}
        value={motivo}
        error={errores.motivo}
        onChange={(e) => {
          setMotivo(e.target.value);
        }}
      />
      {prevision !== null && (
        <p
          className={`text-sm font-semibold ${prevision.ok ? 'text-text-titulo' : 'text-estado-vencido'}`}
          aria-live="polite"
        >
          {prevision.ok
            ? textoDelCambio({ membresia, plan, prevision, hoy, configuracion })
            : prevision.mensaje}
        </p>
      )}
      <AvisosDeAjuste socio={socio} tramo={prevision?.ok === true ? prevision.tramo : null} />
      <BotonesDeVentana
        texto="Cambiar"
        pide={pide}
        enviando={enviando}
        listo={prevision?.ok !== false}
        alCerrar={alCerrar}
      />
    </form>
  );
}

/** Corregir el vencimiento desde la ficha. El administrador lo hace; staff y entrenador lo piden. */
export function CambiarVencimiento({
  socio,
  plan,
  alCambiar,
  alPedir,
}: Readonly<{
  socio: SocioDetalle;
  plan: Plan | undefined;
  alCambiar: (socio: SocioDetalle) => void;
  alPedir: () => void;
}>) {
  const { usuario } = useSesion();
  const [abierto, setAbierto] = useState(false);
  const { membresia } = socio;
  if (usuario === null || plan === undefined || membresia === null) return null;
  const puede = tienePermiso(usuario.rol, 'membresias.ajustar_vencimiento');
  const pide = rolPuedePedir(usuario.rol, 'cambiar_vencimiento');
  if ((!puede && !pide) || membresia.estado === 'congelada') return null;
  const titulo = pide ? 'Pedir cambiar vencimiento' : 'Cambiar vencimiento';
  const cerrar = () => {
    setAbierto(false);
  };
  return (
    <>
      <Boton
        variante="secundario"
        onClick={() => {
          setAbierto(true);
        }}
      >
        {titulo}
      </Boton>
      <Dialogo abierto={abierto} titulo={titulo} alCerrar={cerrar}>
        {abierto && (
          <Formulario
            socio={socio}
            membresia={membresia}
            plan={plan}
            pide={pide}
            alCambiar={alCambiar}
            alPedir={alPedir}
            alCerrar={cerrar}
          />
        )}
      </Dialogo>
    </>
  );
}
