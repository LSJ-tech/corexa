'use client';

import { esquemaLogo, MENSAJE_IMAGEN_NO_USABLE, type Logo } from '@corexa/shared';
import { useEffect, useRef, useState } from 'react';
import { useAvisos } from '@/components/ui/avisos';
import { Boton } from '@/components/ui/boton';
import { Campo } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { AlertaFormulario, ErrorCarga, Esqueleto } from '@/components/ui/estados';
import { Tarjeta } from '@/components/ui/tarjeta';
import { ErrorApi, pedir } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { dibujarIcono, leerImagen } from '@/lib/icono-logo';
import { useConsulta } from '@/lib/usar-consulta';

const RUTA = '/v1/configuracion/logo';
const ICONO_COREXA = '/brand/icono-192.png';
const PREFIJO_PNG = 'data:image/png;base64,';
const MAXIMO_ARCHIVO = 10 * 1024 * 1024;
const FONDO_INICIAL = '#ffffff';
const TAMANO_INICIAL = 86;

/** La imagen elegida, con sus ajustes y el ícono de 192 que sale de ellos. */
function useImagenElegida() {
  const [imagen, setImagen] = useState<ImageBitmap | null>(null);
  const [fondo, setFondo] = useState(FONDO_INICIAL);
  const [tamano, setTamano] = useState(TAMANO_INICIAL);
  const [icono, setIcono] = useState<string | null>(null);
  /** Cambia con cada elección: una lectura lenta no puede pisar a una más nueva. */
  const turno = useRef(0);

  // Al salir de la pantalla, lo que se esté leyendo ya no sirve.
  useEffect(() => {
    const turnos = turno;
    return () => {
      turnos.current += 1;
    };
  }, []);

  // Libera la imagen anterior al elegir otra y al salir.
  useEffect(() => () => imagen?.close(), [imagen]);

  useEffect(() => {
    if (imagen === null) return;
    let vigente = true;
    void dibujarIcono(imagen, 192, { fondo, tamano }).then((png) => {
      if (vigente) setIcono(png);
    });
    return () => {
      vigente = false;
    };
  }, [imagen, fondo, tamano]);

  /** Devuelve por qué no se pudo usar el archivo, o `null`. */
  async function elegir(archivo: File): Promise<string | null> {
    turno.current += 1;
    const propio = turno.current;
    if (archivo.size > MAXIMO_ARCHIVO) return 'Esa imagen pesa más de 10 MB.';
    const leida = await leerImagen(archivo);
    if (propio !== turno.current) {
      leida?.close();
      return null;
    }
    if (leida === null) return 'No pudimos leer esa imagen. Usa un PNG o JPG.';
    setImagen(leida);
    return null;
  }

  function descartar() {
    turno.current += 1;
    setImagen(null);
    setIcono(null);
    setFondo(FONDO_INICIAL);
    setTamano(TAMANO_INICIAL);
  }

  return {
    imagen,
    fondo,
    setFondo,
    tamano,
    setTamano,
    /** El PNG de 192 que se va a enviar, como dirección para mostrarlo. */
    vista: imagen === null || icono === null ? null : `${PREFIJO_PNG}${icono}`,
    elegir,
    descartar,
  };
}

type Eleccion = ReturnType<typeof useImagenElegida>;

/** Los dos tamaños se dibujan desde la imagen original. */
async function enviarLogo(imagen: ImageBitmap, fondo: string, tamano: number): Promise<Logo> {
  const opciones = { fondo, tamano };
  const [icono192, icono512] = await Promise.all([
    dibujarIcono(imagen, 192, opciones),
    dibujarIcono(imagen, 512, opciones),
  ]);
  return pedir(RUTA, { metodo: 'PUT', cuerpo: { icono192, icono512 }, esquema: esquemaLogo });
}

