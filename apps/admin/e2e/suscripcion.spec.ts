import { expect, test, type Page } from '@playwright/test';
import { ADMIN_COSMOS, diaDeCobroHoy, entrar, irAlMenu } from './datos';

/** Con DIR_CAPTURAS definida, guarda una captura para revisar el diseño. */
async function capturar(page: Page, nombre: string): Promise<void> {
  if (process.env.DIR_CAPTURAS === undefined) return;
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.screenshot({ path: `${process.env.DIR_CAPTURAS}/${nombre}.png`, fullPage: true });
}

test('el administrador avisa que transfirió y el superadmin lo confirma', async ({ browser }) => {
  const plan = `Plan aviso ${String(Date.now())}`;
  // Distinta en cada corrida: con el mismo texto guardado, "Guardar datos" queda deshabilitado.
  const cuenta = `Cuenta corriente ${String(Date.now())}`;
  const superadmin = await (await browser.newContext()).newPage();
  const admin = await (await browser.newContext()).newPage();

  // El superadmin carga los datos para transferir, crea un plan y se lo asigna a Cosmos.
  await entrar(superadmin, 'superadmin@example.com');
  await irAlMenu(superadmin, 'Planes comerciales');
  await superadmin.getByRole('button', { name: 'Nuevo plan' }).click();
  const nuevoPlan = superadmin.getByRole('dialog');
  await nuevoPlan.getByLabel('Nombre del plan').fill(plan);
  await nuevoPlan.getByLabel('Precio mensual').fill('25000');
  await nuevoPlan.getByRole('button', { name: 'Guardar' }).click();
  await expect(superadmin.getByText(`${plan} se creó.`)).toBeVisible();
  await superadmin
    .getByLabel('Datos para transferir')
    .fill(`Banco Ejemplo\n${cuenta}\nDevQuad SpA`);
  await superadmin.getByRole('button', { name: 'Guardar datos' }).first().click();
  await expect(superadmin.getByText('Los datos para transferir se guardaron.')).toBeVisible();

  await irAlMenu(superadmin, 'Gimnasios');
  await superadmin.getByRole('link', { name: 'Abrir Gimnasio Cosmos' }).click();
  await superadmin.getByRole('button', { name: 'Asignar plan' }).click();
  const asignar = superadmin.getByRole('dialog');
  await asignar
    .getByLabel('Plan', { exact: true })
    .selectOption({ label: `${plan} · $25.000 al mes` });
  // Parte hoy y cobra el día de hoy: el primer pago son meses completos, no un tramo proporcional.
  await asignar.getByLabel('Día de cobro').fill(diaDeCobroHoy());
  await asignar.getByRole('button', { name: 'Guardar' }).click();
  await expect(superadmin.getByText('La suscripción se guardó.')).toBeVisible();

  // El administrador de Cosmos ve su plan y los datos, y avisa que transfirió.
  await entrar(admin, ADMIN_COSMOS);
  await irAlMenu(admin, 'Mi suscripción');
  await expect(admin.getByRole('heading', { name: 'Mi suscripción' })).toBeVisible();
  // Con un plan Pro activo, "Mi suscripción" compara su plan con el Pro: el nombre sale dos veces.
  await expect(admin.getByText(plan).first()).toBeVisible();
  await expect(admin.getByText(cuenta)).toBeVisible();
  await expect(admin.getByText('Sin período pagado')).toBeVisible();
  await capturar(admin, 'suscripcion-gimnasio');
  await admin.getByRole('button', { name: 'Ya transferí' }).click();
  const aviso = admin.getByRole('dialog');
  await aviso.getByLabel('Número de operación (opcional)').fill('OP-5521');
  await aviso.getByRole('button', { name: 'Enviar aviso' }).click();
  await expect(admin.getByText('Recibimos tu aviso. Confirmaremos tu pago.')).toBeVisible();
  await expect(admin.getByText(/Estamos confirmando tu pago/)).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Ya transferí' })).toHaveCount(0);

  // El superadmin lo ve primero, lo confirma y se registra el pago.
  await superadmin.reload();
  await expect(superadmin.getByRole('heading', { name: 'Avisó que transfirió' })).toBeVisible();
  await expect(superadmin.getByText('operación OP-5521')).toBeVisible();
  await capturar(superadmin, 'suscripcion-aviso');
  await superadmin.getByRole('button', { name: 'Confirmar y registrar pago' }).click();
  const confirmar = superadmin.getByRole('dialog');
  await expect(confirmar.getByLabel('Número de operación (opcional)')).toHaveValue('OP-5521');
  await confirmar.getByRole('button', { name: 'Confirmar y registrar pago' }).click();
  await expect(superadmin.getByText('El pago quedó confirmado y registrado.')).toBeVisible();
  await expect(superadmin.getByRole('heading', { name: 'Avisó que transfirió' })).toHaveCount(0);
  await expect(superadmin.getByText('$25.000 · 1 mes')).toBeVisible();

  // El administrador ve su mensualidad al día y el pago en su historial.
  await admin.reload();
  await expect(admin.getByText(/Pagado hasta el/).first()).toBeVisible();
  await expect(admin.getByText('$25.000 · 1 mes')).toBeVisible();
  await expect(admin.getByText(/Estamos confirmando tu pago/)).toHaveCount(0);
});

test('un aviso rechazado muestra el motivo y permite avisar de nuevo', async ({ browser }) => {
  const superadmin = await (await browser.newContext()).newPage();
  const admin = await (await browser.newContext()).newPage();
  await entrar(admin, ADMIN_COSMOS);
  await irAlMenu(admin, 'Mi suscripción');

  // Si la prueba anterior ya dejó el pago al día, el botón sigue disponible igual.
  await admin.getByRole('button', { name: 'Ya transferí' }).click();
  await admin.getByRole('dialog').getByLabel('Monto transferido').fill('20000');
  await admin.getByRole('dialog').getByRole('button', { name: 'Enviar aviso' }).click();
  await expect(admin.getByText(/Estamos confirmando tu pago/)).toBeVisible();

  await entrar(superadmin, 'superadmin@example.com');
  await superadmin.getByRole('button', { name: /Avisaron una transferencia/ }).click();
  await superadmin.getByRole('link', { name: 'Abrir Gimnasio Cosmos' }).click();
  await superadmin.getByRole('button', { name: 'Rechazar', exact: true }).click();
  const rechazo = superadmin.getByRole('dialog');
  await rechazo.getByLabel('Motivo').fill('No veo esa transferencia en mi banco');
  await rechazo.getByRole('button', { name: 'Rechazar', exact: true }).click();
  await expect(superadmin.getByText('El aviso quedó rechazado.')).toBeVisible();

  await admin.reload();
  await expect(admin.getByText(/No pudimos confirmar tu transferencia/)).toBeVisible();
  await expect(admin.getByText(/No veo esa transferencia en mi banco/)).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Ya transferí' })).toBeVisible();
});
