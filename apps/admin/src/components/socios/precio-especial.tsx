'use client';

import {
  esquemaPrecioEspecial,
  esquemaSocioDetalle,
  formatearPesos,
  parsearPesos,
  tienePermiso,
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

function Formulario({
  socioId,
  membresia,
  alCambiar,
  alCerrar,
}: Readonly<Props & { alCerrar: () => void }>) {
  const actual = membresia.precioEspecial;
  const [monto, setMonto] = useState(actual === null ? '' : formatearPesos(actual.monto));
  const [motivo, setMotivo] = useState(actual?.motivo ?? '');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    const resultado = validar(esquemaPrecioEspecial, {
      monto: parsearPesos(monto) ?? Number.NaN,
      motivo,
    });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setGuardando(true);
    try {
      const { socio } = await pedir(`/v1/socios/${socioId}/precio-especial`, {
        metodo: 'PUT',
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
        Precio del plan {membresia.plan.nombre}: {formatearPesos(membresia.plan.precio)}. El precio
        especial se mantiene en cada renovación hasta que lo quites.
      </p>
      <Entrada
        etiqueta="Precio especial"
        inputMode="numeric"
        value={monto}
        error={errores.monto}
        onChange={(e) => {
          setMonto(e.target.value);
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
          Guardar precio
        </Boton>
      </div>
    </form>
  );
}

/** Precio especial de un socio en su ficha. Solo el administrador lo cambia. */
export function PrecioEspecial({ socioId, membresia, alCambiar }: Readonly<Props>) {
  const { usuario } = useSesion();
  const { avisar } = useAvisos();
  const [editando, setEditando] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const puede = usuario !== null && tienePermiso(usuario.rol, 'planes.gestionar');
  const actual = membresia.precioEspecial;

  async function quitar() {
    try {
      const { socio } = await pedir(`/v1/socios/${socioId}/precio-especial`, {
        metodo: 'DELETE',
        esquema: respuesta,
      });
      alCambiar(socio);
      avisar('Precio especial quitado.');
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo quitar.', 'error');
    } finally {
      setQuitando(false);
    }
  }

  if (actual === null && !puede) return null;
  return (
    <div className="mt-4 flex flex-col gap-2 border-t border-borde pt-3">
      {actual !== null && (
        <p className="text-sm text-text-strong">
          Precio especial:{' '}
          <strong className="cifras text-text-titulo">{formatearPesos(actual.monto)}</strong> ·{' '}
          {actual.motivo}
        </p>
      )}
      {puede && (
        <div className="flex flex-wrap gap-2">
          <Boton
            variante="secundario"
            onClick={() => {
              setEditando(true);
            }}
          >
            {actual === null ? 'Poner precio especial' : 'Cambiar precio especial'}
          </Boton>
          {actual !== null && (
            <Boton
              variante="fantasma"
              onClick={() => {
                setQuitando(true);
              }}
            >
              Quitar
            </Boton>
          )}
        </div>
      )}
      <Dialogo
        abierto={editando}
        titulo="Precio especial"
        alCerrar={() => {
          setEditando(false);
        }}
      >
        {editando && (
          <Formulario
            socioId={socioId}
            membresia={membresia}
            alCambiar={(socio) => {
              alCambiar(socio);
              avisar('Precio especial guardado.');
            }}
            alCerrar={() => {
              setEditando(false);
            }}
          />
        )}
      </Dialogo>
      <Dialogo
        abierto={quitando}
        titulo="¿Quitar el precio especial?"
        alCerrar={() => {
          setQuitando(false);
        }}
      >
        <p className="mb-6 text-text-strong">
          El socio volverá a pagar {formatearPesos(membresia.plan.precio)}, el precio del plan.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton
            variante="secundario"
            onClick={() => {
              setQuitando(false);
            }}
          >
            Cancelar
          </Boton>
          <Boton onClick={() => void quitar()}>Sí, quitar</Boton>
        </div>
      </Dialogo>
    </div>
  );
}
