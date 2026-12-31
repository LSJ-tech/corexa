'use client';

import {
  esquemaAutorizacionIngreso,
  esquemaCongelar,
  esquemaSocioDetalle,
  formatearFecha,
  hoyEnChile,
  PERMISO_DE_SOLICITUD,
  tienePermiso,
  type FechaISO,
  type Plan,
  type SocioDetalle,
  puedePedir as rolPuedePedir,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { CongelarConDeuda } from '@/components/socios/congelar-con-deuda';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { AVISO_PEDIDO, erroresDePedido, pedirAprobacion } from '@/lib/pedir-aprobacion';
import { useSesion } from '@/lib/sesion';
import { useHoy } from '@/lib/usar-hoy';

const respuesta = z.object({ socio: esquemaSocioDetalle });
type Membresia = NonNullable<SocioDetalle['membresia']>;

interface Props {
  socioId: string;
  membresia: Membresia;
  alCambiar: (socio: SocioDetalle) => void;
}

/** "guardar": lo hace quien gestiona planes; "pedir": el entrenador pide la aprobación. */
type Modo = 'guardar' | 'pedir';

function FormularioCongelar({
  socioId,
  membresia,
  modo,
  alCambiar,
  alCerrar,
}: Readonly<Props & { modo: Modo; alCerrar: () => void }>) {
  const { avisar } = useAvisos();
  const [desde, setDesde] = useState<string>(hoyEnChile());
  const [motivo, setMotivo] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaCongelar, { desde, motivo });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      if (modo === 'pedir') {
        await pedirAprobacion({ tipo: 'congelar', socioId, ...resultado.datos });
        avisar(AVISO_PEDIDO);
        alCerrar();
        return;
      }
      const { socio } = await pedir(`/v1/socios/${socioId}/congelar`, {
        metodo: 'POST',
        // Si el vencimiento cambió en otra pantalla, la API no congela.
        cuerpo: { ...resultado.datos, vencimientoEsperado: membresia.vencimiento },
        esquema: respuesta,
      });
      alCambiar(socio);
      alCerrar();
    } catch (error_) {
      const { campos, general: mensaje } =
        modo === 'pedir' ? erroresDePedido(error_) : erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <p className="text-sm text-text-strong">
        Al reactivarla, el vencimiento se correrá los días que haya estado congelada. Mientras tanto
        no recibe avisos ni se le registran pagos.
      </p>
      <Entrada
        etiqueta="Congelar desde"
        type="date"
        value={desde}
        min={membresia.inicio}
        max={hoyEnChile()}
        error={errores.desde}
        onChange={(e) => {
          setDesde(e.target.value);
        }}
      />
      <Entrada
        etiqueta="Motivo"
        value={motivo}
        error={errores.motivo}
        onChange={(e) => {
          setMotivo(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando}>
          {modo === 'pedir' ? 'Pedir aprobación' : 'Congelar'}
        </Boton>
      </div>
    </form>
  );
}

function textoDelBoton(pide: boolean, congelada: boolean): string {
  if (pide) return congelada ? 'Pedir reactivar' : 'Pedir congelar';
  return congelada ? 'Reactivar membresía' : 'Congelar membresía';
}

/** El entrenador pide reactivar: el administrador ve el motivo y decide. */
function FormularioPedirReactivar({
  socioId,
  alCerrar,
}: Readonly<{ socioId: string; alCerrar: () => void }>) {
  const { avisar } = useAvisos();
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaAutorizacionIngreso.shape.motivo, motivo);
    if (!resultado.ok) {
      setError(resultado.errores[''] ?? 'Cuéntale al administrador por qué.');
      return;
    }
    setError(null);
    setEnviando(true);
    try {
      await pedirAprobacion({ tipo: 'reactivar', socioId, motivo: resultado.datos });
      avisar(AVISO_PEDIDO);
      alCerrar();
    } catch (error_) {
      const { campos, general: mensaje } = erroresDePedido(error_);
      setError(campos.motivo ?? null);
      setGeneral(mensaje);
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <p className="text-sm text-text-strong">
        Si se aprueba, el vencimiento se correrá los días que estuvo congelada, contados hasta el
        día en que se apruebe.
      </p>
      <Entrada
        etiqueta="Motivo"
        maxLength={300}
        value={motivo}
        error={error ?? undefined}
        onChange={(e) => {
          setMotivo(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" disabled={enviando} onClick={alCerrar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={enviando}>
          Pedir aprobación
        </Boton>
      </div>
    </form>
  );
}

/**
 * Congelar o reactivar la membresía desde la ficha. Al día, el administrador y el staff lo hacen
 * y el entrenador lo pide; a quien debe, solo lo hace el administrador y los demás lo piden.
 */
export function Congelamiento({
  socio,
  membresia,
  plan,
  alCambiar,
  alPedir,
}: Readonly<{
  socio: SocioDetalle;
  membresia: Membresia;
  plan: Plan | undefined;
  alCambiar: (socio: SocioDetalle) => void;
  alPedir: () => void;
}>) {
  const socioId = socio.id;
  const hoy = useHoy();
  const { usuario } = useSesion();
  const { avisar } = useAvisos();
  const [abierto, setAbierto] = useState(false);
  const [reactivando, setReactivando] = useState(false);
  const congelada = membresia.estado === 'congelada';
  const debe = !congelada && membresia.vencimiento < hoy;
  const tipo = debe ? 'congelar_con_deuda' : 'congelar';
  const puede = usuario !== null && tienePermiso(usuario.rol, PERMISO_DE_SOLICITUD[tipo]);
  const puedePedir = usuario !== null && rolPuedePedir(usuario.rol, tipo);
  // La ventana de quien debe necesita saber cuánto dura su plan.
  const disponible = !debe || plan !== undefined;
  const cerrar = () => {
    setAbierto(false);
  };

  async function reactivar() {
    try {
      const { socio } = await pedir(`/v1/socios/${socioId}/reactivar`, {
        metodo: 'POST',
        esquema: respuesta,
      });
      alCambiar(socio);
      const vence = socio.membresia?.vencimiento;
      avisar(
        vence === undefined
          ? 'Membresía reactivada.'
          : `Reactivada. Vence el ${formatearFecha(vence as FechaISO)}.`,
      );
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo reactivar.', 'error');
    } finally {
      setReactivando(false);
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-2">
      {membresia.congelamiento !== null && (
        <p className="text-sm text-text-strong">
          Congelada desde el {formatearFecha(membresia.congelamiento.desde as FechaISO)} ·{' '}
          {membresia.congelamiento.motivo}
        </p>
      )}
      {(puede || puedePedir) && disponible && (
        <div>
          <Boton
            variante="secundario"
            onClick={() => {
              if (congelada) setReactivando(true);
              else setAbierto(true);
            }}
          >
            {textoDelBoton(puedePedir, congelada)}
          </Boton>
        </div>
      )}
      {debe && plan !== undefined && (
        <Dialogo
          abierto={abierto}
          titulo={`Congelar la membresía de ${socio.nombre} ${socio.apellido}`}
          alCerrar={cerrar}
        >
          {abierto && (
            <CongelarConDeuda
              socio={socio}
              membresia={membresia}
              plan={plan}
              pide={puedePedir}
              alCambiar={alCambiar}
              alPedir={alPedir}
              alCerrar={cerrar}
            />
          )}
        </Dialogo>
      )}
      <Dialogo
        abierto={abierto && !debe}
        titulo={puedePedir ? 'Pedir congelar la membresía' : 'Congelar membresía'}
        alCerrar={cerrar}
      >
        {abierto && !debe && (
          <FormularioCongelar
            socioId={socioId}
            membresia={membresia}
            modo={puedePedir ? 'pedir' : 'guardar'}
            alCambiar={(socio) => {
              alCambiar(socio);
              avisar('Membresía congelada.');
            }}
            alCerrar={cerrar}
          />
        )}
      </Dialogo>
      <Dialogo
        abierto={reactivando}
        titulo={puedePedir ? '¿Pedir reactivar la membresía?' : '¿Reactivar la membresía?'}
        alCerrar={() => {
          setReactivando(false);
        }}
      >
        {puedePedir ? (
          reactivando && (
            <FormularioPedirReactivar
              socioId={socioId}
              alCerrar={() => {
                setReactivando(false);
              }}
            />
          )
        ) : (
          <>
            <p className="mb-6 text-text-strong">
              El vencimiento se correrá los días que estuvo congelada, contados hasta hoy.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Boton
                variante="secundario"
                onClick={() => {
                  setReactivando(false);
                }}
              >
                Cancelar
              </Boton>
              <Boton onClick={() => void reactivar()}>Sí, reactivar</Boton>
            </div>
          </>
        )}
      </Dialogo>
    </div>
  );
}
