// Lo que rodea a las torres: el piso, los avisos que suben desde cada una y las
// estelas de luz que vienen por el pasillo.

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  GridHelper,
  Group,
  LineBasicMaterial,
  LineSegments,
  Points,
  PointsMaterial,
  type Vector3,
} from 'three';
import type { Calidad } from './calidad.ts';
import { azarConSemilla } from './formas.ts';
import { presencia } from './recorrido.ts';

export interface Ambiente {
  grupo: Group;
  /** `tiempo` en segundos (0 si no debe moverse); `seccion` de la página. */
  animar: (tiempo: number, seccion: number) => void;
}

/** Geometría cuyos vértices se reescriben en cada cuadro. */
function puntosMoviles(vertices: number): { geometria: BufferGeometry; datos: BufferAttribute } {
  const datos = new BufferAttribute(new Float32Array(vertices * 3), 3);
  datos.setUsage(DynamicDrawUsage);
  const geometria = new BufferGeometry();
  geometria.setAttribute('position', datos);
  return { geometria, datos };
}

const brillante = { transparent: true, depthWrite: false, blending: AdditiveBlending };

export function crearAmbiente(
  { particulas, estelas }: Calidad,
  cimas: readonly Vector3[],
  fondo: number,
): Ambiente {
  const azar = azarConSemilla(7);

  const piso = new GridHelper(40, 80, 0x8b5cf6, 0x2e2366);
  piso.position.y = -2.42;
  piso.material.transparent = true;

  const avisos = Array.from({ length: particulas }, () => ({
    cima: cimas[Math.floor(azar() * cimas.length)] as Vector3,
    desfase: azar(),
    haciaX: (azar() - 0.5) * 2,
    haciaZ: 1 + azar() * 3,
  }));
  const suben = puntosMoviles(particulas);
  const colorAvisos = new PointsMaterial({ color: 0xe9e3ff, size: 0.11, ...brillante });
  const nube = new Points(suben.geometria, colorAvisos);

  const rayos = Array.from({ length: estelas }, () => ({
    x: (azar() < 0.5 ? -1 : 1) * (1.2 + azar() * 3),
    y: -2 + azar() * 5,
    desfase: azar(),
    largo: 0.8 + azar() * 1.6,
  }));
  const vienen = puntosMoviles(estelas * 2);
  const colorRayos = new LineBasicMaterial({ color: 0xc4b5fd, ...brillante });
  const lluvia = new LineSegments(vienen.geometria, colorRayos);

  // Cambian de lugar en cada cuadro: no recortar por la caja inicial.
  nube.frustumCulled = false;
  lluvia.frustumCulled = false;

  const grupo = new Group();
  grupo.add(piso, nube, lluvia);

  /** Las estelas recorren desde el fondo hasta pasar al lado de la cámara. */
  const largoDelViaje = 6 - fondo;

  return {
    grupo,
    animar(tiempo, seccion) {
      const cuanto = presencia(seccion, 'torres');
      grupo.visible = cuanto > 0.01;
      if (!grupo.visible) return;
      piso.material.opacity = 0.45 * cuanto;
      colorAvisos.opacity = 0.95 * cuanto;
      colorRayos.opacity = 0.7 * cuanto;

      avisos.forEach(({ cima, desfase, haciaX, haciaZ }, i) => {
        const vida = (tiempo * 0.35 + desfase) % 1;
        suben.datos.setXYZ(
          i,
          cima.x + haciaX * vida,
          cima.y + 0.2 + vida * 2.6,
          cima.z + haciaZ * vida,
        );
      });
      suben.datos.needsUpdate = true;

      rayos.forEach(({ x, y, desfase, largo }, i) => {
        const z = fondo + ((tiempo * 0.45 + desfase) % 1) * largoDelViaje;
        vienen.datos.setXYZ(i * 2, x, y, z);
        vienen.datos.setXYZ(i * 2 + 1, x, y, z - largo);
      });
      vienen.datos.needsUpdate = true;
    },
  };
}
