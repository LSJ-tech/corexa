'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type SubmitEvent } from 'react';
import { MarcaCorexa } from '@/components/marca';
import { PieDevQuad } from '@/components/pie-devquad';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { ErrorApi } from '@/lib/api';
import { destinoRecordado } from '@/lib/destino';
import { rutaInicial } from '@/lib/navegacion';
import { useSesion } from '@/lib/sesion';

export default function Login() {
  const { estado, usuario, iniciarSesion } = useSesion();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    document.title = 'Iniciar sesión · Corexa Gym';
  }, []);

  useEffect(() => {
    if (estado === 'autenticado' && usuario !== null)
      router.replace(rutaInicial(usuario, destinoRecordado()));
  }, [estado, usuario, router]);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      const usuarioSesion = await iniciarSesion(email, password);
      router.replace(rutaInicial(usuarioSesion, destinoRecordado()));
    } catch (error_) {
      setError(
        error_ instanceof ErrorApi
          ? error_.message
          : 'Ocurrió un error inesperado. Intenta nuevamente.',
      );
      setEnviando(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <p className="text-4xl">
            <MarcaCorexa />
          </p>
          <p className="mt-2 text-sm text-text-strong">Manage smarter. Grow further.</p>
        </div>
        <form
          onSubmit={(e) => void enviar(e)}
          className="flex flex-col gap-4 rounded-tarjeta border border-borde bg-white p-6"
          noValidate
        >
          <h1 className="text-xl font-bold">Iniciar sesión</h1>
          <AlertaFormulario mensaje={error} />
          <Entrada
            etiqueta="Correo"
            type="email"
            autoComplete="username"
            inputMode="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
            }}
          />
          <Entrada
            etiqueta="Contraseña"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
            }}
          />
          <Boton type="submit" cargando={enviando} anchoCompleto>
            Entrar
          </Boton>
          <Link
            href="/olvide-password"
            className="inline-flex min-h-11 items-center justify-center text-sm font-medium text-brand-primary hover:underline"
          >
            Olvidé mi contraseña
          </Link>
        </form>
        <PieDevQuad />
      </div>
    </main>
  );
}
