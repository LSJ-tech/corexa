'use client';

import {
  anteriorALaBaja,
  bajaMasReciente,
  compararDatos,
  formatearFecha,
  formatearRut,
  formatearTelefono,
  permisosNuevos,
  permisoValeParaRescate,
  type CampoDatos,
  type EnvioDatos,
  type FechaISO,
  type SocioDetalle,
} from '@corexa/shared';
import { useId, type ReactNode } from 'react';

const ETIQUETA: Record<CampoDatos, string> = {
  nombre: 'Nombre',
  apellido: 'Apellido',
  rut: 'RUT',
  fechaNacimiento: 'Nacimiento',
  telefono: 'Teléfono',
  email: 'Correo',
};

function mostrar(campo: CampoDatos, valor: string): string {
  if (campo === 'rut') return formatearRut(valor);
  if (campo === 'telefono') return formatearTelefono(valor);
  if (campo === 'fechaNacimiento') return formatearFecha(valor as FechaISO);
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

/** La BAJA que vale: la de la ficha o la del número del envío, la más reciente (como la API). */
function bajaDeWhatsapp(envio: EnvioDatos, ficha: SocioDetalle): string | null {
  return bajaMasReciente(ficha.whatsappBajaEn, envio.bajaDelNumero);
}

/** Por qué no se anotará el permiso de WhatsApp marcado. */
function motivoSinWhatsapp(envio: EnvioDatos, ficha: SocioDetalle): string {
  const porque = anteriorALaBaja(envio.enviadoEn, bajaDeWhatsapp(envio, ficha))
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

/** Si el envío cambia un permiso de WhatsApp que no vale para rescate por uno que sí. */
function renuevaWhatsapp(envio: EnvioDatos, ficha: SocioDetalle): boolean {
  return (
    ficha.aceptaWhatsapp &&
    !permisoValeParaRescate(ficha.aceptaWhatsappEn) &&
    permisoValeParaRescate(envio.enviadoEn)
  );
}

/**
 * Los permisos que marcó y la ficha aún no tiene: se anotan o se explica por qué no. También el de
 * WhatsApp que se renueva.
 */
function permisosMarcados(envio: EnvioDatos, ficha: SocioDetalle, cambiar: CampoDatos[]) {
  const dados = permisosNuevos(envio, {
    whatsappBajaEn: bajaDeWhatsapp(envio, ficha),
    correoBajaEn: ficha.correoBajaEn,
    telefono:
      ficha.telefono === null || cambiar.includes('telefono') ? envio.telefono : ficha.telefono,
    email: ficha.email === null || cambiar.includes('email') ? envio.email : ficha.email,
  });
  const renueva = dados.whatsapp && renuevaWhatsapp(envio, ficha);
  return [
    {
      etiqueta: 'WhatsApp',
      cambio: renueva ? 'permiso antiguo → permiso nuevo' : 'no → sí',
      marcado: envio.aceptaWhatsapp && (!ficha.aceptaWhatsapp || renueva),
      seAnota: dados.whatsapp,
      motivo: motivoSinWhatsapp(envio, ficha),
    },
    {
      etiqueta: 'Avisos por correo',
      cambio: 'no → sí',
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
  // Lo que autorizó el adulto vale desde su respuesta, y su correo reemplaza al de la ficha.
  const { autorizacion } = envio;
  const autorizado = autorizacion?.estado === 'aceptada';
  const vigente =
    autorizado && autorizacion.respondidaEn !== null
      ? { ...envio, enviadoEn: autorizacion.respondidaEn }
      : envio;
  const campos = compararDatos(envio, ficha).filter((c) => c.estado !== 'igual');
  const permisos = permisosMarcados(vigente, ficha, autorizado ? [...cambiar, 'email'] : cambiar);
  // El permiso que había era para el correo anterior: si el adulto no lo marcó, se quita.
  const pierdeCorreo =
    autorizado && ficha.aceptaCorreo && !envio.aceptaCorreo && envio.email !== ficha.email;
  const anotados = permisos.filter((p) => p.seAnota);
  const sinAnotar = permisos.filter((p) => !p.seAnota);

  return (
    <div className="flex flex-col gap-2">
      {campos.length === 0 && permisos.length === 0 && !pierdeCorreo && (
        <p className="text-sm text-text-strong">La ficha ya tiene estos datos.</p>
      )}
      {(campos.length > 0 || anotados.length > 0 || pierdeCorreo) && (
        <ul className="divide-y divide-borde rounded-control border border-borde">
          {campos.map(({ campo, estado }) => {
            const delAdulto = autorizado && campo === 'email' && estado === 'distinto';
            const actual = estado === 'completa' ? 'pendiente' : mostrar(campo, ficha[campo] ?? '');
            return (
              <Fila
                key={campo}
                etiqueta={ETIQUETA[campo]}
                cambio={`${actual} → ${mostrar(campo, envio[campo] ?? '')}`}
              >
                {delAdulto && (
                  <span className="text-sm text-text-muted">Se cambia: es el del adulto</span>
                )}
                {estado === 'distinto' && !delAdulto && (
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
            <Fila key={permiso.etiqueta} etiqueta={permiso.etiqueta} cambio={permiso.cambio} />
          ))}
          {pierdeCorreo && <Fila etiqueta="Avisos por correo" cambio="sí → no" />}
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
