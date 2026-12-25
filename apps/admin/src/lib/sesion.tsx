'use client';

import type { RespuestaSesion, UsuarioSesion } from '@corexa/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  alExpirarSesion,
  cerrarSesionEnApi,
  iniciarSesionEnApi,
  pedir,
  renovarSesion,
} from './api';
import { darDeBajaAlSalir } from './avisos-push';
import { olvidarDestino } from './destino';
import './instalacion';

type EstadoSesion = 'cargando' | 'anonimo' | 'autenticado';

interface ValorSesion {
  estado: EstadoSesion;
  usuario: UsuarioSesion | null;
  iniciarSesion: (email: string, password: string) => Promise<UsuarioSesion>;
  cerrarSesion: () => Promise<void>;
  cambiarPassword: (passwordActual: string, passwordNueva: string) => Promise<void>;
  aceptarTerminos: (version: string) => Promise<void>;
}

const ContextoSesion = createContext<ValorSesion | null>(null);

/** Margen para renovar el access token antes de que venza. */
const MARGEN_RENOVACION_MS = 60_000;

/**
 * Sesión del panel. Al abrir la página se intenta recuperar la sesión con la cookie
 * (refresh); el access token se renueva solo antes de vencer.
 */
export function ProveedorSesion({ children }: Readonly<{ children: ReactNode }>) {
  const [estado, setEstado] = useState<EstadoSesion>('cargando');
  const [usuario, setUsuario] = useState<UsuarioSesion | null>(null);
  const [expiraEn, setExpiraEn] = useState<string | null>(null);

  const limpiar = useCallback(() => {
    setUsuario(null);
    setExpiraEn(null);
    setEstado('anonimo');
  }, []);

  const aplicarSesion = useCallback((sesion: RespuestaSesion) => {
    setUsuario(sesion.usuario);
    setExpiraEn(sesion.expiraEn);
    setEstado('autenticado');
  }, []);

  // Al abrir la página: recuperar la sesión con la cookie.
  useEffect(() => {
    alExpirarSesion(limpiar);
    void renovarSesion().then((sesion) => {
      if (sesion === null) limpiar();
      else aplicarSesion(sesion);
    });
    return () => {
      alExpirarSesion(null);
    };
  }, [aplicarSesion, limpiar]);

  // Renovar el access token un minuto antes de que venza.
  useEffect(() => {
    if (expiraEn === null) return;
    const espera = Math.max(
      new Date(expiraEn).getTime() - Date.now() - MARGEN_RENOVACION_MS,
      5_000,
    );
    const temporizador = setTimeout(() => {
      void renovarSesion().then((nueva) => {
        if (nueva === null) limpiar();
        else aplicarSesion(nueva);
      });
    }, espera);
    return () => {
      clearTimeout(temporizador);
    };
  }, [expiraEn, aplicarSesion, limpiar]);

  const valor = useMemo<ValorSesion>(
    () => ({
      estado,
      usuario,
      async iniciarSesion(email, password) {
        const sesion = await iniciarSesionEnApi(email, password);
        aplicarSesion(sesion);
        return sesion.usuario;
      },
      async cerrarSesion() {
        // Antes de salir: la baja del aparato necesita la sesión abierta. Nunca frena la salida.
        await darDeBajaAlSalir();
        await cerrarSesionEnApi();
        olvidarDestino();
        limpiar();
      },
      async cambiarPassword(passwordActual, passwordNueva) {
        await pedir('/v1/auth/cambiar-password', {
          metodo: 'POST',
          cuerpo: { passwordActual, passwordNueva },
        });
        setUsuario((actual) =>
          actual === null ? actual : { ...actual, debeCambiarPassword: false },
        );
      },
      async aceptarTerminos(version) {
        await pedir('/v1/terminos/aceptar', { metodo: 'POST', cuerpo: { version } });
        setUsuario((actual) =>
          actual === null ? actual : { ...actual, terminosPendientes: false },
        );
      },
    }),
    [estado, usuario, aplicarSesion, limpiar],
  );

  return <ContextoSesion.Provider value={valor}>{children}</ContextoSesion.Provider>;
}

export function useSesion(): ValorSesion {
  const valor = useContext(ContextoSesion);
  if (valor === null) throw new Error('useSesion debe usarse dentro de ProveedorSesion.');
  return valor;
}
