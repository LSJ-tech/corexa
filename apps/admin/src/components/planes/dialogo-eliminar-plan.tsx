'use client';

import type { Plan } from '@corexa/shared';
import { useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';

interface PropsConfirmacion {
  plan: Plan;
  alCerrar: () => void;
  alEliminar: () => void;
}

function Confirmacion({ plan, alCerrar, alEliminar }: Readonly<PropsConfirmacion>) {
  const { avisar } = useAvisos();
  const [general, setGeneral] = useState<string | null>(null);
  const [eliminando, setEliminando] = useState(false);

  async function eliminar() {
    setGeneral(null);
    setEliminando(true);
    try {
      await pedir(`/v1/planes/${plan.id}`, { metodo: 'DELETE' });
      avisar('Plan eliminado.');
      alEliminar();
    } catch (error_) {
      setGeneral(erroresDeApi(error_).general ?? 'No se pudo eliminar el plan.');
      setEliminando(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <AlertaFormulario mensaje={general} />
      <p className="text-text-strong">
        Se borrará el plan <strong>{plan.nombre}</strong>. Solo se puede si nunca tuvo socios; si ya
        los tuvo, puedes desactivarlo. <strong>No se puede deshacer.</strong>
      </p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" onClick={alCerrar} disabled={eliminando}>
          Cancelar
        </Boton>
        <Boton
          variante="peligro"
          cargando={eliminando}
          onClick={() => {
            void eliminar();
          }}
        >
          Eliminar plan
        </Boton>
      </div>
    </div>
  );
}

/** Confirmación para eliminar un plan. Abierto mientras `plan` no sea nulo. */
export function DialogoEliminarPlan({
  plan,
  alCerrar,
  alEliminar,
}: Readonly<{ plan: Plan | null; alCerrar: () => void; alEliminar: () => void }>) {
  return (
    <Dialogo abierto={plan !== null} titulo="Eliminar plan" alCerrar={alCerrar}>
      {plan !== null && <Confirmacion plan={plan} alCerrar={alCerrar} alEliminar={alEliminar} />}
    </Dialogo>
  );
}
