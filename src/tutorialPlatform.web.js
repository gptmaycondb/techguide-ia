import { emailHash } from './webHash.js';

// Tutorial no site (par nativo: tutorialPlatform.js).
// Passo 4: no site os manuais abrem no Google Drive (sem download). O "visto" usa um HASH do
// e-mail na chave: o navegador pode ser de um cliente, e a chave não pode deixar o e-mail lá
// (nem sem "Manter conectado").

export const PLATFORM_STEP_TEXT = {
  manualsTab: 'Nesta aba ficam os manuais completos. Eles abrem no Google Drive.',
};

export async function onboardingStorageKey(email) {
  return `tg_onboarding_done_h_${await emailHash(email)}`;
}

// A 1ª versão do site gravava o e-mail na chave: migra o "visto" e apaga a chave antiga.
export function legacyOnboardingKeys(email) {
  return [`tg_onboarding_done_${email}`];
}
