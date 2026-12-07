'use client';

import {
  esquemaImportacionRealizada,
  esquemaVistaPreviaImportacion,
  formatearFecha,
  formatearRut,
  tienePermiso,
  type FechaISO,
  type FilaRevisada,
  type ImportacionRealizada,
  type VistaPreviaImportacion,
} from '@corexa/shared';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode, type SubmitEvent } from 'react';
import { Boton, clasesBoton } from '@/components/ui/boton';
import { Entrada } from '@/components/ui/campo';
import { AlertaFormulario, EstadoVacio } from '@/components/ui/estados';
import { EncabezadoPagina, Tarjeta } from '@/components/ui/tarjeta';
import { descargar, ErrorApi, pedir, resultadoIncierto } from '@/lib/api';
import { erroresDeApi } from '@/lib/formularios';
import { useSesion } from '@/lib/sesion';

/** Filas válidas que se muestran: con 2.000 filas la lista completa traba el celular. */
const MAX_VALIDAS_VISIBLES = 100;

const ENLACE_PRIMARIO = clasesBoton('primario');

type DatosFila = NonNullable<FilaRevisada['datos']>;

const cantidad = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

function textoBotonImportar({ validas, errores }: VistaPreviaImportacion['resumen']): string {
  const accion = `Importar ${cantidad(validas, 'socio', 'socios')}`;
  if (errores === 0) return accion;
  const resto = cantidad(
    errores,
    'fila con error no se importará',
    'filas con error no se importarán',
  );
  return `${accion} (${resto})`;
}

function textoResumen({ resumen, errorArchivo }: VistaPreviaImportacion): string {
  if (errorArchivo !== null) return 'El archivo no se puede importar.';
  return `Archivo revisado: ${resumen.validas} se importarán, ${resumen.errores} con errores y ${resumen.existentes} ya existen.`;
}

/** Cuántos quedarán activos e inactivos, y con qué datos pendientes, antes de confirmar. */
function notaDeValidas(validas: FilaRevisada[]): string {
  const inactivos = validas.filter((f) => f.datos?.activo === false).length;
  const notas = [`${validas.length - inactivos} activos y ${inactivos} inactivos.`];
  const quedaran = (falta: (datos: DatosFila) => boolean, como: string) => {
    const total = validas.filter((f) => f.datos !== null && falta(f.datos)).length;
    if (total > 0) notas.push(`${cantidad(total, 'quedará', 'quedarán')} ${como}.`);
  };
  quedaran((datos) => datos.rut === null, 'con RUT pendiente');
  quedaran((datos) => datos.planId === null, 'sin plan');
  quedaran((datos) => datos.telefono === null, 'sin teléfono');
  quedaran((datos) => datos.apellido === '', 'sin apellido');
  if (validas.length > MAX_VALIDAS_VISIBLES) {
    notas.push(`Mostrando las primeras ${MAX_VALIDAS_VISIBLES} de ${validas.length}.`);
  }
  return notas.join(' ');
}

function datosDeFila({ datos }: FilaRevisada): string {
  if (datos === null) return '';
  const rut = datos.rut === null ? 'RUT pendiente' : formatearRut(datos.rut);
  const nombre = [datos.nombre, datos.apellido].filter(Boolean).join(' ');
  return `${nombre} · ${rut}`;
}

function Grupo({
  titulo,
  total,
  nota,
  children,
}: Readonly<{ titulo: string; total: number; nota?: string; children: ReactNode }>) {
  if (total === 0) return null;
  return (
    <Tarjeta>
      <h2 className="font-bold">
        {titulo} ({total})
      </h2>
      {nota !== undefined && <p className="mt-1 text-sm text-text-muted">{nota}</p>}
      <ul className="mt-3 flex flex-col divide-y divide-borde text-sm">{children}</ul>
    </Tarjeta>
  );
}

