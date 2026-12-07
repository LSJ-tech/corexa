// El isotipo hecho de cubos (un solo InstancedMesh) con sus dos nodos.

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
import { TRAZOS, aMundo, azarConSemilla, isotipo, type Cubo } from './formas.ts';
import { llegada } from './recorrido.ts';

export interface Figura {
  grupo: Group;
  /** `tiempo` en segundos; `entrada` de 0 (disperso) a 1 (armado). */
  animar: (tiempo: number, entrada: number, quieto: boolean) => void;
}

const VIOLETA = new Color(0x8b5cf6);
const HONDO = new Color(0x4d3a8f);
// Sobre 1 para que el resplandor la alcance: es el núcleo luminoso de la figura.
const LAVANDA_VIVA = new Color(0xc4b5fd).multiplyScalar(1.05);

function colorDe(cubo: Cubo, azar: () => number): Color {
  if (cubo.trazo === 'barraClara') return LAVANDA_VIVA;
  if (cubo.trazo === 'barraVioleta') return VIOLETA;
  return VIOLETA.clone().lerp(HONDO, azar() * 0.8);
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

export function crearFigura(cantidad: number): Figura {
  const azar = azarConSemilla(2026);
  const cubos = isotipo(cantidad, azar);
  const desfases = cubos.map(() => azar());
  const dispersos = cubos.map(() => {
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
  const malla = new InstancedMesh(new BoxGeometry(1, 1, 1), material(), cubos.length);
  malla.instanceMatrix.setUsage(DynamicDrawUsage);
  // Los cubos se mueven lejos de donde empiezan: no recortar por la caja inicial.
  malla.frustumCulled = false;
  cubos.forEach((cubo, i) => {
    malla.setColorAt(i, colorDe(cubo, azar));
  });
  grupo.add(malla);

  // Un nodo brillante en cada extremo de la C.
  const c = TRAZOS[0];
  const extremos = [c?.puntos.at(0), c?.puntos.at(-1)].filter((punto) => punto !== undefined);
  const nodos = extremos.map((punto) => {
    const nodo = new Mesh(
      new SphereGeometry(0.3, 24, 24),
      new MeshBasicMaterial({ color: new Color(1.1, 1, 1.5) }),
    );
    const [x, y] = aMundo(punto);
    nodo.position.set(x, y, 0);
    grupo.add(nodo);
    return nodo;
  });

  const molde = new Object3D();
  const destino = new Vector3();

  return {
    grupo,
    animar(tiempo, entrada, quieto) {
      cubos.forEach((cubo, i) => {
        const flota = quieto ? 0 : Math.sin(tiempo * 0.8 + i) * 0.05;
        destino.set(cubo.x, cubo.y + flota, cubo.z);
        const hecho = llegada(entrada, desfases[i] ?? 0);
        molde.position.lerpVectors(dispersos[i] ?? destino, destino, hecho);
        molde.scale.setScalar(cubo.lado);
        molde.rotation.set((1 - hecho) * (2 + i), (1 - hecho) * (4 + i), 0);
        molde.updateMatrix();
        malla.setMatrixAt(i, molde.matrix);
      });
      malla.instanceMatrix.needsUpdate = true;

      const latido = quieto ? 1 : 1 + Math.sin(tiempo * 2) * 0.06;
      for (const nodo of nodos) {
        nodo.scale.setScalar(Math.max(0.001, llegada(entrada, 1) * latido));
      }
    },
  };
}
