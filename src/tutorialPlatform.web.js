// Tutorial no site (par nativo: tutorialPlatform.js).
// Passo 4: no site os manuais abrem no Google Drive (sem download). O "visto" usa um HASH do
// e-mail na chave: o navegador pode ser de um cliente, e a chave não pode deixar o e-mail lá
// (nem sem "Manter conectado").

export const PLATFORM_STEP_TEXT = {
  manualsTab: 'Nesta aba ficam os manuais completos. Eles abrem no Google Drive.',
};

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export async function onboardingStorageKey(email) {
  const hash = await sha256Hex(String(email || '').trim().toLowerCase());
  return `tg_onboarding_done_h_${hash.slice(0, 32)}`;
}

// A 1ª versão do site gravava o e-mail na chave: migra o "visto" e apaga a chave antiga.
export function legacyOnboardingKeys(email) {
  return [`tg_onboarding_done_${email}`];
}
