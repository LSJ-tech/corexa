import { configurarValidacion } from '@corexa/shared';
import { construirApp } from './app.js';
import { cargarConfig, ErrorConfiguracion, type Config } from './config/env.js';

configurarValidacion();

function leerConfig(): Config {
  try {
    return cargarConfig();
  } catch (error) {
    if (error instanceof ErrorConfiguracion) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

const config = leerConfig();
const app = await construirApp({ config });

async function cerrar(senal: NodeJS.Signals): Promise<void> {
  app.log.info({ senal }, 'cerrando el servidor');
  await app.close();
  process.exit(0);
}

process.once('SIGTERM', (senal) => void cerrar(senal));
process.once('SIGINT', (senal) => void cerrar(senal));

await app.listen({ host: config.HOST, port: config.PORT });
