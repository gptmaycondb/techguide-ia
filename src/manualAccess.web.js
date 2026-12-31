// Web: o PDF abre no Google Drive numa aba nova (o navegador não tem o expo-file-system).
export const OPENS_IN_BROWSER = true;

// Link de download do Drive (…/download?id=<ID>&…) → página de visualização do arquivo.
export function driveViewUrl(url) {
  const m = /[?&]id=([A-Za-z0-9_-]+)/.exec(String(url || ''));
  return m ? `https://drive.google.com/file/d/${m[1]}/view` : String(url || '');
}

export function openManualInBrowser(manual, win = window) {
  win.open(driveViewUrl(manual.url), '_blank', 'noopener');
}
