import { MENSAJES_WHATSAPP, type FuncionPlan } from '@corexa/shared';
import { randomUUID } from 'node:crypto';
import type { ConexionBD } from '../../src/lib/db/index.js';
import { cifrar } from '../../src/lib/cifrado.js';
import type { EnvioWhatsapp } from '../../src/modules/whatsapp/canal-gimnasio.js';
import { ProveedorWhatsappSimulado } from '../../src/modules/whatsapp/simulado.js';
import { CLAVE_CIFRADO_PRUEBA, ORIGEN_PANEL } from './config.js';
import { crearCuentaWhatsapp } from './fabricas.js';

/** Un gimnasio con WhatsApp listo para enviar, con datos inventados. Nunca se llama a Meta. */
type ClientePrisma = ConexionBD['prisma'];

export function envioWhatsappDePrueba(
  proveedor = new ProveedorWhatsappSimulado(),
): EnvioWhatsapp & { proveedor: ProveedorWhatsappSimulado } {
  return { proveedor, clave: CLAVE_CIFRADO_PRUEBA, appUrl: ORIGEN_PANEL };
}

/** Deja al gimnasio con un plan comercial que trae esas funciones. */
export async function darFunciones(
  prisma: ClientePrisma,
  gimnasioId: string,
  funciones: FuncionPlan[],
): Promise<void> {
  const plan = await prisma.planComercial.create({
    data: { nombre: `Plan ${randomUUID().slice(0, 8)}`, precioMensual: 30_000, funciones },
  });
  await prisma.suscripcion.upsert({
    where: { gimnasioId },
    create: { gimnasioId, planId: plan.id, precioMensual: 30_000 },
    update: { planId: plan.id },
  });
}

/** Plan con la función, cuenta conectada y encendida, y los mensajes aprobados. */
export async function conectarWhatsapp(
  prisma: ClientePrisma,
  gimnasioId: string,
  opciones: { funciones?: FuncionPlan[]; aprobados?: readonly string[] } = {},
) {
  await darFunciones(prisma, gimnasioId, opciones.funciones ?? ['whatsapp_automatico']);
  const creada = await crearCuentaWhatsapp(prisma, gimnasioId, { encendida: true });
  const token = `clave-ficticia-${randomUUID()}`;
  const cuenta = await prisma.cuentaWhatsapp.update({
    where: { id: creada.id },
    data: { tokenCifrado: cifrar(token, CLAVE_CIFRADO_PRUEBA) },
  });
  const aprobados = opciones.aprobados ?? MENSAJES_WHATSAPP.map((mensaje) => mensaje.nombre);
  await prisma.mensajeWhatsapp.createMany({
    data: aprobados.map((nombre) => ({
      gimnasioId,
      nombre,
      estado: 'aprobado',
      categoria: 'UTILITY',
    })),
  });
  return { cuenta, token, phoneNumberId: cuenta.phoneNumberId ?? '' };
}
