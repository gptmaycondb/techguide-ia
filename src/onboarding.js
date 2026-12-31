// Tutorial da 1ª vez (por usuário) — o assistente aparece só aqui. Reabre pelo "Ver tutorial" do menu.
export const ONBOARDING_WELCOME =
  'Olá! Eu sou seu Assistente. Vou te mostrar o básico em 5 passos rápidos. Toque em Próximo.';

export const ONBOARDING_STEPS = [
  {
    tab: 'chat', target: 'equipment',
    text: 'Primeiro, escolha o equipamento que você está atendendo. Toque em Trocar para mudar de impressora a qualquer momento.',
  },
  {
    tab: 'chat', target: 'search',
    text: 'Aqui é o principal: digite o código de erro ou descreva o problema. A resposta vem dos manuais do equipamento.',
  },
  {
    tab: 'favorites', target: 'favoritesTab',
    text: 'Aqui ficam seus favoritos. Toque na estrela (☆) de equipamentos, manuais ou códigos que você usa muito, e eles aparecem aqui para acesso rápido.',
  },
  {
    // Texto por plataforma (app: baixar e consultar sem internet; site: abre no Drive):
    // PLATFORM_STEP_TEXT em tutorialPlatform.js / tutorialPlatform.web.js.
    tab: 'manuals', target: 'manualsTab', text: null,
  },
  {
    tab: 'chat', target: 'menu',
    text: 'No menu (☰) fica o botão "Ver tutorial": toque nele quando quiser rever este passo a passo. Pronto, é só começar!',
  },
];

// Texto do passo: o do roteiro ou, se for por plataforma, o do tutorialPlatform(.web).js.
export function onboardingStepText(step, platformText) {
  return step ? (step.text ?? platformText[step.target] ?? null) : null;
}

export function getOnboardingStep(index) {
  return Number.isInteger(index) && index >= 0 && index < ONBOARDING_STEPS.length
    ? ONBOARDING_STEPS[index]
    : null;
}
