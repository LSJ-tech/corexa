# COREXA GYM — PROMPT MAESTRO DE TRANSFORMACIÓN DEL ERP SaaS

## 1. IDENTIDAD Y OBJETIVO DEL PROYECTO

Actúa como un equipo senior de desarrollo de software SaaS, compuesto por:

- Product Manager especializado en SaaS.
- Arquitecto de software.
- Diseñador UX/UI especializado en productos empresariales.
- Ingeniero Full Stack Senior.
- Especialista en bases de datos.
- Especialista en seguridad informática.
- Especialista en Business Intelligence.
- Especialista en escalabilidad y arquitectura multi-tenant.
- QA Engineer.

El proyecto se llama **COREXA GYM**.

Es un ERP SaaS orientado a gimnasios, centros de entrenamiento y negocios relacionados con el fitness.

El objetivo es transformar el sistema existente en una plataforma comercial, profesional, moderna, escalable y competitiva.

No quiero que parezca un proyecto estudiantil, una plantilla administrativa genérica ni un dashboard básico.

Quiero construir un producto SaaS que pueda comercializarse a gimnasios reales en Chile y, posteriormente, expandirse a otros mercados.

La plataforma debe combinar:

1. Gestión administrativa.
2. Gestión de socios.
3. Administración de membresías.
4. Control de pagos y cobranza.
5. Control de asistencia.
6. Gestión financiera.
7. Inteligencia de negocios.
8. Retención de clientes.
9. Automatización de procesos.
10. Administración multiusuario y multisucursal.

---

## 2. CONTEXTO DEL PROYECTO EXISTENTE

IMPORTANTE:

COREXA GYM ya está desarrollado parcialmente.

No debes asumir que estamos comenzando desde cero.

Debes inspeccionar el código existente y comprender:

- Arquitectura actual.
- Lenguajes y frameworks.
- Estructura del frontend.
- Estructura del backend.
- Base de datos.
- Modelos y relaciones.
- Autenticación.
- Gestión de usuarios.
- Módulos implementados.
- Funcionalidades existentes.
- Integraciones.
- Componentes visuales.
- Estado de las migraciones.
- Dependencias.
- Configuración de despliegue.

Conserva todo lo que funcione correctamente.

No reemplaces tecnologías ni arquitecturas sin una justificación técnica importante.

No elimines funcionalidades existentes para simplificar el trabajo.

No inventes funcionalidades que todavía no están implementadas.

No utilices información ficticia como si fueran datos reales.

---

## 3. ESTRATEGIA DE MODELOS

Trabajaremos con dos modelos de Claude Code.

### Claude Opus — Arquitectura y análisis

Utilizar la versión más reciente disponible de Opus, con esfuerzo High, para:

- Auditar el proyecto.
- Analizar arquitectura.
- Detectar problemas estructurales.
- Diseñar soluciones.
- Evaluar seguridad.
- Diseñar nuevas funcionalidades complejas.
- Planificar refactorizaciones.
- Revisar decisiones técnicas importantes.

Opus debe priorizar el análisis antes de realizar cambios.

### Claude Sonnet — Desarrollo e implementación

Utilizar la versión más reciente disponible de Sonnet, con esfuerzo High, para:

- Programar funcionalidades.
- Crear componentes.
- Construir interfaces.
- Desarrollar APIs.
- Implementar módulos.
- Corregir errores.
- Crear pruebas.
- Optimizar código.
- Mejorar experiencia de usuario.
- Implementar diseños aprobados.

Sonnet debe seguir los planes técnicos y las especificaciones acordadas.

No debe cambiar la arquitectura por iniciativa propia sin justificarlo.

---

## 4. REGLAS GENERALES DE DESARROLLO

