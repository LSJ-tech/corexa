import {
  esCelular,
  esquemaEmail,
  esquemaRut,
  esquemaTelefono,
  parsearFechaChilena,
  type FechaISO,
  type FilaRevisada,
  sexoDeTexto,
  type Sexo,
  hoyEnChile,
  normalizarNombre,
  tituloDePersona,
} from '@corexa/shared';

/**
 * Validación de la importación de socios, sin base de datos ni archivos: recibe las
 * celdas ya leídas y aplica la política aprobada
 * (docs/superpowers/specs/2026-11-27-sprint-2-politicas.md, sección 2).
 */

/** Encabezados de la plantilla: quién es, contacto, plan y lo que autoriza. */
export const COLUMNAS_IMPORTACION = [
  'RUT',
  'Nombre',
  'Apellido',
  'Sexo',
  'Teléfono',
  'Correo',
  'Fecha de ingreso',
  'Plan',
  'Fecha de vencimiento',
  'Activo',
  'Acepta WhatsApp',
  'Acepta correo',
] as const;

/** Columnas que una planilla puede no traer. */
const OPCIONALES: ReadonlySet<string> = new Set(['Activo', 'Sexo', 'Fecha de ingreso']);

export const MAX_BYTES_IMPORTACION = 2 * 1024 * 1024;
export const MAX_FILAS_IMPORTACION = 2000;
/** Filas que se nombran en el aviso de repetidos antes de resumir el resto. */
const MAX_FILAS_NOMBRADAS = 5;
const MENSAJE_YA_PENDIENTE =
  'Ya existe este socio con RUT pendiente. Completa su RUT en el panel (Socios, Sin RUT).';

type Columna = (typeof COLUMNAS_IMPORTACION)[number];

/** Con qué se reconoce a una persona sin RUT. El teléfono va en formato E.164. */
export interface Persona {
  nombre: string;
  /** Vacío si no lo tiene. */
  apellido: string;
  telefono: string | null;
}

/**
 * Mismo nombre y, según lo que se sepa de cada uno: el mismo teléfono (y el mismo apellido,
 * salvo que a uno le falte) o, si a alguno le falta el teléfono, exactamente el mismo apellido.
 */
export function esLaMismaPersona(a: Persona, b: Persona): boolean {
  if (normalizarNombre(a.nombre) !== normalizarNombre(b.nombre)) return false;
  const apellidoA = normalizarNombre(a.apellido);
  const apellidoB = normalizarNombre(b.apellido);
  if (a.telefono === null || b.telefono === null) return apellidoA === apellidoB;
  return (
    a.telefono === b.telefono && (apellidoA === apellidoB || apellidoA === '' || apellidoB === '')
  );
}

/**
 * Busca entre `elementos` los que son la misma persona. No sirve una clave única porque la
 * comparación no es transitiva: se agrupa por nombre y se compara dentro del grupo.
 */
export function buscadorDePersonas<T>(
  elementos: T[],
  personaDe: (elemento: T) => Persona | null,
): (persona: Persona | null) => T[] {
  const porNombre = new Map<string, { persona: Persona; elemento: T }[]>();
  for (const elemento of elementos) {
    const persona = personaDe(elemento);
    if (persona === null) continue;
    const nombre = normalizarNombre(persona.nombre);
    const grupo = porNombre.get(nombre);
    if (grupo === undefined) porNombre.set(nombre, [{ persona, elemento }]);
    else grupo.push({ persona, elemento });
  }
  return (persona) => {
    if (persona === null) return [];
    const grupo = porNombre.get(normalizarNombre(persona.nombre)) ?? [];
    return grupo
      .filter((otro) => esLaMismaPersona(persona, otro.persona))
      .map((otro) => otro.elemento);
  };
}

export interface ContextoImportacion {
  planesActivos: {
    id: string;
    nombre: string;
    duracionDias: number;
    duracionMeses?: number | null;
  }[];
  /** RUT normalizados de los socios que ya existen en el gimnasio (activos o no). */
  rutsExistentes: Set<string>;
  /** Los mismos socios como personas (ver `esLaMismaPersona`). */
  sociosExistentes: (Persona & { rutPendiente: boolean })[];
}

export interface ResultadoImportacion {
  errorArchivo: string | null;
  filas: FilaRevisada[];
}

