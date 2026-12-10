#!/usr/bin/env node
/**
 * TechGuide IA — Findability test suite
 *
 * Verifica que searchErrorCode() encontra códigos de erro em todos os índices
 * do modelo (cross-key) e NÃO vaza entre modelos (cross-model isolation).
 *
 * Uso:  node scripts/test_findability.js
 * Exit: 0 = todos passaram | 1 = falha
 *
 * Integrado em /auditoria e futuro gate de CI (PR-4).
 */

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getErrorFamily } from '../src/errorFamilies.js';
import { canSaveCodeFavorite, createCodeFavorite, getCodeFavoriteRestoreMessages } from '../src/codeFavorites.js';
import { clearAllConversations, clearConversation, deleteConversationMessage } from '../src/conversationState.js';
import { ONBOARDING_STEPS, getOnboardingStep, onboardingStorageKey } from '../src/onboarding.js';
import { takeCompleteSse, createInactivityTimer } from '../src/sseStream.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const srcChatJs = readFileSync(resolve(ROOT, 'src/ChatScreen.js'), 'utf8');
const srcSseJs = readFileSync(resolve(ROOT, 'src/sseStream.js'), 'utf8');
const srcAppJs = readFileSync(resolve(ROOT, 'App.js'), 'utf8');
const srcDataJs = readFileSync(resolve(ROOT, 'src/data.js'), 'utf8');
const srcAuthJs = readFileSync(resolve(ROOT, 'src/auth.js'), 'utf8');

const errorCodesData = JSON.parse(
  readFileSync(resolve(ROOT, 'assets/error_codes_index.json'), 'utf8')
);
const searchData = JSON.parse(
  readFileSync(resolve(ROOT, 'assets/search_index.json'), 'utf8')
);

// ── searchErrorCode copiado VERBATIM de src/search.js ────────────────────────
function wildcardMatchHP(pattern, code) {
  if (!/[XYZ]/.test(pattern)) return false;
  const regex = new RegExp(
    '^' + pattern.replace(/\./g, '\\.').replace(/[XYZ]/g, '[0-9A-Fa-f]') + '$',
    'i'
  );
  return regex.test(code);
}

function searchErrorCode(query, indexKey) {
  const keySet = indexKey
    ? new Set(Array.isArray(indexKey) ? indexKey : [indexKey])
    : null;
  const matchKey = keySet ? e => keySet.has(e.key) : () => true;

  const q = query.trim().replace(/\b(SC)\s+(\d)/gi, '$1$2');
  const codes = [
    ...(q.toUpperCase().match(/SC\d{3,6}(?:-\d{2})?/g) || []),
    ...(q.match(/\b\d{2}\.\d{2}(?:\.\d{2}(?:\.\d{2})?)?\b/g) || []),
    ...(q.toUpperCase().match(/\b\d{2}\.[0-9A-F]{2,3}(?:\.[0-9A-F]{2})?\b/g) || []),
    ...(q.toUpperCase().match(/\bJ\d{3,6}\b/g) || []),
  ];
  const direct = q.toUpperCase().replace(/^(ERRO|ERROR|CODIGO|CODE|FALHA)\s+/i, '').trim();
  const toTry = codes.length > 0 ? codes : [direct];

  const raw = [];
  for (const code of toTry) {
    let matchedForModel = false;
    if (errorCodesData[code]) {
      const filtered = errorCodesData[code].filter(matchKey);
      if (filtered.length) {
        raw.push(...filtered.map(e => e.text));
        matchedForModel = true;
      }
    }
    if (!matchedForModel) {
      for (const [k, entries] of Object.entries(errorCodesData)) {
        if (k === code) continue;
        if (k.startsWith(code) || (code.length >= 4 && k.includes(code)) || wildcardMatchHP(k, code)) {
          const filtered = entries.filter(matchKey);
          if (filtered.length) raw.push(...filtered.map(e => e.text));
          if (raw.length >= 5) break;
        }
      }
    }
    if (raw.length >= 5) break;
  }
  const seen = new Set();
  const results = [];
  for (const t of raw) {
    const sig = t.slice(0, 80);
    if (!seen.has(sig)) { seen.add(sig); results.push(t); }
    if (results.length >= 5) break;
  }
  return results;
}

function computeFoundInManual(errorChunks, chunks, hasRC) {
  if (errorChunks.length > 0) return true;
  return chunks.length > 0 && hasRC.some(Boolean);
}

function errorCodeExists(code, indexKey) {
  const keySet = new Set(Array.isArray(indexKey) ? indexKey : [indexKey]);
  const hasForModel = k => (errorCodesData[k] || []).some(e => keySet.has(e.key));
  if (hasForModel(code)) return true;
  for (const k of Object.keys(errorCodesData)) {
    if ((k.length > code.length && k.startsWith(code)) || wildcardMatchHP(k, code)) {
      if (hasForModel(k)) return true;
    }
  }
  return false;
}
// ─────────────────────────────────────────────────────────────────────────────

// ── parseSseText copiado VERBATIM de src/sseStream.js ────────────────────────
function parseSseText(text) {
  const events = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    const data = line.slice(6).trim();
    if (!data) continue;
    try { events.push(JSON.parse(data)); } catch {}
  }
  return events;
}

function createRequestId(now = Date.now(), random = Math.random) {
  const first = random().toString(36).slice(2, 12);
  const second = random().toString(36).slice(2, 12);
  return `${now.toString(36)}-${first}-${second}`;
}

// buildChatHistory + isCompleteAnswer copiados VERBATIM de src/ChatScreen.js (sync guard abaixo)
const MAX_HISTORY_PAIRS = 2;

function isCompleteAnswer(m) {
  return !!m && m.role === 'ai' && typeof m.text === 'string' && m.text.trim() !== '' &&
    !m.isError && !m.streaming && !m.offline;
}

function buildChatHistory(previousMessages, currentQuestion) {
  const list = previousMessages.filter(m => m.role !== 'errorCode');
  const pairs = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.role !== 'user' || !m.text) continue;
    if (isCompleteAnswer(list[i + 1])) { pairs.push(m, list[i + 1]); i++; }
  }
  return [
    ...pairs.slice(-2 * MAX_HISTORY_PAIRS)
      .map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text })),
    { role: 'user', content: currentQuestion },
  ];
}

function getMessageCopyText(message) {
  if (message.role === 'errorCode') {
    return (message.entries || [])
      .map(entry => `${entry.code}\n${entry.text}`)
      .join('\n\n');
  }
  return message.text || '';
}
// ─────────────────────────────────────────────────────────────────────────────

// searchKeys espelham src/data.js
const KEYS = {
  E52645:      ['e52645_guia', 'cpmd', 'service'],
  E62655:      ['e62655_guia', 'e62655_service', 'e62655_cpmd'],
  E826:        ['hp_e826_guia', 'hp_e826_service', 'hp_e826_cpmd'],
  imc3000:     ['ricoh_imc3000_service', 'ricoh_imc3000_guia', 'ricoh_imc3000_parts'],
  mpc3004:     ['ricoh_mpc3004_service', 'ricoh_mpc3004_guia'],
  sp3710:      ['ricoh_sp3710_service', 'ricoh_sp3710_guia', 'ricoh_sp3710_psg'],
  mp2555Series: ['ricoh_mp2555_service', 'ricoh_mp2555_guia'],
};

let pass = 0, fail = 0;

function expect(label, query, keys, shouldFind) {
  const results = searchErrorCode(query, keys);
  const found   = results.length > 0;
  const ok      = found === shouldFind;
  const marker  = ok ? '✓' : '✗ FAIL';
  const preview = found ? results[0].substring(0, 60).replace(/\n/g, '↵') : '—';
  console.log(`  [${marker}] ${label}`);
  if (!ok) {
    console.log(`         query="${query}" keys=${JSON.stringify(keys)}`);
    console.log(`         expected=${shouldFind} got=${found} preview=${preview}`);
    fail++;
  } else {
    pass++;
  }
}

function expectContains(label, query, keys, includes, excludes = []) {
  const results = searchErrorCode(query, keys);
  const joined = results.join('\n');
  const ok = results.length > 0
    && includes.every(s => joined.includes(s))
    && excludes.every(s => !joined.includes(s));
  const marker = ok ? '✓' : '✗ FAIL';
  const preview = results[0]?.substring(0, 120).replace(/\n/g, '↵') || '—';
  console.log(`  [${marker}] ${label}`);
  if (!ok) {
    console.log(`         query="${query}" keys=${JSON.stringify(keys)}`);
    console.log(`         includes=${JSON.stringify(includes)} excludes=${JSON.stringify(excludes)}`);
    console.log(`         preview=${preview}`);
    fail++;
  } else {
    pass++;
  }
}

console.log('=== Findability Test Suite ===\n');

