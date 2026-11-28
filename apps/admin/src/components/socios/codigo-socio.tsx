'use client';

import { esquemaCodigoEnviado, esquemaCodigoSocio, type CodigoSocio } from '@corexa/shared';
import Link from 'next/link';
import { useState } from 'react';
import { ImagenQr } from '@/components/socios/qr';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Dialogo } from '@/components/ui/dialogo';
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

/** Código QR del socio en su ficha: verlo, imprimirlo, enviarlo o cambiarlo. */
export function CodigoDeAcceso({ socioId }: Readonly<{ socioId: string }>) {
  const { avisar } = useAvisos();
  const [cambiando, setCambiando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [nuevo, setNuevo] = useState<{ de: string; codigo: CodigoSocio } | null>(null);
  const consulta = useConsulta(
    () => pedir(`/v1/socios/${socioId}/codigo`, { esquema: esquemaCodigoSocio }),
    `codigo-${socioId}`,
  );
  const codigo = nuevo?.de === socioId ? nuevo.codigo : consulta.datos;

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

  async function regenerar() {
    try {
      const respuesta = await pedir(`/v1/socios/${socioId}/codigo/regenerar`, {
        metodo: 'POST',
        esquema: esquemaCodigoSocio,
      });
      setNuevo({ de: socioId, codigo: respuesta });
      avisar('Código cambiado. El anterior ya no sirve.');
    } catch (error_) {
      avisar(erroresDeApi(error_).general ?? 'No se pudo cambiar el código.', 'error');
    } finally {
      setCambiando(false);
    }
  }

  return (
    <Tarjeta>
      <h2 className="mb-3 text-base font-bold">Código de acceso</h2>
      {consulta.cargando && <Esqueleto filas={2} />}
      {consulta.error !== null && (
        <ErrorCarga mensaje={consulta.error.message} reintentar={consulta.recargar} />
      )}
      {codigo !== null && (
        <div className="flex flex-col items-start gap-3">
          <ImagenQr contenido={codigo.contenido} className="w-44" />
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/socios/${socioId}/tarjeta`}
              className="inline-flex min-h-11 items-center rounded-control border border-borde bg-white px-4 text-sm font-semibold text-text-titulo"
            >
              Imprimir tarjeta
            </Link>
            <Boton variante="secundario" cargando={enviando} onClick={() => void enviar()}>
              Enviar por correo
            </Boton>
            <Boton
              variante="fantasma"
              onClick={() => {
                setCambiando(true);
              }}
            >
              Cambiar código
            </Boton>
          </div>
        </div>
      )}
      <Dialogo
        abierto={cambiando}
        titulo="¿Cambiar el código?"
        alCerrar={() => {
          setCambiando(false);
        }}
      >
        <p className="mb-6 text-text-strong">
          El código y la tarjeta anteriores dejarán de servir de inmediato. Hazlo si el socio los
          perdió o los prestó.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton
            variante="secundario"
            onClick={() => {
              setCambiando(false);
            }}
          >
            Cancelar
          </Boton>
          <Boton onClick={() => void regenerar()}>Sí, cambiar el código</Boton>
        </div>
      </Dialogo>
    </Tarjeta>
  );
}
