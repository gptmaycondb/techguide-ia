// Montagem do contexto enviado à IA — funções puras (sem assets, sem React Native).
// Fonte única de verdade: a MESMA decisão (decideGrounding) gera o selo
// "● Manual" / "⚠ Resposta geral" no ChatScreen e escolhe o bloco de contexto do prompt.
// Usado pelo ChatScreen, pelo harness scripts/eval_hallucination.mjs e pelos testes.

export const CHUNK_CAP = 2400;
export const MAX_ERROR_CHUNKS = 4;
export const MAX_MANUAL_CHUNKS = 5;
export const MAX_CHUNKS = 8;

export function capChunk(text) {
  return text.length > CHUNK_CAP ? text.substring(0, CHUNK_CAP) + '…' : text;
}

// Junta trechos de código de erro (prioridade) e de manual, com corte e dedup pelos 80 primeiros chars.
export function mergeChunks(errorChunks, manualChunks) {
  const seen = new Set();
  return [...errorChunks, ...manualChunks].filter(c => {
    const key = c.slice(0, 80);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, MAX_CHUNKS);
}

// Códigos com formato de código de erro na pergunta — mesmos padrões que searchErrorCode (src/search.js),
// mais o token digitado por inteiro mesmo com sufixo fora do padrão (ex.: 13.B2.ZZ, SC541-ZZ).
// Um código que é só o começo de outro código digitado (13.B2 dentro de 13.B2.ZZ) é descartado:
// vale o que o usuário digitou inteiro.
export function extractErrorCodes(query) {
  const q = query.trim().replace(/\b(SC)\s+(\d)/gi, '$1$2');
  const upper = q.toUpperCase();
  const codes = [
    ...(q.toUpperCase().match(/SC\d{3,6}(?:-\d{2})?/g) || []),
    ...(q.match(/\b\d{2}\.\d{2}(?:\.\d{2}(?:\.\d{2})?)?\b/g) || []),
    ...(q.toUpperCase().match(/\b\d{2}\.[0-9A-F]{2,3}(?:\.[0-9A-F]{2})?\b/g) || []),
    ...(q.toUpperCase().match(/\bJ\d{3,6}\b/g) || []),
    ...(upper.match(/\b\d{2}\.[0-9A-Z]{2,3}\.[0-9A-Z]{2}\b/g) || []),
    ...(upper.match(/\bSC\d{3}-[0-9A-Z]{2}\b/g) || []),
  ];
  const uniq = [...new Set(codes)];
  return uniq.filter(c => !uniq.some(o => o.length > c.length && o.startsWith(c)));
}

// SC541-01 → SC541 (código base Ricoh). HP não tem fallback: família ≠ código.
export function baseCodeOf(code) {
  const m = /^(SC\d{3})-\d{2}$/.exec(code);
  return m ? m[1] : null;
}

// Primeiro código no início do texto de uma entrada do índice ("SC541 A Fusing…" → "SC541").
export function leadingCode(text) {
  const m = /^\s*(?:●\s*)?(SC\s?\d{3,6}(?:-\d{2})?|\d{2}\.[0-9A-F]{2,3}(?:\.[0-9A-F]{2})?)/i.exec(text);
  return m ? m[1].toUpperCase().replace(/\s+/g, '') : null;
}

// Regra determinística para códigos: cada código da pergunta é procurado pela CHAVE no índice
// de códigos das keys do equipamento (errorCodeExists). Inexistente → "missing", independente da
// busca semântica. Subcódigo Ricoh inexistente → "baseFallback" SÓ quando o código base é seção
// real do manual deste equipamento: o texto da entrada começa pelo próprio código base. Grupo
// derivado (texto do 1º subcódigo, ex.: "SC54101…") ou stub de prefixo não contam.
export function resolveErrorCodes(query, searchKeys, search) {
  const { searchErrorCode, errorCodeExists } = search;
  const codes = extractErrorCodes(query);
  const found = [];
  const missing = [];
  const baseFallback = [];
  for (const code of codes) {
    if (errorCodeExists(code, searchKeys)) { found.push(code); continue; }
    const base = baseCodeOf(code);
    const baseSections = base
      ? searchErrorCode(base, searchKeys).filter(t => leadingCode(t) === base)
      : [];
    if (baseSections.length > 0) baseFallback.push({ code, base, texts: baseSections });
    else missing.push(code);
  }
  return { codes, found, missing, baseFallback };
}

// mode: 'manual' (trechos sustentam) | 'code_not_found' | 'not_found'.
// baseFound = computeFoundInManual(errorChunks, chunks, hasRC) de src/search.js.
export function decideGrounding({ baseFound, errorChunks, codeLookup }) {
  const { missing = [], baseFallback = [] } = codeLookup || {};
  if (missing.length > 0 && errorChunks.length === 0) {
    return { mode: 'code_not_found', foundInManual: false, missing, baseFallback };
  }
  if (!baseFound) return { mode: 'not_found', foundInManual: false, missing, baseFallback };
  return { mode: 'manual', foundInManual: true, missing, baseFallback };
}

export const CODE_NOT_FOUND_INSTRUCTION = codes =>
  `\n\nCÓDIGO NÃO LOCALIZADO: ${codes.join(', ')} NÃO consta nos manuais indexados deste equipamento. ` +
  'Nenhum trecho do manual foi enviado. Responda que o código não foi localizado nos manuais deste equipamento, ' +
  'peça para o usuário conferir a digitação exatamente como aparece no painel e sugira consultar o service manual (PDF na aba Manuais). ' +
  'Responda em no máximo 3 linhas, sem nada além disso. ' +
  'NÃO invente descrição, causas, procedimento, part numbers nem valores para esse código, nem marcando como (Complemento), ' +
  'e NÃO sugira códigos alternativos nem liste famílias de códigos.';

export const NOT_FOUND_INSTRUCTION =
  '\n\nASSUNTO NÃO LOCALIZADO: nenhum trecho dos manuais indexados deste equipamento trata desta pergunta. ' +
  'Nenhum trecho do manual foi enviado. Comece informando que a informação não foi localizada nos manuais deste equipamento. ' +
  'Depois, se couber, dê apenas orientação geral curta marcada como (Complemento), sem números específicos ' +
  '(part numbers, SPs, valores elétricos ou de ajuste, códigos de erro, porcentagens, páginas, caminhos de menu), ' +
  'e sugira consultar o service manual (PDF na aba Manuais) ou reformular a busca. Resposta curta: até cerca de 8 linhas.';

export const GROUNDED_INSTRUCTION = '\n\nResponda baseando-se nos trechos acima.';

export function buildContextBlock(grounding, chunks) {
  if (grounding.mode === 'code_not_found') return CODE_NOT_FOUND_INSTRUCTION(grounding.missing);
  if (grounding.mode === 'not_found') return NOT_FOUND_INSTRUCTION;
  let block = '\n\nTRECHOS DO MANUAL:\n\n' + chunks.map((c, i) => `[${i + 1}]\n${c}`).join('\n\n---\n\n')
    + GROUNDED_INSTRUCTION;
  for (const { code, base } of grounding.baseFallback) {
    block += `\nATENÇÃO: o código ${code} não consta nos manuais deste equipamento; os trechos trazem o código base ${base}. ` +
      `Deixe explícito que a informação é do código base ${base} e não atribua ao ${code} nada que não esteja nos trechos.`;
  }
  if (grounding.missing.length > 0) {
    block += `\nATENÇÃO: ${grounding.missing.join(', ')} não consta(m) nos manuais deste equipamento. ` +
      'Para esse(s) código(s), diga que não foi localizado e não invente descrição, causas ou procedimento.';
  }
  return block;
}

export function buildSystemPrompt(basePrompt, grounding, chunks) {
  return (basePrompt || '') + buildContextBlock(grounding, chunks);
}

// Pipeline completo usado pelo ChatScreen, pelo harness e pelos testes.
// search = { searchErrorCode, errorCodeExists, hasRelevantContent, computeFoundInManual } (src/search.js),
// injetado para manter este módulo sem assets. manualChunks = resultado bruto da busca
// semântica on-device ou keyword (o ChatScreen decide qual).
export function assembleChatContext({ query, searchKeys, basePrompt, manualChunks, search }) {
  const { searchErrorCode, hasRelevantContent, computeFoundInManual } = search;
  // searchErrorCode recebe todas as keys do modelo (cpmd + service + guia); isolamento
  // cross-model preservado pelo filtro com as keys do modelo, não por key única.
  const codeLookup = resolveErrorCodes(query, searchKeys, search);
  // Sem código na pergunta: busca direta como antes. Com código: só os códigos que existem
  // (um código inexistente não puxa a família dele, ex.: 13.B2.ZZ não traz 13.B2.*).
  const primary = codeLookup.codes.length === 0
    ? searchErrorCode(query, searchKeys)
    : codeLookup.found.flatMap(code => searchErrorCode(code, searchKeys));
  const seen = new Set();
  const errorChunks = [...primary, ...codeLookup.baseFallback.flatMap(b => b.texts)]
    .filter(t => { const k = t.slice(0, 80); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, MAX_ERROR_CHUNKS).map(capChunk);
  const chunks = mergeChunks(errorChunks, manualChunks.slice(0, MAX_MANUAL_CHUNKS).map(capChunk));
  const hasRC = searchKeys.map(k => hasRelevantContent(query, k));
  const grounding = decideGrounding({
    baseFound: computeFoundInManual(errorChunks, chunks, hasRC),
    errorChunks,
    codeLookup,
  });
  return {
    systemPrompt: buildSystemPrompt(basePrompt, grounding, chunks),
    grounding,
    foundInManual: grounding.foundInManual,
    chunks,
    errorChunks,
  };
}