console.log('[Conversation cleanup] escopos de limpeza local');
{
  const initial = {
    hp_e826: [{ id: 'user-1' }, { id: 'error-code-2' }],
    ricoh_imc3000: [{ id: 'ai-3' }],
  };
  const clearedCurrent = clearConversation(initial, 'hp_e826');
  const deletedOne = deleteConversationMessage(initial, 'hp_e826', 'error-code-2');
  const clearedAll = clearAllConversations();
  const checks = [
    ['limpar atual remove apenas hp_e826', !clearedCurrent.hp_e826 && clearedCurrent.ricoh_imc3000.length === 1],
    ['apagar individual preserva as demais mensagens', deletedOne.hp_e826.length === 1 && deletedOne.hp_e826[0].id === 'user-1'],
    ['limpar todas retorna objeto vazio', Object.keys(clearedAll).length === 0],
  ];
  for (const [label, ok] of checks) {
    console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}`);
    if (ok) pass++; else fail++;
  }
}

function expectIndexContains(label, key, includes, excludes = []) {
  const entries = searchData[key] || [];
  const joined = entries.map(e => e.t || '').join('\n');
  const ok = entries.length > 0
    && includes.every(s => joined.includes(s))
    && excludes.every(s => !joined.includes(s));
  const marker = ok ? 'âœ“' : 'âœ— FAIL';
  console.log(`  [${marker}] ${label}`);
  if (!ok) {
    console.log(`         key=${key} chunks=${entries.length}`);
    console.log(`         includes=${JSON.stringify(includes)} excludes=${JSON.stringify(excludes)}`);
    fail++;
  } else {
    pass++;
  }
}

function expectIndexMissing(label, key) {
  const ok = !Object.prototype.hasOwnProperty.call(searchData, key);
  console.log(`  [${ok ? 'âœ“' : 'âœ— FAIL'}] ${label}`);
  if (ok) pass++; else fail++;
}

// ── Sync guard: verbatim copies must match source files ──────────────────────
console.log('[Sync guard] Verificando sincronização com src/search.js e src/ChatScreen.js');
{
  const srcSearch = readFileSync(resolve(ROOT, 'src/search.js'), 'utf8');
  const testSelf  = readFileSync(fileURLToPath(import.meta.url), 'utf8');

  function extractFn(source, fnName) {
    const rx = new RegExp(`(?:export\\s+)?function\\s+${fnName}\\b`);
    const start = source.search(rx);
    if (start === -1) throw new Error(`${fnName} not found in source`);
    let depth = 0, i = start;
    while (i < source.length) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}') { if (--depth === 0) break; }
      i++;
    }
    return source.slice(start, i + 1);
  }

  function normalize(code) {
    return code
      .replace(/^export\s+/m, '')   // strip 'export' keyword
      .replace(/\/\/[^\n]*/g, '')   // strip // comments
      .replace(/\s+/g, ' ')         // collapse all whitespace
      .trim();
  }

  for (const [fn, src] of [
    ['wildcardMatchHP',      srcSearch],
    ['searchErrorCode',      srcSearch],
    ['computeFoundInManual', srcSearch],
    ['errorCodeExists',      srcSearch],
    ['parseSseText',         srcSseJs],
    ['createRequestId',      srcChatJs],
    ['buildChatHistory',     srcChatJs],
    ['isCompleteAnswer',     srcChatJs],
    ['getMessageCopyText',   srcChatJs],
  ]) {
    const srcNorm  = normalize(extractFn(src,     fn));
    const testNorm = normalize(extractFn(testSelf, fn));
    const ok = srcNorm === testNorm;
    console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${fn}`);
    if (ok) {
      pass++;
    } else {
      fail++;
      const diffAt = [...srcNorm].findIndex((c, i) => c !== testNorm[i]);
      console.log(`         diverge em posição ${diffAt}`);
      console.log(`         src: ...${srcNorm.slice(Math.max(0, diffAt - 20), diffAt + 40)}...`);
      console.log(`         test:...${testNorm.slice(Math.max(0, diffAt - 20), diffAt + 40)}...`);
    }
  }
}

console.log('\n[Message actions] selecao nativa e copia integral');
{
  const errorCardText = getMessageCopyText({
    role: 'errorCode',
    entries: [{ code: '13.B2.D2', text: 'Atolamento na bandeja 2.' }],
  });
  const checks = [
    ['mensagem comum copia o texto completo', getMessageCopyText({ role: 'ai', text: 'Resposta completa.' }) === 'Resposta completa.'],
    ['card de codigo copia codigo e descricao', errorCardText === '13.B2.D2\nAtolamento na bandeja 2.'],
    ['texto selecionavel permanece no ChatScreen', srcChatJs.includes('selectable')],
    ['wrapper de long-press foi removido', !srcChatJs.includes('onLongPress={() => confirmDeleteMessage')],
  ];
  for (const [label, ok] of checks) {
    console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`);
    if (ok) pass++; else fail++;
  }
}

console.log('\n[Backend auth] token Firebase e 401 no ChatScreen');
{
  const tokenReadAt = srcChatJs.indexOf('authToken = await getValidToken()');
  const requestAt = srcChatJs.indexOf('const xhr = new XMLHttpRequest()');
  const requestIdAt = srcChatJs.indexOf('const requestId = createRequestId()');
  const retryFunctionAt = srcChatJs.indexOf('function startRequest(attempt)');
  const deterministicId = createRequestId(1234567890, () => 0.123456789);
  const checks = [
    ['ChatScreen importa getValidToken', srcChatJs.includes("import { getValidToken } from './auth'")],
    ['token e renovado antes de criar o XHR', tokenReadAt >= 0 && requestAt > tokenReadAt],
    ['Authorization usa Bearer token', srcChatJs.includes("xhr.setRequestHeader('Authorization', `Bearer ${authToken}`)")],
    ['401 tem tratamento dedicado antes do fallback', srcChatJs.includes('if (xhr.status === 401)')],
    ['mensagem de sessao expirada e clara', srcChatJs.includes('Sessão expirada, faça login novamente.')],
    ['getValidToken renova token perto de expirar', srcAuthJs.includes('Number(expiry) > Date.now() + 60000') && srcAuthJs.includes('await _refreshToken(refreshToken, email)')],
    ['evento SSE usage atualiza contador global', srcChatJs.includes("ev.type === 'usage'") && srcChatJs.includes('onUsage(ev.unlimited')],
    ['contador global sobrevive a troca de modelo', srcAppJs.includes('const [dailyUsage, setDailyUsage] = useState(null)') && srcAppJs.includes('usage={dailyUsage}')],
    ['limite pessoal e provider 429 têm mensagens distintas', srcChatJs.includes('DAILY_LIMIT_MESSAGE') && srcChatJs.includes('PROVIDER_LIMIT_MESSAGE') && srcChatJs.includes("response.error === 'rate_limit'")],
    ['app não acessa Firestore diretamente', !/firestore|firebase-admin/i.test([srcAppJs, srcChatJs, srcAuthJs].join('\n'))],
    ['requestId tem formato aceito pelo backend', /^[A-Za-z0-9_-]{16,128}$/.test(deterministicId)],
    ['requestId nasce antes do retry e entra no payload', requestIdAt >= 0 && requestIdAt < retryFunctionAt && srcChatJs.includes('requestId,')],
    ['retry reutiliza o payload com o mesmo requestId', srcChatJs.includes('setTimeout(() => startRequest(attempt + 1)') && srcChatJs.includes('xhr.send(payload)')],
  ];
  for (const [label, ok] of checks) {
    console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`);
    if (ok) pass++; else fail++;
  }
}

console.log('\n[Conversation cleanup] gatilho no cabecalho');
{
  const checks = [
    ['faixa acima do input foi removida', !srcChatJs.includes('clearConversationBar') && !srcChatJs.includes('clearConversationBtn')],
    ['lixeira so aparece na Consulta com mensagens', srcAppJs.includes("activeTab === 'chat' && (") && srcAppJs.includes('messages.length > 0 && <TouchableOpacity')],
    ['lixeira reutiliza a limpeza do modelo atual', srcAppJs.includes('onPress: handleClearConversation') && srcAppJs.includes('clearConversation(previous, chatKey)')],
  ];
  for (const [label, ok] of checks) {
    console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`);
    if (ok) pass++; else fail++;
  }
}

console.log('\n[Onboarding] roteiro deterministico e flag por usuario');
{
  const srcBubbleJs = readFileSync(resolve(ROOT, 'src/AssistantBubble.js'), 'utf8');
  const srcOnboardingJs = readFileSync(resolve(ROOT, 'src/onboarding.js'), 'utf8');
  const checks = [
    ['cinco passos com abas esperadas', ONBOARDING_STEPS.length === 5 && ONBOARDING_STEPS[0].target === 'equipment' && ONBOARDING_STEPS[4].target === 'bubble'],
    ['flag e isolado por usuario', onboardingStorageKey('tecnico@empresa.com') === 'tg_onboarding_done_tecnico@empresa.com'],
    ['indice invalido nao cria passo', getOnboardingStep(-1) === null && getOnboardingStep(5) === null],
    ['roteiro nao usa IA ou busca', !/fetch\(|API_URL|searchErrorCode|semanticSearchManual|from\s+['"].*search/.test(srcOnboardingJs)],
    ['tutorial antigo foi removido', !srcAppJs.includes('TutorialScreen') && !srcAppJs.includes('tg_tutorial_seen')],
    ['bolha desabilita PanResponder durante tour', srcBubbleJs.includes('...(tour ? {} : panResponder.panHandlers)')],
    ['spotlight fica acima dos overlays existentes', srcBubbleJs.includes('tourRoot: { zIndex: 70 }')],
    ['spotlight e balão respeitam as bordas da tela', srcBubbleJs.includes('function clampSpotlight') && srcBubbleJs.includes('function getTourBubblePosition') && srcBubbleJs.includes('function getTourBalloonPosition')],
  ];
  for (const [label, ok] of checks) {
    console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`);
    if (ok) pass++; else fail++;
  }
}

