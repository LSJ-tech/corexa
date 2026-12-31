'use client';

import { esquemaAutorizacionPresencial, textoAutorizacionDatos } from '@corexa/shared';
import { useState } from 'react';
import { Entrada } from '@/components/ui/campo';
import { useSesion } from '@/lib/sesion';
import type { PropsAccionesAutorizacion } from './autorizacion';
import { DialogoAutorizacion } from './dialogo-autorizacion';
import { PermisosDelAdulto } from './permisos-del-adulto';
import { SelectorRelacion } from './selector-relacion';

/** El adulto está presente: acepta el mismo texto que en el enlace. */
export function AutorizoEnRecepcion({
  envio,
  autorizacion,
  alActualizar,
  alConflicto,
}: Readonly<PropsAccionesAutorizacion>) {
  const gimnasio = useSesion().usuario?.gimnasio?.nombre ?? 'el gimnasio';
  const inicial = {
    nombre: autorizacion.adulto,
    rut: '',
    relacion: autorizacion.relacion as string,
    correo: autorizacion.correo,
    aceptaCorreo: false,
    aceptaWhatsapp: false,
  };
  const [datos, setDatos] = useState(inicial);
  const cambiar = <K extends keyof typeof inicial>(campo: K, valor: (typeof inicial)[K]) => {
    setDatos((actuales) => ({ ...actuales, [campo]: valor }));
  };
  const texto = textoAutorizacionDatos({
    menor: `${envio.nombre} ${envio.apellido}`,
    gimnasio,
  });

  return (
    <DialogoAutorizacion
      boton="Autorizó en recepción"
      titulo="Autorizó en recepción"
      ruta={`/v1/datos-socio/${envio.id}/autorizacion/presencial`}
      esquema={esquemaAutorizacionPresencial}
      cuerpo={{ veces: envio.veces, ...datos }}
      alAbrir={() => {
        setDatos(inicial);
      }}
      alActualizar={alActualizar}
      alConflicto={alConflicto}
    >
      {(errores) => (
        <>
          {texto.map((parrafo) => (
            <p key={parrafo} className="text-sm text-text-strong">
              {parrafo}
            </p>
          ))}
          <Entrada
            etiqueta="Nombre de su mamá, papá o tutor"
            autoComplete="off"
            autoCapitalize="words"
            value={datos.nombre}
            error={errores.nombre}
            onChange={(e) => {
              cambiar('nombre', e.target.value);
            }}
          />
          <Entrada
            etiqueta="RUT del adulto"
            autoComplete="off"
            autoCapitalize="characters"
            value={datos.rut}
            error={errores.rut}
            onChange={(e) => {
              cambiar('rut', e.target.value);
            }}
          />
          <SelectorRelacion
            etiqueta="¿Quién es?"
            valor={datos.relacion}
            error={errores.relacion}
            alCambiar={(valor) => {
              cambiar('relacion', valor);
            }}
          />
          <Entrada
            etiqueta="Su correo"
            type="email"
            inputMode="email"
            autoComplete="off"
            value={datos.correo}
            error={errores.correo}
            onChange={(e) => {
              cambiar('correo', e.target.value);
            }}
          />
          <div className="flex flex-col">
            <PermisosDelAdulto
              gimnasio={gimnasio}
              aceptaCorreo={datos.aceptaCorreo}
              aceptaWhatsapp={datos.aceptaWhatsapp}
              alCorreo={(acepta) => {
                cambiar('aceptaCorreo', acepta);
              }}
              alWhatsapp={(acepta) => {
                cambiar('aceptaWhatsapp', acepta);
              }}
            />
          </div>
        </>
      )}
    </DialogoAutorizacion>
  );
}
