// Web: link longo ou linha sem espaço quebram no meio da palavra, dentro da largura do balão (PR de ajustes, item 1).
// Sem isto o navegador não quebra "https://…/aaaa…" e o balão passa da tela (a lista ganha rolagem lateral).
export const textWrap = { overflowWrap: 'anywhere', wordBreak: 'break-word' };