console.log('\n[Error families] mapa aprovado por modelo');
for (const [code, modelId, expected] of [
  ['13.B2.D2', 'hp_e826', 'Atolamento'],
  ['50.FF.02', 'hp_e826', 'Fusor'],
  ['59.05.50', 'hp_e826', 'Motor'],
  ['53.B0.02', 'hp_e826', 'Bandeja'],
  ['64.04.02', 'hp_e826', 'Acessorio/Hardware'],
  ['39.8', 'hp_e62655', null],
  ['SC543', 'ricoh_sp3710', 'Motor/Fusao'],
  ['SC541', 'ricoh_imc3000', 'Transporte de papel/Fusao'],
  ['SC541', 'ricoh_mp2555_series', 'Transporte de papel/Fusao'],
  ['SC702-01', 'ricoh_mp2555_series', 'Perifericos'],
  ['SC845-01', 'ricoh_mp2555_series', 'Controlador'],
  ['SC940-01', 'ricoh_mp2555_series', 'Diversos'],
]) {
  const actual = getErrorFamily(code, modelId);
  const ok = actual === expected;
  console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${code} (${modelId}) → ${actual}`);
  if (ok) pass++; else fail++;
}

console.log('\n[Chat history] card local nao segue para provider; so pares completos');
{
  const t = (label, ok) => { console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`); if (ok) pass++; else fail++; };
  // H(msgs): o último item é a pergunta atual; chama como o ChatScreen (anteriores, q)
  const H = msgs => JSON.stringify(buildChatHistory(msgs.slice(0, -1), msgs[msgs.length - 1].text));
  const J = arr => JSON.stringify(arr.map(([role, content]) => ({ role, content })));
  const U = text => ({ role: 'user', text });
  const AI = (text, extra = {}) => ({ role: 'ai', text, streaming: false, ...extra });
  const CARD = { role: 'errorCode', entries: [{ code: 'X' }] };

  t('MAX_HISTORY_PAIRS = 2 no ChatScreen (mesmo valor da cópia)', srcChatJs.includes('export const MAX_HISTORY_PAIRS = 2;'));

  // Teste original restaurado no formato real da chamada: 3 turnos, pergunta atual por último.
  t('card errorCode excluído; par anterior + pergunta atual por último (3 turnos)',
    JSON.stringify(buildChatHistory([U('13.b2.d2'), CARD, AI('Resposta anterior')], '13.B2.D2')) ===
    J([['user', '13.b2.d2'], ['assistant', 'Resposta anterior'], ['user', '13.B2.D2']]));

  // Chamada exatamente como o ChatScreen faz: buildChatHistory(messages, q), antes do card e da bolha
  {
    const call = srcChatJs.match(/const history = buildChatHistory\(([^)]*)\);/);
    t('ChatScreen chama buildChatHistory(messages, q)', !!call && call[1] === 'messages, q');
    t('q é o mesmo texto da mensagem do usuário', srcChatJs.includes("const userMsg = { id: Date.now(), role: 'user', text: q };"));
    const iHist = srcChatJs.indexOf('const history = buildChatHistory(messages, q);');
    t('histórico é montado antes do card de código e da bolha da IA',
      iHist > 0 && iHist < srcChatJs.indexOf("role: 'errorCode', entries: errorEntries") &&
      iHist < srcChatJs.indexOf("role: 'ai', text: '', streaming: true"));
    t('payload envia esse histórico', srcChatJs.includes('messages: history,'));
    const messages = [U('q1'), AI('r1'), U('SC992'), AI('', { streaming: true })];
    const h = buildChatHistory(messages, 'SC541-01');
    t('último item enviado é sempre { role: user, content: q }',
      JSON.stringify(h[h.length - 1]) === JSON.stringify({ role: 'user', content: 'SC541-01' }));
  }
  // A pergunta atual não depende da ordem: bolha em andamento, card ou pergunta no fim das anteriores
  for (const [label, prev] of [
    ['bolha da IA em andamento no fim', [U('q1'), AI('r1'), U('q2'), AI('', { streaming: true })]],
    ['card de código no fim', [U('q1'), AI('r1'), CARD]],
    ['a própria pergunta já inserida no fim (ordem do C1)', [U('q1'), AI('r1'), U('q2')]],
    ['bolha de erro no fim', [U('q1'), AI('r1'), U('x'), AI('falha', { isError: true })]],
  ]) {
    const h = buildChatHistory(prev, 'q2');
    t(`pergunta atual sempre presente e por último: ${label}`,
      JSON.stringify(h) === J([['user', 'q1'], ['assistant', 'r1'], ['user', 'q2']]));
  }

  // Caso A do relatório: resposta que travou/ficou vazia → pergunta órfã não vai junto
  t('caso A (resposta vazia/travada): só a pergunta atual',
    H([U('SC992'), AI('', { streaming: true }), U('SC541-01')]) === J([['user', 'SC541-01']]));
  t('caso A sem bolha de IA (app fechou antes): só a pergunta atual',
    H([U('SC992'), U('SC541-01')]) === J([['user', 'SC541-01']]));
  // Caso B: bolha de erro não vira "resposta" da IA nem leva a pergunta junto
  t('caso B (bolha de erro): só a pergunta atual',
    H([U('SC992'), AI('Sem conexão com o servidor.', { isError: true }), U('SC541-01')]) === J([['user', 'SC541-01']]));
  t('resposta parcial que terminou em erro (texto + isError) fica de fora',
    H([U('A'), AI('meio da resp', { isError: true }), U('B')]) === J([['user', 'B']]));
  t('resposta parcial salva com streaming:true (app morto no meio) fica de fora',
    H([U('A'), AI('meio da resp', { streaming: true }), U('B')]) === J([['user', 'B']]));
  t('resposta offline (trechos locais) fica de fora com a pergunta',
    H([U('A'), AI('Modo offline — Trechos...', { offline: true }), U('B')]) === J([['user', 'B']]));
  t('resposta só com espaços conta como vazia',
    H([U('A'), AI('   \n '), U('B')]) === J([['user', 'B']]));

  // Sequências mistas
  t('mista: par ok, erro, card + par ok, offline, travada → 2 pares bons + atual',
    H([U('q1'), AI('r1'), U('q2'), AI('falha', { isError: true }), U('q3'), CARD, AI('r3'),
       U('q4'), AI('off', { offline: true }), U('q5'), AI('', { streaming: true }), U('q6')]) ===
    J([['user', 'q1'], ['assistant', 'r1'], ['user', 'q3'], ['assistant', 'r3'], ['user', 'q6']]));
  t('limite: só os 2 últimos pares completos + a pergunta atual',
    H([U('q1'), AI('r1'), U('q2'), AI('r2'), U('q3'), AI('r3'), U('q4')]) ===
    J([['user', 'q2'], ['assistant', 'r2'], ['user', 'q3'], ['assistant', 'r3'], ['user', 'q4']]));
  t('várias perguntas seguidas sem resposta: nenhuma vai junto',
    H([U('q1'), AI('r1'), U('x'), U('y'), U('z')]) === J([['user', 'q1'], ['assistant', 'r1'], ['user', 'z']]));
  t('favorito restaurado (card + resposta sem pergunta) não vira par',
    H([CARD, AI('resposta salva'), U('e a peça?')]) === J([['user', 'e a peça?']]));
  t('mensagem antiga sem campo streaming (histórico salvo de versão anterior) conta como completa',
    H([U('q1'), { role: 'ai', text: 'r1' }, U('q2')]) === J([['user', 'q1'], ['assistant', 'r1'], ['user', 'q2']]));
  t('conversa limpa: mesmos turnos que a versão anterior (2 pares + atual)',
    H([U('q1'), AI('r1'), U('q2'), AI('r2'), U('q3')]) ===
    J([['user', 'q1'], ['assistant', 'r1'], ['user', 'q2'], ['assistant', 'r2'], ['user', 'q3']]));
  t('conversa vazia: só a pergunta atual', H([U('primeira')]) === J([['user', 'primeira']]));

  // A conversa visível não muda: a função não altera o array nem as mensagens
  {
    const msgs = [U('SC992'), AI('', { streaming: true }), CARD, U('q'), AI('r'), U('SC541-01')];
    const before = JSON.stringify(msgs);
    buildChatHistory(msgs, 'nova');
    t('buildChatHistory não altera as mensagens da tela', JSON.stringify(msgs) === before);
    t('ChatScreen ainda mostra newMsgs inteiro; só o histórico enviado é filtrado',
      srcChatJs.includes('const newMsgs = [...messages, userMsg];') && srcChatJs.includes('setMessages(newMsgs);'));
  }

  // Propriedade com semente fixa: 3000 conversas aleatórias
  {
    let seed = 20261210;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const kinds = [
      () => AI('ok ' + rnd()), () => AI(''), () => AI('x', { isError: true }), () => AI('x', { streaming: true }),
      () => AI('x', { offline: true }), () => CARD, () => U('u ' + rnd()), () => ({ role: 'ai', text: 'legado' }),
    ];
    let bad = 0;
    for (let n = 0; n < 3000; n++) {
      const msgs = [];
      const len = Math.floor(rnd() * 14);
      for (let k = 0; k < len; k++) msgs.push(kinds[Math.floor(rnd() * kinds.length)]());
      const h = buildChatHistory(msgs, 'ATUAL');
      const valid = new Set(msgs.filter(isCompleteAnswer).map(m => m.text));
      const alternates = h.every((m, i) => m.role === (i % 2 === 0 ? 'user' : 'assistant'));
      const ok = h.length % 2 === 1 && h.length <= 2 * MAX_HISTORY_PAIRS + 1 && alternates &&
        h[h.length - 1].content === 'ATUAL' &&
        h.filter(m => m.role === 'assistant').every(m => valid.has(m.content));
      if (!ok) bad++;
    }
    t('3000 conversas aleatórias: começa em user, alterna, termina na pergunta atual, só respostas válidas, ≤ 5 turnos', bad === 0);
  }
}

