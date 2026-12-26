// Compila la página de conexión a publico/js/ (no se versiona).
//
// Los identificadores públicos de la aplicación de Meta entran por variables de entorno y quedan
// como constantes dentro del programa: META_APP_ID, META_CONFIG_ID (la configuración de "Facebook
// Login for Business" del Embedded Signup) y WHATSAPP_API_VERSION (forma v23.0). Sin ellas compila
// igual (CI), y la página solo dice que se entra desde Configuración. Con `--publicar` son
// obligatorias. CONECTAR_SALIDA cambia la carpeta de salida (pruebas).
import { join } from 'node:path';
import * as esbuild from 'esbuild';

const VARIABLES = {
  appId: ['META_APP_ID', /^\d{1,30}$/],
  configId: ['META_CONFIG_ID', /^\d{1,30}$/],
  version: ['WHATSAPP_API_VERSION', /^v\d{1,3}\.\d{1,2}$/],
};

const publicar = process.argv.includes('--publicar');
const errores = [];
const meta = {};
for (const [campo, [nombre, forma]] of Object.entries(VARIABLES)) {
  const valor = process.env[nombre] ?? '';
  if (valor === '' && publicar) errores.push(`Falta ${nombre}.`);
  else if (valor !== '' && !forma.test(valor))
    errores.push(`${nombre} no tiene la forma esperada.`);
  meta[campo] = valor;
}

if (errores.length > 0) {
  process.stderr.write(`${errores.join('\n')}\n`);
  process.exitCode = 1;
} else {
  await esbuild.build({
    absWorkingDir: import.meta.dirname,
    entryPoints: ['fuente/inicio.ts'],
    outdir: process.env.CONECTAR_SALIDA ?? join(import.meta.dirname, 'publico/js'),
    bundle: true,
    format: 'esm',
    target: ['es2022'],
    minify: true,
    define: { META: JSON.stringify(meta) },
    logLevel: 'warning',
  });
}
