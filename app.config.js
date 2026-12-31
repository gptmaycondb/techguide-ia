// Configuração dinâmica só para o site: o GitHub Pages serve o app em /techguide-ia/.
// O baseUrl entra SOMENTE quando TG_WEB_BASE_URL está definido (export web no CI). No APK ele
// não pode entrar, porque mudaria o endereço das imagens embutidas (httpServerLocation).
module.exports = ({ config }) => (process.env.TG_WEB_BASE_URL
  ? { ...config, experiments: { ...(config.experiments || {}), baseUrl: process.env.TG_WEB_BASE_URL } }
  : config);