console.log('\n[Code favorite] snapshot autossuficiente e restauracao local');
{
  const entry = { code: '13.B2.D2', serviceKey: 'hp_e826_cpmd', text: 'Atolamento na bandeja 2.' };
  const answer = { role: 'ai', text: 'Remova o papel preso.', streaming: false, source: 'Manual: E826', fromManual: true };
  const favorite = createCodeFavorite({ entry, answer, manual: { id: 'hp_e826', label: 'HP E826', color: '#149BFF' }, family: 'Atolamento', source: 'Manual (CPMD)' });
  const restored = getCodeFavoriteRestoreMessages(favorite, 100);
  const checks = [
    ['estrela exige uma entrada e IA completa', canSaveCodeFavorite([entry], answer)],
    ['estrela some durante streaming', !canSaveCodeFavorite([entry], { ...answer, streaming: true })],
    ['estrela some para erro ou varios codigos', !canSaveCodeFavorite([entry], { ...answer, isError: true }) && !canSaveCodeFavorite([entry, entry], answer)],
    ['favorito salva card e resposta', favorite.savedCard.entries[0].code === entry.code && favorite.savedAnswer.text === answer.text],
    ['restauracao insere card e resposta com IDs novos', restored?.[0].role === 'errorCode' && restored?.[1].role === 'ai' && restored[0].id !== restored[1].id],
    ['favorito antigo nao gera reconsulta', getCodeFavoriteRestoreMessages({ type: 'code', modelId: 'hp_e826' }) === null],
    ['limpar conversa nao altera snapshot do favorito', clearConversation({ hp_e826: [{ id: 'old' }] }, 'hp_e826').hp_e826 === undefined && favorite.savedAnswer.text === answer.text],
  ];
  for (const [label, ok] of checks) {
    console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`);
    if (ok) pass++; else fail++;
  }
}

console.log('\n[Code favorite] reabertura local sem IA');
{
  const start = srcAppJs.indexOf('function openCodeFavorite');
  const end = srcAppJs.indexOf('\n  function modelFavorite', start);
  const restoreHandler = srcAppJs.slice(start, end);
  const checks = [
    ['reabertura escreve no historico do modelId', restoreHandler.includes('[item.modelId]: [...(previous[item.modelId] || []), ...restored]')],
    ['reabertura nao agenda pergunta nem chama busca', !restoreHandler.includes('setPendingQuestion') && !restoreHandler.includes('searchErrorCode') && !restoreHandler.includes('fetch(')],
    ['limpeza nao toca favoritos', !srcAppJs.slice(srcAppJs.indexOf('function handleClearAllConversations'), srcAppJs.indexOf('function openCodeFavorite')).includes('setFavorites')],
  ];
  for (const [label, ok] of checks) {
    console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`);
    if (ok) pass++; else fail++;
  }
}

// ── Positivos por modelo ──────────────────────────────────────────────────────
console.log('[E52645] cpmd-only code (10.00.00) → deve achar via cpmd');
expect('10.00.00 via E52645 searchKeys', '10.00.00', KEYS.E52645, true);

console.log('[E52645] service code (99.09.67) → deve achar via service');
expect('99.09.67 via E52645 searchKeys', '99.09.67', KEYS.E52645, true);

console.log('[E62655] e62655_cpmd-only code (10.00.30) → deve achar via e62655_cpmd');
expect('10.00.30 via E62655 searchKeys', '10.00.30', KEYS.E62655, true);

console.log('[E62655] 66.80.01 (e62655_cpmd) → deve achar');
expect('66.80.01 via E62655 searchKeys', '66.80.01', KEYS.E62655, true);

console.log('[E62655] bug-leve 5 codes → devem achar (fix)');
for (const code of ['66.80.03', '66.80.19', '66.80.20', '99.09.67', '31.13.01']) {
  expect(`${code} via E62655 searchKeys`, code, KEYS.E62655, true);
}

console.log('[Ricoh imc3000] SC285-00 → deve achar via ricoh_imc3000_service');
expect('SC285-00 via imc3000 searchKeys', 'SC285-00', KEYS.imc3000, true);

console.log('[Ricoh mpc3004] SC285-00 → deve achar via ricoh_mpc3004_service');
expect('SC285-00 via mpc3004 searchKeys', 'SC285-00', KEYS.mpc3004, true);

console.log('[Ricoh SP 3710] códigos SC### e SC542-## → devem achar via ricoh_sp3710_service');
for (const code of ['SC202', 'SC541', 'SC543', 'SC688', 'SC542-01']) {
  expect(`${code} via sp3710 searchKeys`, code, KEYS.sp3710, true);
}

console.log('[HP E826] CPMD codes -> devem achar via hp_e826_cpmd');
for (const code of ['13.B2.D2', '13.B9.A1', '10.00.35', '99.09.67', '59.05.50']) {
  expect(`${code} via E826 searchKeys`, code, KEYS.E826, true);
}

// ── Lote 1 — subcódigos inline ● (5 famílias) ────────────────────────────────
console.log('\n[Lote 1 — 66.80] 66.80.01 (Y-align) → deve achar via E52645 cpmd');
expect('66.80.01 via E52645 searchKeys', '66.80.01', KEYS.E52645, true);

console.log('[Lote 1 — 13.B9] 13.B9.A1 (Fuser jam Tray 1) → deve achar via E52645 cpmd');
expect('13.B9.A1 via E52645 searchKeys', '13.B9.A1', KEYS.E52645, true);

console.log('[Lote 1 — 33.05] 33.05.01 (Boot code corrupt) → deve achar via E52645 cpmd');
expect('33.05.01 via E52645 searchKeys', '33.05.01', KEYS.E52645, true);

console.log('[Lote 1 — 80.03] 80.03.01 (No PGP buffers) → deve achar via E52645 cpmd');
expect('80.03.01 via E52645 searchKeys', '80.03.01', KEYS.E52645, true);

console.log('[Lote 1 — 13.B2] 13.B2.A4 (Registration sensor Tray 4) → deve achar via E52645 cpmd');
expect('13.B2.A4 via E52645 searchKeys', '13.B2.A4', KEYS.E52645, true);

// ── Lote 2 — faixas expandidas ───────────────────────────────────────────────
console.log('\n[Lote 2 — range] SC816-11 (intermediário imc3000 SC81610 to 12) → deve achar');
expect('SC816-11 via imc3000 searchKeys', 'SC816-11', KEYS.imc3000, true);

console.log('[Lote 2 — range] SC816-17 (intermediário SC81615 to 18) → deve achar');
expect('SC816-17 via imc3000 searchKeys', 'SC816-17', KEYS.imc3000, true);

console.log('[Lote 2 — range] SC874-63 (intermediário SC87461 to -65) → deve achar');
expect('SC874-63 via imc3000 searchKeys', 'SC874-63', KEYS.imc3000, true);

console.log('[Lote 2 — range] SC865-60 (intermediário SC865-50 to 73, mpc3004) → deve achar');
expect('SC865-60 via mpc3004 searchKeys', 'SC865-60', KEYS.mpc3004, true);

console.log('[Lote 2 — range] SC864-15 (intermediário SC864-02 to 23, mpc3004) → deve achar');
expect('SC864-15 via mpc3004 searchKeys', 'SC864-15', KEYS.mpc3004, true);

console.log('[Lote 2 — threshold] SC361-01 (condition table row, mpc3004) → deve achar');
expect('SC361-01 via mpc3004 searchKeys', 'SC361-01', KEYS.mpc3004, true);

console.log('[Lote 2 — threshold] SC910-01 (condition table row, mpc3004) → deve achar');
expect('SC910-01 via mpc3004 searchKeys', 'SC910-01', KEYS.mpc3004, true);

console.log('[Lote 2 — threshold] SC672-20 (condition table row, imc3000) → deve achar');
expect('SC672-20 via imc3000 searchKeys', 'SC672-20', KEYS.imc3000, true);

console.log('[Lote 2 — threshold] SC911-20 (condition table row, imc3000) → deve achar');
expect('SC911-20 via imc3000 searchKeys', 'SC911-20', KEYS.imc3000, true);

// ── Lote 3 — espaço SC816-99, OCCURS, faixa de partição, stubs ───────────────
console.log('\n[Lote 3 — espaço] SC816-99 (SC 81699 imc3000) → deve achar');
expect('SC816-99 via imc3000 searchKeys', 'SC816-99', KEYS.imc3000, true);

console.log('[Lote 3 — espaço] SC816-99 (SC 816-99 mpc3004) → deve achar');
expect('SC816-99 via mpc3004 searchKeys', 'SC816-99', KEYS.mpc3004, true);

console.log('[Lote 3 — OCCURS] SC843-02 (SC843-02 OCCURS section, mpc3004) → deve achar');
expect('SC843-02 via mpc3004 searchKeys', 'SC843-02', KEYS.mpc3004, true);

console.log('[Lote 3 — partition range] SC863-23 (end of SC863-02…23 range, mpc3004) → deve achar');
expect('SC863-23 via mpc3004 searchKeys', 'SC863-23', KEYS.mpc3004, true);

console.log('[Lote 3 — partition range] SC865-23 (end of SC865-02…23 range, mpc3004) → deve achar');
expect('SC865-23 via mpc3004 searchKeys', 'SC865-23', KEYS.mpc3004, true);

console.log('[Lote 3 — stub] SC544-00 (fusing unit stub, imc3000) → deve achar');
expect('SC544-00 via imc3000 searchKeys', 'SC544-00', KEYS.imc3000, true);

console.log('[Lote 3 — stub] SC544-00 (fusing unit stub, mpc3004) → deve achar');
expect('SC544-00 via mpc3004 searchKeys', 'SC544-00', KEYS.mpc3004, true);

console.log('[Lote 3 — stub] SC852-02 (ARFU stub, mpc3004) → deve achar');
expect('SC852-02 via mpc3004 searchKeys', 'SC852-02', KEYS.mpc3004, true);