interface FilaConNumero {
  numero: number;
  celdas: unknown[];
}

type Leido<T> = { ok: true; valor: T } | { ok: false; mensaje: string };

const bien = <T>(valor: T): Leido<T> => ({ ok: true, valor });
const mal = (mensaje: string): Leido<never> => ({ ok: false, mensaje });

const estaVacia = (celda: unknown): boolean =>
  celda === null || celda === undefined || (typeof celda === 'string' && celda.trim() === '');

/** Para comparar encabezados y respuestas: sin mayúsculas, tildes ni espacios extra. */
const simplificar = (texto: string): string =>
  texto
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const nombreDePlan = (texto: string): string =>
  texto.normalize('NFC').replaceAll(/\s+/g, ' ').trim().toLowerCase();

/** Contenido de una celda como texto; null si es de un tipo que no sirve (fecha, sí/no). */
function comoTexto(celda: unknown): string | null {
  if (celda === null || celda === undefined) return '';
  if (typeof celda === 'string') return celda.trim();
  return typeof celda === 'number' ? String(celda) : null;
}

function filasConDatos(filas: unknown[][]): FilaConNumero[] {
  return filas
    .slice(1)
    .map((celdas, indice) => ({ numero: indice + 2, celdas }))
    .filter(({ celdas }) => !celdas.every(estaVacia));
}

/** Archivo sin socios o con demasiados: no se revisa. */
export function problemaDeTamano(filas: unknown[][]): string | null {
  const cantidad = filasConDatos(filas).length;
  if (cantidad === 0) {
    return 'El archivo está vacío: agrega tus socios debajo de los encabezados de la plantilla.';
  }
  if (cantidad > MAX_FILAS_IMPORTACION) {
    return 'El archivo tiene más de 2.000 filas. Divídelo en archivos más pequeños.';
  }
  return null;
}

/** Posición de cada columna según los encabezados, o el problema de estructura. */
function ubicarColumnas(
  encabezados: unknown[],
  datos: FilaConNumero[],
): Leido<Map<Columna, number>> {
  const conocidas = new Map<string, Columna>(
    COLUMNAS_IMPORTACION.map((columna) => [simplificar(columna), columna]),
  );
  const posiciones = new Map<Columna, number>();
  for (const [indice, celda] of encabezados.entries()) {
    if (estaVacia(celda)) {
      if (datos.some(({ celdas }) => !estaVacia(celdas[indice]))) {
        return mal(
          'Hay datos en una columna sin encabezado. Usa solo las columnas de la plantilla.',
        );
      }
      continue;
    }
    const titulo = String(celda).trim().slice(0, 60);
    const columna = conocidas.get(simplificar(titulo));
    if (columna === undefined) {
      return mal(`La columna "${titulo}" no es parte de la plantilla.`);
    }
    if (posiciones.has(columna)) return mal(`La columna "${titulo}" está repetida.`);
    posiciones.set(columna, indice);
  }
  const falta = COLUMNAS_IMPORTACION.find(
    (columna) => !posiciones.has(columna) && !OPCIONALES.has(columna),
  );
  return falta === undefined ? bien(posiciones) : mal(`Falta la columna "${falta}".`);
}

function leerConEsquema(
  celda: unknown,
  esquema: typeof esquemaRut | typeof esquemaTelefono | typeof esquemaEmail,
  obligatorio: string,
): Leido<string> {
  const texto = comoTexto(celda);
  if (texto === '') return mal(obligatorio);
  const resultado = esquema.safeParse(texto ?? '-');
  return resultado.success
    ? bien(resultado.data)
    : mal(resultado.error.issues[0]?.message ?? obligatorio);
}

function leerNombre(celda: unknown, campo: 'El nombre' | 'El apellido'): Leido<string> {
  const texto = comoTexto(celda);
  if (texto === '') return mal(`${campo} es obligatorio.`);
  // Los caracteres de control (saltos de línea, nulos) no son parte de un nombre.
  if (texto === null || /\p{Cc}/u.test(texto)) return mal(`${campo} tiene caracteres no válidos.`);
  if (texto.length < 2 || texto.length > 80) {
    return mal(`${campo} debe tener entre 2 y 80 caracteres.`);
  }
  return bien(tituloDePersona(texto));
}

