'use client';

import { esquemaRespuestaSesion, type Gimnasio } from '@corexa/shared';
import { useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';

/** Confirmación para entrar a un gimnasio como soporte. */
export function EntrarComoSoporte({
  gimnasio,
  alCerrar,
}: Readonly<{ gimnasio: Gimnasio | null; alCerrar: () => void }>) {
  const { avisar } = useAvisos();
  const [entrando, setEntrando] = useState(false);

  async function entrar(id: string) {
    setEntrando(true);
    try {
      await pedir(`/v1/auth/soporte/${id}`, { metodo: 'POST', esquema: esquemaRespuestaSesion });
      // Recarga completa a propósito: la sesión cambió y no debe quedar nada del superadmin.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/');
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo entrar.', 'error');
      setEntrando(false);
      alCerrar();
    }
  }

  return (
    <Dialogo
      abierto={gimnasio !== null}
      titulo="¿Entrar como soporte?"
      bloqueado={entrando}
      alCerrar={alCerrar}
    >
      {gimnasio !== null && (
        <>
          <p className="mb-6 text-text-strong">
            Verás {gimnasio.nombre} como su administrador. Todo lo que hagas quedará registrado como
            &quot;Soporte COREXA&quot;. Cuando termines, &quot;Salir del soporte&quot; te devuelve a
            tu lista de gimnasios.
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Boton variante="secundario" onClick={alCerrar}>
              Cancelar
            </Boton>
            <Boton cargando={entrando} onClick={() => void entrar(gimnasio.id)}>
              Entrar al gimnasio
            </Boton>
          </div>
        </>
      )}
    </Dialogo>
  );
}
