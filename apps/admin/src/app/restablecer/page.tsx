'use client';

import { CODIGOS_ERROR, esquemaRestablecerPassword, LARGO_MINIMO_PASSWORD } from '@corexa/shared';
import Link from 'next/link';
import { useEffect, useState, type SubmitEvent } from 'react';
import { CLASE_ENLACE, PaginaPublica } from '@/components/pagina-publica';
import { Boton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { AlertaFormulario, Esqueleto } from '@/components/ui/estados';
import { ErrorApi, pedir } from '@/lib/api';
import { erroresDeApi, validar, type ErroresCampos } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';

const MENSAJE_ENLACE_NO_VALIDO = 'El enlace no es válido o ya venció';

/**
 * Lee el token del fragmento (#token=…) y lo quita de la barra de direcciones y del
 * historial. El fragmento nunca viaja al servidor; el token queda solo en memoria.
 * Devuelve undefined mientras lee y null si el enlace no trae token.
 */
function useTokenDelFragmento(): string | null | undefined {
  const [token, setToken] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    function tomar() {
      const { hash, pathname } = window.location;
      const recibido = new URLSearchParams(hash.slice(1)).get('token');
      if (hash !== '') {
        window.history.replaceState(window.history.state, '', pathname);
        // Al cargar la página, el router de Next todavía no escucha el historial y
        // conserva la URL con el fragmento: se le avisa en la vuelta siguiente.
        setTimeout(() => {
          window.history.replaceState(null, '', window.location.pathname);
        }, 0);
      }
      // Si el efecto se repite, el fragmento ya no está: se conserva el token leído.
      setToken((actual) => recibido ?? actual ?? null);
    }
    tomar();
    // Pegar otro enlace en la misma pestaña solo cambia el fragmento: no recarga.
    window.addEventListener('hashchange', tomar);
    return () => {
      window.removeEventListener('hashchange', tomar);
    };
  }, []);

  return token;
}

function Formulario({
  token,
  alCambiar,
  alRechazarEnlace,
}: Readonly<{ token: string; alCambiar: () => void; alRechazarEnlace: () => void }>) {
  const { cerrarSesion } = useSesion();
  const [nueva, setNueva] = useState('');
  const [repetida, setRepetida] = useState('');
  const [errores, setErrores] = useState<ErroresCampos>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    setGeneral(null);
    const resultado = validar(esquemaRestablecerPassword, { token, passwordNueva: nueva });
    const nuevos: ErroresCampos = resultado.ok ? {} : { ...resultado.errores };
    // Un token mal formado recibe el mismo mensaje que uno vencido.
    if (nuevos.token !== undefined) {
      alRechazarEnlace();
      return;
    }
    if (nueva !== repetida) nuevos.repetida = 'Las contraseñas no coinciden.';
    setErrores(nuevos);
    if (!resultado.ok || nueva !== repetida) return;
    setEnviando(true);
    try {
      await pedir('/v1/auth/restablecer-password', { metodo: 'POST', cuerpo: resultado.datos });
    } catch (error_) {
      if (error_ instanceof ErrorApi && error_.codigo === CODIGOS_ERROR.SOLICITUD_INVALIDA) {
        alRechazarEnlace();
        return;
      }
      const { campos, general: mensaje } = erroresDeApi(error_);
      setErrores(campos);
      setGeneral(mensaje);
      setEnviando(false);
      return;
    }
    // La API cerró las sesiones de la cuenta: si este navegador tenía una abierta, se
    // cierra para que "Iniciar sesión" muestre el formulario.
    try {
      await cerrarSesion();
    } catch {
      // Sin conexión: la contraseña ya cambió igual.
    }
    alCambiar();
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <AlertaFormulario mensaje={general} />
      <Entrada
        etiqueta="Contraseña nueva"
        type="password"
        autoComplete="new-password"
        ayuda={`Al menos ${LARGO_MINIMO_PASSWORD} caracteres.`}
        value={nueva}
        error={errores.passwordNueva}
        onChange={(e) => {
          setNueva(e.target.value);
        }}
      />
      <Entrada
        etiqueta="Repite la contraseña nueva"
        type="password"
        autoComplete="new-password"
        value={repetida}
        error={errores.repetida}
        onChange={(e) => {
          setRepetida(e.target.value);
        }}
      />
      <Boton type="submit" cargando={enviando} anchoCompleto>
        Guardar contraseña
      </Boton>
    </form>
  );
}

export default function Restablecer() {
  const token = useTokenDelFragmento();
  // El resultado va ligado al token con que se obtuvo: un enlace nuevo vuelve a empezar.
  const [resultado, setResultado] = useState<{ token: string; cambiada: boolean } | null>(null);
  const vigente = resultado !== null && resultado.token === token ? resultado : null;

  useEffect(() => {
    document.title = 'Restablecer contraseña · Corexa Gym';
  }, []);

  function contenido() {
    if (token === undefined) return <Esqueleto filas={2} />;
    if (vigente?.cambiada === true) {
      return (
        <>
          <output className="font-medium text-text-titulo">
            Tu contraseña quedó cambiada. Ya puedes entrar con la nueva.
          </output>
          <Link href="/login" className={CLASE_ENLACE}>
            Iniciar sesión
          </Link>
        </>
      );
    }
    if (token === null || vigente !== null) {
      return (
        <>
          <AlertaFormulario mensaje={MENSAJE_ENLACE_NO_VALIDO} />
          <p className="text-sm text-text-strong">
            Abre otra vez el enlace del correo o pide uno nuevo.
          </p>
          <Link href="/olvide-password" className={CLASE_ENLACE}>
            Pedir un enlace nuevo
          </Link>
          <Link href="/login" className={CLASE_ENLACE}>
            Volver a iniciar sesión
          </Link>
        </>
      );
    }
    return (
      <Formulario
        key={token}
        token={token}
        alCambiar={() => {
          setResultado({ token, cambiada: true });
        }}
        alRechazarEnlace={() => {
          setResultado({ token, cambiada: false });
        }}
      />
    );
  }

  return <PaginaPublica titulo="Elige una contraseña nueva">{contenido()}</PaginaPublica>;
}