console.log('\n[Ricoh MP 2555/3055/3555 - Camada 1] conteudo indexado e parts fora da busca');
expectIndexContains(
  'MP 2555 User Guide via Poppler -> Web Image Monitor / pasta compartilhada',
  'ricoh_mp2555_guia',
  ['Web Image Monitor', 'Criar uma pasta compartilhada']
);
expectIndexContains(
  'MP 2555 Service Manual via Poppler -> D284 MP 2555 e fusing unit',
  'ricoh_mp2555_service',
  ['D284', 'MP 2555', 'fusing unit']
);
expectIndexMissing(
  'MP 2555 Parts Catalog listado mas ausente do search_index',
  'ricoh_mp2555_parts_catalog'
);
{
  const keys = KEYS.mp2555Series;
  const canonicalIds = [
    'ricoh_mp2555_guia',
    'ricoh_mp2555_service',
    'ricoh_mp2555_parts_catalog',
  ];
  const presentationOk = (srcDataJs.match(/id: 'ricoh_mp2555_series'/g) || []).length === 1
    && (srcDataJs.match(/id: 'ricoh_mp2555_series_group'/g) || []).length === 1
    && !srcDataJs.includes("id: 'ricoh_mp3055'")
    && !srcDataJs.includes("id: 'ricoh_mp3555'")
    && canonicalIds.every(id => (srcDataJs.match(new RegExp(`id: '${id}'`, 'g')) || []).length === 1);
  const searchOk = JSON.stringify(keys) === JSON.stringify([
    'ricoh_mp2555_service',
    'ricoh_mp2555_guia',
  ]) && keys.every(key => Array.isArray(searchData[key]) && searchData[key].length > 0);
  console.log(`  [${presentationOk ? 'PASS' : 'FAIL'}] uma entrada da serie e tres manuais canonicos sem duplicacao`);
  if (presentationOk) pass++; else fail++;
  console.log(`  [${searchOk ? 'PASS' : 'FAIL'}] serie MP 2555/3055/3555 usa as duas chaves Poppler compartilhadas`);
  if (searchOk) pass++; else fail++;
}
expectIndexContains(
  'MP 2555 nao reutiliza chunks da SP 3710',
  'ricoh_mp2555_service',
  ['D284', 'MP 2555'],
  ['SP 3710DN']
);

// ── Negativos cross-model ─────────────────────────────────────────────────────
console.log('\n[Cross-model isolation] Código E62655-only não vaza para E52645');
expect('10.00.30 (e62655-only) via E52645 keys → NOT FOUND', '10.00.30', KEYS.E52645, false);

console.log('[Cross-model isolation] SC Ricoh não vaza para HP');
expect('SC285-00 via E52645 keys → NOT FOUND', 'SC285-00', KEYS.E52645, false);
expect('SC285-00 via E62655 keys → NOT FOUND', 'SC285-00', KEYS.E62655, false);

console.log('[Cross-model isolation] SC imc3000-only não vaza para mpc3004');
expect('SC860-03 (imc3000-only) via mpc3004 keys → NOT FOUND', 'SC860-03', KEYS.mpc3004, false);

console.log('[Cross-model isolation] SC mpc3004-only não vaza para imc3000');
expect('SC665-01 (mpc3004-only) via imc3000 keys → NOT FOUND', 'SC665-01', KEYS.imc3000, false);

console.log('[Cross-model isolation] SP 3710 colidindo com IM C3000/MP C3004 não cruza descrições');
expectContains(
  'SC541 via SP 3710 → fusing thermistor do 3710, não thermopile dos coloridos',
  'SC541',
  KEYS.sp3710,
  ['Fusing thermistor (TH1) error'],
  ['Thermopile']
);
expectContains(
  'SC541 via IM C3000 → thermopile da IM, não fusing thermistor TH1 do 3710',
  'SC541',
  KEYS.imc3000,
  ['Thermopile'],
  ['Fusing thermistor (TH1) error']
);
expectContains(
  'SC543 via SP 3710 → high temperature do 3710, não thermopile dos coloridos',
  'SC543',
  KEYS.sp3710,
  ['High temperature error (soft)', '235'],
  ['Thermopile']
);
expectContains(
  'SC543 via IM C3000 → thermopile da IM, não texto do 3710',
  'SC543',
  KEYS.imc3000,
  ['Thermopile'],
  ['235']
);
expectContains(
  'SC202 via SP 3710 → polygon mirror motor M4 do 3710',
  'SC202',
  KEYS.sp3710,
  ['Polygon mirror motor (M4) on timeout error'],
  ['Polygon Motor: ON Timeout Error']
);
expectContains(
  'SC202 via IM C3000 → polygon motor da IM, não M4 do 3710',
  'SC202',
  KEYS.imc3000,
  ['Polygon Motor: ON Timeout Error'],
  ['Polygon mirror motor (M4) on timeout error']
);
expect('SC688 (3710-only) via imc3000 keys → NOT FOUND', 'SC688', KEYS.imc3000, false);
expect('SC688 (3710-only) via mpc3004 keys → NOT FOUND', 'SC688', KEYS.mpc3004, false);

console.log('[Cross-model isolation] MP 2555 versus SP 3710 - 17 colisoes nos dois sentidos');
for (const [code, mpText, otherText] of [
  ['SC202', 'Polygon Motor: ON Timeout Error', 'polygon mirror motor (M4)'],
  ['SC203', 'Polygon Motor: OFF Timeout Error', 'polygon mirror motor (M4)'],
  ['SC204', 'Polygon Motor: XSCRDY Signal Error', 'signal remains HIGH'],
  ['SC220', 'Laser Synchronization Detection Error: Leading Edge', '0.4 sec'],
  ['SC520', 'Registration Motor: Lock', 'main motor (M3)'],
  ['SC541', 'Fusing Thermopile (Center) Disconnection', 'Fusing thermistor (TH1) error'],
  ['SC542-02', 'Fusing Thermopile (Center) Thermopile Does Not Reload', 'Fuser reload error'],
  ['SC542-03', 'Fusing Thermopile (Center) Does Not Reload', 'Fuser reload error'],
  ['SC543', 'Fusing Thermopile (Center) High Temperature', '235°C'],
  ['SC544', 'Fusing High Temperature Detection', '250°C'],
  ['SC545', 'Fusing Central Heater Continuously Heat', 'Fuser full heater error'],
  ['SC547', 'Zero cross Error (relay-contact soldering)', 'Zero cross error'],
  ['SC551', 'NC Sensor (End) Disconnection', 'Non-contact thermistor error'],
  ['SC552', 'Fusing Thermopile (Edge) Does Not Reload', 'Fuser reload error (non-contact thermistor)'],
  ['SC553', 'Fusing Thermopile (Edge) High Temperature', '220°C'],
  ['SC554', 'Fusing Thermopile (Edge) High Temperature', '228°C'],
  ['SC559', 'Fusing Jam Detected for 3 Times Consecutively', 'Fuser 3 times jam error'],
]) {
  expectContains(`${code} via MP 2555`, code, KEYS.mp2555Series, [mpText]);
  expectContains(`${code} via SP 3710`, code, KEYS.sp3710, [otherText]);
}

console.log('[Cross-model isolation] MP 2555 versus IM C3000 - 20 diferencas nos dois sentidos');
for (const [code, mpText, imText] of [
  ['SC702-01', 'Protection Device Intercept Error 1 (ARDF)', 'ARDF DF3110 Error'],
  ['SC720-03', 'Protection Device Intercept Error 1', 'Booklet Finisher SR3290'],
  ['SC720-06', 'Access error to NVRAM', 'Booklet Finisher SR3290'],
  ['SC721-03', 'Protection Device Intercept Error 1', 'Booklet Finisher SR3270'],
  ['SC721-06', 'Access error to NVRAM', 'Booklet Finisher SR3270'],
  ['SC721-24', 'Paper Exit Guide Plate Open/Close Motor', 'DC motor control error'],
  ['SC721-41', 'Feedout Pawl Motor Error', 'Release Motor Error'],
  ['SC721-70', 'Tray Lift Motor Error', 'Folding Transport Motor Error'],
  ['SC722-06', 'Access error to NVRAM', 'Finisher SR3260 Error'],
  ['SC722-24', 'Paper Exit Guide Plate Open/Close Motor Error', 'Protection Device Intercept Error 1'],
  ['SC724-38', 'Stack Height Lever Motor Error', 'paper press HP sensor'],
  ['SC724-70', 'Tray Lift Motor Error', 'Shift Tray Ascent/Descent Motor Error'],
  ['SC724-86', 'Stapler Motor Error', 'Cooling Fan Motor Lock'],
  ['SC845-01', 'Engine Board', 'Controller board'],
  ['SC845-02', 'Controller Board', 'Operation panel'],
  ['SC845-05', 'firmware cannot be read', 'Not available for this machine'],
  ['SC940-01', '1st Paper Feed Tray Pickup Solenoid', 'Toner supply motor (K)'],
  ['SC940-02', '2nd Paper Feed Tray Pickup Solenoid', 'Toner supply motor (C)'],
  ['SC940-03', 'Bypass Pickup Solenoid', 'Toner supply motor (M)'],
  ['SC940-04', 'Paper Exit Switching Solenoid', 'Toner supply motor (Y)'],
]) {
  expectContains(`${code} via MP 2555`, code, KEYS.mp2555Series, [mpText]);
  expectContains(`${code} via IM C3000`, code, KEYS.imc3000, [imText]);
}

// ── Dedup interno ─────────────────────────────────────────────────────────────
// 99.09.67 existe sob 'service' e pode aparecer em múltiplas chaves do E52645;
// searchErrorCode deve deduplicar e retornar cada texto no máximo uma vez.
console.log('[Dedup] 99.09.67 via E52645 searchKeys não retorna duplicatas');
{
  const results = searchErrorCode('99.09.67', KEYS.E52645);
  const sigs = results.map(t => t.slice(0, 80));
  const unique = new Set(sigs);
  const ok = unique.size === sigs.length;
  const marker = ok ? '✓' : '✗ FAIL';
  console.log(`  [${marker}] dedup: ${results.length} resultados, ${unique.size} únicos`);
  if (ok) pass++; else { fail++; console.log('  DUPLICATAS DETECTADAS'); }
}

