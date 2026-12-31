// Nativo: o manual é baixado e aberto no leitor de PDF do aparelho (ManualsScreen).
// Na web, src/manualAccess.web.js abre o PDF no Google Drive, sem download nem offline.
export const OPENS_IN_BROWSER = false;

export function openManualInBrowser() {
  throw new Error('openManualInBrowser só existe na web');
}
