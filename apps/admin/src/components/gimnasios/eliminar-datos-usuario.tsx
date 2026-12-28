'use client';

import type { Usuario } from '@corexa/shared';
import { ConfirmarEscribiendo } from '@/components/ui/confirmar-escribiendo';
import { pedir } from '@/lib/api';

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
