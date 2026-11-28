'use client';

import {
  esquemaCongelar,
  esquemaSocioDetalle,
  formatearFecha,
  hoyEnChile,
  tienePermiso,
  type FechaISO,
  type SocioDetalle,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { z } from 'zod';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';

const respuesta = z.object({ socio: esquemaSocioDetalle });
type Membresia = NonNullable<SocioDetalle['membresia']>;

interface Props {
  socioId: string;
  membresia: Membresia;
  alCambiar: (socio: SocioDetalle) => void;
}

function FormularioCongelar({
  socioId,
  membresia,
  alCambiar,
  alCerrar,
}: Readonly<Props & { alCerrar: () => void }>) {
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
      const { socio } = await pedir(`/v1/socios/${socioId}/congelar`, {
        metodo: 'POST',
        cuerpo: resultado.datos,
        esquema: respuesta,
      });
      alCambiar(socio);
      alCerrar();
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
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
          Congelar
        </Boton>
      </div>
    </form>
  );
}

/** Congelar o reactivar la membresía desde la ficha. Solo el administrador. */
export function Congelamiento({ socioId, membresia, alCambiar }: Readonly<Props>) {
  const { usuario } = useSesion();
  const { avisar } = useAvisos();
  const [abierto, setAbierto] = useState(false);
  const [reactivando, setReactivando] = useState(false);
  const puede = usuario !== null && tienePermiso(usuario.rol, 'planes.gestionar');
  const congelada = membresia.estado === 'congelada';
  const vigente = membresia.vencimiento >= hoyEnChile();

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
      {puede && (congelada || vigente) && (
        <div>
          <Boton
            variante="secundario"
            onClick={() => {
              if (congelada) setReactivando(true);
              else setAbierto(true);
            }}
          >
            {congelada ? 'Reactivar membresía' : 'Congelar membresía'}
          </Boton>
        </div>
      )}
      <Dialogo
        abierto={abierto}
        titulo="Congelar membresía"
        alCerrar={() => {
          setAbierto(false);
        }}
      >
        {abierto && (
          <FormularioCongelar
            socioId={socioId}
            membresia={membresia}
            alCambiar={(socio) => {
              alCambiar(socio);
              avisar('Membresía congelada.');
            }}
            alCerrar={() => {
              setAbierto(false);
            }}
          />
        )}
      </Dialogo>
      <Dialogo
        abierto={reactivando}
        titulo="¿Reactivar la membresía?"
        alCerrar={() => {
          setReactivando(false);
        }}
      >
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
      </Dialogo>
    </div>
  );
}
