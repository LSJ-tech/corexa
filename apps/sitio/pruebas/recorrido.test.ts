import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calidad } from '../escena/calidad.ts';
import { MEDIO_LARGO_BARRA, fondoDelPasillo } from '../escena/formas.ts';
import { avance, camaraEn, llegada, mezcla, presencia, tramo } from '../escena/recorrido.ts';

const centros = [400, 1400, 2400, 3800];
const FONDO = -9;
const vista = (seccion: number, aspecto: number) => camaraEn(seccion, aspecto, FONDO);

void test('el avance cuenta secciones según la mitad de la pantalla', () => {
  assert.equal(avance(centros, 100), 0);
  assert.equal(avance(centros, 900), 0.5);
  assert.equal(avance(centros, 1400), 1);
  assert.equal(avance(centros, 3100), 2.5);
  assert.equal(avance(centros, 9000), 3);
  assert.equal(avance([], 100), 0);
});

void test('en pantallas anchas la figura queda al lado contrario del texto', () => {
  // Cámara a la izquierda: la figura se ve a la derecha.
  const lados = [0, 1, 3].map((s) => Math.sign(vista(s, 1.6).posicion[0]));
  assert.deepEqual(lados, [-1, 1, 1]);
  // En el pasillo la cámara va al centro y lo que se corre es la imagen.
  assert.equal(vista(2, 1.6).posicion[0], 0);
  assert.ok(vista(2, 1.6).encuadre > 0.1);
});

void test('en el celular va centrada, más lejos y hacia arriba', () => {
  const camara = vista(0, 0.5);
  assert.equal(camara.posicion[0], 0);
  assert.ok(camara.posicion[2] > vista(0, 1.6).posicion[2]);
  assert.ok(camara.mira[1] < 0);
  assert.equal(vista(2, 0.5).encuadre, 0);
});

void test('entre dos secciones la cámara está a medio camino', () => {
  const [a, medio, b] = [0, 0.5, 1].map((s) => vista(s, 1.6).posicion[0]);
  assert.ok(a !== undefined && medio !== undefined && b !== undefined);
  assert.ok(Math.abs(medio - (a + b) / 2) < 1e-9);
});

void test('la cámara sube, entra al pasillo y avanza hasta el fondo', () => {
  for (const aspecto of [0.5, 1.6]) {
    const [arriba, entrada, dentro] = [1.5, 2, 2.5].map((s) => vista(s, aspecto).posicion);
    assert.ok(arriba && entrada && dentro);
    assert.ok(arriba[1] > entrada[1]);
    assert.ok(entrada[2] > dentro[2]);
    assert.ok(dentro[2] > FONDO && dentro[2] < 0);
  }
});

void test('el recorrido de la cámara no da saltos', () => {
  for (const aspecto of [0.5, 1.6]) {
    let antes = vista(0, aspecto);
    for (let s = 0.01; s <= 3; s += 0.01) {
      const ahora = vista(s, aspecto);
      for (const eje of [0, 1, 2] as const) {
        assert.ok(Math.abs(ahora.posicion[eje] - antes.posicion[eje]) < 0.9, `${aspecto} ${s}`);
      }
      antes = ahora;
    }
  }
});

void test('todos los cubos parten dispersos y todos llegan', () => {
  for (const desfase of [0, 0.4, 0.999]) {
    assert.equal(llegada(0, desfase), 0);
    assert.equal(llegada(1, desfase), 1);
  }
  assert.ok(llegada(0.5, 0) > llegada(0.5, 0.9));
});

void test('el celular dibuja menos y más liviano', () => {
  assert.deepEqual(calidad(390, 3), {
    celular: true,
    cubos: 420,
    columnas: 14,
    pixelRatio: 1.5,
    escalaBloom: 0.5,
    fuerzaBloom: 0.55,
    calles: [-2.3, -1.25, 1.25, 2.3],
    filas: 4,
    particulas: 60,
    estelas: 30,
    escalaBarra: 0.6,
    discos: 3,
  });
  const escritorio = calidad(1280, 1);
  // Un rectángulo exacto: 28 columnas por 27 filas.
  assert.equal(escritorio.cubos, 756);
  assert.equal(escritorio.columnas, 28);
  assert.equal(escritorio.pixelRatio, 1);
  assert.equal(escritorio.calles.length, 6);
  assert.equal(escritorio.filas, 5);
  assert.equal(escritorio.escalaBarra, 1);
  assert.equal(escritorio.discos, 5);
});

