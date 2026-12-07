// Despliegue del sitio estático con la CLI `cf` (ver README, sección "Sitio corexa.cl").
// Solo archivos estáticos. La escena 3D se compila antes (`pnpm --filter @corexa/sitio publicar`).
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
