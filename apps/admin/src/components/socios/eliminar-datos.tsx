'use client';

import {
  esquemaResultadoEliminarDatos,
  mismoRut,
  normalizarNombre,
  tienePermiso,
  type ResultadoEliminarDatos,
  type SocioDetalle,
} from '@corexa/shared';
import { useState, type SubmitEvent } from 'react';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';

interface Props {
  socio: Pick<SocioDetalle, 'id' | 'rut' | 'nombre' | 'apellido'>;
  alEliminar: (resultado: ResultadoEliminarDatos['resultado']) => void;
}

function Formulario({ socio, alEliminar, alCerrar }: Readonly<Props & { alCerrar: () => void }>) {
  const [escrito, setEscrito] = useState('');
  const [general, setGeneral] = useState<string | null>(null);
  const [eliminando, setEliminando] = useState(false);
  // Sin RUT todavía, se confirma con el nombre (misma comparación que la API).
  const coincide =
    socio.rut === null
      ? normalizarNombre(escrito) === normalizarNombre(`${socio.nombre} ${socio.apellido}`)
      : mismoRut(escrito, socio.rut);
  const confirmacion = socio.rut === null ? { nombreCompleto: escrito } : { rut: escrito };

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!coincide) return;
    setGeneral(null);
    setEliminando(true);
    try {
      const { resultado } = await pedir(`/v1/socios/${socio.id}/eliminar-datos`, {
        metodo: 'POST',
        cuerpo: confirmacion,
        esquema: esquemaResultadoEliminarDatos,
      });
      alEliminar(resultado);
    } catch (error_) {
      setGeneral(erroresDeApi(error_).general ?? 'No se pudieron eliminar los datos.');
      setEliminando(false);
    }
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <p className="text-text-strong">
        Se borrarán el RUT, el nombre, el teléfono, el correo y los consentimientos de{' '}
        <strong>
          {socio.nombre} {socio.apellido}
        </strong>
        . Sus pagos e ingresos se conservan, pero sin su identidad. No se puede deshacer desde el
        panel: si fue un error, avísanos dentro de 7 días.
      </p>
      <Entrada
        etiqueta={
          socio.rut === null
            ? 'Para confirmar, escribe el nombre y apellido del socio'
            : 'Para confirmar, escribe el RUT del socio'
        }
        autoComplete="off"
        value={escrito}
        onChange={(e) => {
          setEscrito(e.target.value);
        }}
      />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={eliminando}>
          Cancelar
        </Boton>
        <Boton type="submit" variante="peligro" cargando={eliminando} disabled={!coincide}>
          Eliminar datos
        </Boton>
      </div>
    </form>
  );
}

/** Eliminar los datos personales de un socio (Ley 21.719). Solo el administrador. */
export function EliminarDatosSocio({ socio, alEliminar }: Readonly<Props>) {
  const { usuario } = useSesion();
  const [abierto, setAbierto] = useState(false);
  if (usuario === null || !tienePermiso(usuario.rol, 'socios.eliminar_datos')) return null;

  return (
    <Tarjeta>
      <h2 className="mb-2 text-base font-bold text-text-titulo">Eliminar datos del socio</h2>
      <p className="mb-3 text-sm text-text-strong">
        Si el socio pide que borremos sus datos personales, puedes hacerlo aquí. Sus pagos se
        conservan sin su identidad.
      </p>
      <Boton
        variante="peligro"
        onClick={() => {
          setAbierto(true);
        }}
      >
        Eliminar datos del socio
      </Boton>
      <Dialogo
        abierto={abierto}
        titulo="¿Eliminar los datos de este socio?"
        alCerrar={() => {
          setAbierto(false);
        }}
      >
        {abierto && (
          <Formulario
            socio={socio}
            alEliminar={alEliminar}
            alCerrar={() => {
              setAbierto(false);
            }}
          />
        )}
      </Dialogo>
    </Tarjeta>
  );
}
