import { expect, test, type Page } from '@playwright/test';
import { entrarComoAdmin, irAlMenu } from './datos';
import { entrenadorConSesion } from './entrenador';

/**
 * Solicitudes de planes y membresías (diseño 2026-12-05, etapa 3): el entrenador pide y el
 * administrador resuelve desde la bandeja. Corre en escritorio y en celular, con un solo
 * trabajador. Cada test deja el gimnasio como lo encontró (salvo el plan nuevo, de nombre único).
 */
const AVISO_PEDIDO = 'Pedimos la aprobación al administrador.';

/** El administrador abre una socia del seed desde la lista y deja la ficha abierta. */
async function abrirSocia(page: Page, nombre: RegExp): Promise<string> {
  await irAlMenu(page, 'Socios');
  await page.getByRole('link', { name: nombre }).click();
  await expect(page.getByRole('heading', { name: 'Asistencia' })).toBeVisible();
  return page.url();
}

async function irASolicitudes(page: Page): Promise<void> {
  await irAlMenu(page, 'Solicitudes');
  await expect(page.getByRole('heading', { name: 'Solicitudes', level: 1 })).toBeVisible();
}

test('el entrenador pide un plan nuevo y el administrador lo aprueba: aparece en Planes', async ({
  page,
  browser,
}) => {
  const nombre = `Plan E2E ${String(Date.now())}`;
  const motivo = `Lo piden varios socios ${String(Date.now())}`;
  await entrarComoAdmin(page);
  const entrenador = await entrenadorConSesion(page, browser);

  // La entrenadora no crea planes: pide la aprobación, con un motivo y sin elegir si queda activo.
  await irAlMenu(entrenador, 'Planes');
  await expect(entrenador.getByRole('heading', { name: 'Planes', level: 1 })).toBeVisible();
  await expect(entrenador.getByRole('button', { name: 'Nuevo plan', exact: true })).toHaveCount(0);
  await entrenador.getByRole('button', { name: 'Pedir plan nuevo' }).click();
  const pedido = entrenador.getByRole('dialog', { name: 'Pedir plan nuevo' });
  await expect(pedido.getByText('Plan activo')).toHaveCount(0);
  await pedido.getByLabel('Nombre').fill(nombre);
  await pedido.getByLabel('Precio').fill('$27.000');
  await pedido.getByLabel('Motivo').fill(motivo);
  await pedido.getByRole('button', { name: 'Pedir aprobación' }).click();
  await expect(entrenador.getByText(AVISO_PEDIDO)).toBeVisible();
  // El plan aún no existe: lo crea quien aprueba.
  await expect(entrenador.getByRole('heading', { name: nombre })).toHaveCount(0);

  await irASolicitudes(page);
  const suya = page.getByRole('listitem').filter({ hasText: motivo });
  await expect(suya).toContainText(`Crear el plan «${nombre}»`);
  await expect(suya).toContainText('$27.000 · 1 mes');
  await suya.getByRole('button', { name: 'Aprobar' }).click();
  await expect(page.getByText('Solicitud aprobada.')).toBeVisible();

  await irAlMenu(page, 'Planes');
  await expect(page.getByRole('heading', { name: nombre })).toBeVisible();
  await entrenador.context().close();
});

test('el entrenador pide un precio especial; el administrador ve el antes y el después y aprueba; la ficha lo muestra', async ({
  page,
  browser,
}) => {
  const motivo = `Convenio E2E ${String(Date.now())}`;
  await entrarComoAdmin(page);
  const entrenador = await entrenadorConSesion(page, browser);
  const ficha = await abrirSocia(page, /Francisca Espinoza/);

  await entrenador.goto(ficha);
  await expect(entrenador.getByRole('button', { name: 'Poner precio especial' })).toHaveCount(0);
  await entrenador.getByRole('button', { name: 'Pedir precio especial' }).click();
  const pedido = entrenador.getByRole('dialog', { name: 'Pedir precio especial' });
  await pedido.getByLabel('Precio especial').fill('20000');
  await pedido.getByLabel('Motivo').fill(motivo);
  await pedido.getByRole('button', { name: 'Pedir aprobación' }).click();
  await expect(entrenador.getByText(AVISO_PEDIDO)).toBeVisible();
  // La ficha no cambia hasta que se apruebe.
  await expect(entrenador.getByText(motivo)).toHaveCount(0);

  await irASolicitudes(page);
  const suya = page.getByRole('listitem').filter({ hasText: motivo });
  await expect(suya).toContainText('Precio especial de $20.000 para Francisca Espinoza');
  await expect(suya).toContainText(/Plan .+: \$[\d.]+\. Hoy paga \$[\d.]+\./);
  await suya.getByRole('button', { name: 'Aprobar' }).click();
  await expect(page.getByText('Solicitud aprobada.')).toBeVisible();

  await page.goto(ficha);
  await expect(page.getByText(motivo)).toBeVisible();
  // Se deja a la socia como estaba.
  await page.getByRole('button', { name: 'Quitar' }).click();
  await page.getByRole('button', { name: 'Sí, quitar' }).click();
  await expect(page.getByText(motivo)).toHaveCount(0);
  await entrenador.context().close();
});

test('el entrenador pide congelar; el administrador rechaza con motivo y ella lo ve en Mis solicitudes', async ({
  page,
  browser,
}) => {
  const motivo = `Viaje de trabajo ${String(Date.now())}`;
  await entrarComoAdmin(page);
  const entrenador = await entrenadorConSesion(page, browser);
  const ficha = await abrirSocia(page, /Sebastián Soto/);

  await entrenador.goto(ficha);
  await expect(entrenador.getByRole('button', { name: 'Congelar membresía' })).toHaveCount(0);
  await entrenador.getByRole('button', { name: 'Pedir congelar' }).click();
  const pedido = entrenador.getByRole('dialog', { name: 'Pedir congelar la membresía' });
  await pedido.getByLabel('Motivo').fill(motivo);
  await pedido.getByRole('button', { name: 'Pedir aprobación' }).click();
  await expect(entrenador.getByText(AVISO_PEDIDO)).toBeVisible();

  await irASolicitudes(page);
  const suya = page.getByRole('listitem').filter({ hasText: motivo });
  await expect(suya).toContainText(/Congelar la membresía de Sebastián Soto desde el/);
  await expect(suya).toContainText('al reactivar se corre por los días congelados');
  await suya.getByRole('button', { name: 'Rechazar', exact: true }).click();
  const rechazo = page.getByRole('dialog', { name: '¿Rechazar esta solicitud?' });
  await rechazo.getByLabel('Motivo del rechazo').fill('Todavía le quedan días de gracia');
  await rechazo.getByRole('button', { name: 'Rechazar solicitud' }).click();
  await expect(page.getByText('Solicitud rechazada.')).toBeVisible();

  // La membresía sigue activa y la entrenadora ve el rechazo con su motivo.
  await page.goto(ficha);
  await expect(page.getByRole('button', { name: 'Congelar membresía' })).toBeVisible();
  await irAlMenu(entrenador, 'Solicitudes');
  await entrenador.getByRole('button', { name: 'Resueltas' }).click();
  const resuelta = entrenador.getByRole('listitem').filter({ hasText: motivo });
  await expect(resuelta).toContainText('Rechazada');
  await expect(resuelta).toContainText('Motivo del rechazo: Todavía le quedan días de gracia');
  await entrenador.context().close();
});