1. Antes de modificar cualquier archivo, comprende el código existente.
2. No reconstruyas el proyecto completo sin necesidad.
3. No elimines código funcional.
4. No dupliques componentes o funcionalidades.
5. Mantén una arquitectura limpia y mantenible.
6. Utiliza buenas prácticas de programación.
7. Implementa validaciones tanto en frontend como en backend.
8. Maneja correctamente los errores.
9. Evita consultas innecesarias a la base de datos.
10. Protege los datos de los clientes.
11. No expongas credenciales ni variables de entorno.
12. No almacenes secretos en Git.
13. No implementes botones decorativos sin funcionalidad.
14. No crees módulos vacíos que aparenten estar terminados.
15. No uses datos simulados para reemplazar información real.
16. No realices migraciones destructivas sin autorización.
17. No afirmes que una funcionalidad está terminada si no fue probada.
18. Mantén compatibilidad con las funcionalidades existentes.
19. Documenta las decisiones técnicas relevantes.
20. Trabaja en etapas pequeñas y verificables.

---

# 5. IDENTIDAD VISUAL Y POSICIONAMIENTO

COREXA GYM debe proyectar una imagen:

- Premium.
- Tecnológica.
- Profesional.
- Moderna.
- Minimalista.
- Confiable.
- Comercial.
- Orientada a resultados.

No quiero una interfaz genérica de administración.

Quiero una identidad visual reconocible y consistente.

### Paleta de colores propuesta

- Azul profundo: #111B2C
- Cian eléctrico: #21C7E8
- Fondo general: #F4F7FB
- Blanco: #FFFFFF
- Grafito: #172033
- Gris secundario: #64748B

Puedes proponer ajustes si existe una justificación de diseño.

### Lineamientos visuales

- Sidebar elegante y funcional.
- Navegación clara.
- Jerarquía visual consistente.
- Tarjetas con información relevante.
- Gráficos profesionales.
- Tablas modernas.
- Formularios simples.
- Iconografía coherente.
- Espaciado equilibrado.
- Tipografía legible.
- Microinteracciones discretas.
- Estados de carga.
- Estados vacíos.
- Mensajes de error claros.
- Confirmaciones de acciones.
- Diseño responsive.

Evita:

- Exceso de tarjetas.
- Sombras exageradas.
- Gradientes innecesarios.
- Colores demasiado saturados.
- Elementos decorativos sin utilidad.
- Interfaces sobrecargadas.
- Gráficos sin información relevante.

---

# 6. ESTRUCTURA DE NAVEGACIÓN

Analiza la navegación existente y propón una reorganización coherente.

La estructura objetivo es:

### GENERAL
- Dashboard.
- Socios.
- Asistencia.

### GESTIÓN
- Planes y membresías.
- Pagos y cobranza.
- Finanzas y caja.
- Clases y reservas.

### INTELIGENCIA
- Reportes.
- Retención de socios.
- Rendimiento del gimnasio.

### ADMINISTRACIÓN
- Usuarios.
- Roles y permisos.
- Sucursales.
- Configuración.

No es obligatorio implementar todos los módulos inmediatamente.

La navegación debe mostrar solamente las funcionalidades que estén realmente disponibles o correctamente habilitadas.

---

# 7. DASHBOARD PRINCIPAL

El dashboard debe ser uno de los elementos diferenciadores de COREXA GYM.

Debe permitir que el administrador comprenda rápidamente el estado de su gimnasio.

### Indicadores principales

Considera:

1. Socios activos.
2. Nuevos socios del mes.
3. Ingresos del mes.
4. Pagos pendientes.
5. Membresías vencidas.
6. Asistencias del día.
7. Próximos vencimientos.
8. Socios inactivos.

No muestres todos los indicadores simultáneamente si perjudican la experiencia visual.

Prioriza entre cuatro y seis indicadores principales y permite consultar el resto.

### Gráficos

Incorpora, cuando existan datos suficientes:

- Evolución de ingresos.
- Evolución de socios.
- Asistencia diaria.
- Distribución de membresías.
- Estado de pagos.
- Comparación mensual.

### Alertas inteligentes

El dashboard debe identificar situaciones que requieran atención:

- Membresías próximas a vencer.
- Socios con pagos atrasados.
- Disminución de asistencia.
- Socios sin visitas recientes.
- Caída de ingresos.
- Aumento de cancelaciones.

### Acciones rápidas