// ── computeFoundInManual — gate booleano (bug confirmado em device Hermes) ────
// Valores reais observados no APK diagnóstico (run #109, branch diag):
//   q=66.80.03 | errorChunks=1 | manualChunks=1 | hasRC=[false,false,false]
// Lógica antiga: chunks.length>0 && hasRC.some(Boolean) = true && false = false ← BUG
// Fix:  computeFoundInManual(errorChunks, chunks, hasRC) → true quando errorChunks>0
console.log('\n[computeFoundInManual] gate booleano do selo/offline');
{
  const FAKE = 'stapler malfunction 66.80.03 — Recommended action: turn off printer';

  // Caso real do bug (E52645, 66.80.03): errorChunks=1, hasRC todos false → deve ser true
  const r1 = computeFoundInManual([FAKE], [FAKE], [false, false, false]);
  const ok1 = r1 === true;
  console.log(`  [${ok1 ? '✓' : '✗ FAIL'}] errorChunks=1, hasRC=all-false → true  (fix bug 66.80.03 E52645)`);
  if (ok1) pass++; else fail++;

  // Prova que a lógica antiga retornava false (regressão documentada):
  const oldLogic = [FAKE].length > 0 && [false, false, false].some(Boolean);
  const ok2 = oldLogic === false;
  console.log(`  [${ok2 ? '✓' : '✗ FAIL'}] lógica antiga: errorChunks=1, hasRC=all-false → false  (documenta bug pré-fix)`);
  if (ok2) pass++; else fail++;

  // Caso negativo: código inexistente, sem chunks, sem hasRC → false
  const r3 = computeFoundInManual([], [], [false, false, false]);
  const ok3 = r3 === false;
  console.log(`  [${ok3 ? '✓' : '✗ FAIL'}] errorChunks=0, chunks=0, hasRC=all-false → false  (código inexistente)`);
  if (ok3) pass++; else fail++;

  // Caminho clássico preservado: manualChunks com hasRC=true → true
  const r4 = computeFoundInManual([], [FAKE], [false, true, false]);
  const ok4 = r4 === true;
  console.log(`  [${ok4 ? '✓' : '✗ FAIL'}] errorChunks=0, chunks=1, hasRC=[f,t,f] → true  (searchManual clássico)`);
  if (ok4) pass++; else fail++;
}

// ── parseSseText — parser SSE puro e testável ─────────────────────────────────
// Cobre os 4 cenários do onload/onprogress no ChatScreen (fix Gemini "Unexpected character: d").
console.log('\n[parseSseText] parser SSE — fix Gemini onload');
{
  // (a) stream completo chegando só no onload (onprogress não disparou: lastIndex=0)
  const full = [
    'data: {"type":"delta","text":"Olá"}',
    'data: {"type":"delta","text":" mundo"}',
    'data: {"type":"done","foundInManual":true}',
    '',
  ].join('\n');
  const evs_a = parseSseText(full);
  const ok_a  = evs_a.length === 3
    && evs_a[0].type === 'delta' && evs_a[0].text === 'Olá'
    && evs_a[1].type === 'delta' && evs_a[1].text === ' mundo'
    && evs_a[2].type === 'done';
  console.log(`  [${ok_a ? '✓' : '✗ FAIL'}] (a) stream completo no onload → 3 eventos, sem erro`);
  if (ok_a) pass++; else fail++;

  // (b) parte via onprogress + resto no onload → sem duplicação (usa offset lastIndex)
  // onprogress leu 2 eventos; onload recebe responseText.slice(lastIndex) = só o done
  const part1 = 'data: {"type":"delta","text":"Olá"}\ndata: {"type":"delta","text":" mundo"}\n';
  const part2 = 'data: {"type":"done","foundInManual":true}\n';
  const evs_p  = parseSseText(part1);  // simula onprogress
  const evs_ol = parseSseText(part2);  // simula onload com slice(lastIndex)
  const ok_b = evs_p.length === 2 && evs_ol.length === 1 && evs_ol[0].type === 'done';
  console.log(`  [${ok_b ? '✓' : '✗ FAIL'}] (b) onprogress=${evs_p.length} + onload=${evs_ol.length} → total 3 sem duplicação`);
  if (ok_b) pass++; else fail++;

  // (c) erro SSE (Gemini key inválida) → parseia sem expor "Unexpected character: d"
  const errSse = 'data: {"type":"error","message":"API_KEY_INVALID"}\n';
  const evs_c  = parseSseText(errSse);
  const ok_c   = evs_c.length === 1 && evs_c[0].type === 'error' && evs_c[0].message === 'API_KEY_INVALID';
  console.log(`  [${ok_c ? '✓' : '✗ FAIL'}] (c) erro SSE → parseia corretamente (sem JSON.parse cru em "data: ...")`);
  if (ok_c) pass++; else fail++;

  // (d) JSON puro (backend antigo sem SSE): parseSseText retorna [] → fallback JSON fica intacto
  const jsonOnly = '{"content":[{"text":"resposta"}],"foundInManual":true}';
  const evs_d   = parseSseText(jsonOnly);
  const ok_d    = evs_d.length === 0;
  console.log(`  [${ok_d ? '✓' : '✗ FAIL'}] (d) JSON puro → parseSseText retorna [] (fallback JSON preservado)`);
  if (ok_d) pass++; else fail++;

  // (e) stream totalmente consumido via onprogress (múltiplos chunks, lastIndex=responseText.length)
  // → onload processa slice(lastIndex) = '' → zero eventos, nenhuma duplicação
  const fullResponse = [
    'data: {"type":"delta","text":"chunk1"}',
    'data: {"type":"delta","text":"chunk2"}',
    'data: {"type":"done","foundInManual":true}',
    '',
  ].join('\n');
  // Simula onprogress lendo o body inteiro incrementalmente
  let lastIdx = 0;
  let totalEvents = 0;
  let doneSeenInProgress = false;
  // chunk 1: primeiros 2 eventos
  const chunk1 = fullResponse.slice(0, fullResponse.indexOf('data: {"type":"done"'));
  const p1 = parseSseText(fullResponse.slice(lastIdx, chunk1.length));
  lastIdx = chunk1.length;
  totalEvents += p1.length;
  // chunk 2: evento done
  const p2 = parseSseText(fullResponse.slice(lastIdx));
  lastIdx = fullResponse.length;
  totalEvents += p2.length;
  doneSeenInProgress = p2.some(ev => ev.type === 'done');
  // onload: slice(lastIndex) = '' → zero eventos
  const onloadEvs = parseSseText(fullResponse.slice(lastIdx));
  const ok_e = totalEvents === 3 && doneSeenInProgress && onloadEvs.length === 0;
  console.log(`  [${ok_e ? '✓' : '✗ FAIL'}] (e) stream incremental via onprogress (${totalEvents} eventos) → onload produz ${onloadEvs.length} eventos (sem duplicação)`);
  if (ok_e) pass++; else fail++;
}

