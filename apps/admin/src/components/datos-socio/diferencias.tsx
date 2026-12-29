'use client';

import {
  anteriorALaBaja,
  compararDatos,
  formatearRut,
  formatearTelefono,
  permisosNuevos,
  type CampoDatos,
  type EnvioDatos,
  type SocioDetalle,
} from '@corexa/shared';
import { useId, type ReactNode } from 'react';

const ETIQUETA: Record<CampoDatos, string> = {
  nombre: 'Nombre',
  apellido: 'Apellido',
  rut: 'RUT',
  telefono: 'Teléfono',
  email: 'Correo',
};

function mostrar(campo: CampoDatos, valor: string): string {
  if (campo === 'rut') return formatearRut(valor);
  if (campo === 'telefono') return formatearTelefono(valor);
  return valor;
}

function Fila({
  etiqueta,
  cambio,
  children,
}: Readonly<{ etiqueta: string; cambio: string; children?: ReactNode }>) {
  return (
    <li className="grid gap-x-3 gap-y-1 px-3 py-2 sm:grid-cols-[6rem_1fr_auto] sm:items-center">
      <span className="text-sm text-text-muted">{etiqueta}</span>
      <span className="cifras text-sm font-medium break-words text-text-titulo">{cambio}</span>
      {children}
    </li>
  );
}

function DejarOCambiar({
  etiqueta,
  cambia,
  alElegir,
}: Readonly<{ etiqueta: string; cambia: boolean; alElegir: (cambia: boolean) => void }>) {
  const nombre = useId();
  const opciones = [
    { texto: 'Dejar', valor: false },
    { texto: 'Cambiar', valor: true },
  ];
  return (
    <fieldset className="flex gap-4">
      <legend className="sr-only">{`${etiqueta}: dejar o cambiar`}</legend>
      {opciones.map((opcion) => (
        <label key={opcion.texto} className="flex min-h-11 cursor-pointer items-center gap-2">
          <input
            type="radio"
            name={nombre}
            className="size-5 accent-brand-primary"
            checked={cambia === opcion.valor}
            onChange={() => {
              alElegir(opcion.valor);
            }}
          />
          <span className="text-sm font-medium text-text-titulo">{opcion.texto}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Por qué no se anotará el permiso de WhatsApp marcado. */
function motivoSinWhatsapp(envio: EnvioDatos, ficha: SocioDetalle): string {
  const porque = anteriorALaBaja(envio.enviadoEn, ficha.whatsappBajaEn)
    ? 'el socio respondió BAJA después de enviar estos datos'
    : 'la ficha conserva otro número';
  return `El permiso de WhatsApp no se anotará, porque ${porque}.`;
}

/** Por qué no se anotará el permiso de correo marcado. */
function motivoSinCorreo(envio: EnvioDatos, ficha: SocioDetalle): string {
  const porque = anteriorALaBaja(envio.enviadoEn, ficha.correoBajaEn)
    ? 'el socio pidió no recibir correos después de enviar estos datos'
    : 'la ficha conserva otro correo';
  return `El permiso de correo no se anotará, porque ${porque}.`;
}

/** Los permisos que marcó y la ficha aún no tiene: se anotan o se explica por qué no. */
function permisosMarcados(envio: EnvioDatos, ficha: SocioDetalle, cambiar: CampoDatos[]) {
  const dados = permisosNuevos(envio, {
    whatsappBajaEn: ficha.whatsappBajaEn,
    correoBajaEn: ficha.correoBajaEn,
    telefono:
      ficha.telefono === null || cambiar.includes('telefono') ? envio.telefono : ficha.telefono,
    email: ficha.email === null || cambiar.includes('email') ? envio.email : ficha.email,
  });
  return [
    {
      etiqueta: 'WhatsApp',
      marcado: envio.aceptaWhatsapp && !ficha.aceptaWhatsapp,
      seAnota: dados.whatsapp,
      motivo: motivoSinWhatsapp(envio, ficha),
    },
    {
      etiqueta: 'Avisos por correo',
      marcado: envio.aceptaCorreo && !ficha.aceptaCorreo,
      seAnota: dados.correo,
      motivo: motivoSinCorreo(envio, ficha),
    },
  ].filter((permiso) => permiso.marcado);
}

/** Solo lo que cambiaría en la ficha al aprobar. */
export function Diferencias({
  envio,
  ficha,
  cambiar,
  alElegir,
}: Readonly<{
  envio: EnvioDatos;
  ficha: SocioDetalle;
  cambiar: CampoDatos[];
  alElegir: (campo: CampoDatos, cambia: boolean) => void;
}>) {
  const campos = compararDatos(envio, ficha).filter((c) => c.estado !== 'igual');
  const permisos = permisosMarcados(envio, ficha, cambiar);
  const anotados = permisos.filter((p) => p.seAnota);
  const sinAnotar = permisos.filter((p) => !p.seAnota);

  return (
    <div className="flex flex-col gap-2">
      {campos.length === 0 && permisos.length === 0 && (
        <p className="text-sm text-text-strong">La ficha ya tiene estos datos.</p>
      )}
      {(campos.length > 0 || anotados.length > 0) && (
        <ul className="divide-y divide-borde rounded-control border border-borde">
          {campos.map(({ campo, estado }) => {
            const actual = estado === 'completa' ? 'pendiente' : mostrar(campo, ficha[campo] ?? '');
            return (
              <Fila
                key={campo}
                etiqueta={ETIQUETA[campo]}
                cambio={`${actual} → ${mostrar(campo, envio[campo] ?? '')}`}
              >
                {estado === 'distinto' && (
                  <DejarOCambiar
                    etiqueta={ETIQUETA[campo]}
                    cambia={cambiar.includes(campo)}
                    alElegir={(cambia) => {
                      alElegir(campo, cambia);
                    }}
                  />
                )}
              </Fila>
            );
          })}
          {anotados.map((permiso) => (
            <Fila key={permiso.etiqueta} etiqueta={permiso.etiqueta} cambio="no → sí" />
          ))}
        </ul>
      )}
      {sinAnotar.map((permiso) => (
        <p key={permiso.etiqueta} className="text-sm text-text-strong">
          {permiso.motivo}
        </p>
      ))}
    </div>
  );
}
