import type { ClienteBD } from '../../lib/db/index.js';
import { reintentarBloqueo } from '../../lib/db/reintento.js';
import {
  purgarAuditoriaAntigua,
  purgarAutorizaciones,
  purgarCorreosCobro,
  purgarCuentasVencidas,
  purgarEnviosDatos,
  purgarPapeleraSocios,
  purgarSesionesAntiguas,
} from '../../lib/db/sin-contexto.js';
import { tipoDeError } from '../../lib/segundo-plano.js';
import { cadaUnoEnSerie } from '../../lib/serie.js';

/** Dónde dejar constancia: la tarea y el servidor tienen su propio registro. */
export type RegistrarPurga = (evento: { evento: string } & Record<string, unknown>) => void;

export type NombrePurga =
  | 'papelera_socios'
  | 'envios_datos'
  | 'autorizaciones'
  | 'sesiones'
  | 'auditoria'
  | 'cuentas'
  | 'correos_cobro';

export interface FallaPurga {
  purga: NombrePurga;
  /** Solo el tipo o el código del error: su mensaje podría incluir datos personales. */
  error: string;
}

interface Resultado {
  /** Qué dejar en el registro, o nada si no había qué borrar. */
  evento: Parameters<RegistrarPurga>[0] | null;
  /** Lo que no se pudo borrar, cuando el resto sí. Sin datos personales. */
  error?: string;
}

interface Purga {
  nombre: NombrePurga;
  correr: (prisma: ClienteBD) => Promise<Resultado>;
}

/** Una purga que solo informa cuántos borró. */
const porCantidad = (
  nombre: NombrePurga,
  evento: string,
  purgar: (prisma: ClienteBD) => Promise<number>,
): Purga => ({
  nombre,
  async correr(prisma) {
    const cantidad = await purgar(prisma);
    return { evento: cantidad > 0 ? { evento, cantidad } : null };
  },
});

const sesiones: Purga = {
  nombre: 'sesiones',
  async correr(prisma) {
    const { sesiones: cantidad, ips } = await purgarSesionesAntiguas(prisma);
    const huboAlgo = cantidad > 0 || ips > 0;
    return { evento: huboAlgo ? { evento: 'sesiones_purgadas', cantidad, ips } : null };
  },
};

const cuentas: Purga = {
  nombre: 'cuentas',
  async correr(prisma) {
    const { eliminadas, fallidas, codigo } = await purgarCuentasVencidas(prisma);
    return {
      evento: eliminadas > 0 ? { evento: 'cuentas_purgadas', cantidad: eliminadas } : null,
      ...(fallidas > 0 ? { error: `${String(fallidas)} sin borrar ${String(codigo)}` } : {}),
    };
  },
};

const PURGAS: readonly Purga[] = [
  porCantidad('papelera_socios', 'papelera_purgada', purgarPapeleraSocios),
  porCantidad('envios_datos', 'envios_datos_purgados', purgarEnviosDatos),
  porCantidad('autorizaciones', 'autorizaciones_purgadas', purgarAutorizaciones),
  sesiones,
  porCantidad('auditoria', 'auditoria_purgada', purgarAuditoriaAntigua),
  cuentas,
  porCantidad('correos_cobro', 'correos_cobro_purgados', purgarCorreosCobro),
];

/**
 * Borra lo que ya cumplió su plazo y deja constancia de cuántos, nunca de quiénes. No registra lo
 * que no tenía nada que purgar.
 *
 * Nunca lanza: corren todas, de a una (varias tocan la bitácora), y devuelve las que fallaron.
 */
export async function purgarYRegistrar(
  prisma: ClienteBD,
  registrar: RegistrarPurga,
): Promise<FallaPurga[]> {
  const fallas: FallaPurga[] = [];
  await cadaUnoEnSerie(PURGAS, async ({ nombre, correr }) => {
    try {
      const { evento, error } = await reintentarBloqueo(() => correr(prisma));
      if (evento !== null) registrar(evento);
      if (error !== undefined) fallas.push({ purga: nombre, error });
    } catch (error) {
      fallas.push({ purga: nombre, error: tipoDeError(error) });
    }
  });
  return fallas;
}

/** La purga de la tarea programada: anota cada falla. Responde `false` si hubo alguna. */
export async function purgarEnTarea(
  prisma: ClienteBD,
  registrar: RegistrarPurga,
): Promise<boolean> {
  const fallas = await purgarYRegistrar(prisma, registrar);
  for (const falla of fallas) registrar({ evento: 'purga_fallida', ...falla });
  return fallas.length === 0;
}
