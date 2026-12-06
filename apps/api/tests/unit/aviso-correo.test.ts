import { AVISO_SOLICITUD } from '@corexa/shared';
import { describe, expect, it } from 'vitest';
import { armarCorreoDeAviso } from '../../src/modules/avisos/texto-correo.js';
import { rolesQueResuelven } from '../../src/modules/avisos/notificar.js';

const PANEL = 'https://app.example.com';

/** Datos que NUNCA deben aparecer: el aviso se ve con el celular bloqueado. */
const DATOS_DEL_SOCIO = [
  'Camila Fuentes',
  'Fuentes',
  '12.345.678-5',
  '12345678-5',
  '$25.000',
  '25.000',
];

function textosDelAviso(): string[] {
  const correo = armarCorreoDeAviso(PANEL);
  return [correo.asunto, correo.texto, correo.html, ...Object.values(AVISO_SOLICITUD)];
}

describe('lo que dicen el aviso y el correo', () => {
  it('no llevan nombre, monto, RUT ni motivo de nadie', () => {
    const todo = textosDelAviso().join('\n');
    for (const dato of DATOS_DEL_SOCIO) expect(todo).not.toContain(dato);
    expect(todo).not.toMatch(/\$\s?\d/);
    expect(todo).not.toMatch(/\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]/);
    expect(todo.toLowerCase()).not.toMatch(/pago\s+de|anular|anulación|motivo/);
  });

  it('el correo lleva un enlace a la bandeja y nada más del panel', () => {
    const correo = armarCorreoDeAviso(PANEL);
    expect(correo.texto).toContain(`${PANEL}/solicitudes`);
    expect(correo.html).toContain(`href="${PANEL}/solicitudes"`);
    expect(correo.asunto).toBe('Hay una solicitud por aprobar');
  });

  it('la función no recibe datos de socios: solo la dirección del panel', () => {
    expect(armarCorreoDeAviso).toHaveLength(1);
  });
});

describe('quién puede resolver cada tipo de solicitud', () => {
  it('hoy son el administrador y el staff, nunca el entrenador', () => {
    expect(rolesQueResuelven('anular_pago').sort()).toEqual(['admin', 'staff']);
    expect(rolesQueResuelven('autorizar_ingreso').sort()).toEqual(['admin', 'staff']);
  });
});
