// Despliegue del sitio estático con la CLI `cf` (ver README, sección "Sitio corexa.cl").
// Sin dependencias: el sitio es HTML y CSS planos, no hay nada que compilar.
export default {
  worker: {
    name: 'corexa-sitio',
    compatibilityDate: '2026-11-13',
    domains: ['corexa.cl', 'www.corexa.cl'],
    workersDev: false,
    previewUrls: false,
    assets: { htmlHandling: 'auto-trailing-slash', notFoundHandling: '404-page' },
  },
};
