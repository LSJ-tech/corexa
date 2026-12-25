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
  turnoDeSesion,
} from './api';
import { darDeBajaAlSalir } from './avisos-push';
import { olvidarDestino } from './destino';
import './instalacion';

/** `sin_conexion`: al abrir la página no se pudo saber si hay sesión. */
type EstadoSesion = 'cargando' | 'sin_conexion' | 'anonimo' | 'autenticado';

interface ValorSesion {
  estado: EstadoSesion;
  usuario: UsuarioSesion | null;
  iniciarSesion: (email: string, password: string) => Promise<UsuarioSesion>;
  cerrarSesion: () => Promise<void>;
  /** Vuelve a intentar recuperar la sesión, sin esperar el reintento automático. */
  reintentar: () => void;
  cambiarPassword: (passwordActual: string, passwordNueva: string) => Promise<void>;
  aceptarTerminos: (version: string) => Promise<void>;
}

const ContextoSesion = createContext<ValorSesion | null>(null);

/** Margen para renovar el access token antes de que venza. */
const MARGEN_RENOVACION_MS = 60_000;
/** Cada cuánto se reintenta una renovación que no llegó a una respuesta. */
const REINTENTO_MS = 15_000;

/**
 * Sesión del panel. Al abrir la página se intenta recuperar la sesión con la cookie
 * (refresh); el access token se renueva solo antes de vencer. Una falla pasajera no da la
 * sesión por perdida: se reintenta.
 */
export function ProveedorSesion({ children }: Readonly<{ children: ReactNode }>) {
  const [estado, setEstado] = useState<EstadoSesion>('cargando');
  const [usuario, setUsuario] = useState<UsuarioSesion | null>(null);
  const [expiraEn, setExpiraEn] = useState<string | null>(null);
  // Renovaciones seguidas que fallaron sin respuesta: cada una programa otro intento.
  const [fallos, setFallos] = useState(0);

  const limpiar = useCallback(() => {
    setUsuario(null);
    setExpiraEn(null);
    setFallos(0);
    setEstado('anonimo');
  }, []);

  const aplicarSesion = useCallback((sesion: RespuestaSesion) => {
    setUsuario(sesion.usuario);
    setExpiraEn(sesion.expiraEn);
    setFallos(0);
    setEstado('autenticado');
  }, []);

  const recuperar = useCallback(() => {
    const turno = turnoDeSesion();
    // Entre tanto se pudo iniciar o cerrar sesión: esa respuesta ya no vale.
    const vigente = () => turno === turnoDeSesion();
    void renovarSesion().then(
      (sesion) => {
        if (!vigente()) return;
        if (sesion === null) limpiar();
        else aplicarSesion(sesion);
      },
      () => {
        if (!vigente()) return;
        setFallos((n) => n + 1);
        setEstado((actual) => (actual === 'cargando' ? 'sin_conexion' : actual));
      },
    );
  }, [aplicarSesion, limpiar]);

  // Al abrir la página: recuperar la sesión con la cookie.
  useEffect(() => {
    alExpirarSesion(limpiar);
    recuperar();
    return () => {
      alExpirarSesion(null);
    };
  }, [recuperar, limpiar]);

  // Renovar el access token un minuto antes de que venza, o reintentar lo que falló.
  useEffect(() => {
    if (expiraEn === null && fallos === 0) return;
    const espera =
      fallos > 0
        ? REINTENTO_MS
        : Math.max(new Date(expiraEn ?? 0).getTime() - Date.now() - MARGEN_RENOVACION_MS, 5_000);
    const temporizador = setTimeout(recuperar, espera);
    return () => {
      clearTimeout(temporizador);
    };
  }, [expiraEn, fallos, recuperar]);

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
      reintentar: recuperar,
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
    [estado, usuario, aplicarSesion, limpiar, recuperar],
  );

  return <ContextoSesion.Provider value={valor}>{children}</ContextoSesion.Provider>;
}

export function useSesion(): ValorSesion {
  const valor = useContext(ContextoSesion);
  if (valor === null) throw new Error('useSesion debe usarse dentro de ProveedorSesion.');
  return valor;
}