function leerPlan(
  celda: unknown,
  planes: ContextoImportacion['planesActivos'],
): Leido<{ id: string; nombre: string }> {
  const texto = comoTexto(celda);
  if (texto === '') return mal('El plan es obligatorio.');
  const coincidencias =
    texto === null
      ? []
      : planes.filter((plan) => nombreDePlan(plan.nombre) === nombreDePlan(texto));
  const [plan, otro] = coincidencias;
  if (plan === undefined) return mal('No hay un plan activo con ese nombre.');
  if (otro !== undefined) {
    return mal('Hay más de un plan activo con ese nombre. Cambia el nombre de uno de ellos.');
  }
  return bien(plan);
}

/** Una fecha escrita como texto o como celda de fecha; null si no se entiende. */
function leerFecha(celda: unknown): FechaISO | null {
  let texto = typeof celda === 'string' ? celda : '';
  // Una celda de fecha llega como medianoche UTC: sus componentes UTC son el día escrito.
  if (celda instanceof Date && !Number.isNaN(celda.getTime())) {
    texto = `${celda.getUTCDate()}-${celda.getUTCMonth() + 1}-${celda.getUTCFullYear()}`;
  }
  return parsearFechaChilena(texto);
}

const MENSAJE_FECHA = 'Ingresa una fecha válida, por ejemplo 31-12-2026.';

function leerVencimiento(celda: unknown): Leido<FechaISO> {
  if (estaVacia(celda)) return mal('La fecha de vencimiento es obligatoria.');
  const fecha = leerFecha(celda);
  return fecha === null ? mal(MENSAJE_FECHA) : bien(fecha);
}

/** Vacío queda sin apellido: el gimnasio lo completa después. */
function leerApellido(celda: unknown): Leido<string> {
  return estaVacia(celda) ? bien('') : leerNombre(celda, 'El apellido');
}

/** Vacía queda sin dato: no se inventa con la fecha de la carga. */
function leerFechaIngreso(celda: unknown): Leido<FechaISO | null> {
  if (estaVacia(celda)) return bien(null);
  const fecha = leerFecha(celda);
  if (fecha === null) return mal(MENSAJE_FECHA);
  return fecha > hoyEnChile() ? mal('La fecha de ingreso no puede ser futura.') : bien(fecha);
}

/** Vacío o sin la columna: sin dato. */
function leerSexo(celda: unknown): Leido<Sexo | null> {
  if (estaVacia(celda)) return bien(null);
  const sexo = typeof celda === 'string' ? sexoDeTexto(celda) : null;
  return sexo === null ? mal('Escribe "F", "M", "Otro" o deja la celda vacía.') : bien(sexo);
}

/** Vacío o sin la columna cuenta como activo. */
function leerActivo(celda: unknown): Leido<boolean> {
  if (estaVacia(celda)) return bien(true);
  if (typeof celda === 'boolean') return bien(celda);
  const texto = typeof celda === 'string' ? simplificar(celda) : '';
  if (texto === 'si') return bien(true);
  return texto === 'no' ? bien(false) : mal('Escribe "Sí" o "No" (o deja la celda vacía).');
}

/** Vacío cuenta como "No": el consentimiento nunca se presume. */
function leerConsentimiento(celda: unknown): Leido<boolean> {
  if (estaVacia(celda)) return bien(false);
  if (typeof celda === 'boolean') return bien(celda);
  const texto = typeof celda === 'string' ? simplificar(celda) : '';
  if (texto === 'si') return bien(true);
  return texto === 'no' ? bien(false) : mal('Escribe "Sí" o "No" (o deja la celda vacía).');
}

/** Por qué no se puede aceptar WhatsApp con ese teléfono, o null si no hay problema. */
function problemaDeWhatsapp(sinTelefono: boolean, telefono: string | null): string | null {
  if (sinTelefono) return 'Para aceptar avisos por WhatsApp, ingresa un celular.';
  // Un teléfono mal escrito (nulo) ya tiene su propio error.
  if (telefono === null || esCelular(telefono)) return null;
  return 'Para aceptar avisos por WhatsApp, el teléfono debe ser un celular.';
}

/** La persona de la fila, o null si algún dato con que reconocerla no es válido. */
function personaDeFila(p: {
  nombre: string | null;
  apellido: string | null;
  telefono: string | null;
  sinTelefono: boolean;
}): Persona | null {
  const { nombre, apellido, telefono, sinTelefono } = p;
  if (nombre === null || apellido === null) return null;
  return !sinTelefono && telefono === null ? null : { nombre, apellido, telefono };
}