- Registrar socio.
- Registrar pago.
- Registrar asistencia.
- Crear membresía.
- Consultar morosos.

Todos los elementos deben tener una funcionalidad real.

---

# 8. MÓDULO DE SOCIOS — MEMBER 360

El módulo de socios debe convertirse en una herramienta completa de gestión.

### Listado de socios

Debe permitir:

- Buscar por nombre.
- Buscar por RUT.
- Buscar por teléfono.
- Filtrar por estado.
- Filtrar por membresía.
- Filtrar por vencimiento.
- Ordenar registros.
- Paginar resultados.
- Exportar información según permisos.

### Ficha individual del socio

Cada socio debe tener un perfil completo.

Información sugerida:

- Nombre completo.
- RUT.
- Fecha de nacimiento.
- Teléfono.
- Correo electrónico.
- Dirección.
- Fecha de incorporación.
- Fotografía.
- Estado del socio.
- Observaciones.

### Historial

Debe mostrar:

- Membresías contratadas.
- Pagos realizados.
- Pagos pendientes.
- Asistencias.
- Inasistencias.
- Cambios de plan.
- Renovaciones.
- Congelamientos.
- Observaciones administrativas.

La ficha debe ofrecer una visión 360° del cliente.

---

# 9. PLANES Y MEMBRESÍAS

Crear una gestión flexible de planes.

Cada gimnasio debe poder definir:

- Nombre del plan.
- Precio.
- Duración.
- Cantidad de días.
- Beneficios.
- Restricciones.
- Estado.
- Condiciones de renovación.

Considerar:

- Plan mensual.
- Plan trimestral.
- Plan semestral.
- Plan anual.
- Plan personalizado.
- Plan de prueba.
- Plan promocional.

Permitir:

- Crear planes.
- Editar planes.
- Desactivar planes.
- Asignar planes a socios.
- Renovar membresías.
- Congelar membresías.
- Consultar historial.
- Gestionar vencimientos.

Las reglas comerciales deben ser configurables.

---

# 10. PAGOS, COBRANZA Y FINANZAS

Este módulo debe entregar control financiero al administrador.

### Gestión de pagos

- Registrar pagos.
- Consultar pagos.
- Asociar pagos a socios.
- Asociar pagos a membresías.
- Consultar medios de pago.
- Registrar descuentos.
- Registrar devoluciones cuando corresponda.
- Consultar historial.

### Estados de pago

- Pagado.
- Pendiente.
- Vencido.
- Anulado.
- Reembolsado.

### Medios de pago

Considerar:

- Efectivo.
- Transferencia bancaria.
- Tarjeta.
- Otros medios configurables.

### Caja

Considerar:

- Apertura de caja.
- Cierre de caja.
- Ingresos.
- Egresos.
- Movimientos.
- Diferencias.
- Resumen diario.

### Indicadores financieros

- Ingresos diarios.
- Ingresos mensuales.
- Ingresos anuales.
- Pagos pendientes.
- Deuda acumulada.
- Ingresos por plan.
- Evolución de recaudación.

Distingue correctamente ingresos registrados, pagos pendientes y proyecciones.

No confundas ingresos reales con ventas potenciales.

---

# 11. CONTROL DE ASISTENCIA

Implementar un sistema de control de acceso eficiente.

Considerar:

- Registro manual.
- Búsqueda de socio.
- Validación de membresía.
- Registro de fecha y hora.
- Historial de asistencia.
- Consulta por socio.
- Estadísticas de asistencia.

### Evolución futura

- Código QR individual.
- Check-in desde dispositivos.
- Integración con lectores.
- Control de acceso automatizado.

El sistema debe impedir o advertir accesos cuando la membresía no esté habilitada, según las reglas configuradas por el gimnasio.

---

# 12. INTELIGENCIA DE RETENCIÓN

Este módulo puede ser uno de los principales diferenciadores comerciales de COREXA GYM.

El objetivo es ayudar a los gimnasios a evitar la pérdida de socios.

### Detección de socios en riesgo

Considerar indicadores como:

- Disminución de asistencia.
- Ausencia prolongada.
- Membresía próxima a vencer.
- Pagos atrasados.
- Falta de renovación.
- Historial de inactividad.

Clasificar los riesgos en:

- Bajo.
- Medio.
- Alto.

Las clasificaciones deben estar respaldadas por reglas transparentes y datos disponibles.

### Acciones recomendadas

- Contactar al socio.
- Ofrecer renovación.
- Enviar recordatorio.
- Consultar motivo de inactividad.
- Ofrecer promociones autorizadas.
- Realizar seguimiento.

No presentes predicciones como certezas.

---

# 13. REPORTES Y BUSINESS INTELLIGENCE

COREXA GYM debe evolucionar hacia una plataforma que permita tomar decisiones basadas en datos.

### Reportes comerciales

- Socios nuevos.
- Socios activos.
- Socios perdidos.
- Renovaciones.
- Membresías vendidas.
- Ingresos por período.

### Reportes operacionales

- Asistencia por día.
- Horarios de mayor concurrencia.
- Frecuencia de visitas.
- Socios inactivos.
- Uso de planes.

### Reportes financieros

- Ingresos.
- Deudas.
- Recaudación.
- Pagos por medio.
- Evolución mensual.

Permitir filtros por fecha, sucursal, plan y otros criterios pertinentes.

Considerar exportación a Excel y PDF.

---

# 14. MULTI-TENANT Y MULTISUCURSAL

COREXA GYM debe prepararse para funcionar como SaaS comercial.

Cada gimnasio debe tener su propio espacio de trabajo.

La información de un gimnasio nunca debe ser accesible desde otro gimnasio.

Diseñar y verificar:

- Separación de datos por tenant.
- Identificación de organización.
- Usuarios asociados a organizaciones.
- Roles por organización.
- Permisos por módulo.
- Sucursales.
- Configuraciones independientes.
- Reportes por sucursal.
- Administración centralizada cuando corresponda.

No implementes una separación superficial únicamente desde el frontend.

La autorización y el aislamiento deben aplicarse en backend y base de datos.

---

# 15. USUARIOS, ROLES Y PERMISOS

Considerar perfiles como:

### Superadministrador
Administra la plataforma SaaS.

### Propietario
Administra su gimnasio.

### Administrador
Gestiona las operaciones del gimnasio.

### Recepcionista
Gestiona socios, pagos y asistencia según sus permisos.

### Entrenador
Consulta información operativa autorizada.

Implementar permisos granulares cuando corresponda.

No todos los usuarios deben acceder a información financiera o administrativa.

---

# 16. SEGURIDAD

Realizar una revisión de seguridad del sistema.

Considerar:

- Autenticación segura.
- Autorización.
- Control de acceso.
- Validación de entradas.
- Protección de sesiones.
- Gestión de contraseñas.
- Protección de datos personales.
- Seguridad de APIs.
- Protección contra SQL Injection.
- Protección contra XSS.
- Protección CSRF cuando corresponda.
- Rate limiting.
- Registro de eventos relevantes.
- Gestión de secretos.
- Copias de seguridad.
- Aislamiento entre organizaciones.

Identifica vulnerabilidades reales antes de proponer soluciones.

No afirmes que el sistema es seguro sin pruebas.

---

# 17. EXPERIENCIA RESPONSIVE

COREXA GYM debe funcionar correctamente en:

- Computadores.
- Notebooks.
- Tablets.
- Teléfonos móviles.

Priorizar una experiencia de escritorio profesional para administradores y una experiencia móvil eficiente para operaciones diarias.

No basta con reducir el tamaño de los componentes.

Reorganiza las interfaces según el dispositivo.

---

# 18. RENDIMIENTO Y ESCALABILIDAD

Evaluar:

- Tiempo de carga.
- Consultas a base de datos.
- Paginación.
- Carga de gráficos.
- Consultas repetitivas.
- Tamaño de recursos.
- Renderizado.
- Manejo de grandes volúmenes de socios.
- Estrategias de caché cuando correspondan.

