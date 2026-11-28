'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { InstalarApp } from '@/components/instalar-app';
import { MarcaCorexa } from '@/components/marca';
import { MenuLateral } from '@/components/menu-lateral';
import { Esqueleto } from '@/components/ui/estados';
import { MENU } from '@/lib/navegacion';
import { useSesion } from '@/lib/sesion';

const ROL_VISIBLE = {
  superadmin: 'Superadmin',
  admin: 'Administración',
  staff: 'Recepción',
} as const;

/**
 * Marco del panel: menú lateral COREXA Gym (en celular se abre desde la barra
 * superior) y encabezado con el gimnasio administrado. Exige sesión.
 */
export default function LayoutPanel({ children }: Readonly<{ children: ReactNode }>) {
  const { estado, usuario, cerrarSesion } = useSesion();
  const router = useRouter();
  const ruta = usePathname();
  const [menuAbierto, setMenuAbierto] = useState(false);

  useEffect(() => {
    if (estado === 'anonimo') router.replace('/login');
    if (usuario?.debeCambiarPassword === true) router.replace('/cambiar-password');
  }, [estado, usuario, router]);

  if (estado !== 'autenticado' || usuario === null || usuario.debeCambiarPassword) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <Esqueleto filas={3} />
      </div>
    );
  }

  const items = MENU.filter((item) => item.visible(usuario.rol));
  // Gana la ruta más específica: en /socios/importar no se marca también "Socios".
  const [rutaActiva] = items
    .map((item) => item.ruta)
    .filter((destino) => ruta === destino || (destino !== '/' && ruta.startsWith(`${destino}/`)))
    .sort((a, b) => b.length - a.length);
  const menu = (
    <MenuLateral
      items={items}
      rutaActiva={rutaActiva}
      alElegir={() => {
        setMenuAbierto(false);
      }}
    />
  );

  const pie = (
    <div className="mt-auto flex flex-col gap-2 border-t border-white/10 pt-4 text-sm">
      <span className="font-medium text-white">{usuario.nombre}</span>
      <span className="text-menu-atenuado">{ROL_VISIBLE[usuario.rol]}</span>
      <button
        type="button"
        className="mt-1 min-h-11 rounded-control text-left text-menu-atenuado hover:text-white"
        onClick={() => {
          void cerrarSesion().then(() => {
            router.replace('/login');
          });
        }}
      >
        Cerrar sesión
      </button>
    </div>
  );

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_1fr]">
      {/* Menú lateral fijo en escritorio */}
      <aside className="hidden bg-brand-deep px-4 py-6 lg:flex lg:min-h-dvh lg:flex-col lg:gap-6 print:hidden">
        <Link href="/" className="px-3 text-xl">
          <MarcaCorexa producto oscuro />
        </Link>
        {menu}
        {pie}
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 items-center gap-3 border-b border-borde bg-white px-4 lg:px-8 print:hidden">
          <button
            type="button"
            className="-ml-2 flex size-11 items-center justify-center rounded-control lg:hidden"
            aria-label="Abrir menú"
            aria-expanded={menuAbierto}
            onClick={() => {
              setMenuAbierto(true);
            }}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
            </svg>
          </button>
          <p className="truncate text-sm">
            {usuario.gimnasio !== null && (
              <span className="font-semibold text-text-titulo">{usuario.gimnasio.nombre} · </span>
            )}
            <span className="text-text-strong">COREXA Gym</span>
          </p>
        </header>

        {usuario.soporte && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 bg-estado-por-vencer-fondo px-4 py-2 text-sm font-semibold text-estado-por-vencer lg:px-8 print:hidden"
          >
            <span>Estás en {usuario.gimnasio?.nombre} como soporte</span>
            <button
              type="button"
              aria-label="Salir del soporte"
              className="min-h-11 rounded-control px-3 underline"
              onClick={() => {
                void cerrarSesion().then(() => {
                  router.replace('/login');
                });
              }}
            >
              Salir
            </button>
          </div>
        )}

        <InstalarApp />

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>

      {/* Menú en celular */}
      {menuAbierto && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Cerrar menú"
            className="absolute inset-0 bg-brand-deep/50"
            onClick={() => {
              setMenuAbierto(false);
            }}
          />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col gap-6 overflow-y-auto bg-brand-deep px-4 py-6 shadow-flotante">
            <span className="px-3 text-xl">
              <MarcaCorexa producto oscuro />
            </span>
            {menu}
            {pie}
          </aside>
        </div>
      )}
    </div>
  );
}
