'use client';

import {
  esquemaPrecioEspecial,
  esquemaSocioDetalle,
  formatearPesos,
  parsearPesos,
  tienePermiso,
  type SocioDetalle,
  puedePedir as rolPuedePedir,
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
import { AVISO_PEDIDO, erroresDePedido, pedirAprobacion } from '@/lib/pedir-aprobacion';
import { useSesion } from '@/lib/sesion';

const respuesta = z.object({ socio: esquemaSocioDetalle });
type Membresia = NonNullable<SocioDetalle['membresia']>;

interface Props {
  socioId: string;
  membresia: Membresia;
  alCambiar: (socio: SocioDetalle) => void;
}

/** "guardar": lo hace quien gestiona planes; "pedir": el entrenador pide la aprobación. */
type Modo = 'guardar' | 'pedir';

function Formulario({
  socioId,
  membresia,
  modo,
  alCambiar,
  alCerrar,
}: Readonly<Props & { modo: Modo; alCerrar: () => void }>) {
  const { avisar } = useAvisos();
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
      if (modo === 'pedir') {
        await pedirAprobacion({ tipo: 'precio_especial', socioId, ...resultado.datos });
        avisar(AVISO_PEDIDO);
        alCerrar();
        return;
      }
      const { socio } = await pedir(`/v1/socios/${socioId}/precio-especial`, {
        metodo: 'PUT',
        cuerpo: resultado.datos,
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
          {modo === 'pedir' ? 'Pedir aprobación' : 'Guardar precio'}
        </Boton>
      </div>
    </form>
  );
}

/** El entrenador pide quitar el precio especial: hace falta un motivo para el administrador. */
function FormularioPedirQuitar({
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
    const resultado = validar(esquemaPrecioEspecial.shape.motivo, motivo);
    if (!resultado.ok) {
      setError(resultado.errores[''] ?? 'Cuéntale al administrador por qué.');
      return;
    }
    setError(null);
    setEnviando(true);
    try {
      await pedirAprobacion({
        tipo: 'precio_especial',
        socioId,
        monto: null,
        motivo: resultado.datos,
      });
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
        Si se aprueba, el socio volverá a pagar el precio del plan.
      </p>
      <Entrada
        etiqueta="Motivo"
        maxLength={120}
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

function textoDelBotonDePrecio(pide: boolean, tiene: boolean): string {
  if (pide) return tiene ? 'Pedir cambio de precio' : 'Pedir precio especial';
  return tiene ? 'Cambiar precio especial' : 'Poner precio especial';
}

/** Precio especial de un socio en su ficha. El administrador lo cambia; el entrenador lo pide. */
export function PrecioEspecial({ socioId, membresia, alCambiar }: Readonly<Props>) {
  const { usuario } = useSesion();
  const { avisar } = useAvisos();
  const [editando, setEditando] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const puede = usuario !== null && tienePermiso(usuario.rol, 'planes.gestionar');
  const puedePedir = usuario !== null && rolPuedePedir(usuario.rol, 'precio_especial');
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

  if (actual === null && !puede && !puedePedir) return null;
  return (
    <div className="mt-4 flex flex-col gap-2 border-t border-borde pt-3">
      {actual !== null && (
        <p className="text-sm text-text-strong">
          Precio especial:{' '}
          <strong className="cifras text-text-titulo">{formatearPesos(actual.monto)}</strong> ·{' '}
          {actual.motivo}
        </p>
      )}
      {(puede || puedePedir) && (
        <div className="flex flex-wrap gap-2">
          <Boton
            variante="secundario"
            onClick={() => {
              setEditando(true);
            }}
          >
            {textoDelBotonDePrecio(puedePedir, actual !== null)}
          </Boton>
          {actual !== null && (
            <Boton
              variante="fantasma"
              onClick={() => {
                setQuitando(true);
              }}
            >
              {puedePedir ? 'Pedir quitarlo' : 'Quitar'}
            </Boton>
          )}
        </div>
      )}
      <Dialogo
        abierto={editando}
        titulo={puedePedir ? 'Pedir precio especial' : 'Precio especial'}
        alCerrar={() => {
          setEditando(false);
        }}
      >
        {editando && (
          <Formulario
            socioId={socioId}
            membresia={membresia}
            modo={puedePedir ? 'pedir' : 'guardar'}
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
        titulo={puedePedir ? '¿Pedir quitar el precio especial?' : '¿Quitar el precio especial?'}
        alCerrar={() => {
          setQuitando(false);
        }}
      >
        {puedePedir ? (
          quitando && (
            <FormularioPedirQuitar
              socioId={socioId}
              alCerrar={() => {
                setQuitando(false);
              }}
            />
          )
        ) : (
          <>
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
          </>
        )}
      </Dialogo>
    </div>
  );
}
