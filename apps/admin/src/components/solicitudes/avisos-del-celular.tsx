'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Tarjeta } from '@/components/ui/tarjeta';
import { ErrorApi } from '@/lib/api';
import {
  activarAvisos,
  desactivarAvisos,
  leerEstadoAvisos,
  type EstadoAvisos,
} from '@/lib/avisos-push';

/** Qué decirle a quien lo ve, según el estado de este aparato. Sin datos de nadie. */
const TEXTO_ESTADO: Record<EstadoAvisos, string> = {
  cargando: 'Revisando si este aparato puede recibir avisos…',
  'no-soportado':
    'Este navegador no permite avisos. Prueba con Chrome, Edge o Firefox, o con Safari en un iPhone con iOS 16.4 o superior.',
  instalar:
    'En iPhone, instala primero la app: botón Compartir → Agregar a pantalla de inicio, y ábrela desde ahí.',
  'no-disponible':
    'Los avisos al celular aún no están disponibles; mientras tanto te llegará un correo.',
  bloqueado: 'Los avisos están bloqueados en este aparato; actívalos en los ajustes del navegador.',
  inactivo:
    'Activa los avisos para enterarte al tiro de una solicitud nueva, incluso con la pantalla bloqueada.',
  activo:
    'Este aparato recibirá un aviso cuando llegue una solicitud, incluso con la pantalla bloqueada.',
};

/** El aviso en pantalla de lo que pasó al tocar el botón. */
const TEXTO_RESULTADO: Partial<Record<EstadoAvisos, string>> = {
  activo: 'Avisos activados en este aparato.',
  inactivo: 'Avisos desactivados en este aparato.',
};

/** Tarjeta de la bandeja: activa o desactiva los avisos al celular de este aparato. */
export function AvisosDelCelular() {
  const { avisar } = useAvisos();
  const [estado, setEstado] = useState<EstadoAvisos>('cargando');
  const [trabajando, setTrabajando] = useState(false);

  useEffect(() => {
    let vigente = true;
    void leerEstadoAvisos().then((leido) => {
      if (vigente) setEstado(leido);
    });
    return () => {
      vigente = false;
    };
  }, []);

  const cambiar = useCallback(
    async (accion: () => Promise<EstadoAvisos>) => {
      setTrabajando(true);
      try {
        const nuevo = await accion();
        setEstado(nuevo);
        const texto = TEXTO_RESULTADO[nuevo];
        if (texto !== undefined) avisar(texto);
      } catch (error) {
        avisar(
          error instanceof ErrorApi
            ? error.message
            : 'No pudimos cambiar los avisos. Intenta de nuevo.',
          'error',
        );
        setEstado(await leerEstadoAvisos());
      } finally {
        setTrabajando(false);
      }
    },
    [avisar],
  );

  const puedeActivar = estado === 'inactivo';
  const puedeDesactivar = estado === 'activo';

  return (
    <Tarjeta className="mb-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-base font-bold">Avisos en este celular</h2>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">{TEXTO_ESTADO[estado]}</p>
        </div>
        {puedeActivar && (
          <Boton
            cargando={trabajando}
            onClick={() => {
              void cambiar(activarAvisos);
            }}
          >
            Activar avisos
          </Boton>
        )}
        {puedeDesactivar && (
          <Boton
            variante="secundario"
            cargando={trabajando}
            onClick={() => {
              void cambiar(desactivarAvisos);
            }}
          >
            Desactivar avisos
          </Boton>
        )}
      </div>
    </Tarjeta>
  );
}
