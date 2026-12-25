'use client';

import { tienePermiso } from '@corexa/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { InstalarApp } from '@/components/instalar-app';
import { MarcaCorexa } from '@/components/marca';
import { MenuLateral } from '@/components/menu-lateral';
import { AvisoSoporte } from '@/components/panel/aviso-soporte';
import { BarraCelular } from '@/components/panel/barra-celular';
import { Encabezado } from '@/components/panel/encabezado';
import { MenuCelular } from '@/components/panel/menu-celular';
import { SinConexion } from '@/components/sin-conexion';
import { Esqueleto } from '@/components/ui/estados';
import { salirDelSoporteEnApi } from '@/lib/api';
import { olvidarDestino, recordarDestino } from '@/lib/destino';
import { MENU, RUTA_COBROS } from '@/lib/navegacion';
import { useSesion } from '@/lib/sesion';
import { useTotalCobros } from '@/lib/usar-total-cobros';
import { useTotalMorosos } from '@/lib/usar-total-morosos';
import { useTotalSolicitudes } from '@/lib/usar-total-solicitudes';

/**
 * Marco del panel: menú lateral Corexa Gym con el gimnasio administrado (en celular, barra
 * inferior y menú en "Más") y encabezado. Exige sesión.
 */
export default function LayoutPanel({ children }: Readonly<{ children: ReactNode }>) {
  const { estado, usuario, cerrarSesion } = useSesion();
  const router = useRouter();
  const ruta = usePathname();
  const [menuAbierto, setMenuAbierto] = useState(false);
  // Con sesión y sin nada obligatorio pendiente: se muestra la página.
  const enElPanel =
    estado === 'autenticado' &&
    usuario !== null &&
    !usuario.debeCambiarPassword &&
    !usuario.terminosPendientes;
  const conContador =
    enElPanel && usuario.gimnasio !== null && tienePermiso(usuario.rol, 'socios.gestionar');
  const morosos = useTotalMorosos(conContador, ruta);
  const porAprobar = useTotalSolicitudes(
    conContador && tienePermiso(usuario.rol, 'solicitudes.resolver'),
    ruta,
  );
  const cobros = useTotalCobros(
    conContador && tienePermiso(usuario.rol, 'cobro_en_linea.revisar'),
    ruta,
  );
  const contadores = {
    '/morosos': { cantidad: morosos, descripcion: 'con el pago atrasado' },
    '/solicitudes': { cantidad: porAprobar, descripcion: 'por aprobar' },
    [RUTA_COBROS]: { cantidad: cobros.total, descripcion: 'por revisar' },
  };

  // Solo se recuerda la página si este marco vio que al abrirla no había sesión: quien cierra
  // sesión, la pierde o vuelve atrás después de salir entra a la página de siempre.
  const estadoAnterior = useRef(estado);
  useEffect(() => {
    const sinSaber = ['cargando', 'sin_conexion'].includes(estadoAnterior.current);
    if (sinSaber && estado === 'anonimo') recordarDestino(ruta);
    estadoAnterior.current = estado;
  }, [estado, ruta]);

  // Al mostrar una página el destino ya cumplió. Las pantallas de entrada no lo borran, porque el
  // ingreso redirige dos veces.
  useEffect(() => {
    if (enElPanel) olvidarDestino();
  }, [enElPanel]);

  useEffect(() => {
    if (estado === 'anonimo') router.replace('/login');
    if (usuario?.debeCambiarPassword === true) router.replace('/cambiar-password');
    else if (usuario?.terminosPendientes === true) router.replace('/aceptar-terminos');
  }, [estado, usuario, router]);

  if (!enElPanel) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        {estado === 'sin_conexion' ? <SinConexion /> : <Esqueleto filas={3} />}
      </div>
    );
  }

  const items = MENU.filter(
    (item) => item.visible(usuario.rol) && (item.ruta !== RUTA_COBROS || cobros.visible),
  );
  // Gana la ruta más específica: en /socios/importar no se marca también "Socios".
  const [rutaActiva] = items
    .map((item) => item.ruta)
    .filter((destino) => ruta === destino || (destino !== '/' && ruta.startsWith(`${destino}/`)))
    .sort((a, b) => b.length - a.length);
  const cerrarMenu = () => {
    setMenuAbierto(false);
  };
  const menu = (
    <MenuLateral
      items={items}
      rutaActiva={rutaActiva}
      alElegir={cerrarMenu}
      contadores={contadores}
    />
  );
  const salir = () => {
    void cerrarSesion().then(() => {
      router.replace('/login');
    });
  };
  // Cierra solo la sesión de soporte; la del superadmin sigue y es la que se recupera al recargar.
  const salirDelSoporte = () => {
    void salirDelSoporteEnApi().finally(() => {
      // Recarga completa a propósito: no debe quedar nada de lo que se vio como soporte.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/gimnasios');
    });
  };

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr] print:block">
      {/* Menú fijo en escritorio: acompaña el desplazamiento de listas largas. */}
      <div className="hidden bg-brand-deep lg:block print:hidden">
        <aside className="sobre-oscuro sticky top-0 flex h-dvh flex-col gap-4 overflow-y-auto px-3 py-5">
          <Link href="/" className="self-start rounded-control px-2">
            <MarcaCorexa producto oscuro />
          </Link>
          {usuario.gimnasio !== null && (
            <p className="rounded-control bg-white/6 px-3 py-2">
              <span className="block text-xs text-menu-atenuado/75">Gimnasio</span>
              <span className="block truncate text-sm font-semibold text-white">
                {usuario.gimnasio.nombre}
              </span>
            </p>
          )}
          {menu}
        </aside>
      </div>

      <div className="flex min-w-0 flex-col">
        <div className="sticky top-0 z-30 print:hidden">
          <Encabezado usuario={usuario} alCerrarSesion={salir} />
          {usuario.soporte && (
            <AvisoSoporte gimnasio={usuario.gimnasio?.nombre ?? ''} alSalir={salirDelSoporte} />
          )}
        </div>

        <InstalarApp />

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 pt-6 pb-24 lg:px-8 lg:pb-8">
          {children}
        </main>
      </div>

      <BarraCelular
        items={items}
        rutaActiva={rutaActiva}
        menuAbierto={menuAbierto}
        alAbrirMenu={() => {
          setMenuAbierto(true);
        }}
      />

      {menuAbierto && <MenuCelular alCerrar={cerrarMenu}>{menu}</MenuCelular>}
    </div>
  );
}