interface FilaLeida {
  numero: number;
  rut: string | null;
  /** La celda del RUT venía vacía (distinto de un RUT mal escrito, que también deja `rut` nulo). */
  sinRut: boolean;
  /** Nula si el nombre, el apellido o el teléfono no son válidos. */
  persona: Persona | null;
  datos: FilaRevisada['datos'];
  errores: FilaRevisada['errores'];
}

function leerFila(
  { numero, celdas }: FilaConNumero,
  posiciones: Map<Columna, number>,
  planes: ContextoImportacion['planesActivos'],
): FilaLeida {
  const celda = (columna: Columna): unknown => celdas[posiciones.get(columna) ?? -1];
  const errores: FilaRevisada['errores'] = [];
  const anotar = <T>(columna: Columna, leido: Leido<T>): T | null => {
    if (leido.ok) return leido.valor;
    errores.push({ columna, mensaje: leido.mensaje });
    return null;
  };

  const sinRut = estaVacia(celda('RUT'));
  const rut = sinRut
    ? null
    : anotar('RUT', leerConEsquema(celda('RUT'), esquemaRut, 'Ingresa un RUT válido.'));
  const nombre = anotar('Nombre', leerNombre(celda('Nombre'), 'El nombre'));
  const apellido = anotar('Apellido', leerApellido(celda('Apellido')));
  const sinTelefono = estaVacia(celda('Teléfono'));
  const telefono = sinTelefono
    ? null
    : anotar(
        'Teléfono',
        leerConEsquema(celda('Teléfono'), esquemaTelefono, 'Ingresa un teléfono válido.'),
      );
  const sinCorreo = estaVacia(celda('Correo'));
  const email = sinCorreo
    ? null
    : anotar('Correo', leerConEsquema(celda('Correo'), esquemaEmail, 'Ingresa un correo válido.'));
  const activo = anotar('Activo', leerActivo(celda('Activo')));
  const sexo = anotar('Sexo', leerSexo(celda('Sexo')));
  const fechaIngreso = anotar('Fecha de ingreso', leerFechaIngreso(celda('Fecha de ingreso')));
  // Pueden faltar los dos (queda sin plan); si trae uno, se exige el otro.
  const sinPlan = estaVacia(celda('Plan')) && estaVacia(celda('Fecha de vencimiento'));
  const plan = sinPlan ? null : anotar('Plan', leerPlan(celda('Plan'), planes));
  const vencimiento = sinPlan
    ? null
    : anotar('Fecha de vencimiento', leerVencimiento(celda('Fecha de vencimiento')));
  const aceptaWhatsapp = anotar('Acepta WhatsApp', leerConsentimiento(celda('Acepta WhatsApp')));
  const sinCelular = aceptaWhatsapp === true ? problemaDeWhatsapp(sinTelefono, telefono) : null;
  if (sinCelular !== null) errores.push({ columna: 'Acepta WhatsApp', mensaje: sinCelular });
  const aceptaCorreo = anotar('Acepta correo', leerConsentimiento(celda('Acepta correo')));
  if (aceptaCorreo === true && sinCorreo) {
    errores.push({
      columna: 'Acepta correo',
      mensaje: 'Para aceptar avisos por correo, ingresa un correo.',
    });
  }

  const completa =
    errores.length === 0 &&
    (sinRut || rut !== null) &&
    nombre !== null &&
    apellido !== null &&
    (sinTelefono || telefono !== null) &&
    activo !== null &&
    (sinPlan || (plan !== null && vencimiento !== null)) &&
    aceptaWhatsapp !== null &&
    aceptaCorreo !== null;

  const persona = personaDeFila({ nombre, apellido, telefono, sinTelefono });

  return {
    numero,
    rut,
    sinRut,
    persona,
    errores,
    datos: completa
      ? {
          rut,
          nombre,
          apellido,
          telefono,
          email,
          planId: plan?.id ?? null,
          plan: plan?.nombre ?? null,
          vencimiento,
          activo,
          sexo,
          fechaIngreso,
          aceptaWhatsapp,
          aceptaCorreo,
        }
      : null,
  };
}

