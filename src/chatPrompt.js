// Montagem do contexto enviado à IA — funções puras (sem assets, sem React Native).
// Fonte única de verdade: a MESMA decisão (decideGrounding) gera o selo
// "● Manual" / "⚠ Resposta geral" no ChatScreen e escolhe o bloco de contexto do prompt.
// Usado pelo ChatScreen, pelo harness scripts/eval_hallucination.mjs e pelos testes.
import { asksPartNumber } from './partTerms.js';

export const CHUNK_CAP = 2400;
export const MAX_ERROR_CHUNKS = 4;
export const MAX_MANUAL_CHUNKS = 5;
export const MAX_CHUNKS = 8;

// Bloco "Before performing service" que a busca do procedimento junta na frente do trecho (src/search.js →
// withServiceBefore): vem antes da marca e não conta no corte nem na comparação de repetidos — senão o bloco
// empurraria os passos do fim para fora dos 2400 e dois trechos com o mesmo bloco pareceriam repetidos.
// "⋯" (U+22EF) não aparece em nenhum texto do índice: a marca não é ambígua.
export const SERVICE_JOIN = '\n⋯\n';
export function chunkBody(text) {
  const i = String(text).indexOf(SERVICE_JOIN);
  return i < 0 ? text : text.slice(i + SERVICE_JOIN.length);
}

export function capChunk(text) {
  const i = text.indexOf(SERVICE_JOIN);
  if (i >= 0) return text.slice(0, i + SERVICE_JOIN.length) + capChunk(text.slice(i + SERVICE_JOIN.length));
  return text.length > CHUNK_CAP ? text.substring(0, CHUNK_CAP) + '…' : text;
}

// Modo offline (ChatScreen): o limite por trecho (1000 caracteres) vale só para o CORPO, depois da marca "⋯"; o bloco
// "antes do serviço" (desligar, tirar o cabo, esperar o fusor esfriar) aparece inteiro (PR de ajustes, item 3).
// Seção de troca dentro da limpeza (src/search.js → sectionFront): na pergunta de troca, o título de limpeza vai para a IA
// com esta marca (ajuste B do revisor), para ela não dizer que o manual só tem limpeza nem pôr o passo de limpar na troca.
// Só no texto para a IA: o modo offline mostra o trecho sem a marca.
export const SWAP_MARK = ' [troca: use os passos de tirar e pôr; pule o de limpar]';
// Linha dos lugares (troca de rolo sem lugar na pergunta): vai no começo do trecho da tabela de kits, logo depois das
// seções, só para a IA (o offline a tira). Montada em src/search.js a partir do que foi enviado; sem part number.
export const PLACES_OPEN = '[LUGARES: ';

export const OFFLINE_CHUNK_LIMIT = 1000;
export function offlineChunkText(text, limit = OFFLINE_CHUNK_LIMIT) {
  let s = String(text).split(SWAP_MARK).join('');
  if (s.startsWith(PLACES_OPEN)) s = s.slice(s.indexOf(']\n') + 2);
  const i = s.indexOf(SERVICE_JOIN);
  const head = i < 0 ? '' : s.slice(0, i + SERVICE_JOIN.length), body = i < 0 ? s : s.slice(i + SERVICE_JOIN.length);
  return head + body.substring(0, limit) + (body.length > limit ? '...' : '');
}

