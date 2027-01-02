// Quebra de palavra longa no texto do balão do chat (PR de ajustes, item 1).
// Nativo: nada a fazer — o Text do Android/iOS já quebra link longo e linha sem espaço na largura do balão.
// Na web, src/textWrap.web.js quebra no meio da palavra (overflowWrap 'anywhere'), senão o link estica o balão.
export const textWrap = null;