// ── Stream SSE sem perda de texto (buffer de linha) ──────────────────────────
console.log('\n[SSE buffer] linha "data:" cortada por um read da rede não perde texto');
{
  const tst = (name, ok) => { console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${name}`); if (ok) pass++; else fail++; };

  // O ChatScreen consome o stream exatamente como o harness abaixo
  tst('ChatScreen não usa mais parseSseText direto (sem slice que descarta linha cortada)', !srcChatJs.includes('parseSseText('));
  tst('onprogress acumula em pending e consome só linhas completas',
    srcChatJs.includes('pending += xhr.responseText.slice(lastIndex);') && srcChatJs.includes('const { events, rest } = takeCompleteSse(pending);') && srcChatJs.includes('pending = rest;'));
  tst('onload processa o resto guardado (final=true)', srcChatJs.includes('takeCompleteSse(pending + xhr.responseText.slice(lastIndex), true)'));

  // Harness = sequência onprogress (um por corte) + onload, com o fallback JSON do ChatScreen
  const simulate = (body, cuts, take = takeCompleteSse) => {
    let responseText = '', lastIndex = 0, pending = '', text = '', done = false, usage = 0;
    const handle = evs => { for (const ev of evs) {
      if (ev.type === 'delta' && ev.text) text += ev.text;
      else if (ev.type === 'done') done = true;
      else if (ev.type === 'usage') usage++;
    } };
    for (const c of [...cuts, body.length]) {
      responseText = body.slice(0, c);
      pending += responseText.slice(lastIndex); lastIndex = responseText.length;
      const { events, rest } = take(pending); pending = rest; handle(events);
    }
    if (!done) handle(take(pending + responseText.slice(lastIndex), true).events);
    let fallbackError = false;
    if (!done) { try { JSON.parse(responseText); } catch { fallbackError = true; } }
    return { text, done, usage, fallbackError };
  };

  // Stream gravado no formato do backend: usage + deltas + usage + done, com acentos, aspas, \n, emoji
  const pieces = ['## Causa', ' provável\n', 'Fusor (Fusing unit) com "termistor"', ' aberto — ', 'verifique',
    ' o conector J12 ', 'e a lâmpada 🔥 de aquecimento.\n', '1. Desligue', ' o equipamento.\n', '2. Meça a resistência', ' do termistor.'];
  const ev = o => `data: ${JSON.stringify(o)}\n\n`;
  const body = ev({ type: 'usage', used: 3, limit: 20, remaining: 17 }) + pieces.map(t => ev({ type: 'delta', text: t })).join('')
    + ev({ type: 'usage', used: 4, limit: 20, remaining: 16 }) + ev({ type: 'done', foundInManual: true });
  const expected = pieces.join('');

  tst('sem cortes: texto idêntico + done + 2 usage', (() => { const r = simulate(body, []); return r.text === expected && r.done && r.usage === 2; })());

  let badOne = 0;
  for (let c = 1; c < body.length; c++) { const r = simulate(body, [c]); if (r.text !== expected || !r.done || r.usage !== 2 || r.fallbackError) badOne++; }
  tst(`1 corte em CADA posição (${body.length - 1} posições): texto idêntico em 100% (falhas=${badOne})`, badOne === 0);

  let seed = 12345; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const SAMPLES = 50000; let badTwo = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const a = 1 + rnd(body.length - 1), b = 1 + rnd(body.length - 1);
    const r = simulate(body, a === b ? [a] : [Math.min(a, b), Math.max(a, b)]);
    if (r.text !== expected || !r.done || r.usage !== 2 || r.fallbackError) badTwo++;
  }
  tst(`2 cortes, amostra de ${SAMPLES}: texto idêntico em 100% (falhas=${badTwo})`, badTwo === 0);

  const doneStart = body.lastIndexOf('data: {"type":"done"');
  let badDone = 0;
  for (let c = doneStart + 1; c < body.length; c++) { const r = simulate(body, [c]); if (!r.done || r.fallbackError) badDone++; }
  tst(`linha do done cortada em cada posição (${body.length - doneStart - 1}): done reconhecido, sem "Resposta inesperada" (falhas=${badDone})`, badDone === 0);

  tst('stream sem \\n no fim: onload processa a última linha', (() => { const r = simulate(body.replace(/\n+$/, ''), [10]); return r.text === expected && r.done; })());
  tst('JSON puro (backend antigo): nenhum evento → fallback JSON preservado',
    (() => { const j = '{"content":[{"text":"resposta"}],"foundInManual":true}'; const r = simulate(j, [7, 20]); return r.text === '' && !r.done && !r.fallbackError; })());

  // Resposta de ~8.000 chars em reads aleatórios de 200–1.600 bytes (sim do diagnóstico)
  const para = 'Passo 1: Desligue o equipamento e remova o cabo de força. Abra a porta direita e verifique o fusor (Fusing unit) — não toque nas peças quentes. ';
  let answer = '## Causa provável\n'; while (answer.length < 8000) answer += para; answer = answer.slice(0, 8000);
  const ds = []; for (let i = 0, k = 0; i < answer.length; k++) { const n = 5 + (k * 7) % 40; ds.push(answer.slice(i, i + n)); i += n; }
  const big = ds.map(t => ev({ type: 'delta', text: t })).join('') + ev({ type: 'done', foundInManual: true });
  const fragRuns = (take) => { let bad = 0; for (let tr = 0; tr < 200; tr++) {
    let s2 = tr + 1; const cuts = []; for (let p = 0; ; ) { s2 = (s2 * 1103515245 + 12345) & 0x7fffffff; p += 200 + (s2 % 1400); if (p >= big.length) break; cuts.push(p); }
    const r = simulate(big, cuts, take); if (r.text !== answer || !r.done) bad++; } return bad; };
  const fragNew = fragRuns(takeCompleteSse);
  tst(`fragmentação aleatória (reads de 200–1600 bytes): texto diferente em ${fragNew}/200`, fragNew === 0);
  // O teste morde: com o consumo antigo (descarta o resto) a mesma sim perde texto
  const oldTake = (buf) => ({ events: parseSseText(buf), rest: '' });
  const fragOld = fragRuns(oldTake);
  tst(`controle: consumo antigo perde texto na mesma sim (${fragOld}/200 diferentes)`, fragOld > 0);
}

// ── Timeout de inatividade com pausa em segundo plano ────────────────────────
console.log('\n[SSE timeout] 60 s de inatividade; pausado em segundo plano, 60 s novos ao voltar');
{
  const tst = (name, ok) => { console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${name}`); if (ok) pass++; else fail++; };
  const fake = () => { let now = 0, seq = 0; const q = new Map();
    return { setTimeout: (fn, ms) => { q.set(++seq, { fn, at: now + ms }); return seq; }, clearTimeout: id => q.delete(id),
      advance(ms) { now += ms; for (const [id, t] of [...q].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now && q.has(id)) { q.delete(id); t.fn(); } } }; };

  { const t = fake(); let fired = 0; const idle = createInactivityTimer(() => fired++, 60000, t);
    idle.arm(); t.advance(59999); const before = fired; t.advance(1);
    tst('sem chunk por 60 s → dispara 1 vez (não antes)', before === 0 && fired === 1); }
  { const t = fake(); let fired = 0; const idle = createInactivityTimer(() => fired++, 60000, t);
    idle.arm(); t.advance(50000); idle.arm(); t.advance(50000);
    tst('chunk no meio reinicia a contagem (50 s + 50 s sem disparo)', fired === 0); }
  { const t = fake(); let fired = 0; const idle = createInactivityTimer(() => fired++, 60000, t);
    idle.arm(); t.advance(30000); idle.suspend(); t.advance(10 * 60000);
    const inBg = fired; idle.arm(); t.advance(10 * 60000); const armInBg = fired;
    idle.resume(); t.advance(59999); const after59 = fired; t.advance(1);
    tst('segundo plano por 10 min: não dispara (nem com chunk chegando em segundo plano)', inBg === 0 && armInBg === 0);
    tst('ao voltar: 60 s novos (não dispara em 59,999 s, dispara em 60 s)', after59 === 0 && fired === 1); }
  { const t = fake(); let fired = 0; const idle = createInactivityTimer(() => fired++, 60000, t);
    idle.arm(); idle.stop(); idle.resume(); idle.arm(); t.advance(10 * 60000);
    tst('requisição terminada (stop): nada mais dispara, nem com resume/arm', fired === 0); }
  tst('ChatScreen pausa/retoma o timer no AppState e para no onload/onerror',
    srcChatJs.includes("if (state === 'active') idle.resume(); else idle.suspend();")
    && (srcChatJs.match(/finishIdle\(\);/g) || []).length === 2
    && srcChatJs.includes('idleTimerRef.current = idle;'));
}

// ── Resumo ────────────────────────────────────────────────────────────────────
console.log('[Cross-model isolation] HP E826 colidindo com E52645/E62655 nao cruza descricoes');
expectContains(
  '13.B2.D2 via E826 -> tray 2/registration sensor do E826, nao right door/PS4550 da E62655',
  '13.B2.D2',
  KEYS.E826,
  ['13.B2.D2 Jam in tray 2', 'registration sensor'],
  ['Jam in right door', 'PS4550']
);
expectContains(
  '13.B2.D2 via E62655 -> right door/PS4550 da E62655, nao texto E826',
  '13.B2.D2',
  KEYS.E62655,
  ['Jam in right door', 'PS4550'],
  ['13.B2.D2 Jam in tray 2']
);
expectContains(
  '13.B9.A1 via E826 -> Auto-Sense mode Normal, nao Tray 1 dos CPMDs antigos',
  '13.B9.A1',
  KEYS.E826,
  ['Printing in Auto-Sense mode Normal'],
  ['Tray 1']
);
expectContains(
  '13.B9.A1 via E52645 -> Tray 1 antigo, nao Auto-Sense E826',
  '13.B9.A1',
  KEYS.E52645,
  ['Tray 1'],
  ['Auto-Sense mode Normal']
);
expectContains(
  '10.00.35 via E826 -> black toner cartridge E826, nao descricao generica E52645',
  '10.00.35',
  KEYS.E826,
  ['Incompatible toner cartridge', 'black toner cartridge'],
  ['Incompatible supply in use']
);
expectContains(
  '10.00.35 via E62655 -> supply E62655, nao toner cartridge E826',
  '10.00.35',
  KEYS.E62655,
  ['Replace the supply with one that is designed for this printer'],
  ['The black toner cartridge installed is not a genuine HP supply']
);
expectContains(
  '99.09.67 via E826 -> hard disk drive or eMMC, nao texto E62655 service',
  '99.09.67',
  KEYS.E826,
  ['hard disk drive or eMMC'],
  ['after Format Disk or disk replacement']
);
expectContains(
  '99.09.67 via E62655 -> texto E62655, nao eMMC E826',
  '99.09.67',
  KEYS.E62655,
  ['after Format Disk or disk replacement'],
  ['hard disk drive or eMMC']
);
expectContains(
  '59.05.50 via E826 -> black drum motor E826',
  '59.05.50',
  KEYS.E826,
  ['59.05.50 Black drum motor error'],
  ['Drum motor startup abnormality']
);
expectContains(
  '59.05.50 via E62655 -> drum motor startup antigo, nao stub E826',
  '59.05.50',
  KEYS.E62655,
  ['Drum motor startup abnormality'],
  ['59.05.50 Black drum motor error']
);

