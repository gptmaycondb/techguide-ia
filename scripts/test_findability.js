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

import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getErrorFamily } from '../src/errorFamilies.js';
import { canSaveCodeFavorite, createCodeFavorite, getCodeFavoriteRestoreMessages } from '../src/codeFavorites.js';
import { clearAllConversations, clearConversation, deleteConversationMessage, markInterruptedMessages, INTERRUPTED_NOTE } from '../src/conversationState.js';
import { ONBOARDING_STEPS, ONBOARDING_WELCOME, getOnboardingStep, onboardingStepText } from '../src/onboarding.js';
import { PLATFORM_STEP_TEXT, onboardingStorageKey, legacyOnboardingKeys } from '../src/tutorialPlatform.js';
import { clampSpotlight, getTourBubblePosition, getTourBalloonPosition, BUBBLE_SIZE } from '../src/tutorialLayout.js';
import { takeCompleteSse, createInactivityTimer } from '../src/sseStream.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const srcChatJs = readFileSync(resolve(ROOT, 'src/ChatScreen.js'), 'utf8');
const srcSseJs = readFileSync(resolve(ROOT, 'src/sseStream.js'), 'utf8');
// C1: leitura do stream/XHR saiu do ChatScreen para src/chatRequest.js (sem React Native)
const srcRequestJs = readFileSync(resolve(ROOT, 'src/chatRequest.js'), 'utf8');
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