function Grupos({ filas }: Readonly<{ filas: FilaRevisada[] }>) {
  const validas = filas.filter((f) => f.estado === 'valida');
  const conError = filas.filter((f) => f.estado === 'error');
  const existentes = filas.filter((f) => f.estado === 'existente');
  return (
    <>
      <Grupo
        titulo="Con errores"
        total={conError.length}
        nota="No se importan. Corrígelas en el Excel y vuelve a cargarlo."
      >
        {conError.map((fila) => (
          <li key={fila.fila} className="py-2">
            <p className="font-semibold text-text-titulo">Fila {fila.fila}</p>
            <ul>
              {fila.errores.map((error) => (
                <li key={`${error.columna}-${error.mensaje}`} className="break-words">
                  <span className="font-medium">{error.columna}:</span> {error.mensaje}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </Grupo>
      <Grupo titulo="Se importarán" total={validas.length} nota={notaDeValidas(validas)}>
        {validas.slice(0, MAX_VALIDAS_VISIBLES).map((fila) => (
          <li key={fila.fila} className="py-2">
            <p className="cifras break-words font-medium text-text-titulo">
              Fila {fila.fila} · {datosDeFila(fila)}
            </p>
            {fila.datos !== null && (
              <p className="cifras text-text-muted">
                {fila.datos.plan === null || fila.datos.vencimiento === null
                  ? 'Sin plan'
                  : `${fila.datos.plan} · vence ${formatearFecha(fila.datos.vencimiento as FechaISO)}`}
                {!fila.datos.activo && ' · Inactivo'}
              </p>
            )}
          </li>
        ))}
      </Grupo>
      <Grupo
        titulo="Ya existen, se omiten"
        total={existentes.length}
        nota="Sus datos no se modifican. Para corregirlos, edita la ficha."
      >
        {existentes.map((fila) => (
          <li key={fila.fila} className="cifras break-words py-2">
            Fila {fila.fila}
            {fila.datos !== null && ` · ${datosDeFila(fila)}`}
          </li>
        ))}
      </Grupo>
    </>
  );
}

function Resultado({
  resultado,
  alReiniciar,
}: Readonly<{ resultado: ImportacionRealizada; alReiniciar: () => void }>) {
  const titulo = useRef<HTMLHeadingElement>(null);
  // El botón de importar desaparece: el foco pasa al resultado.
  useEffect(() => {
    titulo.current?.focus();
  }, []);
  return (
    <Tarjeta className="flex flex-col items-start gap-3">
      <h2 ref={titulo} tabIndex={-1} className="text-lg font-bold">
        {resultado.importados === 1
          ? 'Se importó 1 socio'
          : `Se importaron ${resultado.importados} socios`}
      </h2>
      <ul className="text-text-strong">
        <li>Filas con error, no importadas: {resultado.conError}</li>
        <li>Socios que ya existían, omitidos: {resultado.omitidos}</li>
      </ul>
      <div className="flex flex-wrap gap-2">
        <Link href="/socios" className={ENLACE_PRIMARIO}>
          Ver socios
        </Link>
        <Boton variante="secundario" onClick={alReiniciar}>
          Importar otro archivo
        </Boton>
      </div>
    </Tarjeta>
  );
}

type Envio = 'revisar' | 'importar';

function ImportarSocios() {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [vista, setVista] = useState<VistaPreviaImportacion | null>(null);
  const [resultado, setResultado] = useState<ImportacionRealizada | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [incierto, setIncierto] = useState(false);
  const [enviando, setEnviando] = useState<Envio | null>(null);
  const [descargando, setDescargando] = useState(false);
  const [errorPlantilla, setErrorPlantilla] = useState<string | null>(null);
  // Importar no es idempotente a la vista del usuario: nunca dos envíos a la vez.
  const enCurso = useRef(false);

  function elegir(nuevo: File | null) {
    // Otro archivo: la vista previa anterior ya no vale.
    setArchivo(nuevo);
    setVista(null);
    setResultado(null);
    setError(null);
    setIncierto(false);
  }

  async function descargarPlantilla() {
    setErrorPlantilla(null);
    setDescargando(true);
    try {
      const url = URL.createObjectURL(await descargar('/v1/importaciones/plantilla'));
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = 'plantilla-socios.xlsx';
      enlace.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1000);
    } catch (error_) {
      setErrorPlantilla(
        error_ instanceof ErrorApi ? error_.message : 'No se pudo descargar la plantilla.',
      );
    } finally {
      setDescargando(false);
    }
  }

  function mostrarFalloDeEnvio(tipo: Envio, error_: unknown) {
    if (tipo === 'importar' && resultadoIncierto(error_)) {
      setIncierto(true);
      setError(
        'No pudimos confirmar si los socios quedaron importados. Revisa el listado de socios antes de reintentar.',
      );
    } else if (error_ instanceof ErrorApi && error_.estado === 0) {
      // El navegador tampoco envía un archivo que cambió en el disco después de elegirlo.
      setError(`${error_.message} Si modificaste el archivo, vuelve a elegirlo.`);
    } else {
      setError(erroresDeApi(error_).general);
    }
    // Con 429 no pasó nada; en el resto la vista previa puede haber quedado atrasada.
    if (!(error_ instanceof ErrorApi && error_.estado === 429)) setVista(null);
  }

  /**
   * Envía el archivo elegido. Al confirmar, la API lo vuelve a leer y validar, y no guarda
   * nada si el resultado ya no coincide con los conteos de la vista previa.
   */
  async function enviar(tipo: Envio) {
    if (enCurso.current || archivo === null) return;
    // Solo se confirma lo que se está mostrando.
    const mostrado = tipo === 'importar' ? vista?.resumen : undefined;
    if (tipo === 'importar' && mostrado === undefined) return;
    enCurso.current = true;
    setEnviando(tipo);
    setError(null);
    setIncierto(false);
    const cuerpo = new FormData();
    cuerpo.append('archivo', archivo);
    try {
      if (mostrado === undefined) {
        setVista(null);
        setVista(
          await pedir('/v1/importaciones/vista-previa', {
            metodo: 'POST',
            cuerpo,
            esquema: esquemaVistaPreviaImportacion,
          }),
        );
      } else {
        const conteos = new URLSearchParams({
          validas: String(mostrado.validas),
          errores: String(mostrado.errores),
          existentes: String(mostrado.existentes),
        });
        setResultado(
          await pedir(`/v1/importaciones?${conteos.toString()}`, {
            metodo: 'POST',
            cuerpo,
            esquema: esquemaImportacionRealizada,
          }),
        );
        setVista(null);
      }
    } catch (error_) {
      mostrarFalloDeEnvio(tipo, error_);
    } finally {
      enCurso.current = false;
      setEnviando(null);
    }
  }

  function revisar(evento: SubmitEvent<HTMLFormElement>) {
    evento.preventDefault();
    void enviar('revisar');
  }

  let anuncio = '';
  if (enviando === 'revisar') anuncio = 'Revisando el archivo…';
  else if (enviando === 'importar') anuncio = 'Importando socios…';
  else if (vista !== null) anuncio = textoResumen(vista);

  return (
    <div className="flex flex-col gap-4">
      {resultado === null && (
        <>
          <Tarjeta className="flex flex-col items-start gap-3">
            <h2 className="font-bold">1. Completa la plantilla</h2>
            <p className="text-sm text-text-strong">
              Usa las columnas de la plantilla, sin cambiarlas. Solo el nombre es obligatorio; si
              pones el plan, pon también su fecha de vencimiento. El RUT es opcional: los socios sin
              RUT quedan con “RUT pendiente” y lo completas después en Socios. Si dejas vacío
              “Acepta WhatsApp” o “Acepta correo”, cuenta como “No”. No se registran pagos.
            </p>
            <Boton
              variante="secundario"
              cargando={descargando}
              onClick={() => {
                void descargarPlantilla();
              }}
            >
              Descargar plantilla
            </Boton>
            <AlertaFormulario mensaje={errorPlantilla} />
          </Tarjeta>
          <Tarjeta>
            <h2 className="mb-3 font-bold">2. Revisa tu archivo</h2>
            <form onSubmit={revisar} className="flex flex-col items-start gap-3">
              <div className="w-full">
                <Entrada
                  etiqueta="Archivo Excel"
                  type="file"
                  accept=".xlsx"
                  ayuda="Solo .xlsx, de hasta 2 MB y 2.000 filas. Revisar no guarda nada."
                  disabled={enviando !== null}
                  className="py-2 text-sm"
                  onClick={(e) => {
                    // Permite volver a elegir el mismo archivo después de corregirlo.
                    e.currentTarget.value = '';
                    elegir(null);
                  }}
                  onChange={(e) => {
                    elegir(e.target.files?.[0] ?? null);
                  }}
                />
              </div>
              <Boton
                type="submit"
                variante={vista === null ? 'primario' : 'secundario'}
                cargando={enviando === 'revisar'}
                disabled={archivo === null || enviando !== null}
              >
                Revisar archivo
              </Boton>
            </form>
          </Tarjeta>
        </>
      )}

      <output className="block text-sm font-semibold text-text-titulo empty:sr-only">
        {anuncio}
      </output>
      <AlertaFormulario mensaje={error} />
      {incierto && (
        <Link href="/socios" className="self-start font-medium text-brand-primary underline">
          Ver el listado de socios
        </Link>
      )}

      {vista !== null && (
        <>
          <AlertaFormulario mensaje={vista.errorArchivo} />
          {vista.errorArchivo === null && (
            <Tarjeta className="flex flex-col items-start gap-3">
              <h2 className="font-bold">3. Confirma la importación</h2>
              <p className="break-all text-sm text-text-muted">{vista.archivo}</p>
              {vista.resumen.validas === 0 ? (
                <p className="text-text-strong">
                  No hay socios para importar: todas las filas tienen errores o ya existen.
                </p>
              ) : (
                <Boton
                  className="py-2 text-center"
                  cargando={enviando === 'importar'}
                  disabled={enviando !== null}
                  onClick={() => {
                    void enviar('importar');
                  }}
                >
                  {textoBotonImportar(vista.resumen)}
                </Boton>
              )}
            </Tarjeta>
          )}
          <Grupos filas={vista.filas} />
        </>
      )}

      {resultado !== null && (
        <Resultado
          resultado={resultado}
          alReiniciar={() => {
            elegir(null);
          }}
        />
      )}
    </div>
  );
}

export default function PaginaImportarSocios() {
  const { usuario } = useSesion();
  useEffect(() => {
    document.title = 'Importar socios · Corexa Gym';
  }, []);

  return (
    <>
      <EncabezadoPagina
        titulo="Importar socios"
        descripcion="Carga tus socios desde Excel. Los que ya existen se omiten, no se modifican."
      />
      {usuario !== null && tienePermiso(usuario.rol, 'importaciones.ejecutar') ? (
        <ImportarSocios />
      ) : (
        <EstadoVacio titulo="Solo el administrador puede importar socios." />
      )}
    </>
  );
}