function enumerar(numeros: number[]): string {
  if (numeros.length > MAX_FILAS_NOMBRADAS) {
    const nombradas = numeros.slice(0, MAX_FILAS_NOMBRADAS).join(', ');
    return `${nombradas} y ${numeros.length - MAX_FILAS_NOMBRADAS} más`;
  }
  return `${numeros.slice(0, -1).join(', ')} y ${numeros.at(-1) ?? ''}`;
}

/** Números de fila de cada valor que aparece más de una vez. */
function repetidos(
  leidas: FilaLeida[],
  valor: (fila: FilaLeida) => string | null,
): Map<string, FilaLeida[]> {
  const grupos = new Map<string, FilaLeida[]>();
  for (const fila of leidas) {
    const clave = valor(fila);
    if (clave === null) continue;
    const grupo = grupos.get(clave);
    if (grupo === undefined) grupos.set(clave, [fila]);
    else grupo.push(fila);
  }
  return new Map([...grupos].filter(([, grupo]) => grupo.length > 1));
}

const numerosDe = (grupo: FilaLeida[]): string => enumerar(grupo.map((fila) => fila.numero));

/** Qué es cada fila frente al resto del archivo y a los socios que ya existen. */
function revisorDeFilas(
  leidas: FilaLeida[],
  contexto: ContextoImportacion,
): (leida: FilaLeida) => FilaRevisada {
  const porRut = repetidos(leidas, (fila) => fila.rut);
  const enElArchivo = buscadorDePersonas(leidas, (fila) => fila.persona);
  const guardados = buscadorDePersonas(contexto.sociosExistentes, (socio) => socio);

  const problemaEnElArchivo = ({ rut, persona }: FilaLeida) => {
    const mismoRut = rut === null ? undefined : porRut.get(rut);
    if (mismoRut !== undefined) {
      return { columna: 'RUT', mensaje: `RUT repetido en las filas ${numerosDe(mismoRut)}.` };
    }
    // La misma persona solo es un problema si alguna de sus filas no trae RUT: con RUT
    // distintos se aceptan, como siempre.
    const mismas = enElArchivo(persona);
    if (mismas.length < 2 || !mismas.some((fila) => fila.sinRut)) return null;
    return {
      columna: 'Nombre',
      mensaje: `Socio repetido en las filas ${numerosDe(mismas)}. Si es la misma persona, deja una sola fila; si son dos, escribe el teléfono de cada una.`,
    };
  };

  const yaExiste = ({ rut, sinRut, persona }: FilaLeida): boolean => {
    if (sinRut) return guardados(persona).length > 0;
    return rut !== null && contexto.rutsExistentes.has(rut);
  };

  return (leida) => {
    const { numero: fila, rut, persona, datos, errores } = leida;
    const conError = (problema: FilaRevisada['errores'][number]): FilaRevisada => ({
      fila,
      estado: 'error',
      datos: null,
      errores: [problema, ...errores],
    });
    const repetido = problemaEnElArchivo(leida);
    if (repetido !== null) return conError(repetido);
    // Un socio que ya existe se omite sin modificarlo: sus otros errores no importan.
    if (yaExiste(leida)) return { fila, estado: 'existente', datos, errores: [] };
    // Con el RUT recién escrito en la planilla se crearía un segundo socio para la persona.
    if (rut !== null && guardados(persona).some((socio) => socio.rutPendiente)) {
      return conError({ columna: 'RUT', mensaje: MENSAJE_YA_PENDIENTE });
    }
    return { fila, estado: datos === null ? 'error' : 'valida', datos, errores };
  };
}

export function validarImportacion(
  filas: unknown[][],
  contexto: ContextoImportacion,
): ResultadoImportacion {
  const rechazar = (errorArchivo: string): ResultadoImportacion => ({ errorArchivo, filas: [] });
  const problema = problemaDeTamano(filas);
  if (problema !== null) return rechazar(problema);

  const datos = filasConDatos(filas);
  const columnas = ubicarColumnas(filas[0] ?? [], datos);
  if (!columnas.ok) return rechazar(columnas.mensaje);

  const leidas = datos.map((fila) => leerFila(fila, columnas.valor, contexto.planesActivos));
  const revisar = revisorDeFilas(leidas, contexto);
  return { errorArchivo: null, filas: leidas.map(revisar) };
}
