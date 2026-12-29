import { useEffect } from 'react';
import { alVolverALaVista } from './al-volver';

/** Que la pantalla no se apague mientras la página está a la vista. Si el equipo no deja, nada. */
export function usePantallaEncendida() {
  useEffect(() => {
    let activa = true;
    let permiso: WakeLockSentinel | null = null;

    async function pedir() {
      try {
        const nuevo = await navigator.wakeLock.request('screen');
        // Pudo llegar después de salir de la página.
        if (!activa) {
          await nuevo.release();
          return;
        }
        await permiso?.release();
        permiso = nuevo;
      } catch {
        // Sin la función o rechazado (batería baja): la tablet sigue igual, sin avisar.
      }
    }

    void pedir();
    // El navegador suelta el permiso al ocultar la página: hay que volver a pedirlo.
    const dejar = alVolverALaVista(() => void pedir());
    return () => {
      activa = false;
      dejar();
      void permiso?.release().catch(() => null);
    };
  }, []);
}
