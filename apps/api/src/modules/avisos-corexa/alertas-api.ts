import { randomUUID } from 'node:crypto';
import { hoyEnChile, type FechaISO } from '@corexa/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { ClienteBD } from '../../lib/db/index.js';
import { tipoDeError, type SegundoPlano } from '../../lib/segundo-plano.js';
import { codigoDeEnvio } from '../mensajeria/canal.js';
import type { Canales } from '../mensajeria/fabrica.js';
import { NOMBRE_JOB } from '../recordatorios/fallas.js';
import { leerAjustesAvisos } from './ajustes.js';
import { correoDeErrores, correoDeTareaDetenida, type Correo } from './textos.js';

/**
 * Lo que la API le avisa al superadmin por su cuenta: errores 500 y la tarea diaria que dejó de
 * terminar. La dirección queda en memoria, para que el aviso salga con la base caída.
 */

const MS_HORA = 60 * 60 * 1000;
const MS_TAREA_DETENIDA = 26 * MS_HORA;

interface Falla {
  metodo: string;
  ruta: string;
  tipo: string;
  solicitud: string;
}

export interface AlertasCorexa {
  /** Desde el manejo de errores: no espera ni lanza. */
  anotarError(falla: Falla): void;
  /** Vuelve a leer la dirección. Si la base no responde, conserva la que tenía. */
  recargar(): Promise<void>;
  /** Avisa, una vez al día, si ninguna ejecución ha terminado en 26 horas. */
  revisarTarea(ahora: Date): Promise<void>;
  cerrar(): void; // suelta el temporizador
}

declare module 'fastify' {
  interface FastifyInstance {
    alertasCorexa: AlertasCorexa;
  }
}

export function crearAlertas(deps: {
  prisma: ClienteBD;
  canales: Canales;
  segundoPlano: SegundoPlano;
  log: FastifyBaseLogger;
}): AlertasCorexa {
  const { prisma, canales, segundoPlano, log } = deps;
  let correoAlertas: string | null = null;
  let cerrado = false;
  let diaAvisado: FechaISO | null = null;
  // La hora abierta: su temporizador y los errores que llegaron después del primero.
  let hora: NodeJS.Timeout | null = null;
  let ultimaSolicitud = '';
  const cuenta = new Map<string, Omit<Falla, 'solicitud'> & { veces: number }>();

  /** null: sin correo guardado o no permitido, así que no se avisa nada. */
  const destinatario = () =>
    correoAlertas !== null && canales.correoPermitido(correoAlertas) ? correoAlertas : null;

  const anotarFalla = (error: string) => {
    log.error({ error }, 'no se pudo enviar la alerta');
  };

  async function enviar(destino: string, correo: Correo, clave: string): Promise<boolean> {
    const resultado = await canales.correo.enviarCorreo({
      ...correo,
      destino,
      claveIdempotencia: clave,
    });
    if (!resultado.ok) anotarFalla(codigoDeEnvio(resultado));
    return resultado.ok;
  }

  /** El correo se arma dentro de la tarea: si fallara, no llega al cliente ni bota el proceso. */
  const enviarDespues = (
    destino: string,
    datos: Parameters<typeof correoDeErrores>[0],
    siNoSale?: () => void,
  ) => {
    segundoPlano.lanzar(
      async () => {
        const salio = await enviar(destino, correoDeErrores(datos), `errores-${randomUUID()}`);
        if (!salio) siNoSale?.();
      },
      (tipo) => {
        anotarFalla(tipo);
        siNoSale?.();
      },
    );
  };

  function cerrarHora(): void {
    if (hora !== null) clearTimeout(hora);
    hora = null;
    cuenta.clear();
  }

  function abrirHora(): void {
    hora = setTimeout(cumplirHora, MS_HORA);
    hora.unref();
  }

  function cumplirHora(): void {
    const fallas = [...cuenta.values()];
    cerrarHora();
    const destino = destinatario();
    if (fallas.length === 0 || destino === null) return;
    abrirHora();
    enviarDespues(destino, { fallas, solicitud: ultimaSolicitud, primero: false });
  }

  function contar({ solicitud, ...falla }: Falla): void {
    const clave = JSON.stringify([falla.metodo, falla.ruta, falla.tipo]);
    const veces = (cuenta.get(clave)?.veces ?? 0) + 1;
    cuenta.set(clave, { ...falla, veces });
    ultimaSolicitud = solicitud;
  }

  /**
   * El primer error cuyo correo no salió va en el de la hora, para que no quede solo en los
   * registros. No si entretanto cambió la dirección o se cerró la API.
   */
  function sumarALaHora(destino: string, falla: Falla): void {
    if (hora === null || destino !== correoAlertas) return;
    // El número de solicitud sigue siendo el del último error, no el de este.
    const posterior = cuenta.size > 0 ? ultimaSolicitud : falla.solicitud;
    contar(falla);
    ultimaSolicitud = posterior;
  }

  /** La última ejecución que llegó al final, aunque haya sido con errores. */
  async function ultimaTerminada(): Promise<Date | null> {
    const ejecucion = await prisma.ejecucionJob.findFirst({
      where: {
        nombre: NOMBRE_JOB,
        terminadoEn: { not: null },
        // Cada día hay una fuera de ventana, antes de las 9:00, que no envía nada.
        estado: { notIn: ['bloqueada', 'fuera_de_ventana'] },
        // Una que se cortó queda con el resumen vacío.
        resumen: { not: {} },
      },
      orderBy: { terminadoEn: 'desc' },
      select: { terminadoEn: true },
    });
    return ejecucion?.terminadoEn ?? null;
  }

  async function avisarSiEstaDetenida(ahora: Date): Promise<void> {
    const hoy = hoyEnChile(ahora);
    const destino = destinatario();
    if (diaAvisado === hoy || destino === null) return;
    const ultima = await ultimaTerminada();
    if (ultima !== null && ahora.getTime() - ultima.getTime() <= MS_TAREA_DETENIDA) return;
    if (await enviar(destino, correoDeTareaDetenida(ultima), `tarea-detenida-${hoy}`)) {
      diaAvisado = hoy;
    }
  }

  return {
    anotarError(falla) {
      const destino = destinatario();
      if (cerrado || destino === null) return;
      if (hora !== null) {
        contar(falla);
        return;
      }
      abrirHora();
      const primera = { ...falla, veces: 1 };
      enviarDespues(
        destino,
        { fallas: [primera], solicitud: falla.solicitud, primero: true },
        () => {
          sumarALaHora(destino, falla);
        },
      );
    },
    async recargar() {
      try {
        const ajustes = await leerAjustesAvisos(prisma);
        if (ajustes.correoAlertas === correoAlertas) return;
        // A la dirección nueva no se le ha avisado nada: el siguiente error le llega al instante.
        cerrarHora();
        correoAlertas = ajustes.correoAlertas;
      } catch (error) {
        log.error({ error: tipoDeError(error) }, 'no se pudo leer el correo para alertas');
      }
    },
    async revisarTarea(ahora) {
      try {
        await avisarSiEstaDetenida(ahora);
      } catch (error) {
        log.error({ error: tipoDeError(error) }, 'no se pudo revisar la tarea diaria');
      }
    },
    cerrar() {
      cerrado = true;
      cerrarHora();
    },
  };
}
