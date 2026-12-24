# Botón para pagar COREXA

Diseño del 2026-12-24, **aprobado por el usuario el mismo día**. El administrador de un gimnasio paga su mensualidad de COREXA con un botón, por Mercado Pago. El dinero llega a la cuenta de DevQuad y el pago queda registrado sin que nadie lo confirme.

No confundir con el pago en línea de los socios, donde el dinero va a la cuenta del gimnasio.

## 1. Para qué

Hoy cada gimnasio transfiere, avisa con "Ya transferí" y el superadmin revisa su banco y confirma. Con el botón ese trabajo desaparece en los pagos normales.

**No se hace ahora:** cobro automático, pagar varios meses, pagar con el botón el paso a Pro, boletas, facturas ni IVA.

**Sería un fracaso si** un pago no queda registrado ni a la vista, si un pago mueve la vigencia dos veces o si un gimnasio puede darse vigencia sin pagar.

## 2. Caminos considerados

| Camino | A favor | En contra |
| --- | --- | --- |
| **A. Botón para pagar (elegido por el usuario)** | Se registra solo; usa el pago único ya probado con dinero real; sirve también para el primer pago y para vencidos | El gimnasio tiene que acordarse de pagar |
| B. [Pago automático con tarjeta](2026-12-24-cobro-automatico-corexa-design.md) | Nadie se tiene que acordar | Mucho más trabajo: cambios de precio, tarjetas rechazadas y bajas. Postergado |
| C. Seguir solo con transferencia | Nada que construir | Confirmar cada pago a mano |

## 3. Lo que ve el gimnasio

Solo el administrador, en **Mi suscripción**. El acceso de soporte no puede pagar.

```
Próximo pago: $39.990 · cubre hasta el 25-02-2027
[ Pagar con Mercado Pago ]   [ Ya transferí ]
```

- Aprieta **Pagar con Mercado Pago**, paga allá y vuelve a COREXA, que consulta el pago y muestra el resultado.
- Si cierra la ventana antes de volver, el pago se registra igual, por el aviso de Mercado Pago o por la tarea horaria.
- La transferencia sigue disponible.
- El botón no aparece si está apagado, si la suscripción está suspendida o cancelada, o si hay una transferencia avisada o un pedido de Pro sin resolver, para no pagar dos veces.

## 4. Reglas de dinero

1. Se paga **un mes por vez**. El monto y la fecha hasta la que cubre los calcula la API, con las mismas reglas de la transferencia (`cobroDeSuscripcion`). El navegador no envía montos.
2. La comisión la absorbe COREXA. No se suma IVA.
3. El enlace de pago dura 60 minutos. El pago se registra con la **fecha en que se abrió**, para que cubra exactamente lo que se mostró aunque se apruebe después de medianoche.
4. Al confirmar se vuelve a calcular. Si el monto o la fecha ya no son los que se mostraron, o si cambian la cuenta o la moneda, el pago queda **Por revisar** y no mueve la vigencia.
5. Un segundo pago del mismo cobro, una devolución o un contracargo también quedan Por revisar. **Nada se devuelve ni se anula solo.**

## 5. Lo que ve el superadmin

- En **Planes comerciales**, la tarjeta **Pagos en línea de COREXA**: conectar su cuenta de Mercado Pago y un interruptor, **apagado por defecto**. No puede desconectar ni cambiar de cuenta con pagos en curso.
- Los pagos **Por revisar** de todos los gimnasios, con su motivo y **Marcar como resuelto**, que exige una nota. Si el pago debe contar, primero lo registra a mano como hoy.
- En los historiales, estos pagos dicen **Pagado en línea · Mercado Pago**.

## 6. Cómo se construye

- Módulo propio, `apps/api/src/modules/pago-corexa/`, con dos tablas: la cuenta de la plataforma (una fila, tokens cifrados) y los cobros de cada gimnasio. No se reutiliza `cobros_en_linea`, que depende de la membresía de un socio.
- Se reutilizan la conexión con Mercado Pago, el proveedor simulado y `registrarPagoSuscripcion`, que sigue siendo la única forma de extender una vigencia con un pago.
- `suscripciones` y `pagos_suscripcion` las escribe hoy solo el superadmin. Se agrega a la base un contexto propio (`app.corexa`) que solo usa este módulo del servidor. Los usuarios de un gimnasio siguen sin poder escribirlas.
- `pagos_suscripcion` acepta quedar sin "registrado por" **solo** si el pago es en línea (CHECK).
- Al aviso de Mercado Pago no se le cree nada: solo da un número de pago, que se consulta.
- Un gimnasio con cobros no se puede eliminar.

## 7. Antes de encenderlo

1. Comprobar que la cuenta de la plataforma se puede conectar. Si esa misma cuenta está conectada a un gimnasio de prueba, comprobar que conectarla aquí no le corta la autorización allá.
2. Un pago real propio con un gimnasio de prueba, pagado desde **otra** cuenta, y su devolución.
3. Revisar los requisitos tributarios y los documentos de estos pagos.
4. Revisar si los términos de uso deben mencionar esta forma de pago.

No depende de la prueba real del cobro automático a socios.

## 8. Detalles agregados al escribirlo

Van más allá de lo conversado y se confirman al revisar el plan: ocultar el botón también con un pedido de Pro pendiente (§3) y registrar el pago con la fecha en que se abrió (§4.3).

## 9. Lo que quedó distinto al construirlo

- **En revisión (§3, §5):** con un pago Por revisar que no llegó a registrarse no hay botón, la API responde 409 y Mi suscripción dice que no pague de nuevo. Una devolución, un contracargo o un segundo pago de un cobro ya registrado quedan Por revisar, pero no impiden pagar.
- **Botón (§3):** es el principal solo si debe pagar; al día es secundario. "Ya transferí" no es principal mientras se confirma o se revisa un pago. Si se vuelve sin número de pago y no se ve ninguno, se avisa y el botón vuelve. Si pagar responde 409, se recarga la suscripción.
- **Segundo pago (§4.5):** su número de operación va en el motivo, sin columna propia.
- **Resolver (§5):** exige además el motivo que se estaba viendo; si cambió, 409. Si un cobro se reabre y se resuelve otra vez, la nota nueva reemplaza a la anterior, que queda en la auditoría.
- **Cambiar o desconectar la cuenta (§5):** los cobros rechazados en plazo también cuentan como en curso. Si no se pudo renovar el acceso, los abiertos dejan de contar 2 horas después de vencer.
- **Tarea (§3):** además de los abiertos, busca por referencia los rechazados, registrados y por revisar de las últimas 48 horas. Corre en el horario de los recordatorios, no las 24 horas.
- **Recargar o volver (§3):** la vuelta con número de pago o aprobación se guarda en el navegador (`corexa.pago-corexa`, hasta 24 horas) y se vuelve a consultar; se borra con un resultado final o si el cobro no existe. Una cancelación no se guarda.
- **Sin poder comprobar (§3):** `revisar` devuelve además `consultado`. "No vimos un pago" solo sale si la última consulta llegó a Mercado Pago; si no, se pide no pagar de nuevo, sin botón, con "Comprobar de nuevo".
- **Avisos sin autorización (§3):** con la cuenta conectada pero sin token utilizable se responde 503 para que Mercado Pago repita; desconectada a propósito, 200.
- **Medios de pago (§3):** bajo el botón se dice que sirve cualquier tarjeta de crédito, débito o prepago; se puede pagar como invitado, sin cuenta de Mercado Pago, y no se acepta efectivo.
