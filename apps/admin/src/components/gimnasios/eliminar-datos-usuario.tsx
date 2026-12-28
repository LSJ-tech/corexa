'use client';

import type { Usuario } from '@corexa/shared';
import { useState, type ReactNode } from 'react';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';

/** Ni las mayúsculas ni los espacios de los extremos importan, igual que en la API. */
const normalizar = (texto: string) => texto.trim().toLocaleLowerCase('es-CL');

interface PropsConfirmacion {
  etiqueta: string;
  /** Lo que hay que escribir para encender el botón. */
  esperado: string;
  textoBoton: string;
  mensajeFalla: string;
  enviar: (escrito: string) => Promise<unknown>;
  alEliminar: () => void;
  alCerrar: () => void;
  children: ReactNode;
}

/** Para lo que no se puede deshacer: el botón se enciende al escribir el dato que se pide. */
export function ConfirmarEscribiendo({
  etiqueta,
  esperado,
  textoBoton,
  mensajeFalla,
  enviar,
  alEliminar,
  alCerrar,
  children,
}: Readonly<PropsConfirmacion>) {
  const [escrito, setEscrito] = useState('');
  const [general, setGeneral] = useState<string | null>(null);
  const [eliminando, setEliminando] = useState(false);
  const coincide = normalizar(escrito) === normalizar(esperado);

  async function eliminar(evento: { preventDefault: () => void }) {
    evento.preventDefault();
    if (!coincide) return;
    setGeneral(null);
    setEliminando(true);
    try {
      await enviar(escrito);
      alEliminar();
    } catch (error_) {
      setGeneral(erroresDeApi(error_).general ?? mensajeFalla);
      setEliminando(false);
    }
  }

  return (
    <form onSubmit={(e) => void eliminar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      {children}
      <Entrada
        etiqueta={etiqueta}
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
          {textoBoton}
        </Boton>
      </div>
    </form>
  );
}

/** Eliminar a pedido los datos de una cuenta del panel. La base decide qué queda. */
export function EliminarDatosUsuario({
  gimnasioId,
  usuario,
  alEliminar,
  alCerrar,
}: Readonly<{
  gimnasioId: string;
  usuario: Usuario;
  alEliminar: () => void;
  alCerrar: () => void;
}>) {
  return (
    <ConfirmarEscribiendo
      etiqueta="Escribe su nombre para confirmar"
      esperado={usuario.nombre}
      textoBoton="Eliminar sus datos"
      mensajeFalla="No se pudieron eliminar los datos."
      enviar={(nombre) =>
        pedir(`/v1/gimnasios/${gimnasioId}/usuarios/${usuario.id}/eliminar-datos`, {
          metodo: 'POST',
          cuerpo: { nombre },
        })
      }
      alEliminar={alEliminar}
      alCerrar={alCerrar}
    >
      <p className="break-words text-text-muted">
        <strong className="text-text-titulo">{usuario.nombre}</strong> ({usuario.email})
      </p>
      <p className="text-text-strong">
        Se borran su correo, su clave y sus accesos. Si registró pagos u otras acciones, su nombre
        queda en ellas. <strong>No se puede deshacer.</strong>
      </p>
    </ConfirmarEscribiendo>
  );
}
