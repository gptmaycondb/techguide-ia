// Tutorial — o que muda por plataforma (par web: tutorialPlatform.web.js).
// App: passo 4 fala do download offline; o "visto" fica em tg_onboarding_done_<email> (a chave de
// sempre — quem já viu o tutorial não vê de novo).

export const PLATFORM_STEP_TEXT = {
  manualsTab: 'Nesta aba ficam os manuais completos. Dá para baixar e consultar sem internet.',
};

export function onboardingStorageKey(email) {
  return `tg_onboarding_done_${email}`;
}

// Chaves antigas a migrar para a atual (no app, nenhuma).
export function legacyOnboardingKeys() {
  return [];
}