/** Una imagen que no pasa la revisión (400) o no cabe (413) se explica siempre igual. */
function mensajeDe(causa: unknown): string | null {
  if (causa instanceof ErrorApi && (causa.estado === 400 || causa.estado === 413)) {
    return MENSAJE_IMAGEN_NO_USABLE;
  }
  return erroresDeApi(causa).general;
}

/** El logo guardado y lo que se puede hacer con él, con un envío a la vez. */
function useLogo(inicial: string | null) {
  const { avisar } = useAvisos();
  const eleccion = useImagenElegida();
  const [logo, setLogo] = useState(inicial);
  const [ocupado, setOcupado] = useState<'guardar' | 'quitar' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function enviar(
    accion: 'guardar' | 'quitar',
    pedido: () => Promise<Logo>,
    exito: string,
  ): Promise<void> {
    if (ocupado !== null) return;
    setOcupado(accion);
    setError(null);
    try {
      const respuesta = await pedido();
      setLogo(respuesta.logo);
      eleccion.descartar();
      avisar(exito);
    } catch (error_) {
      setError(mensajeDe(error_));
    }
    setOcupado(null);
  }

  return {
    eleccion,
    logo,
    ocupado,
    error,
    elegir: async (archivo: File) => {
      setError(null);
      setError(await eleccion.elegir(archivo));
    },
    guardar: async () => {
      const { imagen, fondo, tamano } = eleccion;
      if (imagen === null) return;
      await enviar('guardar', () => enviarLogo(imagen, fondo, tamano), 'Logo guardado.');
    },
    quitar: () =>
      enviar(
        'quitar',
        () => pedir(RUTA, { metodo: 'DELETE', esquema: esquemaLogo }),
        'Logo quitado.',
      ),
  };
}

function VistaPrevia({ src }: Readonly<{ src: string }>) {
  return (
    <div className="flex shrink-0 flex-col items-center gap-1.5">
      {/* eslint-disable-next-line @next/next/no-img-element -- PNG en la página: no hay nada que optimizar */}
      <img
        src={src}
        alt="Vista previa del ícono"
        width={96}
        height={96}
        // Redondeada como el ícono del iPhone; el borde va por fuera para no achicarla.
        className="size-24 rounded-[22%] ring-1 ring-borde"
      />
      <span className="text-xs text-text-muted">Mi carnet</span>
    </div>
  );
}

function SelectorImagen({
  ocupado,
  alElegir,
}: Readonly<{ ocupado: boolean; alElegir: (archivo: File) => void }>) {
  const entrada = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Boton
        variante="secundario"
        disabled={ocupado}
        onClick={() => {
          entrada.current?.click();
        }}
      >
        Elegir imagen
      </Boton>
      {/* Oculto: el botón lo abre y es el que se usa con teclado y lector de pantalla. */}
      <input
        ref={entrada}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const archivo = e.target.files?.[0];
          // Vacío, se puede volver a elegir el mismo archivo.
          e.target.value = '';
          if (archivo !== undefined) alElegir(archivo);
        }}
      />
      <span className="text-sm text-text-muted">PNG o JPG, de hasta 10 MB</span>
    </div>
  );
}

function Ajustes({ eleccion, ocupado }: Readonly<{ eleccion: Eleccion; ocupado: boolean }>) {
  return (
    <>
      <Campo etiqueta="Color de fondo">
        {(props) => (
          <input
            {...props}
            type="color"
            disabled={ocupado}
            value={eleccion.fondo}
            onChange={(e) => {
              eleccion.setFondo(e.target.value);
            }}
            className="h-11 w-20 cursor-pointer rounded-control border border-borde bg-white p-1"
          />
        )}
      </Campo>
      <Campo etiqueta="Tamaño">
        {(props) => (
          <input
            {...props}
            type="range"
            min={60}
            max={140}
            disabled={ocupado}
            value={eleccion.tamano}
            onChange={(e) => {
              eleccion.setTamano(Number(e.target.value));
            }}
            className="min-h-11 w-full accent-brand-primary"
          />
        )}
      </Campo>
    </>
  );
}

