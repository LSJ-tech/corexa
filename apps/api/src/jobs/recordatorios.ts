/**
 * Tarea programada de recordatorios (CLAUDE.md §12). Se ejecuta una vez y termina.
 *
 * - A mano: `pnpm --filter @corexa/api job:recordatorios`.
 * - Compilada: `node dist/jobs/recordatorios.js`, cada hora de 11:00 a 15:00 UTC
 *   (`0 11-15 * * *`). Solo envía entre las 09:00 y las 20:59 de Chile. Con ese horario, en
 *   la práctica un envío fallido tiene un solo reintento (se acepta).
 *
 * Antes de enviar, y a cualquier hora, confirma los cobros en línea pendientes. Los avisos por
 * correo llevan el botón de pago si el gimnasio puede cobrar. Las dos cosas se omiten con
 * `PAGOS_MODO=apagado`.
 *
 * Dentro de la ventana, antes de los recordatorios, avisa a los administradores de los gimnasios
 * cuya mensualidad de COREXA está por vencer (si el superadmin encendió esos avisos). Al final,
 * una vez al día, manda al correo para alertas el resumen de lo que falló o espera respuesta.
 *
 * Al terminar, borra los datos que cumplieron su plazo (README, "Borrado automático").
 *
 * Usa las mismas variables que la API. Con `CORREO_MODO` y `WHATSAPP_MODO` en `fake` (el
 * valor por defecto fuera de producción) no sale ningún mensaje real. WhatsApp sale del número
 * de cada gimnasio y necesita además `WHATSAPP_CLAVE_CIFRADO`. Termina con código 1
 * si hubo fallas internas.
 */
import { cargarConfig, limpiarSecretosDeArranque } from '../config/env.js';
import { conectarBD, verificarRolSeguro } from '../lib/db/index.js';
import { crearProveedorPagos } from '../modules/cobro-en-linea/fabrica.js';
import { crearCanales } from '../modules/mensajeria/fabrica.js';
import { purgarYRegistrar } from '../modules/purgas/purgar.js';
import { ejecutarRecordatorios, type Registrar } from '../modules/recordatorios/ejecutar.js';
import { NOMBRE_JOB } from '../modules/recordatorios/fallas.js';
import { crearEnvioWhatsapp } from '../modules/whatsapp/canal-gimnasio.js';

const registrar: Registrar = (evento) => {
  console.log(JSON.stringify({ hora: new Date().toISOString(), job: NOMBRE_JOB, ...evento }));
};

async function main(): Promise<void> {
  const config = cargarConfig();
  limpiarSecretosDeArranque();
  const bd = conectarBD({ url: config.DATABASE_URL, maxConexiones: 3 });
  try {
    // Igual que la API: nunca con un rol que pueda saltarse RLS.
    await verificarRolSeguro(bd.prisma);
    registrar({
      evento: 'job_iniciado',
      correo: config.CORREO_MODO,
      whatsapp: config.WHATSAPP_MODO,
      pagos: config.PAGOS_MODO,
    });
    const proveedorPagos = crearProveedorPagos(config);
    const { estado } = await ejecutarRecordatorios({
      prisma: bd.prisma,
      canales: crearCanales(config),
      whatsapp: crearEnvioWhatsapp(config),
      ahora: new Date(),
      bloquear: () => bd.intentarBloqueo(`job:${NOMBRE_JOB}`),
      registrar,
      pagos: proveedorPagos === null ? null : { proveedor: proveedorPagos, config },
      avisosCorexa: { appUrl: config.APP_URL },
      // Resend limita las solicitudes por segundo.
      pausar: () => new Promise((listo) => setTimeout(listo, 500)),
    });
    if (estado === 'fallida') process.exitCode = 1;
    // Aparte de los avisos: una falla en uno no debe tapar al otro.
    const fallas = await purgarYRegistrar(bd.prisma, registrar);
    for (const falla of fallas) registrar({ evento: 'purga_fallida', ...falla });
    if (fallas.length > 0) process.exitCode = 1;
  } finally {
    await bd.cerrar();
  }
}

try {
  await main();
} catch (error) {
  const mensaje = error instanceof Error ? error.message : String(error);
  console.error(`La tarea de recordatorios falló: ${mensaje}`);
  process.exitCode = 1;
}