function computeFoundInManual(errorChunks, chunks, hasRC, evidence = false) {
  if (errorChunks.length > 0) return true;
  return chunks.length > 0 && (hasRC.some(Boolean) || evidence === true);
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

// buildChatHistory + isCompleteAnswer + failedTailQuestions copiados VERBATIM de src/ChatScreen.js (sync guard abaixo)
const MAX_HISTORY_PAIRS = 2;

function isCompleteAnswer(m) {
  return !!m && m.role === 'ai' && typeof m.text === 'string' && m.text.trim() !== '' &&
    !m.isError && !m.streaming && !m.offline && !m.local;
}

function failedTailQuestions(previousMessages) {
  const list = previousMessages.filter(m => m.role !== 'errorCode');
  const out = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (isCompleteAnswer(m)) break;
    if (m.role === 'user' && m.text) out.unshift(m.text);
  }
  return out;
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
    ['failedTailQuestions',  srcChatJs],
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
  const requestAt = srcChatJs.indexOf('const request = createChatRequest({');
  const requestIdAt = srcChatJs.indexOf('const requestId = createRequestId()');
  const retryFunctionAt = srcChatJs.indexOf('const request = createChatRequest({');
  const deterministicId = createRequestId(1234567890, () => 0.123456789);
  const checks = [
    ['ChatScreen importa getValidToken', srcChatJs.includes("import { getValidToken } from './auth'")],
    ['token e renovado antes de criar o XHR', tokenReadAt >= 0 && requestAt > tokenReadAt],
    ['Authorization usa Bearer token (chatRequest recebe o authToken do ChatScreen)', srcRequestJs.includes("xhr.setRequestHeader('Authorization', `Bearer ${authToken}`)") && srcChatJs.includes('      authToken,\n')],
    ['401 tem tratamento dedicado antes do fallback', srcRequestJs.includes('if (xhr.status === 401)') && srcRequestJs.indexOf('if (xhr.status === 401)') < srcRequestJs.indexOf('Fallback JSON puro')],
    ['mensagem de sessao expirada e clara', srcChatJs.includes('Sessão expirada, faça login novamente.')],
    ['getValidToken renova token perto de expirar', srcAuthJs.includes('Number(expiry) > Date.now() + 60000') && srcAuthJs.includes('await _refreshToken(refreshToken, email)')],
    ['evento SSE usage atualiza contador global', srcSseJs.includes("ev.type === 'usage'") && srcRequestJs.includes('if (acc.usage) onUsage(acc.usage);') && srcChatJs.includes('      onUsage,\n')],
    ['contador global sobrevive a troca de modelo', srcAppJs.includes('const [dailyUsage, setDailyUsage] = useState(null)') && srcAppJs.includes('usage={dailyUsage}')],
    ['limite pessoal e provider 429 têm mensagens distintas', srcChatJs.includes('texts: { auth: AUTH_REQUIRED_MESSAGE, daily: DAILY_LIMIT_MESSAGE, provider: PROVIDER_LIMIT_MESSAGE }') && srcRequestJs.includes("response.error === 'rate_limit'") && srcRequestJs.includes('isPersonalLimit ? texts.daily : serverText(response) || texts.provider')],
    ['app não acessa Firestore diretamente', !/firestore|firebase-admin/i.test([srcAppJs, srcChatJs, srcAuthJs].join('\n'))],
    ['requestId tem formato aceito pelo backend', /^[A-Za-z0-9_-]{16,128}$/.test(deterministicId)],
    ['requestId nasce antes do retry e entra no payload', requestIdAt >= 0 && requestIdAt < retryFunctionAt && srcChatJs.includes('requestId,')],
    ['retry reutiliza o payload com o mesmo requestId', srcRequestJs.includes('startAttempt(attempt + 1)') && srcRequestJs.includes('xhr.send(payload)') && srcChatJs.includes('      payload,\n')],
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

console.log('\n[Onboarding] assistente só no tutorial; sem dicas; "Ver tutorial" no menu');
{
  const srcTutorialJs = readFileSync(resolve(ROOT, 'src/TutorialAssistant.js'), 'utf8');
  const srcOnboardingJs = readFileSync(resolve(ROOT, 'src/onboarding.js'), 'utf8');
  const srcDrawerJs = readFileSync(resolve(ROOT, 'src/DrawerContent.js'), 'utf8');
  const allText = [ONBOARDING_WELCOME, ...ONBOARDING_STEPS.map(s => onboardingStepText(s, PLATFORM_STEP_TEXT))].join(' ');
  // Geometria com a janela ATUAL: o mesmo alvo em 390 px, 1400 px e depois de a janela encolher.
  const inside = (W, H, spot) => {
    const s = clampSpotlight(spot, W, H); const b = getTourBubblePosition(s, W, H); const bl = getTourBalloonPosition(b, s, W, H);
    return b.x >= 0 && b.x + BUBBLE_SIZE <= W && b.y >= 0 && b.y + BUBBLE_SIZE <= H && bl.left >= 0 && bl.left + bl.width <= W && bl.top >= 0;
  };
  const menuSpot = W => ({ x: W - 60, y: 12, width: 40, height: 40 });
  const checks = [
    ['cinco passos; o último aponta o menu (☰) e nenhum aponta a bolha', ONBOARDING_STEPS.length === 5 && ONBOARDING_STEPS[0].target === 'equipment' && ONBOARDING_STEPS[4].target === 'menu' && !ONBOARDING_STEPS.some(s => s.target === 'bubble')],
    ['textos do tutorial: falam do "Ver tutorial" e não falam de dicas nem de arrastar', allText.includes('"Ver tutorial"') && !/dica|arraste|arrastar/i.test(allText)],
    ['boas-vindas anuncia o número certo de passos', ONBOARDING_WELCOME.includes(`${ONBOARDING_STEPS.length} passos`)],
    ['app: flag por usuario com a chave de sempre (quem já viu não vê de novo) e sem migração', onboardingStorageKey('tecnico@empresa.com') === 'tg_onboarding_done_tecnico@empresa.com' && legacyOnboardingKeys('tecnico@empresa.com').length === 0],
    ['app: passo 4 fala de baixar e consultar sem internet; todo passo tem texto', /baixar e consultar sem internet/.test(onboardingStepText(ONBOARDING_STEPS[3], PLATFORM_STEP_TEXT)) && ONBOARDING_STEPS.every(s => onboardingStepText(s, PLATFORM_STEP_TEXT))],
    ['indice invalido nao cria passo', getOnboardingStep(-1) === null && getOnboardingStep(5) === null],
    ['roteiro nao usa IA ou busca', !/fetch\(|API_URL|searchErrorCode|semanticSearchManual|from\s+['"].*search/.test(srcOnboardingJs)],
    ['tutorial antigo foi removido', !srcAppJs.includes('TutorialScreen') && !srcAppJs.includes('tg_tutorial_seen')],
    ['dicas removidas: sem tips.js, sem AssistantBubble, sem check-tips', !existsSync(resolve(ROOT, 'src/tips.js')) && !existsSync(resolve(ROOT, 'src/AssistantBubble.js')) && !existsSync(resolve(ROOT, '.claude/hooks/check-tips.sh'))],
    ['assistente só existe no tutorial: sem estado showAssistant, sem arrastar (PanResponder), sem dicas', !/showAssistant|setShowAssistant/.test(srcAppJs) && !/PanResponder|ASSISTANT_TIPS|tips'/.test(srcTutorialJs) && /if \(!tour\) return null;/.test(srcTutorialJs)],
    ['medidas da janela a cada renderização (useWindowDimensions), nunca Dimensions.get no carregamento', srcTutorialJs.includes('useWindowDimensions()') && !srcTutorialJs.includes('Dimensions.get')],
    ['fechar: ✕ "Fechar tutorial" e "Pular" chamam o mesmo encerramento que grava o visto', (srcTutorialJs.match(/onPress=\{tour\.onSkip\}/g) || []).length === 2 && srcTutorialJs.includes('accessibilityLabel="Fechar tutorial"') && srcAppJs.includes('onSkip: finishOnboarding') && /async function finishOnboarding\(\)[\s\S]{0,300}AsyncStorage\.setItem\(await onboardingStorageKey\(authEmail\), '1'\)/.test(srcAppJs)],
    ['menu: botão "Ver tutorial" reabre só quando tocado (replayOnboarding), sem "arraste para fechar"', srcDrawerJs.includes('>Ver tutorial<') && srcDrawerJs.includes('onPress={onShowTutorial}') && srcAppJs.includes('onShowTutorial={replayOnboarding}') && !/arraste|Toque para reabrir/.test(srcDrawerJs)],
    ['menu (☰) é alvo do tutorial', srcAppJs.includes("ref={setTourTargetRef('menu')}")],
    ['spotlight fica acima dos overlays existentes', srcTutorialJs.includes('root: { ...StyleSheet.absoluteFillObject, zIndex: 70 }')],
    ['balão e assistente dentro da janela: 390×844, 1400×900 e janela que encolheu para 1400×700', [[390, 844], [1400, 900], [1400, 700], [390, 664]].every(([W, H]) => inside(W, H, menuSpot(W)) && inside(W, H, null) && inside(W, H, { x: 20, y: H - 70, width: W - 40, height: 50 }))],
    ['destaque contém o alvo colado na borda (☰ a 12 px da borda direita, 390 px)', (() => { const t = { x: 344, y: 11, width: 34, height: 34 }; const sp = clampSpotlight(t, 390, 844); return sp.x <= t.x && sp.x + sp.width >= t.x + t.width && sp.y <= t.y && sp.y + sp.height >= t.y + t.height && sp.x + sp.width <= 390; })()],
    ['posição segue a janela atual (sem tamanho guardado)', Math.round(getTourBubblePosition(null, 1400, 700).y) === 385 && Math.round(getTourBubblePosition(null, 1400, 900).y) === 495 && getTourBubblePosition(null, 390, 844).x === 390 - BUBBLE_SIZE - 14],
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
    // aiQuestion = q, exceto na continuação de uma resposta que ficou fora do histórico (src/chatPrompt.js)
    const call = srcChatJs.match(/const history = buildChatHistory\(([^)]*)\);/);
    t('ChatScreen chama buildChatHistory(messages, aiQuestion)', !!call && call[1] === 'messages, aiQuestion');
    t('q é o mesmo texto da mensagem do usuário', srcChatJs.includes("const userMsg = { id: Date.now(), role: 'user', text: q };"));
    const iHist = srcChatJs.indexOf('const history = buildChatHistory(messages, aiQuestion);');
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

  // PR "selo geral falso": evidência de peça (procedimento ou part number da peça entre os enviados) também vale
  const ev = [
    computeFoundInManual([], [FAKE], [false, false], true),   // trecho enviado + evidência → true
    computeFoundInManual([], [], [false, false], true),       // sem trecho enviado → false, mesmo com evidência
    computeFoundInManual([], [FAKE], [false, false], false),  // sem evidência e sem palavra → false (como antes)
    computeFoundInManual([], [FAKE], [false, false], 'sim'),  // só true conta (não "truthy")
  ];
  const ok5 = JSON.stringify(ev) === JSON.stringify([true, false, false, false]);
  console.log(`  [${ok5 ? '✓' : '✗ FAIL'}] evidência: [chunk+ev, sem chunk+ev, chunk sem ev, ev não-booleana] → ${JSON.stringify(ev)}`);
  if (ok5) pass++; else fail++;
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

  // O stream é consumido (src/chatRequest.js) exatamente como o harness abaixo
  tst('ChatScreen/chatRequest não usam parseSseText direto (sem slice que descarta linha cortada)', !srcChatJs.includes('parseSseText(') && !srcRequestJs.includes('parseSseText('));
  tst('onprogress acumula em pending e consome só linhas completas',
    srcRequestJs.includes('pending += xhr.responseText.slice(lastIndex);') && srcRequestJs.includes('const { events, rest } = takeCompleteSse(pending);') && srcRequestJs.includes('pending = rest;'));
  tst('onload processa o resto guardado (final=true)', srcRequestJs.includes('takeCompleteSse(pending + xhr.responseText.slice(lastIndex), true)'));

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
  tst('AppState por requisição pausa/retoma o timer; ChatScreen não tem mais listener próprio',
    srcRequestJs.includes("if (state === 'active') idle.resume(); else idle.suspend();")
    && !srcChatJs.includes('AppState.addEventListener') && srcChatJs.includes('appState: AppState,'));
}

// ── C1: resposta sem travar (src/chatRequest.js + src/chatView.js) ───────────
console.log('\n[C1 stream] lote inteiro = 1 atualização; flush ≤ 1/100 ms; done/erro na hora; detach; retry; AppState por requisição');
{
  const tst = (name, ok) => { console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${name}`); if (ok) pass++; else fail++; };
  const R = await import('../src/chatRequest.js');
  const V = await import('../src/chatView.js');
  const S = await import('../src/sseStream.js');

  // Relógio e timers falsos (o tempo só anda em advance)
  const fakeClock = () => { let now = 0, seq = 0; const q = new Map();
    const api = {
      now: () => now,
      setTimeout: (fn, ms) => { q.set(++seq, { fn, at: now + Math.max(0, ms || 0) }); return seq; },
      clearTimeout: id => q.delete(id),
      pending: () => q.size,
      advance(ms) { const end = now + ms;
        for (;;) { const next = [...q].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
          if (!next) break; q.delete(next[0]); now = next[1].at; next[1].fn(); }
        now = end; },
    };
    return api; };
  class FakeXhr {
    constructor(log) { this.responseText = ''; this.status = 0; this.headers = {}; this.sent = null; this.aborted = false; log.push(this); }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    send(p) { this.sent = p; }
    abort() { this.aborted = true; }
    feed(t) { this.responseText += t; this.onprogress && this.onprogress(); }
    finish(status = 200) { this.status = status; this.onload && this.onload(); }
    fail() { this.onerror && this.onerror(); }
  }
  const fakeAppState = () => { const subs = new Set();
    return { addEventListener: (type, fn) => { subs.add(fn); return { remove: () => subs.delete(fn) }; },
      emit: s => [...subs].forEach(fn => fn(s)), count: () => subs.size }; };
  const ev = o => `data: ${JSON.stringify(o)}\n\n`;
  const friendly = err => (err.name === 'AbortError' ? 'TIMEOUT' : 'ERR:' + err.message);
  const TEXTS = { auth: 'AUTH', daily: 'DAILY', provider: 'PROVIDER' };
  const GROUND = { source: 'Manual: X', fromManual: true };

  // Monta uma requisição nova com espiões. inBatch confere que todo efeito acontece dentro de batchedUpdates.
  function harness({ grounding = GROUND } = {}) {
    const clock = fakeClock(), xhrs = [], app = fakeAppState();
    const h = { clock, xhrs, app, msgs: [{ id: 1, role: 'ai', text: '', streaming: true }],
      commits: 0, drafts: [], usages: [], firstText: 0, settled: 0, shown: 0, auth: 0, batches: 0, outside: 0, inBatch: false };
    const guard = name => { if (!h.inBatch) h.outside++; };
    h.req = R.createChatRequest({
      url: 'URL', payload: 'PAYLOAD', authToken: 'TOKEN', texts: TEXTS, friendlyError: friendly, grounding,
      commit: patch => { guard('commit'); h.commits++; h.msgs = h.msgs.map(m => (m.id === 1 ? patch(m) : m)); },
      showDraft: t => { guard('draft'); h.drafts.push(t); },
      onFirstText: () => { guard('first'); h.firstText++; },
      onUsage: u => { guard('usage'); h.usages.push(u); },
      onAuthRequired: () => { h.auth++; },
      onSettled: () => { guard('settled'); h.settled++; },
      onTextShown: () => { guard('shown'); h.shown++; },
      env: { createXhr: () => new FakeXhr(xhrs), setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, now: clock.now,
        appState: app, batchedUpdates: fn => { h.batches++; const prev = h.inBatch; h.inBatch = true; try { fn(); } finally { h.inBatch = prev; } } },
    });
    h.req.start();
    h.xhr = () => xhrs[xhrs.length - 1];
    h.draftsText = () => h.drafts.filter(d => d !== null);
    return h;
  }
  const deltas = n => Array.from({ length: n }, (_, i) => `t${i} ação ${i % 7 === 0 ? '🔥' : 'é'}\n`);

  // ── Item 6 do complemento: 600 eventos de uma vez ─────────────────────────
  {
    const h = harness(); const parts = deltas(600);
    h.xhr().feed(parts.map(t => ev({ type: 'delta', text: t })).join(''));
    tst('1 onprogress com 600 deltas → ≤ 1 atualização de tela e ≤ 1 pedido de scroll, 0 commits no App',
      h.drafts.length <= 1 && h.shown <= 1 && h.commits === 0);
    tst('… e o texto mostrado é a concatenação dos 600 deltas', h.drafts[h.drafts.length - 1] === parts.join(''));
    tst('… dentro de 1 único batchedUpdates', h.batches === 1 && h.outside === 0);
    h.xhr().feed(ev({ type: 'done', foundInManual: true })); h.xhr().finish(200);
    tst('done depois: 1 commit com texto completo, streaming:false e selo',
      h.commits === 1 && h.msgs[0].text === parts.join('') && h.msgs[0].streaming === false && h.msgs[0].source === 'Manual: X' && h.msgs[0].fromManual === true);
  }
  {
    const h = harness(); const parts = deltas(600);
    h.xhr().responseText = parts.map(t => ev({ type: 'delta', text: t })).join('') + ev({ type: 'done', foundInManual: true });
    h.xhr().finish(200);
    tst('onload com 600 deltas no resto do buffer → 1 commit, nenhum rascunho de texto, texto completo',
      h.commits === 1 && h.draftsText().length === 0 && h.msgs[0].text === parts.join('') && h.msgs[0].streaming === false);
    tst('… e termina (settled 1×), rascunho limpo, tudo dentro de batchedUpdates', h.settled === 1 && h.drafts[h.drafts.length - 1] === null && h.outside === 0);
  }
  {
    const h = harness(); const parts = deltas(600);
    h.xhr().feed(ev({ type: 'usage', used: 1, limit: 20, remaining: 19 }) + parts.map(t => ev({ type: 'delta', text: t })).join('')
      + ev({ type: 'usage', used: 2, limit: 20, remaining: 18 }) + ev({ type: 'done', foundInManual: true }));
    tst('lote misto (usage + 600 deltas + usage + done) → 1 commit já com streaming:false e selo; 1 onUsage com o último',
      h.commits === 1 && h.msgs[0].streaming === false && h.msgs[0].source === 'Manual: X' &&
      h.usages.length === 1 && h.usages[0].used === 2 && h.draftsText().length === 0);
  }
  {
    const h = harness();
    h.xhr().feed(ev({ type: 'delta', text: 'antes ' }) + ev({ type: 'error', error: 'provider_error', message: 'boom' }) + ev({ type: 'delta', text: ' depois' }));
    tst('lote com error no meio, depois de texto → 1 commit: texto parcial + nota de interrompida (+ o que vier depois, como antes), isError, interrupted, streaming:false',
      h.commits === 1 && h.msgs[0].text === `antes\n\n${INTERRUPTED_NOTE} depois` && h.msgs[0].isError === true &&
      h.msgs[0].interrupted === true && h.msgs[0].streaming === false);
    h.xhr().finish(200);
    tst('… e o onload não reaplica nada (sem commit extra)', h.commits === 1 && h.settled === 1);
  }
  {
    const all = deltas(600); const one = harness(); const many = harness();
    one.xhr().feed(all.map(t => ev({ type: 'delta', text: t })).join('') + ev({ type: 'done' })); one.xhr().finish(200);
    for (const t of all) many.xhr().feed(ev({ type: 'delta', text: t }));
    many.xhr().feed(ev({ type: 'done' })); many.xhr().finish(200);
    tst('600 lotes de 1 evento → mensagem final idêntica a 1 lote de 600', JSON.stringify(one.msgs) === JSON.stringify(many.msgs));
    tst('600 lotes no mesmo instante → 1 atualização de tela (resto agrupado no timer, que done cancelou)', many.draftsText().length === 1 && many.commits === 1);
  }

  // ── Flush ≤ 1 a cada 100 ms, 1 timer pendente; done/erro/timeout na hora ─
  {
    const h = harness(); const times = [];
    const draftSpy = h.drafts; let lastLen = 0;
    for (let i = 0; i < 600; i++) {
      h.xhr().feed(ev({ type: 'delta', text: 'x' }));
      if (draftSpy.length > lastLen) { times.push(h.clock.now()); lastLen = draftSpy.length; }
      if (h.clock.pending() > 2) { times.push(-1); break; } // idle + flush no máximo
      h.clock.advance(1);
      if (draftSpy.length > lastLen) { times.push(h.clock.now()); lastLen = draftSpy.length; }
    }
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    tst(`600 deltas a cada 1 ms → ${times.length} atualizações de tela (≈ 600/100), nenhuma com menos de 100 ms da anterior`,
      !times.includes(-1) && times.length >= 5 && times.length <= 7 && gaps.every(g => g >= R.FLUSH_INTERVAL_MS));
    tst('FLUSH_INTERVAL_MS é a constante única = 100', R.FLUSH_INTERVAL_MS === 100 && (srcRequestJs.match(/\b100\b/g) || []).length === 1);
  }
  {
    const h = harness();
    h.xhr().feed(ev({ type: 'delta', text: 'a' })); h.clock.advance(10); h.xhr().feed(ev({ type: 'delta', text: 'b' }));
    const pendingBefore = h.req._state().flushPending;
    h.xhr().feed(ev({ type: 'done' }));
    tst('done com flush pendente → timer cancelado e estado final no App na hora (sem esperar os 100 ms)',
      pendingBefore === true && h.req._state().flushPending === false && h.msgs[0].text === 'ab' && h.msgs[0].streaming === false && h.drafts[h.drafts.length - 1] === null);
    h.clock.advance(1000);
    tst('… e o timer cancelado não mostra nada depois', h.drafts.filter(d => d === 'ab').length === 0);
  }
  {
    const h = harness();
    h.xhr().feed(ev({ type: 'delta', text: 'a' })); h.clock.advance(10); h.xhr().feed(ev({ type: 'delta', text: 'b' }));
    h.clock.advance(200);
    tst('flush atrasado (timer de 100 ms) também roda dentro de batchedUpdates', h.drafts[h.drafts.length - 1] === 'ab' && h.outside === 0);
  }
  {
    const h = harness();
    h.xhr().feed(ev({ type: 'delta', text: 'a' })); h.clock.advance(10); h.xhr().feed(ev({ type: 'delta', text: 'b' }));
    const pend = h.req._state().flushPending;
    h.clock.advance(R.IDLE_TIMEOUT_MS);
    tst('timeout de inatividade com flush pendente → erro na hora, xhr abortado, AppState removido',
      pend && h.msgs[0].text === 'TIMEOUT' && h.msgs[0].isError && h.xhrs[0].aborted && h.app.count() === 0 && h.settled === 1 && h.outside === 0);
  }

  // ── Desmontar no meio (troca de equipamento) ─────────────────────────────
  {
    const h = harness();
    h.xhr().feed(ev({ type: 'delta', text: 'parte 1 ' }));
    const draftsBefore = h.drafts.length;
    h.req.detach();
    tst('detach → texto até aqui vai para o App na hora (streaming continua true)', h.msgs[0].text === 'parte 1 ' && h.msgs[0].streaming === true && h.commits === 1);
    h.xhr().feed(ev({ type: 'delta', text: 'parte 2' }));
    h.clock.advance(1000);
    tst('depois do detach: nenhuma atualização de tela (componente desmontado)', h.drafts.length === draftsBefore);
    tst('depois do detach: AppState continua inscrito (por requisição)', h.app.count() === 1);
    h.app.emit('background'); h.clock.advance(10 * 60000);
    tst('segundo plano depois do detach: timer de inatividade suspenso (10 min sem timeout)', !h.xhrs[0].aborted && !h.msgs[0].isError);
    h.app.emit('active');
    h.xhr().feed(ev({ type: 'delta', text: ' fim' }) + ev({ type: 'done', foundInManual: true })); h.xhr().finish(200);
    tst('resposta completa na conversa do equipamento anterior (App), com selo',
      h.msgs[0].text === 'parte 1 parte 2 fim' && h.msgs[0].streaming === false && h.msgs[0].source === 'Manual: X');
    tst('ao terminar: AppState removido, sem chamar a tela desmontada', h.app.count() === 0 && h.settled === 0);
  }
  {
    const h = harness();
    h.xhr().feed(ev({ type: 'delta', text: 'meio' })); h.req.detach();
    h.app.emit('background'); h.clock.advance(5 * 60000); h.app.emit('active'); h.clock.advance(R.IDLE_TIMEOUT_MS);
    tst('detach + segundo plano + volta sem dados por 60 s → timeout normal, erro no App', h.msgs[0].text === 'TIMEOUT' && h.msgs[0].isError && h.app.count() === 0);
  }

  // ── Retry: tentativa 1 parcial + erro de rede → só o texto da tentativa 2 ─
  {
    const h = harness();
    h.xhr().feed(ev({ type: 'delta', text: 'tentativa 1 ' })); h.clock.advance(5);
    h.xhr().feed(ev({ type: 'delta', text: 'ainda 1' }));
    const pend = h.req._state().flushPending;
    h.xhrs[0].fail();
    tst('erro de rede com flush pendente → timer de flush cancelado; tela e App zerados', pend && !h.req._state().flushPending && h.drafts[h.drafts.length - 1] === '' && h.msgs[0].text === '' && h.msgs[0].streaming === true);
    const draftsAtFail = h.drafts.length;
    h.clock.advance(R.RETRY_DELAY_MS - 1);
    tst('nada da tentativa 1 aparece durante a espera do retry', h.drafts.length === draftsAtFail && h.xhrs.length === 1);
    h.clock.advance(1);
    tst('retry depois de 1200 ms com o MESMO payload e o mesmo token', h.xhrs.length === 2 && h.xhrs[1].sent === 'PAYLOAD' && h.xhrs[1].headers.Authorization === 'Bearer TOKEN');
    h.xhrs[0].feed(ev({ type: 'delta', text: 'XHR VELHO' }));
    h.xhr().feed(ev({ type: 'delta', text: 'tentativa 2' }) + ev({ type: 'done' })); h.xhr().finish(200);
    h.xhrs[0].finish(200);
    tst('resultado = só a tentativa 2 (callback do XHR velho ignorado)', h.msgs[0].text === 'tentativa 2' && h.msgs[0].streaming === false && !h.drafts.some(d => d && d.includes('XHR VELHO')));
    tst('AppState: 1 inscrição durante as 2 tentativas, removida no fim', h.app.count() === 0 && h.settled === 1);
  }
  {
    const h = harness(); h.xhrs[0].fail(); h.clock.advance(R.RETRY_DELAY_MS); h.xhr().fail();
    tst('2º erro de rede → "Network request failed" amigável, fim da requisição', h.msgs[0].text === 'ERR:Network request failed' && h.msgs[0].isError && h.settled === 1 && h.app.count() === 0);
  }
  {
    const h = harness();
    tst('AppState inscrito ao começar a requisição', h.app.count() === 1);
    h.app.emit('background'); h.clock.advance(10 * 60000);
    tst('segundo plano 10 min: sem timeout', !h.xhrs[0].aborted);
    h.app.emit('active'); h.clock.advance(R.IDLE_TIMEOUT_MS - 1);
    tst('volta: 60 s novos (não dispara em 59,999 s)', !h.xhrs[0].aborted);
    h.xhr().feed(ev({ type: 'done' })); h.xhr().finish(200);
    tst('fim normal (load) → AppState removido', h.app.count() === 0);
  }
  {
    const h = harness(); h.xhr().responseText = '{"error":"rate_limit","used":20,"limit":20}'; h.xhr().finish(429);
    tst('429 limite pessoal → texto DAILY, onUsage com remaining 0, AppState removido', h.msgs[0].text === 'DAILY' && h.usages[0].remaining === 0 && h.app.count() === 0);
    const h2 = harness(); h2.xhr().finish(401);
    tst('401 → texto AUTH, onAuthRequired 1×, AppState removido', h2.msgs[0].text === 'AUTH' && h2.auth === 1 && h2.app.count() === 0);
  }

  // ── Equivalência com a lógica da main (oráculo) ───────────────────────────
  // Oráculo: startRequest COPIADO VERBATIM da main 0de6e6d7 (src/ChatScreen.js, antes do C1),
  // com as dependências do componente injetadas. Processa evento a evento, como era.
  function makeOracle({ XMLHttpRequest, API_URL, authToken, createInactivityTimer, idleTimerRef, setMessages, aiMsgId,
    friendlyError, setLoading, scrollToBottom, takeCompleteSse, foundInManual, manual, onUsage, onAuthRequired,
    AUTH_REQUIRED_MESSAGE, DAILY_LIMIT_MESSAGE, PROVIDER_LIMIT_MESSAGE, payload, setTimeout }) {
    function startRequest(attempt) {
      let firstChunk = true;
      let doneReceived = false;
      let lastIndex = 0;
      // Pedaço final ainda incompleto (linha "data: {...}" cortada por um read da rede)
      let pending = '';
      const xhr = new XMLHttpRequest();
      xhr.open('POST', API_URL);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Accept', 'text/event-stream');
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);

      // Timeout de INATIVIDADE: 60s sem nenhum chunk → aborta. Reinicia a cada dado
      // recebido, permitindo respostas longas (procedimentos completos) desde que
      // os tokens continuem fluindo. Pausado em segundo plano (listener de AppState).
      const idle = createInactivityTimer(() => {
        if (idleTimerRef.current === idle) idleTimerRef.current = null;
        xhr.abort();
        setMessages(m => m.map(msg =>
          msg.id === aiMsgId
            ? { ...msg, text: friendlyError({ name: 'AbortError' }), isError: true, streaming: false }
            : msg
        ));
        setLoading(false);
        scrollToBottom();
      }, 60000);
      idleTimerRef.current = idle;
      const finishIdle = () => {
        idle.stop();
        if (idleTimerRef.current === idle) idleTimerRef.current = null;
      };

      xhr.onprogress = () => {
        idle.arm();
        pending += xhr.responseText.slice(lastIndex);
        lastIndex = xhr.responseText.length;
        const { events, rest } = takeCompleteSse(pending);
        pending = rest;
        for (const ev of events) {
          if (ev.type === 'delta' && ev.text) {
            if (firstChunk) { firstChunk = false; setLoading(false); }
            setMessages(m => m.map(msg =>
              msg.id === aiMsgId ? { ...msg, text: msg.text + ev.text } : msg
            ));
            scrollToBottom();
          } else if (ev.type === 'done') {
            doneReceived = true;
            // foundInManual LOCAL — o backend (contrato legado) não sabe se houve trecho.
            setMessages(m => m.map(msg =>
              msg.id === aiMsgId ? {
                ...msg, streaming: false,
                source: foundInManual ? `Manual: ${manual.subtitle}` : 'Resposta geral',
                fromManual: foundInManual,
                } : msg
              ));
          } else if (ev.type === 'usage') {
            onUsage(ev.unlimited
              ? { unlimited: true }
              : { used: ev.used, limit: ev.limit, remaining: ev.remaining });
          } else if (ev.type === 'error') {
            doneReceived = true;
            setMessages(m => m.map(msg =>
              msg.id === aiMsgId
                ? {
                  ...msg,
                  text: ev.error === 'provider_rate_limit'
                    ? PROVIDER_LIMIT_MESSAGE
                    : friendlyError(new Error(ev.message)),
                  isError: true,
                  streaming: false,
                }
                : msg
            ));
          }
        }
      };

      xhr.onload = () => {
        finishIdle();
        if (xhr.status === 401) {
          setMessages(m => m.map(msg =>
            msg.id === aiMsgId
              ? { ...msg, text: AUTH_REQUIRED_MESSAGE, isError: true, streaming: false }
              : msg
          ));
          setLoading(false);
          scrollToBottom();
          onAuthRequired();
          return;
        }
        if (xhr.status === 429) {
          let response = {};
          try { response = JSON.parse(xhr.responseText); } catch {}
          const isPersonalLimit = response.error === 'rate_limit';
          if (isPersonalLimit) {
            onUsage({ used: response.used, limit: response.limit, remaining: 0 });
          }
          setMessages(m => m.map(msg =>
            msg.id === aiMsgId
              ? {
                ...msg,
                text: isPersonalLimit ? DAILY_LIMIT_MESSAGE : PROVIDER_LIMIT_MESSAGE,
                isError: true,
                streaming: false,
              }
              : msg
          ));
          setLoading(false);
          scrollToBottom();
          return;
        }
        if (!doneReceived) {
          // Processar SSE restante não lido pelo onprogress (offset lastIndex evita duplicação)
          // + a linha incompleta guardada em `pending`. Gemini e providers rápidos podem
          // entregar tudo antes do onprogress disparar.
          const { events: finalEvents } = takeCompleteSse(pending + xhr.responseText.slice(lastIndex), true);
          pending = '';
          lastIndex = xhr.responseText.length;
          for (const ev of finalEvents) {
            if (ev.type === 'delta' && ev.text) {
              setMessages(m => m.map(msg =>
                msg.id === aiMsgId ? { ...msg, text: msg.text + ev.text } : msg
              ));
            } else if (ev.type === 'done') {
              doneReceived = true;
              setMessages(m => m.map(msg =>
                msg.id === aiMsgId ? {
                  ...msg, streaming: false,
                  source: foundInManual ? `Manual: ${manual.subtitle}` : 'Resposta geral',
                  fromManual: foundInManual,
                } : msg
              ));
            } else if (ev.type === 'usage') {
              onUsage(ev.unlimited
                ? { unlimited: true }
                : { used: ev.used, limit: ev.limit, remaining: ev.remaining });
            } else if (ev.type === 'error') {
              doneReceived = true;
              setMessages(m => m.map(msg =>
                msg.id === aiMsgId
                  ? {
                    ...msg,
                    text: ev.error === 'provider_rate_limit'
                      ? PROVIDER_LIMIT_MESSAGE
                      : friendlyError(new Error(ev.message)),
                    isError: true,
                    streaming: false,
                  }
                  : msg
              ));
            }
          }
        }
        if (!doneReceived) {
          // Fallback JSON puro: backend antigo sem SSE ou resposta não-stream.
          try {
            const json = JSON.parse(xhr.responseText);
            if (json.error) throw new Error(typeof json.error === 'string' ? json.error : json.error.message);
            if (!json.content?.length) throw new Error('Resposta vazia');
            if (json.usage) onUsage(json.usage);
            const answer = json.content.map(b => b.text || '').join('');
            setMessages(m => m.map(msg =>
              msg.id === aiMsgId ? {
                ...msg, text: answer, streaming: false,
                source: foundInManual ? `Manual: ${manual.subtitle}` : 'Resposta geral',
                fromManual: foundInManual,
              } : msg
            ));
          } catch (parseErr) {
            const preview = xhr.responseText.slice(0, 300).replace(/\n/g, ' ');
            const errMsg = /Unexpected|JSON|token/i.test(parseErr.message)
              ? `Resposta inesperada do servidor: "${preview}"`
              : parseErr.message;
            setMessages(m => m.map(msg =>
              msg.id === aiMsgId
                ? { ...msg, text: friendlyError(new Error(errMsg)), isError: true, streaming: false }
                : msg
            ));
          }
        }
        setLoading(false);
        scrollToBottom();
      };

      xhr.onerror = () => {
        finishIdle();
        // Erro de rede: o request não chegou ao servidor → retry seguro (sem duplicar).
        if (attempt < 2) {
          setMessages(m => m.map(msg =>
            msg.id === aiMsgId ? { ...msg, text: '', streaming: true } : msg
          ));
          setTimeout(() => startRequest(attempt + 1), 1200);
          return;
        }
        setMessages(m => m.map(msg =>
          msg.id === aiMsgId
            ? { ...msg, text: friendlyError(new Error('Network request failed')), isError: true, streaming: false }
            : msg
        ));
        setLoading(false);
        scrollToBottom();
      };

      idle.arm();
      xhr.send(payload);
    }

    return startRequest;
  }

  const sortKeys = o => JSON.stringify(o, Object.keys(o).sort());
  function runOracle(chunks, status, finalText) {
    const clock = fakeClock(), xhrs = [];
    let msgs = [{ id: 1, role: 'ai', text: '', streaming: true }]; const usages = []; let auth = 0;
    const start = makeOracle({
      XMLHttpRequest: function () { return new FakeXhr(xhrs); }, API_URL: 'URL', authToken: 'TOKEN',
      createInactivityTimer: (cb, ms) => S.createInactivityTimer(cb, ms, clock), idleTimerRef: { current: null },
      setMessages: fn => { msgs = fn(msgs); }, aiMsgId: 1, friendlyError: friendly, setLoading: () => {}, scrollToBottom: () => {},
      takeCompleteSse: S.takeCompleteSse, foundInManual: true, manual: { subtitle: 'X' }, onUsage: u => usages.push(u),
      onAuthRequired: () => { auth++; }, AUTH_REQUIRED_MESSAGE: 'AUTH', DAILY_LIMIT_MESSAGE: 'DAILY', PROVIDER_LIMIT_MESSAGE: 'PROVIDER',
      payload: 'PAYLOAD', setTimeout: clock.setTimeout,
    });
    start(1);
    for (const c of chunks) xhrs[0].feed(c);
    if (finalText !== undefined) xhrs[0].responseText += finalText;
    xhrs[0].finish(status);
    return { msg: sortKeys(msgs[0]), usage: JSON.stringify(usages[usages.length - 1] ?? null), auth };
  }
  function runNew(chunks, status, finalText) {
    const h = harness();
    for (const c of chunks) h.xhr().feed(c);
    if (finalText !== undefined) h.xhr().responseText += finalText;
    h.xhr().finish(status);
    return { msg: sortKeys(h.msgs[0]), usage: JSON.stringify(h.usages[h.usages.length - 1] ?? null), auth: h.auth,
      clean: h.drafts[h.drafts.length - 1] === null && h.settled === 1 && h.outside === 0 && h.app.count() === 0 };
  }
  {
    let seed = 7_2026_1210; const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const TXT = ['á', 'ção', ' ', '\n', '"aspas"', '🔥', 'SC541-01', 'passo 1.', '\\', '{json}', '—', 'ü'];
    const genEvent = () => { const k = rnd(10);
      if (k < 6) return { type: 'delta', text: rnd(8) === 0 ? '' : Array.from({ length: 1 + rnd(4) }, () => TXT[rnd(TXT.length)]).join('') };
      if (k < 7) return rnd(3) === 0 ? { type: 'usage', unlimited: true } : { type: 'usage', used: rnd(30), limit: 30, remaining: rnd(30) };
      if (k < 8) return { type: 'done', foundInManual: rnd(2) === 0 };
      if (k < 9) return { type: 'error', error: rnd(2) ? 'provider_rate_limit' : 'provider_error', message: 'm' + rnd(9) };
      return { type: 'ping' }; };
    const N = 4000; let diff = 0, unclean = 0, firstDiff = null, cCases = 0, cBad = 0, firstC = null;
    for (let n = 0; n < N; n++) {
      const events = Array.from({ length: rnd(25) }, genEvent);
      let body = events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('');
      let status = 200;
      const mode = rnd(20);
      if (mode === 0) { body = '{"content":[{"text":"json puro"}],"usage":{"used":3,"limit":20,"remaining":17}}'; }
      else if (mode === 1) { body = 'lixo sem sse'; }
      else if (mode === 2) { status = 429; body = rnd(2) ? '{"error":"rate_limit","used":20,"limit":20}' : '{"error":"provider_rate_limit"}'; }
      else if (mode === 3) { status = 401; }
      else if (mode === 4) { body = body.replace(/\n+$/, ''); } // sem \n no fim
      // cortes aleatórios (inclusive no meio da linha "data:"); parte final pode chegar só no onload
      const cuts = [...new Set(Array.from({ length: rnd(7) }, () => rnd(body.length + 1)))].sort((a, b) => a - b);
      const pieces = []; let prev = 0; for (const c of cuts) { pieces.push(body.slice(prev, c)); prev = c; }
      const tail = body.slice(prev);
      const onloadOnly = rnd(3) === 0;
      const chunks = onloadOnly ? pieces : [...pieces, tail];
      const finalText = onloadOnly ? tail : undefined;
      const a = runOracle(chunks, status, finalText), b = runNew(chunks, status, finalText);
      // Mudança intencional (falhas da IA, item C): erro depois de texto e antes do done mantém o
      // texto + nota de interrompida. Esses casos saem da igualdade e são conferidos à parte.
      const firstTerminal = events.findIndex(e => e.type === 'done' || e.type === 'error');
      const isC = mode >= 4 && firstTerminal >= 0 && events[firstTerminal].type === 'error' &&
        events.slice(0, firstTerminal).some(e => e.type === 'delta' && e.text);
      if (isC) {
        cCases++;
        const m = JSON.parse(b.msg);
        if (!(m.isError === true && m.interrupted === true && m.streaming === false && m.text.includes(INTERRUPTED_NOTE) &&
              a.usage === b.usage && a.auth === b.auth)) { cBad++; if (!firstC) firstC = { events, a, b }; }
      } else if (a.msg !== b.msg || a.usage !== b.usage || a.auth !== b.auth) { diff++; if (!firstDiff) firstDiff = { events, cuts, status, a, b }; }
      if (!b.clean) unclean++;
    }
    tst(`equivalência com a main em ${N} sequências aleatórias (semente fixa; acento/emoji, usage, done, error, eventos após done/error, cortes no meio da linha, JSON, 401, 429): mensagem final + usage idênticos`, diff === 0);
    if (firstDiff) console.log('    primeira diferença:', JSON.stringify(firstDiff).slice(0, 900));
    tst(`… exceto erro depois de texto (antes do done): ${cCases} sequências com texto parcial + nota de interrompida, isError, interrupted; usage igual`, cCases >= 10 && cBad === 0);
    if (firstC) console.log('    primeira falha (C):', JSON.stringify(firstC).slice(0, 900));
    tst(`… e em todas: rascunho limpo no fim, 1 settle, AppState removido, tudo dentro de batchedUpdates (falhas=${unclean})`, unclean === 0);
  }

  // ── Scroll: único caminho, ≤ 1 a cada 250 ms, só perto do fim ─────────────
  {
    const clock = fakeClock(); const calls = []; let streaming = true;
    const sc = V.createScrollScheduler({ scrollToEnd: o => calls.push({ at: clock.now(), ...o }), animated: () => !streaming, timers: clock, now: clock.now });
    for (let i = 0; i < 600; i++) sc.request();
    clock.advance(0);
    tst('600 pedidos de scroll no mesmo lote → 1 scroll, 1 timer', calls.length === 1);
    tst('durante o stream: scroll sem animação', calls[0].animated === false);
    calls.length = 0;
    for (let i = 0; i < 100; i++) { sc.request(); clock.advance(10); }
    const gaps = calls.slice(1).map((c, i) => c.at - calls[i].at);
    tst(`pedidos a cada 10 ms por 1 s → ${calls.length} scrolls, todos ≥ 250 ms de distância`, calls.length >= 3 && calls.length <= 5 && gaps.every(g => g >= V.SCROLL_INTERVAL_MS));
    clock.advance(1000); calls.length = 0;
    sc.onScroll({ contentOffset: { y: 4400 }, contentSize: { height: 5000 }, layoutMeasurement: { height: 600 } });
    sc.onScroll({ contentOffset: { y: 0 }, contentSize: { height: 5000 }, layoutMeasurement: { height: 600 } });
    for (let i = 0; i < 50; i++) { sc.request(); clock.advance(20); }
    tst('técnico rolou para cima → o app NÃO puxa de volta para o fim', calls.length === 0 && !sc.isNearEnd());
    sc.request();
    tst('… e nem agenda timer de scroll (nada pendente)', clock.pending() === 0);
    sc.onScroll({ contentOffset: { y: 4400 }, contentSize: { height: 5000 }, layoutMeasurement: { height: 600 } });
    clock.advance(1000); calls.length = 0;
    sc.request();
    sc.onScroll({ contentOffset: { y: 0 }, contentSize: { height: 5000 }, layoutMeasurement: { height: 600 } });
    clock.advance(1000);
    tst('scroll já agendado + técnico rola para cima antes de disparar → não puxa', calls.length === 0);
    sc.onScroll({ contentOffset: { y: 4350 }, contentSize: { height: 5000 }, layoutMeasurement: { height: 600 } });
    sc.request(); clock.advance(300);
    tst('voltou para perto do fim (≤ 80 px) → volta a acompanhar', calls.length === 1);
    sc.onScroll({ contentOffset: { y: 0 }, contentSize: { height: 5000 }, layoutMeasurement: { height: 600 } });
    streaming = false; calls.length = 0;
    sc.request({ force: true }); clock.advance(300);
    tst('técnico enviou pergunta (force) → rola mesmo lá em cima; fora do stream com animação', calls.length === 1 && calls[0].animated === true);
    sc.onScroll({ contentOffset: { y: 4400 }, contentSize: { height: 5000 }, layoutMeasurement: { height: 600 } });
    sc.onScroll({ contentOffset: { y: 0 }, contentSize: { height: 5000 }, layoutMeasurement: { height: 600 } });
    sc.request(); sc.cancel(); clock.advance(1000);
    tst('cancel (desmontar) → nada pendente dispara', calls.length === 1);
  }

  // ── Conferência 2: rolagem "grudada no fim" (posição do técnico ANTES de o conteúdo crescer) ─
  {
    const M = (y, h) => ({ contentOffset: { y }, contentSize: { height: h }, layoutMeasurement: { height: 600 } });
    const mk = () => { const clock = fakeClock(); const calls = [];
      const sc = V.createScrollScheduler({ scrollToEnd: o => calls.push(o), animated: () => false, timers: clock, now: clock.now });
      return { clock, calls, sc }; };
    {
      const { clock, calls, sc } = mk();
      sc.onScroll(M(4400, 5000));                 // técnico no fim
      sc.onScroll(M(4400, 10000));                // volta do segundo plano: +5000 px num lote (RN reporta sem o técnico mexer)
      sc.request(); clock.advance(300);
      tst('técnico no fim + conteúdo cresce 5000 px num lote só → rola', calls.length === 1 && sc.isNearEnd());
    }
    {
      const { clock, calls, sc } = mk();
      sc.onScroll(M(4400, 5000));
      sc.request(); clock.advance(300);           // cresce sem evento de scroll nenhum
      tst('técnico no fim + conteúdo cresce sem onScroll → rola', calls.length === 1);
    }
    {
      const { clock, calls, sc } = mk();
      sc.onScroll(M(4400, 5000));
      sc.onScroll(M(4100, 5000));                 // técnico rolou 300 px para cima
      sc.request(); clock.advance(300);
      tst('técnico rolou 300 px para cima → não rola', calls.length === 0 && !sc.isNearEnd());
      sc.onScroll(M(4100, 10000));                // conteúdo cresce depois disso
      sc.request(); clock.advance(300);
      tst('… e conteúdo crescendo depois não o puxa de volta', calls.length === 0);
      sc.onScroll(M(9350, 10000));                // técnico desce até perto do fim
      sc.request(); clock.advance(300);
      tst('… até ele mesmo voltar para perto do fim → volta a acompanhar', calls.length === 1);
    }
  }

  // ── Conferência 1: onUsage só quando o LOTE traz evento usage ─────────────
  {
    const h = harness();
    h.xhr().feed(ev({ type: 'usage', used: 3, limit: 20, remaining: 17 }) + ev({ type: 'delta', text: 'a' }));
    for (let i = 0; i < 100; i++) { h.clock.advance(5); h.xhr().feed(ev({ type: 'delta', text: 'b' })); }
    h.clock.advance(500);
    tst('usage no 1º lote + 100 lotes só de delta → exatamente 1 onUsage', h.usages.length === 1 && h.usages[0].used === 3);
    h.xhr().feed(ev({ type: 'usage', used: 4, limit: 20, remaining: 16 }) + ev({ type: 'done' }));
    tst('… usage + done no fim → +1 (total 2, com o último)', h.usages.length === 2 && h.usages[1].used === 4);
    h.xhr().finish(200);
    tst('… e o onload sem usage novo não chama de novo', h.usages.length === 2);
    const h2 = harness();
    h2.xhr().feed(ev({ type: 'usage', unlimited: true }));
    h2.xhr().responseText += ev({ type: 'delta', text: 'x' }) + ev({ type: 'done' });
    h2.xhr().finish(200);
    tst('usage só no onprogress + resto no onload sem usage → 1 onUsage', h2.usages.length === 1 && h2.usages[0].unlimited === true);
  }

  // ── Conferência 3: commit por id — troca de equipamento no meio + 2ª pergunta ─
  {
    // setMessages do App e commit do ChatScreen tirados do código-fonte real (mutação no fonte quebra o teste)
    const appStart = srcAppJs.indexOf('  function setMessages(msgs) {');
    const appEnd = srcAppJs.indexOf('\n  }\n', appStart) + 4;
    const appSetMessagesSrc = srcAppJs.slice(appStart, appEnd);
    const commitMatch = srcChatJs.match(/\n      commit: (patch => [^\n]+),\n/);
    const bubbleLine = "setMessages(m => [...m, { id: aiMsgId, role: 'ai', text: '', streaming: true, requestId }]);";
    tst('fonte localizado: setMessages do App (por chatKey), commit e bolha da IA do ChatScreen',
      appStart > 0 && appSetMessagesSrc.includes('[chatKey]:') && !!commitMatch && srcChatJs.includes(bubbleLine) &&
      srcChatJs.includes('const aiMsgId = Date.now() + 1;') && srcChatJs.includes("const userMsg = { id: Date.now(), role: 'user', text: q };"));
    const makeAppSetMessages = new Function('setAllMessages', 'chatKey', appSetMessagesSrc + '\nreturn setMessages;');
    const makeCommit = new Function('setMessages', 'aiMsgId', 'return ' + commitMatch[1] + ';');

    function scenario(rng, order) {
      let all = {};
      const setAll = f => { all = typeof f === 'function' ? f(all) : f; };
      const clock = fakeClock(); const xhrs = []; const app = fakeAppState();
      const reqs = [];
      // Simula o send() do ChatScreen montado para o equipamento chatKey (render atual do App)
      const send = (chatKey, q) => {
        const setMessages = makeAppSetMessages(setAll, chatKey);
        const messages = all[chatKey] || [];
        const userMsg = { id: clock.now(), role: 'user', text: q };
        setMessages([...messages, userMsg]);
        const aiMsgId = clock.now() + 1;
        setMessages(m => [...m, { id: aiMsgId, role: 'ai', text: '', streaming: true }]);
        const req = R.createChatRequest({ url: 'U', payload: q, authToken: 'T', texts: TEXTS, friendlyError: friendly, grounding: GROUND,
          commit: makeCommit(setMessages, aiMsgId), showDraft: () => {}, onFirstText: () => {}, onUsage: () => {},
          onAuthRequired: () => {}, onSettled: () => {}, onTextShown: () => {},
          env: { createXhr: () => new FakeXhr(xhrs), setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, now: clock.now,
            appState: app, batchedUpdates: fn => fn() } });
        req.start();
        const r = { req, xhr: xhrs[xhrs.length - 1], parts: [], done: false };
        reqs.push(r); return r;
      };
      const step = (r, n) => { for (let i = 0; i < n && !r.done; i++) {
        const t = `${r.xhr.sent}-p${r.parts.length} é🔥 `; r.parts.push(t); r.xhr.feed(ev({ type: 'delta', text: t })); clock.advance(1 + Math.floor(rng() * 150)); } };
      const end = r => { r.xhr.feed(ev({ type: 'done' })); r.xhr.finish(200); r.done = true; };

      clock.advance(1000);
      const r1 = send('A', 'q1');                 // pergunta 1 no equipamento A
      step(r1, 1 + Math.floor(rng() * 5));
      r1.req.detach();                            // troca para B (ChatScreen de A desmonta)
      step(r1, Math.floor(rng() * 5));
      // volta para A (ChatScreen novo) e manda a pergunta 2 antes de a 1 terminar
      clock.advance(2000);
      const r2 = send('A', 'q2');
      for (let k = 0; k < 20; k++) step(rng() < 0.5 ? r1 : r2, 1 + Math.floor(rng() * 3));
      if (order === 0) { end(r2); step(r1, 2); end(r1); } else { end(r1); step(r2, 2); end(r2); }
      const A = all.A || [];
      const ok = JSON.stringify(Object.keys(all)) === '["A"]' && A.length === 4 &&
        A[0].role === 'user' && A[0].text === 'q1' &&
        A[1].role === 'ai' && A[1].text === r1.parts.join('') && A[1].streaming === false && A[1].source === 'Manual: X' &&
        A[2].role === 'user' && A[2].text === 'q2' &&
        A[3].role === 'ai' && A[3].text === r2.parts.join('') && A[3].streaming === false && A[3].source === 'Manual: X' &&
        A[1].id !== A[3].id && app.count() === 0;
      return { ok, A };
    }
    let seed = 3_2026_1210; const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    let bad = 0, firstBad = null;
    for (let i = 0; i < 400; i++) { const r = scenario(rng, i % 2); if (!r.ok) { bad++; if (!firstBad) firstBad = r.A; } }
    if (firstBad) console.log('    primeira falha:', JSON.stringify(firstBad).slice(0, 600));
    tst(`troca de equipamento no meio + volta + 2ª pergunta antes da 1ª terminar (400 intercalações, as 2 ordens de término) → 2 respostas completas, cada uma na sua bolha, na ordem, B intocado (falhas=${bad})`, bad === 0);
  }

  // ── Caso (b): bolha "em andamento" órfã ao reabrir o app vira "resposta interrompida" ─
  {
    const ids = () => R.activeRequestIds();
    const mkReq = (rid, clock = fakeClock(), xhrs = [], app = fakeAppState()) => {
      const req = R.createChatRequest({ url: 'U', payload: 'P', authToken: 'T', requestId: rid, texts: TEXTS, friendlyError: friendly, grounding: GROUND,
        commit: () => {}, showDraft: () => {}, env: { createXhr: () => new FakeXhr(xhrs), setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
          now: clock.now, appState: app, batchedUpdates: fn => fn() } });
      return { req, clock, xhrs, xhr: () => xhrs[xhrs.length - 1] };
    };
    {
      const r = mkReq('rid-done'); r.req.start();
      const inStart = ids().has('rid-done');
      r.req.detach();
      const inDetach = ids().has('rid-done');
      r.xhr().feed(ev({ type: 'delta', text: 'a' }) + ev({ type: 'done' })); r.xhr().finish(200);
      tst('requestId fica ativo do start ao fim — inclusive desanexado (troca de equipamento) — e sai no done',
        inStart && inDetach && !ids().has('rid-done'));
      const copy = ids(); copy.add('x');
      tst('activeRequestIds() devolve cópia (não altera o registro)', !ids().has('x'));
    }
    {
      const r1 = mkReq('rid-net'); r1.req.start(); r1.xhr().fail(); r1.clock.advance(2000);
      const midRetry = ids().has('rid-net');
      r1.xhr().fail();
      const r2 = mkReq('rid-timeout'); r2.req.start(); r2.clock.advance(R.IDLE_TIMEOUT_MS + 1);
      const r3 = mkReq('rid-401'); r3.req.start(); r3.xhr().finish(401);
      const r4 = mkReq('rid-json'); r4.req.start(); r4.xhr().responseText = JSON.stringify({ content: [{ text: 'ok' }] }); r4.xhr().finish(200);
      tst('sai do registro também em 2º erro de rede, timeout, 401 e resposta JSON (continua durante o retry)',
        midRetry && !ids().has('rid-net') && !ids().has('rid-timeout') && !ids().has('rid-401') && !ids().has('rid-json'));
    }
    {
      const old = { id: 1, role: 'ai', text: 'antiga', streaming: false };
      const saved = {
        A: [{ id: 0, role: 'user', text: 'q' }, old, { id: 2, role: 'ai', text: '', streaming: true, requestId: 'morto-1' }],
        B: [{ id: 3, role: 'ai', text: 'Passo 1: abrir a porta', streaming: true, requestId: 'morto-2' }],
        C: [{ id: 4, role: 'ai', text: '', streaming: true }],
      };
      const out = markInterruptedMessages(saved, new Set());
      tst('app morto no meio: bolha vazia em andamento → "resposta interrompida", sem cursor, como erro',
        out.A[2].text === INTERRUPTED_NOTE && out.A[2].streaming === false && out.A[2].isError === true && out.A[2].interrupted === true &&
        out.A[2].requestId === 'morto-1' && INTERRUPTED_NOTE.includes('pergunte de novo'));
      tst('texto parcial já salvo é mantido acima do aviso', out.B[0].text === 'Passo 1: abrir a porta\n\n' + INTERRUPTED_NOTE && out.B[0].isError === true);
      tst('bolha antiga sem requestId (conversa salva antes deste PR) também é marcada', out.C[0].text === INTERRUPTED_NOTE && out.C[0].streaming === false);
      tst('mensagens prontas não mudam (mesma referência)', out.A[0] === saved.A[0] && out.A[1] === old);
      tst('bolha interrompida não entra no histórico enviado à IA',
        JSON.stringify(buildChatHistory([...out.A, { id: 7, role: 'user', text: 'q2' }, out.B[0]], 'nova')) ===
        JSON.stringify([{ role: 'user', content: 'q' }, { role: 'assistant', content: 'antiga' }, { role: 'user', content: 'nova' }]));
      const clean = { A: [{ id: 0, role: 'user', text: 'q' }, old] };
      tst('nada para marcar → devolve o mesmo objeto', markInterruptedMessages(clean, new Set()) === clean && markInterruptedMessages(null) === null);
    }
    {
      // Caso (c): requisição ATIVA (desanexada após trocar de equipamento) — restaurar não marca a bolha dela
      const r = mkReq('rid-ativo'); r.req.start(); r.req.detach();
      const saved = { A: [{ id: 5, role: 'ai', text: 'parcial', streaming: true, requestId: 'rid-ativo' },
                          { id: 6, role: 'ai', text: '', streaming: true, requestId: 'rid-orfao' }] };
      const out = markInterruptedMessages(saved, ids());
      tst('com requisição ativa (caso c) a bolha dela NÃO é marcada; a órfã ao lado é',
        out.A[0] === saved.A[0] && out.A[0].streaming === true && out.A[1].interrupted === true);
      r.xhr().feed(ev({ type: 'done' })); r.xhr().finish(200);
    }
    tst('App: restauração passa pela marcação com as requisições ativas',
      srcAppJs.includes('if (saved) setAllMessages(markInterruptedMessages(JSON.parse(saved), activeRequestIds()));') &&
      srcAppJs.includes("import { activeRequestIds } from './src/chatRequest';"));
    tst('ChatScreen: requestId nasce antes da bolha, fica salvo nela e vai para o controlador',
      srcChatJs.indexOf('const requestId = createRequestId();') < srcChatJs.indexOf("{ id: aiMsgId, role: 'ai', text: '', streaming: true, requestId }") &&
      srcChatJs.indexOf('const requestId = createRequestId();') > 0 && srcChatJs.includes('      authToken,\n      requestId,\n'));
  }

  // ── Resposta cortada pelo limite de tamanho: aviso no fim da bolha ─────
  {
    const NOTE = S.TRUNCATED_NOTE;
    tst('nota com o texto aprovado (pede a pergunta de novo com o código, não "continue")',
      NOTE === '⚠ Resposta cortada pelo limite de tamanho. Para ver o restante, repita a pergunta pedindo só a parte que faltou (ex.: "SC370-03: só os ajustes após o reparo").');
    tst('withTruncatedNote: texto + linha em branco + nota; vazio → só a nota; nunca duplica',
      S.withTruncatedNote('Passo 1') === `Passo 1\n\n${NOTE}` && S.withTruncatedNote('') === NOTE && S.withTruncatedNote(undefined) === NOTE &&
      S.withTruncatedNote(S.withTruncatedNote('Passo 1')) === `Passo 1\n\n${NOTE}`);
    const red = evs => S.reduceSseEvents(S.initialStreamState(), evs, e => 'ERRO:' + e.message);
    const apply = st => S.applyStreamState({ id: 1, role: 'ai', text: '', streaming: true }, st, GROUND);
    const cut = apply(red([{ type: 'delta', text: 'Passo 1\nPasso 2' }, { type: 'done', foundInManual: true, truncated: true }]));
    tst('SSE: done {truncated:true} → texto + nota no fim, sem cursor, selo mantido, não é erro',
      cut.text === `Passo 1\nPasso 2\n\n${NOTE}` && cut.streaming === false && cut.source === GROUND.source && cut.fromManual === true && !cut.isError);
    const ok = apply(red([{ type: 'delta', text: 'Tudo' }, { type: 'done', foundInManual: true }]));
    const okFalse = apply(red([{ type: 'delta', text: 'Tudo' }, { type: 'done', truncated: false }]));
    const okStr = apply(red([{ type: 'delta', text: 'Tudo' }, { type: 'done', truncated: 'true' }]));
    tst('SSE: done sem truncated (ou false, ou não-booleano) → sem nota', ok.text === 'Tudo' && okFalse.text === 'Tudo' && okStr.text === 'Tudo');
    const empty = apply(red([{ type: 'done', truncated: true }]));
    tst('SSE: cortada sem nenhum texto → só a nota (defesa; o backend manda isso como erro empty_response)', empty.text === NOTE && empty.streaming === false);
    const err = apply(red([{ type: 'delta', text: 'a' }, { type: 'done', truncated: true }, { type: 'error', message: 'x' }]));
    tst('SSE: erro depois do done → bolha de erro sem a nota', err.text === 'ERRO:x' && err.isError === true);
    // Em lotes: o done cortado num onprogress, nada depois → nota aplicada uma vez só.
    let st = S.reduceSseEvents(S.initialStreamState(), [{ type: 'delta', text: 'A' }], () => '');
    st = S.reduceSseEvents(st, [{ type: 'delta', text: 'B' }, { type: 'done', truncated: true }], () => '');
    st = S.reduceSseEvents(st, [], () => '');
    tst('SSE em lotes: flag sobrevive a lotes seguintes e a nota sai uma vez', apply(st).text === `AB\n\n${NOTE}`);

    // Controlador real (chatRequest), SSE e fallback JSON
    const h1 = harness();
    h1.xhr().feed(ev({ type: 'delta', text: 'Passo 1' }) + ev({ type: 'done', foundInManual: true, truncated: true })); h1.xhr().finish(200);
    tst('controlador, SSE: bolha final = texto + nota', h1.msgs[0].text === `Passo 1\n\n${NOTE}` && h1.msgs[0].streaming === false);
    const h2 = harness();
    h2.xhr().responseText = JSON.stringify({ content: [{ text: 'Passo 1' }], foundInManual: true, truncated: true }); h2.xhr().finish(200);
    tst('controlador, JSON não-stream truncated:true → texto + nota', h2.msgs[0].text === `Passo 1\n\n${NOTE}` && h2.msgs[0].source === GROUND.source);
    const h3 = harness();
    h3.xhr().responseText = JSON.stringify({ content: [{ text: '' }], truncated: true }); h3.xhr().finish(200);
    tst('controlador, JSON cortado vazio → só a nota (defesa; não vira "Resposta vazia")', h3.msgs[0].text === NOTE && !h3.msgs[0].isError);
    tst('ChatScreen: friendlyError traduz empty_response para "A IA não gerou resposta — tente de novo."',
      srcChatJs.includes("if (msg.includes('empty_response') || msg.includes('A IA não gerou resposta')) return 'A IA não gerou resposta — tente de novo.';"));
    const h4 = harness();
    h4.xhr().responseText = JSON.stringify({ content: [{ text: 'ok' }] }); h4.xhr().finish(200);
    tst('controlador, JSON sem truncated → sem nota', h4.msgs[0].text === 'ok');
  }

  // ── Falhas da IA: ": retry", mensagens prontas do servidor, texto parcial + nota ──
  {
    // Parser (o mesmo do APK atual: parseSseText/takeCompleteSse não mudam neste PR) ignora o
    // comentário ": retry" e não quebra o evento seguinte, com o corte da rede em qualquer ponto.
    const body = ev({ type: 'usage', used: 1, limit: 10, remaining: 9 }) + ': retry\n\n' + ev({ type: 'delta', text: 'Passo 1 ação' }) + ev({ type: 'done', foundInManual: true });
    let allOk = true;
    for (let cut = 0; cut <= body.length; cut++) {
      const a = S.takeCompleteSse(body.slice(0, cut));
      const b = S.takeCompleteSse(a.rest + body.slice(cut), true);
      const types = [...a.events, ...b.events].map(e => e.type).join(',');
      const text = [...a.events, ...b.events].filter(e => e.type === 'delta').map(e => e.text).join('');
      if (types !== 'usage,delta,done' || text !== 'Passo 1 ação') { allOk = false; break; }
    }
    tst(`": retry" é ignorado pelo parser e o evento seguinte chega inteiro, com o corte em qualquer um dos ${body.length + 1} pontos`, allOk);
    tst('parseSseText/takeCompleteSse sem mudança neste PR (mesmo código do APK atual)',
      srcSseJs.includes("if (!line.startsWith('data: ')) continue;") && srcSseJs.includes("const cut = final ? buffer.length : buffer.lastIndexOf('\\n') + 1;"));

    const PT = {
      provider_unavailable: 'O Gemini não conseguiu responder agora — tente de novo.',
      provider_quota_day: 'O limite grátis do Gemini acabou por hoje. Volta às 5h (horário de Brasília). Até lá, use o Claude.',
      provider_quota_minute: 'Muitas perguntas seguidas no Gemini. Espere 1 minuto e tente de novo.',
      provider_not_configured: 'O Gemini não está configurado no servidor. Troque o modelo de IA no menu.',
      provider_failed: 'Não foi possível obter a resposta do Gemini — tente de novo.',
      empty_response: 'A IA não gerou resposta — tente de novo.',
    };
    let shown = true;
    for (const [code, message] of Object.entries(PT)) {
      const h = harness(); h.xhr().feed(ev({ type: 'error', error: code, message })); h.xhr().finish(200);
      if (h.msgs[0].text !== message || !h.msgs[0].isError) shown = false;
    }
    tst('SSE: erro com mensagem pronta do servidor → bolha mostra o texto em português como veio (sem "Erro: ")', shown);
    const hr = harness(); hr.xhr().feed(ev({ type: 'error', error: 'provider_rate_limit', message: 'x' })); hr.xhr().finish(200);
    const hu = harness(); hu.xhr().feed(ev({ type: 'error', error: 'algo_novo', message: 'boom' })); hu.xhr().finish(200);
    tst('SSE: provider_rate_limit continua no texto do app; código desconhecido continua no friendlyError', hr.msgs[0].text === 'PROVIDER' && hu.msgs[0].text === 'ERR:boom');
    const hj = harness(); hj.xhr().responseText = JSON.stringify({ error: 'provider_unavailable', message: PT.provider_unavailable }); hj.xhr().finish(503);
    const hq = harness(); hq.xhr().responseText = JSON.stringify({ error: 'provider_quota_minute', message: PT.provider_quota_minute }); hq.xhr().finish(429);
    tst('JSON (sem stream): 503 e 429 com mensagem pronta → texto do servidor; limite pessoal continua DAILY',
      hj.msgs[0].text === PT.provider_unavailable && hj.msgs[0].isError && hq.msgs[0].text === PT.provider_quota_minute && hj.settled === 1);

    // C: erro depois de texto → mantém o texto e acrescenta a nota de interrompida
    const hc = harness();
    hc.xhr().feed(ev({ type: 'delta', text: 'Passo 1: abra a tampa. ' }) + ev({ type: 'usage', used: 3, limit: 10, remaining: 7 }) +
      ev({ type: 'error', error: 'provider_interrupted', message: 'O Gemini interrompeu a resposta — tente de novo.' }));
    hc.xhr().finish(200);
    tst('C: falha depois de texto → texto parcial + "⚠ Resposta interrompida — pergunte de novo.", isError, interrupted, sem cursor',
      hc.msgs[0].text === `Passo 1: abra a tampa.\n\n${INTERRUPTED_NOTE}` && hc.msgs[0].isError === true && hc.msgs[0].interrupted === true && hc.msgs[0].streaming === false);
    tst('C: bolha interrompida fica fora do histórico (isCompleteAnswer exige !isError)',
      srcChatJs.includes('!m.isError && !m.streaming && !m.offline') && hc.msgs[0].isError === true);
    const hd = harness();
    hd.xhr().feed(ev({ type: 'delta', text: 'Tudo' }) + ev({ type: 'done', foundInManual: true }) + ev({ type: 'error', error: 'provider_failed', message: 'm' }));
    hd.xhr().finish(200);
    tst('erro depois do done (não acontece no servidor) → continua como antes: mensagem de erro, sem nota', hd.msgs[0].text === 'm' && !hd.msgs[0].interrupted);
  }

  // ── Bolhas: durante o stream só a bolha em andamento recebe props novas ──
  {
    const manual = { id: 'm', label: 'L', brand: 'hp' };
    const ctx = { manual, favorites: [], copiedMessageId: null, onCopy: () => {}, onDelete: () => {}, onToggleFavorite: () => {} };
    let app = [
      { id: 'u1', role: 'user', text: 'q1' }, { id: 'a1', role: 'ai', text: 'r1', streaming: false },
      { id: 'u2', role: 'user', text: '13.B2.D2' }, { id: 'c2', role: 'errorCode', entries: [{ code: '13.B2.D2', serviceKey: 'cpmd', text: 't' }] },
      { id: 'a2', role: 'ai', text: '', streaming: true },
    ];
    const propsOf = (messages, draft) => { const shown = V.withDraft(messages, draft);
      return Object.fromEntries(shown.map((it, i) => [it.id, V.messageItemProps(it, i, messages, ctx)])); };
    const p1 = propsOf(app, { id: 'a2', text: 'parte 1' });
    const p2 = propsOf(app, { id: 'a2', text: 'parte 1 parte 2' });
    const changed = Object.keys(p1).filter(id => !V.shallowEqualProps(p1[id], p2[id]));
    tst('flush do rascunho → só a bolha em andamento muda de props (card de código e bolhas antigas iguais)', JSON.stringify(changed) === '["a2"]');
    tst('withDraft mantém a mesma referência das outras mensagens', V.withDraft(app, { id: 'a2', text: 'x' }).filter(m => m.id !== 'a2').every((m, i) => m === app.filter(x => x.id !== 'a2')[i]));
    tst('sem rascunho → withDraft devolve o próprio array (nenhuma cópia)', V.withDraft(app, null) === app);
    const before = propsOf(app, { id: 'a2', text: 'fim' });
    app = app.map(m => (m.id === 'a2' ? { ...m, text: 'fim', streaming: false, source: 'Manual: L', fromManual: true } : m));
    const after = propsOf(app, null);
    const changedFinal = Object.keys(before).filter(id => !V.shallowEqualProps(before[id], after[id]));
    tst('commit final → mudam só a bolha da IA e o card de código anterior (estrela de favorito)', JSON.stringify(changedFinal.sort()) === '["a2","c2"]');
    tst('bolha de texto não recebe favoritos/answer (não re-renderiza quando favoritos mudam)', after.a1.favorites === undefined && after.a1.answer === undefined && after.c2.favorites === ctx.favorites);
  }

  // ── ChatScreen ligado ao controlador (estático) ──────────────────────────
  {
    tst('MessageItem é React.memo e a lista usa messageItemProps(item, index, messages, bubbleCtx)',
      srcChatJs.includes('const MessageItem = memo(function MessageItem(') && srcChatJs.includes('<MessageItem key={item.id} {...messageItemProps(item, index, messages, bubbleCtx)} />'));
    tst('callbacks da bolha estáveis (useCallback) e props do App via ref',
      /const copyMessage = useCallback\(/.test(srcChatJs) && /const confirmDeleteMessage = useCallback\(/.test(srcChatJs) &&
      /const toggleFavorite = useCallback\(/.test(srcChatJs) && srcChatJs.includes('propsRef.current = { onDeleteMessage, onToggleFavorite };') &&
      srcChatJs.includes('onCopy: copyMessage, onDelete: confirmDeleteMessage, onToggleFavorite: toggleFavorite'));
    tst('texto em andamento é estado local; App só recebe commit (setMessages por id)',
      srcChatJs.includes('const [draft, setDraft] = useState(null);') && srcChatJs.includes('const shown = withDraft(messages, draft);') &&
      srcChatJs.includes('commit: patch => setMessages(m => m.map(msg => (msg.id === aiMsgId ? patch(msg) : msg))),'));
    tst('scroll por um único caminho: 1 só scrollToEnd no ChatScreen (o do agendador); onContentSizeChange e teclado passam por ele',
      (srcChatJs.match(/scrollToEnd\(/g) || []).length === 1 && srcChatJs.includes('onContentSizeChange={() => scrollRef.current.request()}') &&
      srcChatJs.includes("Keyboard.addListener('keyboardDidShow', () => {\n      scrollRef.current.request({ force: true });"));
    tst('sem animação durante o stream; onScroll alimenta "perto do fim"',
      srcChatJs.includes('animated: () => !requestRef.current,') && srcChatJs.includes('onScroll={e => scrollRef.current.onScroll(e.nativeEvent)}'));
    tst('batchedUpdates (src/batch.js = o do react-native no APK) injetado no controlador',
      srcChatJs.includes("import { batchedUpdates } from './batch';") && srcChatJs.includes('        batchedUpdates,\n') &&
      readFileSync(resolve(ROOT, 'src/batch.js'), 'utf8').includes("import { unstable_batchedUpdates } from 'react-native';\n\nexport const batchedUpdates = unstable_batchedUpdates;"));
    tst('desmontar → detach (resposta continua para o equipamento anterior) e scroll cancelado',
      srcChatJs.includes('requestRef.current?.detach();') && srcChatJs.includes('scrollRef.current.cancel();'));
    tst('controlador sem React Native (testável em Node)', !/from 'react-native'|from "react-native"|require\('react-native'\)/.test(srcRequestJs) && !/react-native/.test(readFileSync(resolve(ROOT, 'src/chatView.js'), 'utf8')));
  }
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

  // "manual físico" → PDF na aba Manuais (o técnico consulta o PDF no app, não um manual impresso)
  {
    const codeNF = P.CODE_NOT_FOUND_INSTRUCTION(['SC999-77']);
    t('código não localizado: sugere o service manual (PDF na aba Manuais), sem "físico"',
      codeNF.includes('sugira consultar o service manual (PDF na aba Manuais). ') && !/f[ií]sico/.test(codeNF));
    t('assunto não localizado: sugere o service manual (PDF na aba Manuais) ou reformular, sem "físico"',
      P.NOT_FOUND_INSTRUCTION.includes('sugira consultar o service manual (PDF na aba Manuais) ou reformular a busca.') && !/f[ií]sico/.test(P.NOT_FOUND_INSTRUCTION));
  }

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

  // Aviso de resposta cortada e conversa (continuação/cortesia) com a busca real.
  // Busca REAL do app (src/search.js com os índices) e searchKeys reais do MP C3004 (data.js).
  {
    const { writeFileSync, mkdtempSync } = await import('fs');
    const { tmpdir } = await import('os');
    const srcSearchReal = readFileSync(resolve(ROOT, 'src/search.js'), 'utf8')
      .replace("import searchData from '../assets/search_index.json';", 'const searchData = globalThis.__TG_SEARCH_DATA;')
      .replace("import errorCodesData from '../assets/error_codes_index.json';", 'const errorCodesData = globalThis.__TG_ERROR_CODES;')
      .replace(/from '\.\/(\w+)\.js';/g, (_, f) => `from ${JSON.stringify('file://' + resolve(ROOT, 'src', f + '.js'))};`); // partTerms.js, chatPrompt.js…
    globalThis.__TG_SEARCH_DATA = searchData;
    globalThis.__TG_ERROR_CODES = errorCodesData;
    const realFile = resolve(mkdtempSync(resolve(tmpdir(), 'tg-search-')), 'search.mjs');
    writeFileSync(realFile, srcSearchReal);
    const SR = await import('file://' + realFile);
    const D = await import('../src/data.js');
    const mp = D.ALL_MANUALS.find(m => m.id === 'ricoh_mpc3004');
    const realRun = q => P.assembleChatContext({
      query: q, searchKeys: mp.searchKeys, basePrompt: BASE,
      manualChunks: mp.searchKeys.flatMap(k => SR.searchManual(q, k, 3)),
      search: { searchErrorCode: SR.searchErrorCode, errorCodeExists: SR.errorCodeExists, hasRelevantContent: SR.hasRelevantContent, computeFoundInManual: SR.computeFoundInManual },
    });
    const ex = realRun('SC370-03: só os ajustes após o reparo');
    t('exemplo do aviso "SC370-03: só os ajustes após o reparo" (MP C3004) → mode=manual, selo "● Manual", trechos do SC370',
      ex.grounding.mode === 'manual' && ex.foundInManual === true && ex.systemPrompt.includes('TRECHOS DO MANUAL') &&
      ex.systemPrompt.includes('SC370 (TM (ID) SENSOR CALIBRATION ERROR)') && !ex.systemPrompt.includes('NÃO LOCALIZADO'));
    // ── Selo × conversa: continuação herda a busca, cortesia respondida pelo app, o resto "geral" ──
    const depsR = { searchErrorCode: SR.searchErrorCode, errorCodeExists: SR.errorCodeExists, hasRelevantContent: SR.hasRelevantContent, computeFoundInManual: SR.computeFoundInManual, queryTerms: SR.queryTerms };
    // Mesmo fluxo do ChatScreen.send: resolveSearchQuery → cortesia local OU busca com searchQuery → assembleChatContext
    const flow = (m, q, previousQuestions = [], failedQuestions = []) => {
      const r = P.resolveSearchQuery({ query: q, previousQuestions, failedQuestions, search: depsR });
      if (r.kind === 'courtesy') return { ...r, local: P.courtesyReply(q), foundInManual: false, chunks: [], called: false };
      const manualChunks = m.searchKeys.flatMap(k => SR.searchManual(r.searchQuery, k, 3));
      return { ...P.assembleChatContext({ query: r.searchQuery, searchKeys: m.searchKeys, basePrompt: BASE, manualChunks, search: depsR }), ...r, called: true };
    };
    const CONV = ['continue', 'continua', 'continue a resposta', 'pode continuar?', 'e depois?', 'explique melhor', 'não entendi', 'obrigado', 'bom dia', 'ok',
      'pode detalhar o passo 3?', 'resuma', 'qual a capital da França?', 'quem ganhou a copa de 2002?', 'continue de onde parou', 'e o passo 4?', 'pode explicar de novo?', 'boa tarde', 'valeu'];
    const COURTESY = ['obrigado', 'bom dia', 'ok', 'boa tarde', 'valeu', 'muito obrigado', 'Obrigada!', 'olá', 'boa noite', 'tchau', 'entendi', 'ok, entendi', 'Entendido.'];
    const CONTINUATION = ['continue', 'continua', 'continue a resposta', 'pode continuar?', 'e depois?', 'explique melhor', 'não entendi', 'nao entendi',
      'pode detalhar o passo 3?', 'resuma', 'continue de onde parou', 'e o passo 4?', 'pode explicar de novo?', 'ok, continue', 'obrigado, explica melhor',
      'repete', 'repita por favor', 'pode repetir?', 'tenta de novo', 'tente novamente', 'pode tentar de novo?', 'entendi, mas explica melhor'];
    const models = D.ALL_MANUALS;
    // 1) 7 modelos × 19 frases = 133, sem pergunta anterior: no máximo 1 selo (resíduo medido: "capital" no E826)
    let selo = 0; const comSelo = [];
    for (const m of models) for (const q of CONV) { const r = flow(m, q); if (r.foundInManual) { selo++; comSelo.push(`${m.id}:${q}`); } }
    t(`conversa sem pergunta anterior (${models.length} modelos × ${CONV.length} frases = ${models.length * CONV.length}): selo "● Manual" em no máximo 1 (era 73) — ${selo}: ${comSelo.join(', ') || '-'}`,
      models.length * CONV.length === 133 && selo <= 1 && comSelo.every(x => x === 'hp_e826:qual a capital da França?'));
    // 2) classificação
    t('cortesia ("obrigado", "bom dia", "ok", "valeu", "olá", "entendi", "ok, entendi"…) → courtesy',
      COURTESY.every(q => P.classifyMessage(q, depsR) === 'courtesy'));
    t('continuação ("continue", "não entendi", "repete", "tenta de novo", "pode explicar de novo?", "ok, continue"…) → continuation',
      CONTINUATION.every(q => P.classifyMessage(q, depsR) === 'continuation'));
    t('"hmm", "?" e "" → sem assunto, nem continuação nem cortesia (não herda; "geral")',
      ['?', '...', ''].every(q => P.classifyMessage(q, depsR) === 'none') && flow(mp, 'hmm').foundInManual === false);
    t('pergunta com código ou termo técnico → subject (não herda): "SC672-11", "como trocar o fusor", "continue o procedimento do SC672-11", "tentar imprimir pela bandeja 2"',
      ['SC672-11', 'como trocar o fusor', 'continue o procedimento do SC672-11', 'atolamento na bandeja 2', 'tentar imprimir pela bandeja 2'].every(q => P.classifyMessage(q, depsR) === 'subject'));
    // 3) cortesia: o app responde (sem servidor), sem selo, nunca herda
    let courtesyOk = true;
    for (const m of models) for (const q of COURTESY) {
      const r = flow(m, q, ['SC672-11'], ['66.80.03']);
      if (r.kind !== 'courtesy' || r.called || r.foundInManual || r.searchQuery !== q || r.inheritedFrom !== null || !Object.values(P.COURTESY_REPLIES).includes(r.local)) courtesyOk = false;
    }
    t(`cortesia (${models.length} modelos × ${COURTESY.length}, com perguntas anteriores): respondida pelo app, sem chamar o servidor, sem selo, não herda`, courtesyOk);
    t('"tchau" → "Até mais! Se precisar, é só chamar." (despedida); "obrigado, tchau" → agradecimento',
      P.courtesyReply('tchau') === 'Até mais! Se precisar, é só chamar.' && P.courtesyReply('ok, tchau!') === P.COURTESY_REPLIES.bye &&
      P.courtesyReply('obrigado, tchau') === P.COURTESY_REPLIES.thanks);
    t('textos da cortesia: agradecimento / cumprimento / "ok"',
      P.courtesyReply('muito obrigado') === P.COURTESY_REPLIES.thanks && P.courtesyReply('valeu!') === P.COURTESY_REPLIES.thanks &&
      P.courtesyReply('bom dia') === P.COURTESY_REPLIES.greeting && P.courtesyReply('olá') === P.COURTESY_REPLIES.greeting &&
      P.courtesyReply('ok, entendi') === P.COURTESY_REPLIES.ack && P.courtesyReply('bom dia, obrigado') === P.COURTESY_REPLIES.thanks &&
      Object.values(P.COURTESY_REPLIES).every(x => x.length <= 80 && !/localizad|manual/i.test(x)));
    t('COURTESY_INSTRUCTION removido (cortesia não vai mais ao servidor)', !('COURTESY_INSTRUCTION' in P) && !readFileSync(resolve(ROOT, 'src/chatPrompt.js'), 'utf8').includes('MENSAGEM DE CORTESIA'));
    // 4) continuação herda a última pergunta ANTERIOR com assunto (histórico)
    const c1 = flow(mp, 'continue', ['SC672-11']);
    t('MP C3004: "SC672-11" (completa) → "continue" herda a busca: trechos do SC672, selo "● Manual"; IA recebe "continue"',
      c1.kind === 'continuation' && c1.searchQuery === 'SC672-11 continue' && c1.aiQuestion === 'continue' && c1.foundInManual && c1.chunks.some(c => c.includes('SC672')));
    const c2 = flow(mp, 'continue', ['SC672-11', 'continue']);
    t('"continue" depois de "continue": pula a pergunta sem assunto e acha o SC672-11',
      c2.searchQuery === 'SC672-11 continue' && c2.chunks.some(c => c.includes('SC672')));
    const c3 = flow(mp, 'e o passo 4?', ['como trocar o toner', 'SC370-03']);
    t('herda a MAIS RECENTE com assunto (SC370-03, não "como trocar o toner")', c3.searchQuery === 'SC370-03 e o passo 4?' && c3.chunks.some(c => c.includes('SC370')));
    const c4 = flow(mp, 'continue');
    t('"continue" sem pergunta anterior → "geral" (decisão 2), sem herdar', c4.kind === 'none' && !c4.foundInManual && c4.searchQuery === 'continue');
    // 5) A: resposta INTERROMPIDA fica fora do histórico → a continuação herda a pergunta DELA e a IA a recebe inteira
    const U = text => ({ role: 'user', text });
    const AI = (text, extra = {}) => ({ role: 'ai', text, streaming: false, ...extra });
    const conv = [U('SC370-03'), AI('Resposta completa do SC370-03'), U('SC672-11'), AI('Parte da resposta\n\n⚠ Resposta interrompida — pergunte de novo.', { isError: true, interrupted: true })];
    const prevQ = buildChatHistory(conv, 'continue').slice(0, -1).filter(m => m.role === 'user').map(m => m.content);
    const failQ = failedTailQuestions(conv);
    const a1 = flow(mp, 'continue', prevQ, failQ);
    t('A: SC370-03 (completa) → SC672-11 (interrompida) → "continue": histórico só tem SC370-03, failedTailQuestions = [SC672-11]',
      JSON.stringify(prevQ) === '["SC370-03"]' && JSON.stringify(failQ) === '["SC672-11"]');
    t('A: "continue" busca e pergunta à IA "SC672-11" (nunca SC370-03); trechos do SC672, selo "● Manual"',
      a1.searchQuery === 'SC672-11' && a1.aiQuestion === 'SC672-11' && a1.inheritedFrom === 'SC672-11' && a1.chunks.some(c => c.includes('SC672')) &&
      !a1.searchQuery.includes('SC370') && !a1.errorChunks.some(c => c.includes('SC370')) && a1.foundInManual);
    const conv2 = [...conv, U('continue'), AI('Erro: Sem conexão com o servidor.', { isError: true })];
    const a2 = flow(mp, 'repete', buildChatHistory(conv2, 'repete').slice(0, -1).filter(m => m.role === 'user').map(m => m.content), failedTailQuestions(conv2));
    t('A: SC672-11 interrompida → "continue" com erro → "repete": ainda herda SC672-11 (pula o "continue" sem assunto)',
      JSON.stringify(failedTailQuestions(conv2)) === '["SC672-11","continue"]' && a2.aiQuestion === 'SC672-11');
    const conv3 = [U('SC672-11'), AI('Resposta completa'), U('obrigado'), AI(P.COURTESY_REPLIES.thanks, { local: true })];
    const a3 = flow(mp, 'explica melhor', buildChatHistory(conv3, 'x').slice(0, -1).filter(m => m.role === 'user').map(m => m.content), failedTailQuestions(conv3));
    t('cortesia local fica fora do histórico; "explica melhor" depois de "obrigado" herda o SC672-11 do histórico (IA recebe "explica melhor")',
      JSON.stringify(buildChatHistory(conv3, 'x').map(m => m.content)) === '["SC672-11","Resposta completa","x"]' &&
      a3.searchQuery === 'SC672-11 explica melhor' && a3.aiQuestion === 'explica melhor');
    t('resposta OFFLINE também fica fora do histórico (failedTailQuestions a inclui)',
      JSON.stringify(failedTailQuestions([U('SC672-11'), AI('ok', {}), U('SC541'), AI('Modo offline…', { offline: true })])) === '["SC541"]');
    // 6) só o mesmo equipamento: as perguntas vêm das mensagens deste equipamento; código de outro não acha nada daqui
    const e1 = flow(D.ALL_MANUALS.find(m => m.id === 'mfpe52645'), 'continue', ['66.80.03']);
    t('E52645: "66.80.03" → "continue" herda e acha o Stapler malfunction', e1.foundInManual && e1.chunks.some(c => c.includes('Stapler malfunction')));
    const e2 = flow(mp, 'continue', ['66.80.03']);
    t('MP C3004 com "66.80.03" (código HP) no histórico → sem trecho HP (busca só nas keys do MP C3004)',
      !e2.chunks.some(c => c.includes('Stapler malfunction')) && !e2.foundInManual);
    // 7) 238 sugestões do data.js: todas com assunto; nenhuma perde o selo (215 medidas antes da mudança)
    const sugg = models.flatMap(m => Object.values(m.topics?.tech || {}).flat().concat(Object.values(m.topics?.user || {}).flat()).map(q => [m, q]));
    const subj = sugg.filter(([, q]) => P.classifyMessage(q, depsR) === 'subject').length;
    const suggSelo = sugg.filter(([m, q]) => flow(m, q, ['SC672-11']).foundInManual).length;
    t(`sugestões do data.js (${sugg.length}): todas com assunto (não herdam) — ${subj}/${sugg.length}`, subj === sugg.length);
    t(`sugestões do data.js: selo em ${suggSelo}/${sugg.length} (≥ 215, o valor de antes)`, suggSelo >= 215);
    // 8) as palavras das listas são stopwords (não contam como termo) e "não" com acento também
    t('palavras de continuação e cortesia não contam como termo (stopwords)',
      [...P.CONTINUATION_WORDS, ...P.COURTESY_WORDS, 'não', 'próximo', 'próxima', 'olá'].every(w => SR.queryTerms(w).length === 0));
    // 9) ChatScreen usa a mesma decisão e só as mensagens deste equipamento
    t('ChatScreen: perguntas anteriores = histórico + failedTailQuestions, ambos de messages (deste equipamento)',
      srcChatJs.includes("const previousQuestions = buildChatHistory(messages, q).slice(0, -1).filter(m => m.role === 'user').map(m => m.content);") &&
      srcChatJs.includes('query: q, previousQuestions, failedQuestions: failedTailQuestions(messages), search: searchDeps,'));
    const iCourtesy = srcChatJs.indexOf("if (kind === 'courtesy') {");
    t('ChatScreen: cortesia respondida pelo app (courtesyReply, local: true) ANTES do offline, do token e do envio',
      iCourtesy > 0 && srcChatJs.includes("text: courtesyReply(q), streaming: false, local: true }") &&
      iCourtesy < srcChatJs.indexOf('if (!isOnline) {') && iCourtesy < srcChatJs.indexOf('authToken = await getValidToken();') &&
      iCourtesy < srcChatJs.indexOf('const request = createChatRequest({'));
    t('ChatScreen: busca com searchQuery; IA recebe aiQuestion no histórico',
      srcChatJs.includes('semanticSearchManual(searchQuery, searchKeys, 5)') && srcChatJs.includes('searchManualForChatDetailed(searchQuery, searchKeys, manual.brand)') && srcChatJs.includes('manualEvidence: chatSearch.evidence,') &&
      srcChatJs.includes('query: searchQuery,') && srcChatJs.includes('const history = buildChatHistory(messages, aiQuestion);'));
    t('ChatScreen: cartão de código só pelo que foi digitado agora (searchErrorCodeEntries(q, …))', srcChatJs.includes('const errorEntries = searchErrorCodeEntries(q, searchKeys);'));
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
    t(`${m.id}: tech curto e direto, 1ª linha = código + descrição original + tradução, procedimento completo traduzido`,
      tech.includes('responda de forma curta e direta, so o que foi perguntado.') &&
      tech.includes('a primeira linha e o codigo, a descricao original do manual e a traducao entre parenteses;') &&
      tech.includes('O procedimento do manual vai completo, traduzido, sem enfeite.'));
    // Alinhado ao IDIOMA do backend: nada no prompt pede o texto do manual sem tradução.
    t(`${m.id}: tech sem instrução que contradiz a tradução`,
      !tech.includes('a primeira linha e o codigo e a descricao do manual;') && !tech.includes('vai completo, sem enfeite'));
    t(`${m.id}: tech usa só a ação para onsite technicians`, tech.includes(TECH_AUD) && !tech.includes(USER_AUD));
    t(`${m.id}: user curto e só a ação para clientes + quando chamar o técnico`,
      user.includes('curta e direta, so o que foi perguntado.') && user.includes(USER_AUD) && !user.includes(TECH_AUD));
    if (m.brand === 'ricoh') {
      t(`${m.id}: tech Ricoh inclui recuperação e ajustes após o reparo (SPs)`,
        tech.includes('verificacao de recuperacao e ajustes apos o reparo (SPs) quando os trechos trouxerem'));
    }
    t(`${m.id}: mantém "nao invente" e consulta ao manual`,
      /NUNCA invente/.test(tech) && /Nao invente informacoes/.test(user) && tech.includes('deve ser consultado no service manual (PDF na aba Manuais).') && !tech.includes('fisico'));
  }
  t('USER_MODES.tech.promptSuffix sem "completos" (não usado hoje, alinhado)', !D.USER_MODES.tech.promptSuffix.includes('complet'));
}

// ── PR de ajustes: offline (item 3) e avisos dos trechos (item 5) ──
console.log('\n[PR de ajustes] offline: limite de 1000 só no corpo depois do "⋯"; USO DOS TRECHOS só com selo manual');
{
  const P = await import('../src/chatPrompt.js');
  const t = (label, ok) => { console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`); if (ok) pass++; else fail++; };
  const head = 'Before performing service ' + 'x'.repeat(700), body = 'y'.repeat(1500);
  const joined = head + P.SERVICE_JOIN + body, out = P.offlineChunkText(joined);
  t('offline: bloco "antes do serviço" inteiro + corpo cortado em 1000 + "..."', out === head + P.SERVICE_JOIN + 'y'.repeat(1000) + '...');
  t('offline: a marca de troca da seção de limpeza (SWAP_MARK) não aparece no modo offline (PR "troca na limpeza", ajuste B)',
    P.offlineChunkText('Clean the Tray 2-X rollers' + P.SWAP_MARK + ' Use the following procedures.') === 'Clean the Tray 2-X rollers Use the following procedures.');
  t('offline: a linha [LUGARES: …] do começo da tabela não aparece no modo offline (PR "troca na limpeza", 2º commit)',
    P.offlineChunkText(P.PLACES_OPEN + 'bandeja 1 tem os passos nos trechos. Responda o lugar, cada um com o seu part number.]\nKit Description CSR level') === 'Kit Description CSR level');
  t('offline: trecho sem "⋯" igual ao de antes (substring 1000 + "...")', P.offlineChunkText(body) === body.substring(0, 1000) + '...' && P.offlineChunkText('curto') === 'curto');
  const chat = readFileSync(resolve(ROOT, 'src/ChatScreen.js'), 'utf8');
  t('ChatScreen offline usa offlineChunkText (sem substring(0,1000) solto)', chat.includes('${offlineChunkText(c)}') && !chat.includes('substring(0,1000)'));
  const g = mode => P.buildSystemPrompt('BASE', { mode, foundInManual: mode === 'manual', missing: mode === 'code_not_found' ? ['66.80.99'] : [], baseFallback: [] }, ['trecho'], 'como trocar o fusor');
  t('USO DOS TRECHOS: só no selo manual (não no não localizado nem no código não localizado)',
    g('manual').includes(P.TRECHO_WARNINGS_INSTRUCTION) && !g('not_found').includes('USO DOS TRECHOS') && !g('code_not_found').includes('USO DOS TRECHOS'));
  t('USO DOS TRECHOS: 531 caracteres, cita desligar, 30 segundos, fusor esfriar, voltagem, ESD e peça em mais de um lugar (item 7)',
    P.TRECHO_WARNINGS_INSTRUCTION.length === 531 && ['desligar', 'esperar 30 segundos', 'esperar o fusor esfriar', 'conferir a voltagem', 'ESD', 'sem (Complemento)', 'bandeja 1, bandejas 2/3, ADF', 'sem escolher um só', 'lugar sem os passos nos trechos vai só com o part number', 'como trocar os rolos do ADF'].every(x => P.TRECHO_WARNINGS_INSTRUCTION.includes(x)));
}

console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
if (fail > 0) process.exit(1);