function DialogoQuitar({
  abierto,
  ocupado,
  alCerrar,
  alQuitar,
}: Readonly<{ abierto: boolean; ocupado: boolean; alCerrar: () => void; alQuitar: () => void }>) {
  return (
    <Dialogo abierto={abierto} titulo="¿Quitar el logo?" bloqueado={ocupado} alCerrar={alCerrar}>
      <p className="mb-6 text-text-strong">Mi carnet vuelve al ícono de COREXA.</p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Boton variante="secundario" disabled={ocupado} onClick={alCerrar}>
          Cancelar
        </Boton>
        <Boton variante="peligro" cargando={ocupado} onClick={alQuitar}>
          Sí, quitar
        </Boton>
      </div>
    </Dialogo>
  );
}

function Contenido({ inicial }: Readonly<{ inicial: string | null }>) {
  const { eleccion, logo, ocupado, error, elegir, guardar, quitar } = useLogo(inicial);
  const [confirmando, setConfirmando] = useState(false);
  const cerrar = () => {
    setConfirmando(false);
  };
  const eleccionDeImagen = useRef<HTMLDivElement>(null);
  const habiaLogo = useRef(logo !== null);

  // Al quitarlo desaparece el botón que abrió la pregunta: el foco pasa a "Elegir imagen".
  useEffect(() => {
    if (confirmando) return;
    if (habiaLogo.current && logo === null) {
      eleccionDeImagen.current?.querySelector('button')?.focus();
    }
    habiaLogo.current = logo !== null;
  }, [confirmando, logo]);

  return (
    <div className="flex flex-col gap-4">
      <div ref={eleccionDeImagen} className="flex items-start gap-4 sm:gap-6">
        <VistaPrevia src={eleccion.vista ?? logo ?? ICONO_COREXA} />
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <SelectorImagen ocupado={ocupado !== null} alElegir={(a) => void elegir(a)} />
          {eleccion.imagen !== null && <Ajustes eleccion={eleccion} ocupado={ocupado !== null} />}
        </div>
      </div>
      <p className="text-sm text-text-muted">
        Quien ya agregó el ícono a su celular tiene que agregarlo de nuevo para ver el cambio.
      </p>
      <AlertaFormulario mensaje={error} />
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-between">
        <Boton
          cargando={ocupado === 'guardar'}
          disabled={eleccion.imagen === null || ocupado !== null}
          onClick={() => void guardar()}
        >
          Guardar logo
        </Boton>
        {logo !== null && (
          <Boton
            variante="secundario"
            disabled={ocupado !== null}
            onClick={() => {
              setConfirmando(true);
            }}
          >
            Quitar logo
          </Boton>
        )}
      </div>
      <DialogoQuitar
        abierto={confirmando}
        ocupado={ocupado === 'quitar'}
        alCerrar={cerrar}
        alQuitar={() => void quitar().then(cerrar)}
      />
    </div>
  );
}

function Consulta() {
  const { datos, error, cargando, recargar } = useConsulta(
    () => pedir(RUTA, { esquema: esquemaLogo }),
    'logo',
  );
  return (
    <>
      {cargando && <Esqueleto filas={2} />}
      {error !== null && <ErrorCarga mensaje={error.message} reintentar={recargar} />}
      {datos !== null && !cargando && <Contenido inicial={datos.logo} />}
    </>
  );
}

/** "Logo del gimnasio" en Configuración: el ícono de Mi carnet y su encabezado. */
export function TarjetaLogo() {
  return (
    <Tarjeta className="mt-5 max-w-xl">
      <h2 className="text-base font-bold">Logo del gimnasio</h2>
      <p className="mt-1 mb-4 text-sm text-text-muted">
        Es el ícono de Mi carnet en el celular del socio y aparece arriba en su carnet.
      </p>
      <Consulta />
    </Tarjeta>
  );
}
