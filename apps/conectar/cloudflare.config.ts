// Despliegue de `conectar.corexa.cl` con la CLI `cf`: solo archivos estáticos. Se publica con
// `pnpm --filter @corexa/conectar publicar`, que exige los identificadores de Meta.
export default {
  worker: {
    name: 'corexa-conectar',
    compatibilityDate: '2026-11-13',
    domains: ['conectar.corexa.cl'],
    workersDev: false,
    previewUrls: false,
    assets: { htmlHandling: 'auto-trailing-slash' },
  },
};
