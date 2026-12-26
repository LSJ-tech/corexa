import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const raiz = join(import.meta.dirname, '..');
const leer = (archivo) => readFileSync(join(raiz, archivo), 'utf8');
const IDENTIFICADORES = {
  META_APP_ID: '1000000001',
  META_CONFIG_ID: '2000000002',
  WHATSAPP_API_VERSION: 'v23.0',
};

/** El entorno sin los identificadores de Meta que pueda tener el computador. */
function entorno(extra = {}) {
  const limpio = Object.fromEntries(
    Object.entries(process.env).filter(([nombre]) => !(nombre in IDENTIFICADORES)),
  );
  return { ...limpio, CONECTAR_SALIDA: mkdtempSync(join(tmpdir(), 'conectar-')), ...extra };
}

const construir = (env, ...opciones) =>
  spawnSync(process.execPath, [join(raiz, 'construir.js'), ...opciones], { env });

void describe('la compilación', () => {
  void it('compila sin identificadores, pero no sirve para publicar', () => {
    const env = entorno();
    assert.equal(construir(env).status, 0);
    const otro = entorno();
    const resultado = construir(otro, '--publicar');
    assert.notEqual(resultado.status, 0);
    for (const nombre of Object.keys(IDENTIFICADORES)) {
      assert.match(resultado.stderr.toString(), new RegExp(nombre));
    }
    assert.deepEqual(readdirSync(otro.CONECTAR_SALIDA), []);
  });

  void it('no acepta un identificador con otra forma', () => {
    const env = entorno({ ...IDENTIFICADORES, META_APP_ID: '"); alert(1); ("' });
    assert.notEqual(construir(env).status, 0);
  });

  void it('deja los identificadores dentro del programa', () => {
    const env = entorno(IDENTIFICADORES);
    execFileSync(process.execPath, [join(raiz, 'construir.js'), '--publicar'], {
      env,
      stdio: 'pipe',
    });
    const programa = readFileSync(join(env.CONECTAR_SALIDA, 'inicio.js'), 'utf8');
    for (const valor of Object.values(IDENTIFICADORES)) assert.ok(programa.includes(valor), valor);
  });
});

void describe('la seguridad de la página', () => {
  const cabeceras = leer('publico/_headers');
  const csp = /Content-Security-Policy: (.+)/.exec(cabeceras)?.[1] ?? '';
  const directiva = (nombre) =>
    csp
      .split(';')
      .map((parte) => parte.trim())
      .find((parte) => parte.startsWith(`${nombre} `));

  void it('solo admite el programa propio y el de Facebook, sin código en línea', () => {
    assert.equal(directiva('default-src'), "default-src 'none'");
    assert.equal(directiva('script-src'), "script-src 'self' https://connect.facebook.net");
    assert.equal(directiva('frame-ancestors'), "frame-ancestors 'none'");
    assert.doesNotMatch(csp, /unsafe|\*/);
  });

  void it('no puede hablar con la API', () => {
    assert.doesNotMatch(csp, /corexa\.cl/);
  });

  void it('no manda de dónde viene, deja abrir la ventana de Facebook y no se indexa', () => {
    assert.match(cabeceras, /Referrer-Policy: no-referrer\b/);
    assert.match(cabeceras, /Cross-Origin-Opener-Policy: same-origin-allow-popups/);
    assert.match(cabeceras, /X-Robots-Tag: noindex, nofollow/);
    assert.match(leer('publico/index.html'), /name="robots" content="noindex, nofollow"/);
  });

  void it('no guarda nada en el navegador ni escribe en la consola', () => {
    for (const archivo of readdirSync(join(raiz, 'fuente'))) {
      assert.doesNotMatch(
        leer(`fuente/${archivo}`),
        /localStorage|sessionStorage|indexedDB|document\.cookie|console\./,
        archivo,
      );
    }
  });

  void it('no trae programas ni estilos dentro de la página', () => {
    const pagina = leer('publico/index.html');
    assert.doesNotMatch(pagina, /<script(?![^>]*\ssrc=)|<style|\sstyle=|\son[a-z]+=/);
  });
});
