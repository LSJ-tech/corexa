import { configurarValidacion } from '@corexa/shared';
import { construirApp } from './app.js';
import {
  cargarConfig,
  ErrorConfiguracion,
  limpiarSecretosDeArranque,
  type Config,
} from './config/env.js';
import { conectarBD, ErrorRolInseguro, verificarRolSeguro } from './lib/db/index.js';
import { crearTareasHorarias } from './lib/tareas-horarias.js';
import { crearCanales } from './modules/mensajeria/fabrica.js';
import { purgarYRegistrar } from './modules/purgas/purgar.js';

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

const tareas = crearTareasHorarias({
  purgar: (registrar) => purgarYRegistrar(bd.prisma, registrar),
  // Alertas al superadmin: se relee el correo y se mira si la tarea diaria sigue corriendo.
  revisarAlertas: async () => {
    await app.alertasCorexa.recargar();
    await app.alertasCorexa.revisarTarea(new Date());
  },
  registro: app.log,
});

async function cerrar(senal: NodeJS.Signals): Promise<void> {
  app.log.info({ senal }, 'cerrando el servidor');
  tareas.detener();
  await app.close();
  await bd.cerrar();
  process.exit(0);
}

process.once('SIGTERM', (senal) => void cerrar(senal));
process.once('SIGINT', (senal) => void cerrar(senal));

await app.listen({ host: config.HOST, port: config.PORT });
tareas.iniciar();
