/**
 * Sugerencia de instalar el panel como app. Chrome avisa con `beforeinstallprompt` (puede
 * llegar antes de iniciar sesión, por eso se guarda al cargar este módulo). Safari en
 * iPhone y iPad no tiene ese aviso: solo se le pueden mostrar los pasos.
 */
export type Sugerencia = 'ninguna' | 'boton' | 'pasos-iphone';

interface PedidoDeInstalacion extends Event {
  prompt(): Promise<void>;
}

/** Solo es una preferencia de este aparato; no guarda nada de la cuenta. */
const CLAVE_DESCARTE = 'corexa-instalar-descartado';
const DIAS_SIN_MOSTRAR = 30;

let pedido: PedidoDeInstalacion | null = null;
const oyentes = new Set<() => void>();
const avisar = () => {
  oyentes.forEach((oyente) => {
    oyente();
  });
};

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (evento) => {
    // Se muestra el aviso propio en vez del automático del navegador.
    evento.preventDefault();
    pedido = evento as PedidoDeInstalacion;
    avisar();
  });
  window.addEventListener('appinstalled', () => {
    pedido = null;
    avisar();
  });
}

function instalada(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** El iPad se presenta como Mac: se distingue porque tiene pantalla táctil. */
function esApple(): boolean {
  const agente = navigator.userAgent;
  return (
    /iPhone|iPad|iPod/.test(agente) ||
    (agente.includes('Macintosh') && navigator.maxTouchPoints > 1)
  );
}

function descartada(): boolean {
  try {
    const cuando = Number(localStorage.getItem(CLAVE_DESCARTE));
    return Date.now() - cuando < DIAS_SIN_MOSTRAR * 86_400_000;
  } catch {
    // Navegación privada sin almacenamiento: no se insiste.
    return true;
  }
}

export function sugerenciaActual(): Sugerencia {
  if (instalada() || descartada()) return 'ninguna';
  if (pedido !== null) return 'boton';
  return esApple() ? 'pasos-iphone' : 'ninguna';
}

export function suscribirse(oyente: () => void): () => void {
  oyentes.add(oyente);
  return () => {
    oyentes.delete(oyente);
  };
}

export function descartarSugerencia(): void {
  try {
    localStorage.setItem(CLAVE_DESCARTE, String(Date.now()));
  } catch {
    // Sin almacenamiento no hay nada que recordar.
  }
  avisar();
}

/** Abre la ventana de instalación del navegador; cada pedido sirve una sola vez. */
export async function instalar(): Promise<void> {
  const actual = pedido;
  pedido = null;
  await actual?.prompt();
  avisar();
}
