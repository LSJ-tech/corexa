'use client';

import {
  enlaceWhatsapp,
  esquemaCodigoEnviado,
  esquemaCodigoSocio,
  textoWhatsappCarnet,
  type AlcanceCambioCodigo,
  type CodigoSocio,
  type SocioDetalle,
} from '@corexa/shared';
import Link from 'next/link';
import { useId, useState } from 'react';
import { celularParaWhatsapp } from '@/components/boton-whatsapp';
import { DialogoCambiarCodigo } from '@/components/socios/dialogo-cambiar-codigo';
import { ImagenQr } from '@/components/socios/qr';
import { useAvisos } from '@/components/ui/avisos';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { TextoEnlace, useCopiarEnlace } from '@/components/ui/enlace-copiable';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useConsulta } from '@/lib/usar-consulta';

const AVISO = {
  enviado: 'Le enviamos el código por correo.',
  simulado: 'El correo está en modo simulado: no se envió nada.',
  no_permitido: 'No se envió: la dirección no está en la lista de prueba.',
  fallido: 'No pudimos enviar el correo.',
} as const;

/** Copiar el enlace de Mi carnet o mandarlo a mano por WhatsApp. */
function AccionesCarnet({
  socio,
  gimnasio,
  url,
  idAyuda,
}: Readonly<{ socio: SocioDeLaTarjeta; gimnasio: string; url: string; idAyuda: string }>) {
  const copiar = useCopiarEnlace();
  const telefono = celularParaWhatsapp(socio);
  return (
    <>
      <Boton
        variante="secundario"
        onClick={() => {
          void copiar(url);
        }}
      >
        Copiar enlace
      </Boton>
      {telefono !== null && (
        <a
          href={enlaceWhatsapp(
            telefono,
            textoWhatsappCarnet({ nombre: socio.nombre, gimnasio, url }),
          )}
          target="_blank"
          rel="noopener noreferrer"
          aria-describedby={idAyuda}
          className={clasesBoton('secundario')}
        >
          <span>Enviar por WhatsApp</span>
          <span className="sr-only"> (se abre en una pestaña nueva)</span>
        </a>
      )}
    </>
  );
}

/** Qué avisar según lo que cambió de verdad: el enlace que volvió, o ninguno sin Mi carnet. */
function avisoDeCambio(enlaceAnterior: string | null, enlaceNuevo: string | null): string {
  if (enlaceAnterior === null) return 'Código cambiado. El anterior ya no sirve.';
  if (enlaceNuevo === enlaceAnterior) return 'QR cambiado. Su enlace y su ícono muestran el nuevo.';
  return 'QR y enlace cambiados. Los anteriores ya no sirven.';
}

type SocioDeLaTarjeta = Pick<
  SocioDetalle,
  'id' | 'nombre' | 'telefono' | 'aceptaWhatsapp' | 'activo'
>;

/**
 * Código QR del socio en su ficha: verlo, imprimirlo, enviarlo o cambiarlo. Con Mi carnet
 * encendido la tarjeta suma el enlace personal del socio (diseño 2026-12-25).
 */
export function CodigoDeAcceso({ socio }: Readonly<{ socio: SocioDeLaTarjeta }>) {
  const socioId = socio.id;
  const idAyuda = useId();
  const { avisar } = useAvisos();
  const [cambiando, setCambiando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [guardando, setGuardando] = useState<AlcanceCambioCodigo | null>(null);
  const [nuevo, setNuevo] = useState<{ de: string; codigo: CodigoSocio } | null>(null);
  const consulta = useConsulta(
    () => pedir(`/v1/socios/${socioId}/codigo`, { esquema: esquemaCodigoSocio }),
    `codigo-${socioId}`,
  );
  const codigo = nuevo?.de === socioId ? nuevo.codigo : consulta.datos;
  // Null con la función apagada: la tarjeta queda como siempre.
  const enlace = codigo?.enlaceCarnet ?? null;

  async function enviar() {
    setEnviando(true);
    try {
      const { correo } = await pedir(`/v1/socios/${socioId}/codigo/enviar`, {
        metodo: 'POST',
        esquema: esquemaCodigoEnviado,
      });
      avisar(AVISO[correo], correo === 'fallido' ? 'error' : undefined);
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo enviar.', 'error');
    } finally {
      setEnviando(false);
    }
  }

  async function regenerar(alcance?: AlcanceCambioCodigo) {
    setGuardando(alcance ?? null);
    try {
      const respuesta = await pedir(`/v1/socios/${socioId}/codigo/regenerar`, {
        metodo: 'POST',
        cuerpo: alcance === undefined ? undefined : { alcance },
        esquema: esquemaCodigoSocio,
      });
      setNuevo({ de: socioId, codigo: respuesta });
      avisar(avisoDeCambio(enlace, respuesta.enlaceCarnet));
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo cambiar el código.', 'error');
    } finally {
      setGuardando(null);
      setCambiando(false);
    }
  }

  return (
    <Tarjeta>
      <h2 className="mb-3 text-base font-bold">
        {enlace === null ? 'Código de acceso' : 'Mi carnet'}
      </h2>
      {consulta.cargando && <Esqueleto filas={2} />}
      {consulta.error !== null && (
        <ErrorCarga mensaje={consulta.error.message} reintentar={consulta.recargar} />
      )}
      {codigo !== null && (
        <div className="flex flex-col items-start gap-3">
          <ImagenQr contenido={codigo.contenido} className="w-44" />
          {enlace !== null && <TextoEnlace url={enlace} />}
          <div className="flex flex-wrap gap-2">
            <Link href={`/socios/${socioId}/tarjeta`} className={clasesBoton('secundario')}>
              Imprimir tarjeta
            </Link>
            <Boton variante="secundario" cargando={enviando} onClick={() => void enviar()}>
              Enviar por correo
            </Boton>
            {enlace !== null && (
              <AccionesCarnet
                socio={socio}
                gimnasio={codigo.gimnasio}
                url={enlace}
                idAyuda={idAyuda}
              />
            )}
            <Boton
              variante="fantasma"
              onClick={() => {
                setCambiando(true);
              }}
            >
              Cambiar código
            </Boton>
          </div>
          {enlace !== null && celularParaWhatsapp(socio) !== null && (
            <p id={idAyuda} className="text-sm text-text-muted">
              Se abrirá WhatsApp con el mensaje listo; revísalo y envíalo tú.
            </p>
          )}
        </div>
      )}
      <DialogoCambiarCodigo
        abierto={cambiando}
        conCarnet={enlace !== null}
        guardando={guardando}
        alCerrar={() => {
          setCambiando(false);
        }}
        alCambiar={(alcance) => void regenerar(alcance)}
      />
    </Tarjeta>
  );
}
