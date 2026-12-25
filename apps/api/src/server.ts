import { configurarValidacion } from '@corexa/shared';
import { construirApp } from './app.js';
import {
  cargarConfig,
  ErrorConfiguracion,
  limpiarSecretosDeArranque,
  type Config,
} from './config/env.js';
import { conectarBD, ErrorRolInseguro, verificarRolSeguro } from './lib/db/index.js';
import { tipoDeError } from './lib/segundo-plano.js';
import { crearCanales } from './modules/mensajeria/fabrica.js';
import { purgarYRegistrar } from './modules/socios/purga.js';

configurarValidacion();

function detener(mensaje: string): never {
  console.error(mensaje);
  process.exit(1);
}

function leerConfig(): Config {
  try {
    return cargarConfig();
  } catch (error) {
    if (error instanceof ErrorConfiguracion) detener(error.message);
    throw error;
  }
}

const config = leerConfig();
// La URL del dueño de la base y las claves de arranque no deben quedar al alcance del servidor.
limpiarSecretosDeArranque();
const bd = conectarBD({ url: config.DATABASE_URL });

// Antes de atender nada: la conexión de la aplicación no puede poder saltarse RLS.
try {
  await verificarRolSeguro(bd.prisma);
} catch (error) {
  await bd.cerrar();
  if (error instanceof ErrorRolInseguro) detener(error.message);
  detener(
    `No se pudo conectar a la base de datos: ${error instanceof Error ? error.message : String(error)}`,
  );
}

const app = await construirApp({ config, prisma: bd.prisma, canales: crearCanales(config) });

// Los datos de un socio eliminado no pueden quedar más de 7 días (vencen a los 7 días menos 1 hora
// y este temporizador pasa cada hora). La tarea programada también
// purga, pero este temporizador cubre el tiempo en que no esté encendida.
const CADA_HORA = 60 * 60 * 1000;
async function purgarPapelera(): Promise<void> {
  try {
    await purgarYRegistrar(bd.prisma, (evento) => {
      app.log.info(evento, 'papelera de socios');
    });
  } catch (error) {
    app.log.error({ error: tipoDeError(error) }, 'no se pudo purgar la papelera de socios');
  }
}

// Alertas al superadmin: se relee el correo y se mira si la tarea diaria sigue corriendo.
async function revisarAlertas(): Promise<void> {
  await app.alertasCorexa.recargar();
  await app.alertasCorexa.revisarTarea(new Date());
}

// Ninguna de las dos lanza: una falla en una no impide la otra.
const cadaHora = () => Promise.all([purgarPapelera(), revisarAlertas()]);
const temporizadorHorario = setInterval(() => void cadaHora(), CADA_HORA);
temporizadorHorario.unref();

async function cerrar(senal: NodeJS.Signals): Promise<void> {
  app.log.info({ senal }, 'cerrando el servidor');
  clearInterval(temporizadorHorario);
  await app.close();
  await bd.cerrar();
  process.exit(0);
}

process.once('SIGTERM', (senal) => void cerrar(senal));
process.once('SIGINT', (senal) => void cerrar(senal));

await app.listen({ host: config.HOST, port: config.PORT });
await cadaHora();
