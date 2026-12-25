'use client';

import { esquemaTerminos } from '@corexa/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { DocumentoLegalVista } from '@/components/legal/documento';
import { MarcaCorexa } from '@/components/marca';
import { PieDevQuad } from '@/components/pie-devquad';
import { SinConexion } from '@/components/sin-conexion';
import { Boton } from '@/components/ui/boton';
import { Casilla } from '@/components/ui/campo';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { destinoRecordado } from '@/lib/destino';
import { rutaInicial } from '@/lib/navegacion';
import { useSesion } from '@/lib/sesion';
import { useConsulta } from '@/lib/usar-consulta';
import { terminosDeUso } from '@/legal/terminos-de-uso';

/**
 * El administrador del gimnasio acepta los términos de uso y el acuerdo de tratamiento de datos
 * antes de usar el panel. Queda registrado quién, cuándo y qué versión.
 */
export default function AceptarTerminos() {
  const { estado, usuario, aceptarTerminos, cerrarSesion } = useSesion();
  const router = useRouter();
  const [leido, setLeido] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    datos,
    error: errorCarga,
    cargando,
    recargar,
    // Se vuelve a pedir cuando la sesión se recupera.
  } = useConsulta(
    () => pedir('/v1/terminos', { esquema: esquemaTerminos }),
    `terminos-${String(estado === 'autenticado')}`,
  );

  useEffect(() => {
    document.title = 'Términos de uso · Corexa Gym';
    if (estado === 'anonimo') router.replace('/login');
    // Quien no necesita aceptar (staff, superadmin o ya aceptado) no tiene nada que hacer aquí.
    if (estado === 'autenticado' && usuario !== null && !usuario.terminosPendientes) {
      router.replace(rutaInicial(usuario, destinoRecordado()));
    }
  }, [estado, usuario, router]);

  async function aceptar(version: string) {
    setError(null);
    setEnviando(true);
    try {
      await aceptarTerminos(version);
    } catch (error_) {
      setError(error_ instanceof Error ? error_.message : 'Ocurrió un error inesperado.');
      setEnviando(false);
    }
  }

  if (estado === 'sin_conexion') {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10">
        <SinConexion />
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-6 px-4 py-10">
      <p className="text-center text-3xl">
        <MarcaCorexa producto />
      </p>
      <div className="flex flex-col gap-5 rounded-tarjeta border border-borde bg-white p-6">
        <p className="text-sm text-text-strong">
          Antes de usar Corexa Gym, lee y acepta estos términos en nombre de tu gimnasio.
        </p>
        {cargando && <Esqueleto filas={6} />}
        {errorCarga !== null && <ErrorCarga mensaje={errorCarga.message} reintentar={recargar} />}
        {datos !== null && datos.proveedor !== null && (
          <>
            <div className="max-h-[50dvh] overflow-y-auto rounded-control border border-borde p-4">
              <DocumentoLegalVista documento={terminosDeUso(datos.proveedor)} />
            </div>
            <AlertaFormulario mensaje={error} />
            <Casilla
              etiqueta="Leí y acepto los términos de uso y el acuerdo de tratamiento de datos"
              checked={leido}
              onChange={(e) => {
                setLeido(e.target.checked);
              }}
            />
            <Boton
              cargando={enviando}
              disabled={!leido}
              onClick={() => {
                void aceptar(datos.version);
              }}
            >
              Aceptar y continuar
            </Boton>
          </>
        )}
        <Boton
          variante="fantasma"
          onClick={() => {
            void cerrarSesion().then(() => {
              router.replace('/login');
            });
          }}
        >
          Cerrar sesión
        </Boton>
      </div>
      <PieDevQuad />
    </main>
  );
}
