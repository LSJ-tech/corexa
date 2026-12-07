// Los cubos (un solo InstancedMesh) que forman el isotipo, la planilla o las
// torres, y los dos nodos del isotipo.

import {
  BoxGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  SphereGeometry,
  Vector3,
} from 'three';
import type { Calidad } from './calidad.ts';
import {
  TRAZOS,
  aMundo,
  azarConSemilla,
  isotipo,
  planilla,
  torres,
  type Bloque,
  type Cubo,
} from './formas.ts';
import { llegada, mezcla, presencia, tramo, type Figura } from './recorrido.ts';

export interface Cubos {
  grupo: Group;
  /** La punta de cada torre: de ahí suben los avisos. */
  cimas: Vector3[];
  /** `tiempo` en segundos; `entrada` de 0 (disperso) a 1; `seccion` de la página. */
  animar: (tiempo: number, entrada: number, seccion: number, quieto: boolean) => void;
}

/** Cómo está cada cubo en una figura. */
interface Pose {
  posicion: Vector3;
  escala: Vector3;
  color: Color;
}

const VIOLETA = new Color(0x8b5cf6);
const HONDO = new Color(0x4d3a8f);
// Sobre 1 para que el resplandor la alcance: es el núcleo luminoso de la figura.
const LAVANDA_VIVA = new Color(0xc4b5fd).multiplyScalar(1.05);
const CORAL = new Color(0xff5a3c);
const CELDA = new Color(0x3d475c);
const CELDA_CLARA = new Color(0x59657b);
const ENCABEZADO = new Color(0x9aa3b5);
const BASE_TORRE = new Color(0x241a4d);

function colorDe(cubo: Cubo, azar: () => number): Color {
  if (cubo.trazo === 'barraClara') return LAVANDA_VIVA;
  if (cubo.trazo === 'barraVioleta') return VIOLETA;
  return VIOLETA.clone().lerp(HONDO, azar() * 0.8);
}

function posesDelIsotipo(cantidad: number, azar: () => number): Pose[] {
  return isotipo(cantidad, azar).map((cubo) => ({
    posicion: new Vector3(cubo.x, cubo.y, cubo.z),
    escala: new Vector3().setScalar(cubo.lado),
    color: colorDe(cubo, azar),
  }));
}

function posesDeLaPlanilla(cantidad: number, columnas: number, azar: () => number): Pose[] {
  return planilla(cantidad, columnas, azar).map((celda) => {
    let color = CELDA.clone().lerp(CELDA_CLARA, azar());
    if (celda.tipo === 'deuda') color = CORAL;
    if (celda.tipo === 'encabezado') color = ENCABEZADO;
    return {
      posicion: new Vector3(celda.x, celda.y, celda.z),
      escala: new Vector3(celda.ancho, celda.alto, celda.fondo),
      color,
    };
  });
}

/** Oscuras abajo y encendidas arriba. */
function posesDeLasTorres(bloques: Bloque[]): Pose[] {
  return bloques.map((bloque) => {
    const color = BASE_TORRE.clone().lerp(VIOLETA, bloque.altura ** 2 * 0.8);
    if (bloque.cima) color.lerp(LAVANDA_VIVA, 0.5);
    return {
      posicion: new Vector3(bloque.x, bloque.y, bloque.z),
      escala: new Vector3(bloque.ancho, bloque.alto, bloque.fondo),
      color,
    };
  });
}

/** Cada cubo brilla con su propio color, no con uno común. */
function material(): MeshLambertMaterial {
  const mate = new MeshLambertMaterial({ emissive: new Color(0.32, 0.32, 0.32) });
  mate.onBeforeCompile = (programa) => {
    programa.fragmentShader = programa.fragmentShader.replace(
      'vec3 totalEmissiveRadiance = emissive;',
      'vec3 totalEmissiveRadiance = emissive * vColor.rgb;',
    );
  };
  return mate;
}