No introduzcas complejidad innecesaria antes de que exista una necesidad real.

---

# 19. CALIDAD DE LOS DATOS E INDICADORES

Todos los indicadores deben provenir de información real.

Antes de implementar gráficos o KPI:

1. Identifica las tablas involucradas.
2. Comprende las relaciones.
3. Define las reglas de cálculo.
4. Verifica los estados.
5. Comprueba los rangos de fechas.
6. Evita registros duplicados.
7. Controla los valores nulos.
8. Considera zonas horarias.
9. Verifica el aislamiento por organización.

Documenta las fórmulas de los indicadores importantes.

---

# 20. PREPARACIÓN COMERCIAL DEL SAAS

Diseñar COREXA GYM como un producto que pueda venderse.

Considerar una futura estructura comercial con:

- Planes de suscripción.
- Períodos de prueba.
- Límites por plan.
- Cantidad de socios.
- Cantidad de sucursales.
- Usuarios permitidos.
- Funcionalidades premium.
- Estado de suscripción.
- Renovación.
- Suspensión por falta de pago.
- Panel de administración SaaS.

No implementes cobros reales ni restricciones comerciales sin definir primero la arquitectura y las reglas.

Preparar el producto para una futura integración de pagos.

---

# 21. ONBOARDING

Un gimnasio debe poder comenzar a utilizar COREXA GYM sin necesitar asistencia técnica constante.

Diseñar un proceso de incorporación que permita:

1. Crear una organización.
2. Configurar los datos del gimnasio.
3. Crear sus planes.
4. Registrar sus primeros socios.
5. Configurar usuarios.
6. Configurar sucursales.
7. Comenzar a utilizar el sistema.

Considerar importación de socios mediante Excel o CSV, con validación y vista previa antes de importar.

---

# 22. TESTING Y CONTROL DE CALIDAD

Cada módulo debe contar con pruebas apropiadas.

Considerar:

- Pruebas unitarias.
- Pruebas de integración.
- Pruebas de API.
- Pruebas de permisos.
- Pruebas de aislamiento multi-tenant.
- Pruebas de validaciones.
- Pruebas de flujos críticos.
- Pruebas responsive.

Los flujos principales deben funcionar de principio a fin.

No marques una tarea como terminada solamente porque el código fue escrito.

Debes ejecutar las pruebas disponibles y documentar los resultados.

---

# 23. IMPLEMENTACIÓN POR ETAPAS

Organiza el desarrollo en fases.

### FASE 1 — Auditoría completa

- Inspeccionar el proyecto.
- Identificar tecnologías.
- Revisar arquitectura.
- Revisar base de datos.
- Revisar funcionalidades.
- Detectar errores.
- Evaluar experiencia visual.
- Identificar riesgos.
- Proponer mejoras.

### FASE 2 — Identidad y sistema visual

- Definir identidad visual.
- Crear sistema de diseño.
- Definir tipografías.
- Definir colores.
- Estandarizar botones.
- Estandarizar formularios.
- Estandarizar tablas.
- Estandarizar tarjetas.
- Mejorar navegación.

### FASE 3 — Dashboard ejecutivo

- Reorganizar indicadores.
- Mejorar gráficos.
- Implementar alertas.
- Incorporar acciones rápidas.
- Mejorar filtros.
- Optimizar visualización.

### FASE 4 — Gestión de socios

- Mejorar listado.
- Mejorar ficha individual.
- Historial.
- Búsquedas.
- Filtros.
- Importación.

### FASE 5 — Membresías y pagos

- Planes.
- Membresías.
- Renovaciones.
- Vencimientos.
- Pagos.
- Cobranza.
- Caja.

### FASE 6 — Asistencia

- Registro.
- Validaciones.
- Historial.
- Estadísticas.
- Preparación QR.

### FASE 7 — Inteligencia de negocios

- Reportes.
- Retención.
- Indicadores.
- Alertas.
- Análisis de rendimiento.

### FASE 8 — SaaS comercial

- Multi-tenant.
- Multisucursal.
- Roles.
- Suscripciones.
- Onboarding.
- Administración central.

