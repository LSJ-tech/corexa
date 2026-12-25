'use client';

import { LARGO_MINIMO_PASSWORD } from '@corexa/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type SubmitEvent } from 'react';
import { MarcaCorexa } from '@/components/marca';
import { PieDevQuad } from '@/components/pie-devquad';
import { SinConexion } from '@/components/sin-conexion';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { ErrorApi } from '@/lib/api';
import { destinoRecordado } from '@/lib/destino';
import { rutaInicial } from '@/lib/navegacion';
import { useSesion } from '@/lib/sesion';

export default function CambiarPassword() {
  const { estado, usuario, cambiarPassword, cerrarSesion } = useSesion();
  const { avisar } = useAvisos();
  const router = useRouter();
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [repetida, setRepetida] = useState('');
  const [error, setError] = useState<ErrorApi | null>(null);
  const [errorRepetida, setErrorRepetida] = useState<string | undefined>(undefined);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    document.title = 'Cambiar contraseña · Corexa Gym';
    if (estado === 'anonimo') router.replace('/login');
  }, [estado, router]);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setError(null);
    if (nueva !== repetida) {
      setErrorRepetida('Las contraseñas no coinciden.');
      return;
    }
    setErrorRepetida(undefined);
    setEnviando(true);
    try {
      await cambiarPassword(actual, nueva);
      avisar('Contraseña actualizada.');
      if (usuario !== null) {
        const conClaveNueva = { ...usuario, debeCambiarPassword: false };
        router.replace(rutaInicial(conClaveNueva, destinoRecordado()));
      }
    } catch (error_) {
      setError(
        error_ instanceof ErrorApi
          ? error_
          : new ErrorApi(0, 'ERROR', 'Ocurrió un error inesperado.'),
      );
      setEnviando(false);
    }
  }

  if (estado === 'sin_conexion') {
    return (
      <main className="mx-auto max-w-sm px-4 py-10">
        <SinConexion />
      </main>
    );
  }

  const temporal = usuario?.debeCambiarPassword === true;

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <p className="mb-8 text-center text-3xl">
          <MarcaCorexa producto />
        </p>
        <form
          onSubmit={(e) => void enviar(e)}
          className="flex flex-col gap-4 rounded-tarjeta border border-borde bg-white p-6"
          noValidate
        >
          <h1 className="text-xl font-bold">Cambia tu contraseña</h1>
          {temporal && (
            <p className="text-sm text-text-strong">
              Entraste con una contraseña temporal. Elige una nueva para continuar.
            </p>
          )}
          <AlertaFormulario
            mensaje={error !== null && error.detalles.length === 0 ? error.message : null}
          />
          <Entrada
            etiqueta={temporal ? 'Contraseña temporal' : 'Contraseña actual'}
            type="password"
            autoComplete="current-password"
            value={actual}
            error={error?.deCampo('passwordActual')}
            onChange={(e) => {
              setActual(e.target.value);
            }}
          />
          <Entrada
            etiqueta="Contraseña nueva"
            type="password"
            autoComplete="new-password"
            ayuda={`Al menos ${LARGO_MINIMO_PASSWORD} caracteres.`}
            value={nueva}
            error={error?.deCampo('passwordNueva')}
            onChange={(e) => {
              setNueva(e.target.value);
            }}
          />
          <Entrada
            etiqueta="Repite la contraseña nueva"
            type="password"
            autoComplete="new-password"
            value={repetida}
            error={errorRepetida}
            onChange={(e) => {
              setRepetida(e.target.value);
            }}
          />
          <Boton type="submit" cargando={enviando} anchoCompleto>
            Guardar contraseña
          </Boton>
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
        </form>
        <PieDevQuad />
      </div>
    </main>
  );
}