void test('cada sección tiene su figura y entre dos se pasa de una a otra', () => {
  assert.deepEqual(tramo(0), { desde: 'isotipo', hasta: 'planilla', fraccion: 0 });
  assert.deepEqual(tramo(0.25), { desde: 'isotipo', hasta: 'planilla', fraccion: 0.25 });
  assert.deepEqual(tramo(3), { desde: 'torres', hasta: 'isotipo', fraccion: 1 });
  const { desde, hasta, fraccion } = tramo(1.4);
  assert.deepEqual([desde, hasta], ['planilla', 'torres']);
  assert.ok(Math.abs(fraccion - 0.5) < 1e-9);
});

// En el celular la pantalla queda libre antes y después del texto de cobros:
// las torres tienen que estar armadas en esos dos momentos.
void test('las torres se arman pronto y aguantan hasta que la cámara llega al fondo', () => {
  assert.ok(presencia(1.1, 'torres') < 1e-9);
  assert.ok(presencia(1.7, 'torres') > 0.999);
  assert.equal(presencia(2, 'torres'), 1);
  assert.ok(presencia(2.5, 'torres') > 0.999);
  assert.ok(presencia(2.8, 'torres') < 0.7);
  assert.equal(presencia(3, 'torres'), 0);
});

void test('la presencia de la C va de 1 a 0 y vuelve al final', () => {
  assert.deepEqual(
    [0, 0.5, 1, 2, 3].map((s) => presencia(s, 'isotipo')),
    [1, 0.5, 0, 0, 1],
  );
});

void test('los cubos no cambian todos a la vez, pero todos terminan', () => {
  for (const desfase of [0, 0.5, 0.999]) {
    assert.equal(mezcla(0, desfase), 0);
    assert.equal(mezcla(1, desfase), 1);
  }
  assert.ok(mezcla(0.4, 0) > mezcla(0.4, 0.9));
});

void test('al llegar al fondo la barra entra completa, y en escritorio sin pisar el texto', () => {
  const apertura = Math.tan((25 * Math.PI) / 180);
  for (const [ancho, aspecto] of [
    [390, 0.46],
    [1280, 1.6],
  ] as const) {
    const { escalaBarra, filas } = calidad(ancho, 1);
    const fondo = fondoDelPasillo(filas);
    const camara = camaraEn(2.5, aspecto, fondo);
    const medioAncho = (camara.posicion[2] - fondo) * apertura * aspecto;
    const media = MEDIO_LARGO_BARRA * escalaBarra;
    assert.ok(media < medioAncho, `${ancho}: ${media} de ${medioAncho}`);
    // El panel de texto llega hasta cerca del 44 % del ancho.
    if (aspecto > 1) assert.ok(0.5 + camara.encuadre - media / (2 * medioAncho) > 0.42);
  }
});

void test('la cámara sale del pasillo antes de que los cubos viajen a la C', () => {
  for (const [aspecto, filas] of [
    [0.46, 4],
    [1.6, 5],
  ] as const) {
    for (let s = 2; s <= 3; s += 0.01) {
      // Con las torres ya desarmándose, la cámara no puede estar entre ellas.
      if (presencia(s, 'torres') < 0.97) {
        const z = camaraEn(s, aspecto, fondoDelPasillo(filas)).posicion[2];
        assert.ok(z > 3.5, `${aspecto} ${s.toFixed(2)}: z=${z}`);
      }
    }
  }
});

// En el celular el formulario tapa casi toda la pantalla en la última sección.
void test('la C ya está armada antes de llegar al formulario', () => {
  assert.ok(presencia(2.88, 'isotipo') > 0.999);
});

void test('la cámara ya está en su sitio final cuando la C se arma', () => {
  for (const aspecto of [0.46, 1.6]) {
    assert.deepEqual(camaraEn(2.9, aspecto, FONDO), camaraEn(3, aspecto, FONDO));
  }
});

// La portada lleva titular y dos botones: la C no puede quedar detrás de ellos.
void test('en el celular la C de la portada va más chica y más arriba que las demás figuras', () => {
  const [portada, planilla] = [vista(0, 0.46), vista(1, 0.46)];
  assert.ok(portada.posicion[2] > planilla.posicion[2]);
  assert.ok(portada.mira[1] < planilla.mira[1]);
  // En escritorio la portada no cambia: la C a la derecha, a la altura del titular.
  assert.equal(vista(0, 1.6).mira[1], 0);
});
