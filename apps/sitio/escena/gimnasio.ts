// La barra olímpica al fondo del pasillo y los discos que flotan entre las torres.

import {
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  TorusGeometry,
  type Material,
} from 'three';
import type { Calidad } from './calidad.ts';
import { MEDIO_LARGO_BARRA, azarConSemilla, discos, type Disco } from './formas.ts';
import { presencia, suave } from './recorrido.ts';

export interface Gimnasio {
  grupo: Group;
  /** `tiempo` en segundos (0 si no debe moverse); `seccion` de la página. */
  animar: (tiempo: number, seccion: number) => void;
}

function materiales() {
  return {
    acero: new MeshStandardMaterial({
      color: 0xd8d4ea,
      metalness: 0.65,
      roughness: 0.28,
      emissive: 0x2a2640,
    }),
    goma: new MeshStandardMaterial({
      color: 0x2a1f5c,
      metalness: 0.35,
      roughness: 0.45,
      emissive: 0x1a0f45,
    }),
    // Lavanda, apenas sobre 1 en el azul para que el resplandor lo alcance.
    borde: new MeshBasicMaterial({ color: new Color(0xc4b5fd).multiplyScalar(1.2) }),
  };
}

type Materiales = ReturnType<typeof materiales>;

/** Cilindro acostado a lo largo del eje x. */
function cilindro(radio: number, largo: number, material: Material, lados = 40): Mesh {
  const malla = new Mesh(new CylinderGeometry(radio, radio, largo, lados), material);
  malla.rotation.z = Math.PI / 2;
  return malla;
}

/**
 * La barra, a lo ancho y centrada: tres discos por lado. Para cambiarla por un
 * modelo `.glb` basta con devolver aquí su escena, con el mismo largo.
 */
function crearBarra({ acero, goma, borde }: Materiales): Group {
  const barra = new Group();
  barra.add(cilindro(0.05, 4.6, acero));

  const largoManga = 1.05;
  const discosDeUnLado = [
    { radio: 1.05, grosor: 0.2, x: 1.55 },
    { radio: 0.82, grosor: 0.16, x: 1.76 },
    { radio: 0.6, grosor: 0.12, x: 1.92 },
  ];
  for (const lado of [-1, 1]) {
    const manga = cilindro(0.1, largoManga, acero);
    manga.position.x = lado * (MEDIO_LARGO_BARRA - largoManga / 2);
    const tope = cilindro(0.15, 0.12, borde);
    tope.position.x = lado * 1.38;
    barra.add(manga, tope);

    for (const { radio, grosor, x } of discosDeUnLado) {
      const disco = cilindro(radio, grosor, goma, 64);
      disco.position.x = lado * x;
      const centro = cilindro(0.18, grosor + 0.02, acero);
      centro.position.x = lado * x;
      const filo = new Mesh(new TorusGeometry(radio, 0.022, 8, 96), borde);
      filo.rotation.y = Math.PI / 2;
      filo.position.x = lado * (x + grosor / 2);
      barra.add(disco, centro, filo);
    }
  }
  return barra;
}

function crearDisco({ x, y, z, radio, aro }: Disco, { goma, borde }: Materiales): Group {
  const grupo = new Group();
  const cuerpo = new Mesh(new CylinderGeometry(radio, radio, 0.1, 48), goma);
  cuerpo.rotation.x = Math.PI / 2;
  grupo.add(cuerpo, new Mesh(new TorusGeometry(aro, 0.012, 6, 80), borde));
  grupo.position.set(x, y, z);
  return grupo;
}

export function crearGimnasio({ escalaBarra, discos: cantidad }: Calidad, fondo: number): Gimnasio {
  const material = materiales();

  const barra = crearBarra(material);
  const sitio = new Group();
  sitio.position.set(0, 0.35, fondo);
  sitio.add(barra);

  const sueltos = discos(cantidad, fondo, azarConSemilla(11)).map((datos) => ({
    datos,
    objeto: crearDisco(datos, material),
  }));

  const objetos = new Group();
  objetos.add(sitio, ...sueltos.map((disco) => disco.objeto));

  // Las luces quedan siempre en la escena y solo cambian de intensidad: sacarlas
  // obligaría a recompilar los materiales en pleno recorrido.
  const violeta = new PointLight(0x8b5cf6, 0, 12);
  violeta.position.set(0, 2, fondo + 3);
  const lavanda = new PointLight(0xc4b5fd, 0, 10);
  lavanda.position.set(0, -1, fondo + 2);

  const grupo = new Group();
  grupo.add(objetos, violeta, lavanda);

  return {
    grupo,
    animar(tiempo, seccion) {
      const cuanto = presencia(seccion, 'torres');
      violeta.intensity = 30 * cuanto;
      lavanda.intensity = 18 * cuanto;
      objetos.visible = cuanto > 0.01;
      if (!objetos.visible) return;

      const tamano = suave(cuanto * 1.4);
      sitio.scale.setScalar(escalaBarra * tamano);
      barra.rotation.y = tiempo * 0.35 + 0.5;
      barra.rotation.z = Math.sin(tiempo * 0.7) * 0.06;

      for (const { datos, objeto } of sueltos) {
        objeto.scale.setScalar(tamano);
        objeto.rotation.x = tiempo * datos.velocidad + datos.fase;
        objeto.rotation.y = tiempo * 0.2;
      }
    },
  };
}
