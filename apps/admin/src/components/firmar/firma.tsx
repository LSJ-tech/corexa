'use client';

import {
  esquemaEstadoFirma,
  MENSAJE_ENLACE_NO_DISPONIBLE,
  type DatosFirma,
  type RespuestaFirma,
} from '@corexa/shared';
import Link from 'next/link';
import { useState } from 'react';
import { CLASE_ENLACE, PaginaPublica } from '@/components/pagina-publica';
import { ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { pedir } from '@/lib/api';
import { useConsulta } from '@/lib/usar-consulta';
import { PedirRut } from './pedir-rut';
import { Responder } from './responder';

type Datos = Extract<DatosFirma, { tipo: 'datos' }>;
export type Final = Exclude<RespuestaFirma, { tipo: 'rut_equivocado' }>;

const TITULO = 'Necesitamos tu autorización';

function textoFinal(final: Final): string {
  if (final.tipo === 'autorizada') {
    return `Listo, autorizaste los datos de ${final.nombre}. Te enviamos una copia a tu correo.`;
  }
  return final.tipo === 'rechazada'
    ? 'Listo. Le avisamos al gimnasio que no lo autorizas.'
    : MENSAJE_ENLACE_NO_DISPONIBLE;
}

/** En otra pestaña: lo que ya se escribió no se pierde. */
function Privacidad({ codigo }: Readonly<{ codigo: string }>) {
  return (
    <Link
      href={`/firmar/${encodeURIComponent(codigo)}/privacidad`}
      target="_blank"
      rel="noopener noreferrer"
      className={CLASE_ENLACE}
    >
      <span>Cómo usamos tus datos</span>
      <span className="sr-only"> (se abre en una pestaña nueva)</span>
    </Link>
  );
}

/** El enlace del correo: primero el RUT del menor, después sus datos y la respuesta. */
export function Firma({ codigo }: Readonly<{ codigo: string }>) {
  const ruta = `/v1/firmar/${encodeURIComponent(codigo)}`;
  const { datos, error, recargar } = useConsulta(
    () => pedir(ruta, { esquema: esquemaEstadoFirma }),
    codigo,
  );
  const [visto, setVisto] = useState<{ datos: Datos; rut: string } | null>(null);
  const [final, setFinal] = useState<Final | null>(null);

  const cierre: Final | null = datos?.tipo === 'no_disponible' ? datos : final;
  if (cierre !== null) {
    return (
      <PaginaPublica titulo={TITULO} centrado>
        <output className="block font-semibold text-text-titulo">{textoFinal(cierre)}</output>
      </PaginaPublica>
    );
  }
  if (datos?.tipo !== 'pide_rut') {
    return (
      <PaginaPublica titulo={TITULO}>
        {error === null ? (
          <Esqueleto filas={4} />
        ) : (
          <ErrorCarga mensaje={error.message} reintentar={recargar} />
        )}
      </PaginaPublica>
    );
  }
  if (visto === null) {
    return (
      <PaginaPublica titulo={TITULO}>
        <p className="text-text-strong">
          Una persona menor de edad quiere registrar sus datos en {datos.gimnasio} y necesita que la
          autorices. Para continuar, escribe su RUT.
        </p>
        <PedirRut
          ruta={ruta}
          alVer={(vistos, rut) => {
            setVisto({ datos: vistos, rut });
          }}
          alCerrarse={setFinal}
        />
        <Privacidad codigo={codigo} />
      </PaginaPublica>
    );
  }
  const { menor, gimnasio } = visto.datos;
  return (
    <PaginaPublica titulo={`${menor.nombre} quiere registrar sus datos en ${gimnasio}`}>
      <Responder ruta={ruta} rut={visto.rut} datos={visto.datos} alTerminar={setFinal} />
      <Privacidad codigo={codigo} />
    </PaginaPublica>
  );
}
