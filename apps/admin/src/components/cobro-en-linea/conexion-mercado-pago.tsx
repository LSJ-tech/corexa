'use client';

import { esquemaUrlConexion } from '@corexa/shared';
import type { ReactNode } from 'react';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { pedir } from '@/lib/api';

/**
 * Lo común al conectar una cuenta de Mercado Pago: la de un gimnasio (Configuración) y la de
 * COREXA (Planes comerciales).
 */

/** Pide la dirección de autorización y sale del panel: Mercado Pago vuelve a la página "conectado". */
export async function irAMercadoPago(ruta: string): Promise<void> {
  const { url } = await pedir(ruta, { metodo: 'POST', esquema: esquemaUrlConexion });
  window.location.assign(url);
}

export function DialogoDesconectar({
  titulo = '¿Desconectar Mercado Pago?',
  abierto,
  ocupado,
  alCerrar,
  alDesconectar,
  children,
}: Readonly<{
  titulo?: string;
  abierto: boolean;
  ocupado: boolean;
  alCerrar: () => void;
  alDesconectar: () => void;
  /** Qué pasa al desconectar. */
  children: ReactNode;
}>) {
  return (
    <Dialogo abierto={abierto} titulo={titulo} bloqueado={ocupado} alCerrar={alCerrar}>
      <p className="mb-6 text-text-strong">{children}</p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar}>
          Cancelar
        </Boton>
        <Boton variante="peligro" cargando={ocupado} onClick={alDesconectar}>
          Desconectar
        </Boton>
      </div>
    </Dialogo>
  );
}