// Junta trechos de código de erro (prioridade) e de manual, com corte e dedup pelos 80 primeiros chars.
export function mergeChunks(errorChunks, manualChunks) {
  const seen = new Set();
  return [...errorChunks, ...manualChunks].filter(c => {
    const key = chunkBody(c).slice(0, 80);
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

// ── Mensagem sem assunto técnico (nenhum termo nem código) ──────────────────
// continuation: pede para continuar/explicar a resposta anterior → herda a busca da última
//   pergunta ANTERIOR com assunto (só as que já vão no histórico do mesmo equipamento).
// courtesy: só agradecimento/cumprimento/"ok" → o próprio app responde (courtesyReply), sem servidor.
// none: o resto (ex.: "hmm") → "geral", como antes.
// As palavras das duas listas são stopwords em src/search.js (não contam como termo).
const plainWords = text => (text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z]+/g) || []);
export const CONTINUATION_WORDS = new Set([
  'continue', 'continua', 'continuar', 'continuando', 'depois', 'explica', 'explicar', 'explique',
  'detalhe', 'detalhar', 'detalhes', 'passo', 'passos', 'resuma', 'resumo',
  'melhor', 'mais', 'novo', 'nova', 'restante', 'proximo', 'proxima',
  'repete', 'repita', 'repetir', 'tenta', 'tente', 'tentar',
]);
// "entendi" sozinho é cortesia ("ok, entendi"); com "não" ("não entendi") é continuação.
const UNDERSTOOD_WORDS = new Set(['entendi', 'entender', 'entendo', 'entendido']);
const THANKS_WORDS = new Set(['obrigado', 'obrigada', 'valeu']);
const GREETING_WORDS = new Set(['bom', 'boa', 'dia', 'tarde', 'noite', 'ola', 'oi']);
export const COURTESY_WORDS = new Set([...THANKS_WORDS, ...GREETING_WORDS, ...UNDERSTOOD_WORDS, 'ok', 'okay', 'tchau']);

function hasSubject(text, search) {
  return extractErrorCodes(text).length > 0 || search.queryTerms(text).length > 0;
}

export function classifyMessage(query, search) {
  if (hasSubject(query, search)) return 'subject';
  const words = plainWords(query);
  if (words.some(w => CONTINUATION_WORDS.has(w))) return 'continuation';
  if (words.includes('nao') && words.some(w => UNDERSTOOD_WORDS.has(w))) return 'continuation';
  if (words.some(w => COURTESY_WORDS.has(w))) return 'courtesy';
  return 'none';
}

// Cortesia respondida pelo próprio app (sem servidor, sem cota, funciona offline).
export const COURTESY_REPLIES = {
  thanks: 'De nada! Se precisar, é só perguntar.',
  greeting: 'Olá! Digite o código de erro ou a sua dúvida sobre o equipamento.',
  ack: 'Certo! Se precisar, é só perguntar.',
  bye: 'Até mais! Se precisar, é só chamar.',
};
export function courtesyReply(query) {
  const words = plainWords(query);
  if (words.some(w => THANKS_WORDS.has(w))) return COURTESY_REPLIES.thanks;
  if (words.some(w => GREETING_WORDS.has(w))) return COURTESY_REPLIES.greeting;
  if (words.includes('tchau')) return COURTESY_REPLIES.bye;
  return COURTESY_REPLIES.ack;
}

// Texto usado na busca e pergunta enviada à IA.
// previousQuestions = perguntas do histórico enviado à IA (pares completos, mais antiga → mais nova).
// failedQuestions = perguntas do fim da conversa cuja resposta ficou FORA do histórico (interrompida,
//   erro, offline), mais antiga → mais nova. Têm prioridade: "continue" depois de uma resposta
//   interrompida herda a pergunta DELA, e a IA recebe essa pergunta inteira (aiQuestion), porque
//   ela não está no histórico. A bolha do técnico continua mostrando o que ele digitou.
// Continuação sem pergunta anterior com assunto → 'none' ("geral", como antes).
export function resolveSearchQuery({ query, previousQuestions = [], failedQuestions = [], search }) {
  const kind = classifyMessage(query, search);
  const plain = { kind, searchQuery: query, aiQuestion: query, inheritedFrom: null };
  if (kind !== 'continuation') return plain;
  const failed = [...failedQuestions].reverse().find(p => hasSubject(p, search));
  if (failed) return { kind, searchQuery: failed, aiQuestion: failed, inheritedFrom: failed };
  const previous = [...previousQuestions].reverse().find(p => hasSubject(p, search));
  if (!previous) return { ...plain, kind: 'none' };
  return { kind, searchQuery: `${previous} ${query}`, aiQuestion: query, inheritedFrom: previous };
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
// baseFound = computeFoundInManual(errorChunks, chunks, hasRC, evidência) de src/search.js.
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

// Pedido de part number (item 5a): "Qual o código do cooler?" não é código de erro. Sem número real no texto: a linha vai
// para todos os equipamentos e a IA poderia copiar o número do exemplo. Vai no system quando a pergunta
// pede o número da peça (asksPartNumber) e não traz código de erro. Fica fora do FORMAT_INSTRUCTION do servidor
// (não conta no limite de 5000).
export const PART_NUMBER_INSTRUCTION =
  '\nPEDIDO DE PART NUMBER: aqui "código" é o part number da peça, não código de erro. Responda com o part number e o nome ' +
  'da peça em inglês como estão no trecho, na mesma linha, sem tradução entre parênteses, no formato "<nome da peça em inglês, como no trecho>: <part number>". ' +
  'Se o número estiver num trecho de código de erro, use só o part number, sem responder com o código de erro. ' +
  'Não comente código de erro nem pergunte por código. ' +
  'Se o nome usado na pergunta não estiver no manual (ex.: "cooler" = "Fan"), use o nome do manual, sem comentar a diferença.';
export function partNumberInstruction(query) {
  return query && asksPartNumber(query) && extractErrorCodes(query).length === 0 ? PART_NUMBER_INSTRUCTION : '';
}

// Toda resposta com trechos do manual (PR de ajustes, item 5): aviso, cuidado, espera e conferência dos trechos vão sem
// (Complemento). Casos reais: T1/T2 do #98 ("esperar 30 segundos", "esperar o fusor esfriar" e ESD como Complemento) e
// I1b do run 53284278082 ("(Complemento) Confirme a voltagem…", com "Make sure the correct voltage fuser is installed" no trecho).
// Item 7: peça em mais de um lugar (teste do Maycon, E52645 "como trocar o rolo pegador": só o kit do ADF, sem os das bandejas).
export const TRECHO_WARNINGS_INSTRUCTION =
  '\nUSO DOS TRECHOS: aviso, cuidado, espera ou conferência que a resposta trouxer dos trechos (desligar, esperar 30 segundos, ' +
  'esperar o fusor esfriar, conferir a voltagem, ESD) vai sem (Complemento); (Complemento) é só para o que não está nos trechos. ' +
  'Se os trechos trazem a peça pedida para mais de um lugar (bandeja 1, bandejas 2/3, ADF), responda com cada lugar e o seu part number, sem escolher um só; ' +
  'lugar sem os passos nos trechos vai só com o part number e a sugestão de perguntar por ele (ex.: "como trocar os rolos do ADF").';

export function buildSystemPrompt(basePrompt, grounding, chunks, query = '') {
  return (basePrompt || '') + buildContextBlock(grounding, chunks)
    + (grounding.mode === 'manual' ? TRECHO_WARNINGS_INSTRUCTION : '')
    + (grounding.mode === 'code_not_found' ? '' : partNumberInstruction(query));
}

// Pipeline completo usado pelo ChatScreen, pelo harness e pelos testes.
// search = { searchErrorCode, errorCodeExists, hasRelevantContent, computeFoundInManual } (src/search.js),
// injetado para manter este módulo sem assets. manualChunks = resultado bruto da busca
// semântica on-device ou keyword (o ChatScreen decide qual).
// query = o searchQuery de resolveSearchQuery (já com a herança, se houver).
// manualEvidence = trechos que a busca do chat achou pela peça (src/search.js → searchManualForChatDetailed): só contam
// para o selo se, depois do corte, estão entre os enviados.
export function assembleChatContext({ query, searchKeys, basePrompt, manualChunks, manualEvidence = [], search }) {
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
    baseFound: computeFoundInManual(errorChunks, chunks, hasRC, (manualEvidence || []).some(e => chunks.includes(capChunk(e)))),
    errorChunks,
    codeLookup,
  });
  return {
    systemPrompt: buildSystemPrompt(basePrompt, grounding, chunks, query),
    grounding,
    foundInManual: grounding.foundInManual,
    chunks,
    errorChunks,
  };
}
