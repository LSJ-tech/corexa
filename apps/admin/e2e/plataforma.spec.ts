import { expect, test, type Page } from '@playwright/test';
import { diaDeCobroHoy, entrar, irAlMenu } from './datos';

/** Con DIR_CAPTURAS definida, guarda una captura para revisar el diseño. */
async function capturar(page: Page, nombre: string, completa = true): Promise<void> {
  if (process.env.DIR_CAPTURAS === undefined) return;
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${nombre}.png`, fullPage: completa });
}

test('el superadmin vende un plan, registra y anula un pago, y suspende y reactiva un gimnasio', async ({
  page,
}) => {
  const sufijo = String(Date.now());
  const plan = `Plan E2E ${sufijo}`;
  const gimnasio = `Gimnasio comercial ${sufijo}`;
  await entrar(page, 'superadmin@example.com');

  // Un plan comercial.
  await irAlMenu(page, 'Planes comerciales');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const nuevoPlan = page.getByRole('dialog');
  await nuevoPlan.getByLabel('Nombre del plan').fill(plan);
  await nuevoPlan.getByLabel('Precio mensual').fill('30000');
  await nuevoPlan.getByLabel('Tope de socios (opcional)').fill('200');
  await nuevoPlan.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${plan} se creó.`)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: plan })).toBeVisible();

  // Un gimnasio nuevo.
  await irAlMenu(page, 'Gimnasios');
  await expect(page.getByText('Ingreso mensual')).toBeVisible();
  await page.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = page.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(gimnasio);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(`admin.${sufijo}@example.com`);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();
  await page.getByRole('button', { name: 'Listo' }).click();

  // Aparece sin plan, con su alerta, y se abre su página.
  const fila = page.getByRole('listitem').filter({ hasText: gimnasio });
  await expect(fila.getByText('Sin plan')).toBeVisible();
  await expect(fila.getByText('Aún no tiene un plan asignado.')).toBeVisible();
  await page.getByRole('link', { name: `Abrir ${gimnasio}` }).click();
  await expect(page.getByRole('heading', { name: gimnasio })).toBeVisible();

  // Le asigna el plan.
  await page.getByRole('button', { name: 'Asignar plan' }).click();
  const asignar = page.getByRole('dialog');
  await asignar
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $30.000 al mes` });
  // Parte hoy y cobra el día de hoy: el primer pago son meses completos, no un tramo proporcional.
  await asignar.getByLabel('Día de cobro').fill(diaDeCobroHoy());
  await asignar.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('La suscripción se guardó.')).toBeVisible();
  await expect(page.getByText('Sin período pagado')).toBeVisible();

  // Registra un pago por transferencia.
  await page.getByRole('button', { name: 'Registrar pago', exact: true }).click();
  const pago = page.getByRole('dialog');
  await expect(pago.getByText('Con este pago quedará pagado hasta el')).toBeVisible();
  await pago.getByLabel('Número de operación (opcional)').fill('OP-1234');
  await pago.getByRole('button', { name: 'Registrar pago' }).click();
  await expect(page.getByText('El pago quedó registrado.')).toBeVisible();
  await expect(page.getByText(/Pagado hasta el/).first()).toBeVisible();
  await expect(page.getByText('$30.000 · 1 mes')).toBeVisible();

  await capturar(page, 'plataforma-detalle');

  // Lo anula con motivo y el pago queda marcado, no borrado.
  await page.getByRole('button', { name: 'Anular el pago de $30.000' }).click();
  const anular = page.getByRole('dialog');
  await anular.getByLabel('Motivo').fill('Error de prueba');
  await anular.getByRole('button', { name: 'Anular pago' }).click();
  await expect(page.getByText('El pago quedó anulado.')).toBeVisible();
  await expect(page.getByText('Anulado: Error de prueba')).toBeVisible();

  // Suspende (cierra el acceso) y reactiva.
  await page.getByRole('button', { name: 'Suspender', exact: true }).click();
  const suspender = page.getByRole('dialog');
  await suspender.getByLabel('Motivo').fill('No pagó');
  await suspender.getByRole('button', { name: 'Suspender', exact: true }).click();
  await expect(page.getByText('La suscripción quedó suspendida.')).toBeVisible();
  await expect(page.getByText('Motivo de la suspensión')).toBeVisible();
  await expect(page.getByText('Acceso cerrado')).toBeVisible();

  await page.getByRole('button', { name: 'Reactivar', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reactivar', exact: true }).click();
  await expect(page.getByText('La suscripción quedó reactivada.')).toBeVisible();
  await expect(page.getByText('Acceso cerrado')).toHaveCount(0);

  // Con pagos a la plataforma, el gimnasio ya no se puede eliminar.
  await page.getByRole('button', { name: 'Eliminar gimnasio', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Eliminar gimnasio', exact: true })
    .click();
  await expect(page.getByText(/tiene pagos o cobros registrados con la plataforma/)).toBeVisible();

  await irAlMenu(page, 'Gimnasios');
  await expect(page.getByText('Ingreso mensual')).toBeVisible();
  await capturar(page, 'plataforma-lista', false);
  await irAlMenu(page, 'Planes comerciales');
  await capturar(page, 'plataforma-planes');
});

test('el primer pago de un gimnasio que empieza a mitad de mes es proporcional hasta el día de cobro', async ({
  page,
}) => {
  const sufijo = String(Date.now());
  const plan = `Plan proporcional ${sufijo}`;
  const gimnasio = `Gimnasio proporcional ${sufijo}`;
  await entrar(page, 'superadmin@example.com');

  await irAlMenu(page, 'Planes comerciales');
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  const nuevoPlan = page.getByRole('dialog');
  await nuevoPlan.getByLabel('Nombre del plan').fill(plan);
  await nuevoPlan.getByLabel('Precio mensual').fill('30000');
  await nuevoPlan.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(`${plan} se creó.`)).toBeVisible();

  await irAlMenu(page, 'Gimnasios');
  await page.getByRole('button', { name: 'Nuevo gimnasio' }).click();
  const alta = page.getByRole('dialog');
  await alta.getByLabel('Nombre del gimnasio').fill(gimnasio);
  await alta.getByLabel('Teléfono').fill('2 2345 6789');
  await alta.getByLabel('Nombre', { exact: true }).fill('Ana Admin');
  await alta.getByLabel('Correo').fill(`proporcional.${sufijo}@example.com`);
  await alta.getByRole('button', { name: 'Crear gimnasio' }).click();
  await page.getByRole('button', { name: 'Listo' }).click();
  await page.getByRole('link', { name: `Abrir ${gimnasio}` }).click();
  await expect(page.getByRole('heading', { name: gimnasio })).toBeVisible();

  // Empieza el 15 de enero y cobra el 25: el primer pago son 10 días, un tercio de la mensualidad.
  await page.getByRole('button', { name: 'Asignar plan' }).click();
  const asignar = page.getByRole('dialog');
  await asignar
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $30.000 al mes` });
  await expect(asignar.getByLabel('Fecha de inicio')).not.toHaveValue('');
  await expect(asignar.getByLabel('Día de cobro')).toHaveValue('25');
  await asignar.getByLabel('Fecha de inicio').fill('2026-01-15');
  await asignar.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('La suscripción se guardó.')).toBeVisible();
  await expect(page.getByText('El 25 de cada mes')).toBeVisible();

  // Antes de guardar, el pago muestra el monto y hasta cuándo cubre.
  await page.getByRole('button', { name: 'Registrar pago', exact: true }).click();
  const pago = page.getByRole('dialog');
  // Paga el mismo día que empieza: con un inicio ya pasado, el pago contaría desde hoy.
  await pago.getByLabel('Fecha de la transferencia').fill('2026-01-15');
  await expect(pago.getByText('Con este pago quedará pagado hasta el')).toContainText('25-01-2026');
  await expect(pago.getByText('Con este pago quedará pagado hasta el')).toContainText('$10.000');
  await expect(pago.getByText(/Vacío registra \$10\.000/)).toBeVisible();
  await pago.getByRole('button', { name: 'Registrar pago' }).click();
  await expect(page.getByText('El pago quedó registrado.')).toBeVisible();
  await expect(page.getByText('$10.000 · 1 mes')).toBeVisible();
  await expect(page.getByText(/pagado hasta el 25-01-2026/)).toBeVisible();
});
