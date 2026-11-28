'use client';

import { tienePermiso } from '@corexa/shared';
import { useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { descargar, ErrorApi } from '@/lib/api';
import { useSesion } from '@/lib/sesion';

/** Descarga socios y pagos en Excel. Solo se muestra a quien puede; la API lo exige. */
export function BotonExportar() {
  const { usuario } = useSesion();
  const { avisar } = useAvisos();
  const [descargando, setDescargando] = useState(false);
  if (usuario === null || !tienePermiso(usuario.rol, 'reportes.ver')) return null;

  async function exportar() {
    setDescargando(true);
    try {
      const url = URL.createObjectURL(await descargar('/v1/exportaciones/socios'));
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = 'socios-y-pagos.xlsx';
      enlace.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1000);
    } catch (error_) {
      avisar(
        error_ instanceof ErrorApi ? error_.message : 'No se pudo descargar el archivo.',
        'error',
      );
    } finally {
      setDescargando(false);
    }
  }

  return (
    <Boton variante="secundario" cargando={descargando} onClick={() => void exportar()}>
      Descargar Excel
    </Boton>
  );
}