/** Un nodo brillante en cada extremo de la C. */
function crearNodos(): Mesh[] {
  const c = TRAZOS[0];
  const extremos = [c?.puntos.at(0), c?.puntos.at(-1)].filter((punto) => punto !== undefined);
  return extremos.map((punto) => {
    const nodo = new Mesh(
      new SphereGeometry(0.3, 24, 24),
      new MeshBasicMaterial({ color: new Color(1.1, 1, 1.5) }),
    );
    const [x, y] = aMundo(punto);
    nodo.position.set(x, y, 0);
    return nodo;
  });
}

export function crearCubos({ cubos: cantidad, columnas, calles, filas }: Calidad): Cubos {
  const azar = azarConSemilla(2026);
  const bloques = torres(cantidad, calles, filas, azar);
  const figuras: Record<Figura, Pose[]> = {
    isotipo: posesDelIsotipo(cantidad, azar),
    planilla: posesDeLaPlanilla(cantidad, columnas, azar),
    torres: posesDeLasTorres(bloques),
  };
  const desfases = figuras.isotipo.map(() => azar());
  const dispersos = figuras.isotipo.map(() => {
    const giro = azar() * Math.PI * 2;
    const inclinacion = Math.acos(2 * azar() - 1);
    const radio = 10 + azar() * 6;
    return new Vector3(
      radio * Math.sin(inclinacion) * Math.cos(giro),
      radio * Math.sin(inclinacion) * Math.sin(giro),
      radio * Math.cos(inclinacion) - 4,
    );
  });

  const grupo = new Group();
  const malla = new InstancedMesh(new BoxGeometry(1, 1, 1), material(), cantidad);
  malla.instanceMatrix.setUsage(DynamicDrawUsage);
  // Los cubos se mueven lejos de donde empiezan: no recortar por la caja inicial.
  malla.frustumCulled = false;
  const nodos = crearNodos();
  grupo.add(malla, ...nodos);

  const molde = new Object3D();
  const color = new Color();

  return {
    grupo,
    cimas: bloques
      .filter((bloque) => bloque.cima)
      .map((bloque) => new Vector3(bloque.x, bloque.y, bloque.z)),
    animar(tiempo, entrada, seccion, quieto) {
      const { desde, hasta, fraccion } = tramo(seccion);
      desfases.forEach((desfase, i) => {
        const a = figuras[desde][i] as Pose;
        const b = figuras[hasta][i] as Pose;
        const paso = mezcla(fraccion, desfase);
        // Cuánto de este cubo sigue en el isotipo: solo ahí flota.
        const enLaC = (desde === 'isotipo' ? 1 - paso : 0) + (hasta === 'isotipo' ? paso : 0);

        molde.position.lerpVectors(a.posicion, b.posicion, paso);
        // En el viaje de una figura a otra, cada uno sale un poco del plano.
        molde.position.z += Math.sin(paso * Math.PI) * (desfase - 0.5) * 2.5;
        if (!quieto) molde.position.y += Math.sin(tiempo * 0.8 + i) * 0.05 * enLaC;
        const hecho = llegada(entrada, desfase);
        if (hecho < 1) molde.position.lerpVectors(dispersos[i] as Vector3, molde.position, hecho);

        molde.scale.lerpVectors(a.escala, b.escala, paso);
        molde.rotation.set((1 - hecho) * (2 + i), (1 - hecho) * (4 + i), 0);
        molde.updateMatrix();
        malla.setMatrixAt(i, molde.matrix);
        malla.setColorAt(i, color.lerpColors(a.color, b.color, paso));
      });
      malla.instanceMatrix.needsUpdate = true;
      if (malla.instanceColor) malla.instanceColor.needsUpdate = true;

      const latido = quieto ? 1 : 1 + Math.sin(tiempo * 2) * 0.06;
      const tamano = llegada(entrada, 1) * latido * presencia(seccion, 'isotipo');
      for (const nodo of nodos) nodo.scale.setScalar(Math.max(0.001, tamano));
    },
  };
}