// ── chatPrompt — fonte única de verdade selo × prompt (anti-alucinação) ──────
console.log('\n[chatPrompt] selo e prompt vêm da mesma decisão; código inexistente → não localizado');
{
  const P = await import('../src/chatPrompt.js');
  const t = (label, ok) => { console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`); if (ok) pass++; else fail++; };
  const BASE = 'PROMPT BASE DO EQUIPAMENTO.';
  const GROUNDED = 'Responda baseando-se nos trechos acima.';
  const TANGENTIAL = ['Trecho semântico tangencial sobre fusor', 'Outro trecho tangencial'];

  // Guard: extractErrorCodes usa exatamente os padrões de código de searchErrorCode (src/search.js)
  const rxOf = src => (src.match(/\.\.\.\(q(?:\.toUpperCase\(\))?\.match\(\/.*?\/g\) \|\| \[\]\)/g) || []);
  const srcSearch = readFileSync(resolve(ROOT, 'src/search.js'), 'utf8');
  const srcSearchFn = srcSearch.slice(srcSearch.indexOf('export function searchErrorCode('));
  const srcPrompt = readFileSync(resolve(ROOT, 'src/chatPrompt.js'), 'utf8');
  const rxSearch = rxOf(srcSearchFn.slice(0, srcSearchFn.indexOf('const direct')));
  t('extractErrorCodes usa os mesmos 4 regex de searchErrorCode', rxSearch.length === 4 && JSON.stringify(rxOf(srcPrompt)) === JSON.stringify(rxSearch));

  // Montagem do prompt no ChatScreen passa pelo módulo (sem bloco de contexto inline)
  t('ChatScreen monta prompt e selo via assembleChatContext (sem bloco inline)',
    srcChatJs.includes('const { systemPrompt, chunks, foundInManual } = assembleChatContext({') && !srcChatJs.includes('noChunksMsg') && !srcChatJs.includes("'\\n\\nTRECHOS DO MANUAL"));

  // hasRC fixo por caso (search_index não é carregado aqui); demais funções são as cópias verificadas.
  const run = (q, keys, manualChunks, hasRC) => {
    const r = P.assembleChatContext({
      query: q, searchKeys: keys, basePrompt: BASE, manualChunks,
      search: { searchErrorCode, errorCodeExists, hasRelevantContent: () => hasRC.some(Boolean), computeFoundInManual },
    });
    return { g: r.grounding, prompt: r.systemPrompt, chunks: r.chunks };
  };

  // Caso "Resposta geral" por código inexistente — mesmo com trechos semânticos tangenciais e hasRC=true
  for (const [q, keys] of [['66.80.99', KEYS.E52645], ['SC999-77', KEYS.imc3000], ['SC999-77', KEYS.mp2555Series]]) {
    const { g, prompt } = run(q, keys, TANGENTIAL, [true]);
    t(`${q}: mode=code_not_found e selo "Resposta geral"`, g.mode === 'code_not_found' && g.foundInManual === false);
    t(`${q}: prompt tem "CÓDIGO NÃO LOCALIZADO" e NÃO tem "${GROUNDED}"`, prompt.includes('CÓDIGO NÃO LOCALIZADO: ' + q) && !prompt.includes(GROUNDED));
    t(`${q}: nenhum trecho tangencial enviado`, !prompt.includes('TRECHOS DO MANUAL') && !prompt.includes('tangencial'));
  }

  // Caso "Resposta geral" sem código (hasRC=false) com trechos semânticos → não envia trechos
  {
    const { g, prompt } = run('receita de bolo de chocolate', KEYS.E52645, TANGENTIAL, [false, false, false]);
    t('pergunta fora do manual: mode=not_found e selo "Resposta geral"', g.mode === 'not_found' && !g.foundInManual);
    t('pergunta fora do manual: "ASSUNTO NÃO LOCALIZADO" sem "baseando-se nos trechos"', prompt.includes('ASSUNTO NÃO LOCALIZADO') && !prompt.includes(GROUNDED) && !prompt.includes('tangencial'));
  }

  // Caso com trechos reais mantém o comportamento (5 buscas da checklist de release)
  for (const [q, keys, must] of [
    ['66.80.03', KEYS.E52645, 'Stapler malfunction'], ['13.B9.A1', KEYS.E52645, 'Paper Stay jam'],
    ['13.83.F0', KEYS.E62655, '13.83.'], ['SC816-11', KEYS.imc3000, 'SC816'], ['SC544-00', KEYS.imc3000, 'SC544'],
  ]) {
    const { g, prompt } = run(q, keys, [], [false]);
    t(`${q}: mode=manual, selo "● Manual", trechos + "${GROUNDED}"`, g.mode === 'manual' && g.foundInManual && prompt.includes('TRECHOS DO MANUAL') && prompt.includes(GROUNDED) && prompt.toLowerCase().includes(must.toLowerCase()) && !prompt.includes('NÃO LOCALIZADO'));
  }

  // Colisão SC541-01: MP 2555 usa a própria entrada; SP 3710 não tem o subcódigo → código base SC541 do SP 3710
  {
    const mp = run('SC541-01', KEYS.mp2555Series, [], [false]);
    t('SC541-01 MP 2555: trecho do próprio equipamento (Fusing Thermopile)', mp.g.mode === 'manual' && mp.prompt.includes('Fusing Thermopile (Center) Disconnection'));
    const sp = run('SC541-01', KEYS.sp3710, [], [false]);
    t('SC541-01 SP 3710: código base SC541 do SP 3710 (Fusing thermistor), sem texto do MP 2555',
      sp.g.mode === 'manual' && sp.prompt.includes('Fusing thermistor (TH1) error') && !sp.prompt.includes('Thermopile'));
    t('SC541-01 SP 3710: prompt avisa que o subcódigo não consta e a informação é do código base', sp.prompt.includes('o código SC541-01 não consta') && sp.prompt.includes('código base SC541'));
  }

  // Ajuste 2 — fallback base só quando a base é seção real do próprio modelo
  for (const [q, keys, label] of [
    ['SC541-99', KEYS.imc3000, 'IM C3000 (base SC541 só existe como grupo derivado)'],
    ['63.00.99', KEYS.E826, 'E826 (63.00 é prefixo/stub, não seção)'],
    ['13.B2.ZZ', KEYS.E826, 'E826 (prefixo 13.B2 existe, subcódigo não)'],
  ]) {
    const { g, prompt } = run(q, keys, TANGENTIAL, [true]);
    t(`${q} ${label}: code_not_found, sem trechos, sem fallback`,
      g.mode === 'code_not_found' && !g.foundInManual && g.baseFallback.length === 0 &&
      prompt.includes('CÓDIGO NÃO LOCALIZADO: ' + q) && !prompt.includes('TRECHOS DO MANUAL'));
  }
  {
    const sp = run('SC541-01', KEYS.sp3710, [], [false]);
    t('SC541-01 SP 3710: baseFallback = [SC541] com texto iniciando no próprio código',
      sp.g.baseFallback.length === 1 && sp.g.baseFallback[0].base === 'SC541' &&
      sp.g.baseFallback[0].texts.every(x => P.leadingCode(x) === 'SC541'));
  }

  // Código parcialmente encontrado: um existe, outro não → trechos + aviso para o inexistente
  {
    const { g, prompt } = run('66.80.03 e 66.80.99', KEYS.E52645, [], [false]);
    t('66.80.03 + 66.80.99: manual com aviso de não localizado para 66.80.99', g.mode === 'manual' && prompt.includes('ATENÇÃO: 66.80.99 não consta'));
  }

  // capChunk mantém o corte de 2400 + "…"
  t('capChunk corta em 2400 chars com "…"', P.capChunk('x'.repeat(3000)).length === 2401 && P.capChunk('x'.repeat(3000)).endsWith('…'));

  // Brevidade: não localizado curto e sem códigos alternativos
  {
    const cnf = run('SC999-77', KEYS.mp2555Series, TANGENTIAL, [true]).prompt;
    t('código não localizado: prompt pede no máximo 3 linhas', cnf.includes('Responda em no máximo 3 linhas, sem nada além disso.'));
    t('código não localizado: proíbe códigos alternativos e famílias', cnf.includes('NÃO sugira códigos alternativos nem liste famílias de códigos'));
    const nf = run('receita de bolo de chocolate', KEYS.E52645, TANGENTIAL, [false, false, false]).prompt;
    t('assunto não localizado: resposta curta (~8 linhas), sem porcentagens/páginas/menus',
      nf.includes('Resposta curta: até cerca de 8 linhas.') && nf.includes('porcentagens, páginas, caminhos de menu'));
  }
}

// ── Prompts por equipamento (src/data.js): curtos e com a ação do público certo ─
console.log('\n[data.js prompts] sem pedido de resposta longa; ação por público conforme o modo');
{
  const D = await import('../src/data.js');
  const t = (label, ok) => { console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`); if (ok) pass++; else fail++; };
  const LONG = ['nao resuma demais', 'TODAS as informacoes', 'completa o suficiente', 'procedimentos completos', 'detalhes tecnicos'];
  const TECH_AUD = 'use somente a acao cujo titulo inclui onsite technicians; nao repita a acao para clientes (customers) nem a exclusiva de call center.';
  const USER_AUD = 'use somente a acao para clientes (customers) e, se ela nao resolver, diga para chamar o tecnico; nao passe a acao de tecnicos nem de call center.';
  const manuals = D.ALL_MANUALS.filter(m => m.prompts);
  t(`${manuals.length} equipamentos com prompts (esperado 7)`, manuals.length === 7);
  for (const m of manuals) {
    const { user, tech } = m.prompts;
    t(`${m.id}: nenhum pedido de resposta longa (user e tech)`, LONG.every(w => !user.includes(w) && !tech.includes(w)));
    t(`${m.id}: tech curto e direto, 1ª linha = código + descrição, procedimento completo`,
      tech.includes('responda de forma curta e direta, so o que foi perguntado.') &&
      tech.includes('a primeira linha e o codigo e a descricao do manual') && tech.includes('O procedimento do manual vai completo, sem enfeite.'));
    t(`${m.id}: tech usa só a ação para onsite technicians`, tech.includes(TECH_AUD) && !tech.includes(USER_AUD));
    t(`${m.id}: user curto e só a ação para clientes + quando chamar o técnico`,
      user.includes('curta e direta, so o que foi perguntado.') && user.includes(USER_AUD) && !user.includes(TECH_AUD));
    if (m.brand === 'ricoh') {
      t(`${m.id}: tech Ricoh inclui recuperação e ajustes após o reparo (SPs)`,
        tech.includes('verificacao de recuperacao e ajustes apos o reparo (SPs) quando os trechos trouxerem'));
    }
    t(`${m.id}: mantém "nao invente" e consulta ao manual`,
      /NUNCA invente/.test(tech) && /Nao invente informacoes/.test(user) && tech.includes('service manual fisico'));
  }
  t('USER_MODES.tech.promptSuffix sem "completos" (não usado hoje, alinhado)', !D.USER_MODES.tech.promptSuffix.includes('complet'));
}

console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
if (fail > 0) process.exit(1);
