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
import { dibujarIcono, dibujarIconoAndroid, leerImagen, TAMANO_INICIAL } from '@/lib/icono-logo';
import { useConsulta } from '@/lib/usar-consulta';

const RUTA = '/v1/configuracion/logo';
const ICONO_COREXA = '/brand/icono-192.png';
const PREFIJO_PNG = 'data:image/png;base64,';
const MAXIMO_ARCHIVO = 10 * 1024 * 1024;
const FONDO_INICIAL = '#ffffff';

/** Los dos íconos, dibujados desde la imagen original. */
async function dibujarIconos(imagen: ImageBitmap, fondo: string, tamano: number) {
  const opciones = { fondo, tamano };
  const [icono192, icono512] = await Promise.all([
    dibujarIcono(imagen, opciones),
    dibujarIconoAndroid(imagen, opciones),
  ]);
  return { icono192, icono512 };
}

/** La imagen elegida, con sus ajustes y los íconos que salen de ellos. */
function useImagenElegida() {
  const [imagen, setImagen] = useState<ImageBitmap | null>(null);
  const [fondo, setFondo] = useState(FONDO_INICIAL);
  const [tamano, setTamano] = useState(TAMANO_INICIAL);
  // Juntos, para que nunca se vea uno nuevo al lado de uno viejo.
  const [iconos, setIconos] = useState<Awaited<ReturnType<typeof dibujarIconos>> | null>(null);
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
    void dibujarIconos(imagen, fondo, tamano).then((dibujados) => {
      if (vigente) setIconos(dibujados);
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
    setIconos(null);
    setFondo(FONDO_INICIAL);
    setTamano(TAMANO_INICIAL);
  }

  return {
    imagen,
    fondo,
    setFondo,
    tamano,
    setTamano,
    /** Los PNG que se van a enviar, como direcciones para mostrarlos. */
    vistas:
      imagen === null || iconos === null
        ? null
        : {
            iphone: `${PREFIJO_PNG}${iconos.icono192}`,
            android: `${PREFIJO_PNG}${iconos.icono512}`,
          },
    elegir,
    descartar,
  };
}

type Eleccion = ReturnType<typeof useImagenElegida>;

/** Se dibujan de nuevo con los últimos ajustes: salen iguales a las vistas previas. */
async function enviarLogo(imagen: ImageBitmap, fondo: string, tamano: number): Promise<Logo> {
  const cuerpo = await dibujarIconos(imagen, fondo, tamano);
  return pedir(RUTA, { metodo: 'PUT', cuerpo, esquema: esquemaLogo });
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

function VistaPrevia({ src, texto }: Readonly<{ src: string; texto: string }>) {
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
      <span className="text-xs text-text-muted">{texto}</span>
    </div>
  );
}

/** Android recorta en círculo y muestra los 72/108 del centro: la imagen va al 150 %. */
function VistaAndroid({ src }: Readonly<{ src: string }>) {
  return (
    <div className="flex shrink-0 flex-col items-center gap-1.5">
      <div className="flex size-24 items-center justify-center overflow-hidden rounded-full ring-1 ring-borde">
        {/* eslint-disable-next-line @next/next/no-img-element -- PNG en la página: no hay nada que optimizar */}
        <img
          src={src}
          alt="Vista previa en Android"
          width={144}
          height={144}
          className="size-36 max-w-none shrink-0"
        />
      </div>
      <span className="text-xs text-text-muted">Android</span>
    </div>
  );
}

/** Con una imagen elegida, cómo queda en cada celular; sin ella, el ícono actual. */
function VistasPrevias({
  vistas,
  actual,
}: Readonly<{ vistas: Eleccion['vistas']; actual: string }>) {
  if (vistas === null) return <VistaPrevia src={actual} texto="Mi carnet" />;
  return (
    <div className="flex shrink-0 gap-4">
      <VistaPrevia src={vistas.iphone} texto="iPhone" />
      <VistaAndroid src={vistas.android} />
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
      <div ref={eleccionDeImagen} className="flex flex-col items-start gap-4 sm:flex-row sm:gap-6">
        <VistasPrevias vistas={eleccion.vistas} actual={logo ?? ICONO_COREXA} />
        {/* En celular va abajo y a todo el ancho; desde `sm`, al lado. */}
        <div className="flex w-full min-w-0 flex-col gap-3 sm:flex-1">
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