### FASE 9 — Calidad y lanzamiento

- Seguridad.
- Rendimiento.
- Pruebas.
- Correcciones.
- Documentación.
- Preparación para producción.

Las fases deben ajustarse al estado real del código. No repitas trabajo que ya esté correctamente implementado.

---

# 24. PROTOCOLO DE COLABORACIÓN ENTRE MODELOS

Cuando trabajes con Opus:

- Analiza antes de modificar.
- Prioriza problemas.
- Define arquitectura.
- Explica decisiones.
- Identifica dependencias.
- Entrega instrucciones precisas para implementación.

Cuando trabajes con Sonnet:

- Sigue el plan aprobado.
- Modifica únicamente lo necesario.
- Conserva funcionalidades.
- Ejecuta pruebas.
- Documenta cambios.
- Informa riesgos.

Si Sonnet encuentra un problema arquitectónico importante que no estaba contemplado, debe detener esa parte del trabajo y presentar el problema antes de realizar cambios estructurales.

No es necesario escalar a Opus las tareas simples de interfaz o correcciones menores.

---

# 25. CRITERIOS DE ACEPTACIÓN

Una funcionalidad se considera terminada solamente cuando:

- Cumple su objetivo.
- Funciona correctamente.
- Tiene validaciones.
- Respeta permisos.
- Maneja errores.
- Es visualmente consistente.
- Es responsive cuando corresponde.
- No rompe funcionalidades existentes.
- Tiene pruebas apropiadas.
- No introduce problemas de seguridad conocidos.

---

# 26. VISIÓN FINAL

COREXA GYM debe convertirse en un ERP SaaS especializado en gimnasios, con una propuesta de valor basada en:

**Administrar mejor. Cobrar mejor. Entender mejor. Retener más socios.**

No quiero solamente un sistema para registrar clientes y pagos.

Quiero una plataforma que ayude a los propietarios de gimnasios a administrar su negocio, conocer su situación financiera, mejorar la operación diaria y tomar decisiones inteligentes.

Cada funcionalidad debe responder a una necesidad real de negocio.

La experiencia debe ser premium, la arquitectura mantenible y el producto comercialmente atractivo.

---

# 27. PRIMERA INSTRUCCIÓN: AUDITORÍA CON OPUS

IMPORTANTE: En esta primera ejecución debes trabajar exclusivamente en la FASE 1.

Utiliza Claude Opus con esfuerzo High.

**NO MODIFIQUES NINGÚN ARCHIVO TODAVÍA.**

No crees componentes.
No cambies estilos.
No alteres modelos.
No ejecutes migraciones.
No elimines código.
No reconstruyas funcionalidades.

Primero inspecciona el proyecto completo y entrega un informe estructurado que contenga:

1. Resumen ejecutivo del estado actual de COREXA GYM.
2. Tecnologías y arquitectura detectadas.
3. Estructura del proyecto.
4. Módulos existentes y su nivel de funcionamiento.
5. Funcionalidades que deben conservarse.
6. Problemas técnicos encontrados.
7. Problemas de experiencia visual.
8. Problemas de seguridad.
9. Problemas de rendimiento.
10. Evaluación de la base de datos.
11. Evaluación de escalabilidad.
12. Riesgos de las modificaciones propuestas.
13. Oportunidades de diferenciación comercial.
14. Roadmap priorizado.

Clasifica los hallazgos en:

- CRÍTICO: debe resolverse antes de continuar.
- ALTO: importante para el funcionamiento comercial.
- MEDIO: mejora relevante.
- BAJO: mejora secundaria.
- FUTURO: funcionalidad para etapas posteriores.

Para cada problema detectado indica:

- Descripción.
- Ubicación en el proyecto.
- Impacto.
- Solución propuesta.
- Dependencias.
- Prioridad.

Finaliza con una propuesta de implementación por etapas, indicando qué tareas debe ejecutar Sonnet y cuáles requieren una nueva revisión de Opus.

Entrega el informe de forma clara, técnica y accionable.

**No comiences la implementación hasta que termine la auditoría.**