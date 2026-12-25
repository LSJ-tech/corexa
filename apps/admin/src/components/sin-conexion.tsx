'use client';

import { ErrorCarga } from '@/components/ui/estados';
import { useSesion } from '@/lib/sesion';

/** No se pudo saber si hay sesión: no se manda al ingreso, se reintenta. */
export function SinConexion() {
  const { reintentar } = useSesion();
  return (
    <ErrorCarga
      mensaje="No pudimos conectar con el servidor. Revisa tu conexión; lo intentaremos de nuevo en unos segundos."
      reintentar={reintentar}
    />
  );
}
