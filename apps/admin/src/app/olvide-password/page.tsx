'use client';

import { esquemaOlvidePassword, MENSAJE_ENLACE_ENVIADO } from '@corexa/shared';
import Link from 'next/link';
import { useEffect, useState, type SubmitEvent } from 'react';
import { CLASE_ENLACE, PaginaPublica } from '@/components/pagina-publica';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { AlertaFormulario } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';

export default function OlvidePassword() {
  const [email, setEmail] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);

  useEffect(() => {
    document.title = 'Olvidé mi contraseña · Corexa Gym';
  }, []);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setGeneral(null);
    const resultado = validar(esquemaOlvidePassword, { email });
    if (!resultado.ok) {
      setErrores(resultado.errores);
      return;
    }
    setErrores({});
    setEnviando(true);
    try {
      await pedir('/v1/auth/olvide-password', { metodo: 'POST', cuerpo: resultado.datos });
      setEnviado(true);
    } catch (error_) {
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
    }
    setEnviando(false);
  }

  return (
    <PaginaPublica titulo="Recupera tu contraseña">
      {enviado ? (
        <output className="flex flex-col gap-2">
          <span className="font-medium text-text-titulo">{MENSAJE_ENLACE_ENVIADO}.</span>
          <span className="text-sm text-text-strong">
            Revisa tu bandeja de entrada y la carpeta de spam. El enlace vence en 30 minutos y sirve
            una sola vez.
          </span>
        </output>
      ) : (
        <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
          <p className="text-sm text-text-strong">
            Escribe el correo de tu cuenta y te enviaremos un enlace para elegir una contraseña
            nueva.
          </p>
          <AlertaFormulario mensaje={general} />
          <Entrada
            etiqueta="Correo"
            type="email"
            autoComplete="username"
            inputMode="email"
            required
            value={email}
            error={errores.email}
            onChange={(e) => {
              setEmail(e.target.value);
            }}
          />
          <Boton type="submit" cargando={enviando} anchoCompleto>
            Enviar enlace
          </Boton>
        </form>
      )}
      <Link href="/login" className={CLASE_ENLACE}>
        Volver a iniciar sesión
      </Link>
    </PaginaPublica>
  );
}
