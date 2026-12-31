#!/usr/bin/env node
/**
 * TechGuide IA — App e web sempre juntos (mesmo código).
 *
 * - appAlert.web.js: aviso/confirmação no navegador (window.alert / window.confirm);
 * - guarda: nada de Alert.alert direto, Platform.OS === 'web', desvio por plataforma no
 *   metro.config.js, timers passados como { setTimeout, clearTimeout };
 * - todo src/*.web.js tem par nativo com os mesmos nomes exportados e está na tabela
 *   "O que é diferente na web" (igual no AGENTS.md e no CLAUDE.md);
 * - timers de src/timers.js funcionam num ambiente que recusa "chamada como método"
 *   (como o navegador: "Illegal invocation").
 *
 * Uso:  node scripts/test_web_parity.js
 */
import { readFileSync, readdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(resolve(ROOT, p), 'utf8');

let pass = 0, fail = 0;
function check(label, got, expected) {
  const ok = JSON.stringify(got) === JSON.stringify(expected);
  console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`);
  if (!ok) { console.log(`         expected: ${JSON.stringify(expected)}`); console.log(`         got:      ${JSON.stringify(got)}`); fail++; } else pass++;
}

console.log('=== App e web: mesmo código ===\n');

// ── appAlert.web.js ──
console.log('[appAlert.web.js] avisos e confirmações no navegador');
{
  const { runWebAlert } = await import('../src/appAlert.web.js');
  const fakeWin = answer => {
    const log = [];
    return { log, alert: t => log.push(['alert', t]), confirm: t => { log.push(['confirm', t]); return answer; } };
  };
  let w = fakeWin(true);
  runWebAlert({ title: 'Erro ao abrir', message: 'falhou' }, w);
  check('sem botões → window.alert("título\\n\\nmensagem")', w.log, [['alert', 'Erro ao abrir\n\nfalhou']]);

  w = fakeWin(true); let ran = 0;
  runWebAlert({ title: 'Aviso', message: null, buttons: [{ text: 'OK', onPress: () => ran++ }] }, w);
  check('1 botão → alert e depois o onPress do botão', [w.log, ran], [[['alert', 'Aviso']], 1]);

  const calls = [];
  const buttons = [{ text: 'Cancelar', style: 'cancel', onPress: () => calls.push('cancel') }, { text: 'Apagar', style: 'destructive', onPress: () => calls.push('apagar') }];
  w = fakeWin(true);
  runWebAlert({ title: 'Apagar mensagem', message: 'Esta mensagem será removida.', buttons }, w);
  check('confirmação + OK → roda só a ação (Apagar)', [w.log[0][0], calls], ['confirm', ['apagar']]);
  calls.length = 0; w = fakeWin(false);
  runWebAlert({ title: 'Apagar mensagem', message: 'x', buttons }, w);
  check('confirmação + Cancelar → roda só o cancelar', calls, ['cancel']);
  calls.length = 0; w = fakeWin(false);
  runWebAlert({ title: 'Limpar', message: 'x', buttons: [{ text: 'Cancelar', style: 'cancel' }, { text: 'Limpar', onPress: () => calls.push('limpar') }] }, w);
  check('cancelar sem onPress → nada acontece', calls, []);
  calls.length = 0; w = fakeWin(true);
  runWebAlert({ title: 'Download interrompido', message: 'x', buttons: [{ text: 'Depois', style: 'cancel' }, { text: 'Continuar', onPress: () => calls.push('continuar') }] }, w);
  check('ordem dos botões não importa: a ação é o botão que não é "cancel"', calls, ['continuar']);

  const native = read('src/appAlert.js');
  check('nativo repassa ao Alert do React Native sem mudança',
    native.includes("import { Alert } from 'react-native';") && native.includes('return Alert.alert(title, message, buttons, options);'), true);
}

// ── Guarda do código ──
console.log('\n[guarda] uma base de código só');
const srcFiles = readdirSync(resolve(ROOT, 'src'), { recursive: true })
  .map(String).filter(f => f.endsWith('.js')).map(f => `src/${f}`);
const appFiles = ['App.js', ...srcFiles];
const sources = Object.fromEntries(appFiles.map(f => [f, read(f)]));
{
  const direct = appFiles.filter(f => f !== 'src/appAlert.js' && /\bAlert\.alert\(/.test(sources[f]));
  check('nenhum Alert.alert direto (só via appAlert)', direct, []);
  const rnAlert = appFiles.filter(f => f !== 'src/appAlert.js' && /import\s*\{[^}]*\bAlert\b[^}]*\}\s*from\s*'react-native'/.test(sources[f]));
  check('ninguém importa Alert do react-native fora do appAlert.js', rnAlert, []);
  const platformWeb = appFiles.filter(f => /Platform\.OS\s*[!=]==?\s*['"]web['"]|['"]web['"]\s*[!=]==?\s*Platform\.OS/.test(sources[f]));
  check("nenhum Platform.OS === 'web' (diferença só em .web.js)", platformWeb, []);
  const metro = read('metro.config.js');
  check('metro.config.js sem desvio por plataforma (resolveRequest / platform)', /resolveRequest|platform\s*===/.test(metro), false);
  const shorthandTimers = appFiles.filter(f => f !== 'src/timers.js' &&
    /(?:\{\s*|,\s*|^\s*)(setTimeout|clearTimeout|setInterval|clearInterval|fetch|requestAnimationFrame)\s*(?:,|\})/m.test(sources[f].replace(/\/\/[^\n]*/g, '')));
  check('nenhum timer/fetch global passado como propriedade de objeto ({ setTimeout, … })', shorthandTimers, []);

  // até 2 botões por chamada (o appAlert.web.js trata cancelar + ação)
  const over = [];
  for (const f of appFiles) {
    const s = sources[f];
    let i = s.indexOf('appAlert(');
    while (i !== -1) {
      let depth = 0, j = i + 'appAlert'.length;
      for (; j < s.length; j++) { if (s[j] === '(') depth++; else if (s[j] === ')' && --depth === 0) break; }
      const call = s.slice(i, j + 1);
      if (!call.startsWith('appAlert(title') && (call.match(/\btext:\s*'/g) || []).length > 2) over.push(`${f}:${call.slice(0, 40)}`);
      i = s.indexOf('appAlert(', j);
    }
  }
  check('toda chamada de appAlert tem no máximo 2 botões', over, []);

  // A) com 2 botões, EXATAMENTE um style: 'cancel' (senão o OK do confirm na web iria para o botão errado)
  const badCancel = [];
  for (const f of appFiles) {
    const s = sources[f];
    let i = s.indexOf('appAlert(');
    while (i !== -1) {
      let depth = 0, j = i + 'appAlert'.length;
      for (; j < s.length; j++) { if (s[j] === '(') depth++; else if (s[j] === ')' && --depth === 0) break; }
      const call = s.slice(i, j + 1);
      const nButtons = (call.match(/\btext:\s*'/g) || []).length;
      const nCancel = (call.match(/style:\s*'cancel'/g) || []).length;
      if (!call.startsWith('appAlert(title') && nButtons === 2 && nCancel !== 1) badCancel.push(`${f}:${call.slice(0, 50).replace(/\s+/g, ' ')}`);
      i = s.indexOf('appAlert(', j);
    }
  }
  check("toda chamada com 2 botões tem exatamente um style: 'cancel'", badCancel, []);
  const appAlertCalls = appFiles.reduce((n, f) => n + (f.startsWith('src/appAlert') ? 0 : (sources[f].match(/\bappAlert\(/g) || []).length), 0);
  check('as 15 chamadas de aviso/confirmação passam pelo appAlert', appAlertCalls, 15);
}

// ── Arquivos .web.js: par nativo + tabela ──
console.log('\n[.web.js] par nativo com os mesmos nomes + tabela "o que é diferente na web"');
{
  const exportsOf = s => [...s.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_$]+)/g)].map(m => m[1]).sort();
  const webFiles = srcFiles.filter(f => f.endsWith('.web.js'));
  check('existe ao menos 1 arquivo .web.js', webFiles.length > 0, true);
  for (const web of webFiles) {
    const nativeFile = web.replace(/\.web\.js$/, '.js');
    const nat = sources[nativeFile];
    check(`${web}: par nativo ${nativeFile} existe`, !!nat, true);
    if (nat) {
      const missing = exportsOf(nat).filter(n => !exportsOf(sources[web]).includes(n));
      check(`${web}: exporta tudo que o nativo exporta`, missing, []);
    }
  }
  // B) módulo com par .web.js nunca importado com extensão explícita (o Metro pegaria o nativo na web).
  // Vale para os pares que já existem e para os planejados no W1b (batch, secureStore).
  const paired = [...new Set([...webFiles.map(f => f.replace(/^.*\//, '').replace(/\.web\.js$/, '')), 'batch', 'secureStore'])];
  const explicit = [];
  for (const f of appFiles) {
    for (const m of sources[f].matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*)['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      if (paired.some(name => new RegExp(`(^|/)${name}\\.(web\\.|native\\.)?js$`).test(spec))) explicit.push(`${f}: ${spec}`);
    }
  }
  check(`módulos com par .web.js (${paired.join(', ')}) importados sem extensão`, explicit, []);
  const tableOf = p => { const s = read(p); const a = s.indexOf('<!-- tabela-web:inicio -->'), b = s.indexOf('<!-- tabela-web:fim -->'); return a === -1 || b === -1 ? null : s.slice(a, b); };
  const tA = tableOf('AGENTS.md'), tC = tableOf('CLAUDE.md');
  check('tabela "o que é diferente na web" existe no AGENTS.md e no CLAUDE.md', !!tA && !!tC, true);
  check('as duas tabelas são idênticas', tA === tC, true);
  const notListed = webFiles.filter(f => !(tA || '').includes('`' + f + '`'));
  check('todo src/*.web.js está na tabela', notListed, []);
}

// ── Timers num ambiente que recusa chamada como método (como o navegador) ──
console.log('\n[timers] src/timers.js funciona onde { setTimeout } daria "Illegal invocation"');
{
  const origSet = globalThis.setTimeout, origClear = globalThis.clearTimeout;
  const strict = orig => function (...a) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    return orig(...a);
  };
  globalThis.setTimeout = strict(origSet); globalThis.clearTimeout = strict(origClear);
  try {
    let oldPattern = 'não falhou';
    try { const env = { setTimeout: globalThis.setTimeout }; env.setTimeout(() => {}, 1); } catch (e) { oldPattern = e.message; }
    check('padrão antigo ({ setTimeout }).setTimeout(...) → "Illegal invocation" (simulação válida)', oldPattern, 'Illegal invocation');

    const { timers } = await import('../src/timers.js');
    let fired = false;
    const id = timers.setTimeout(() => { fired = true; }, 5);
    await new Promise(r => origSet(r, 30));
    const id2 = timers.setTimeout(() => {}, 1000); timers.clearTimeout(id2);
    check('timers.setTimeout dispara e timers.clearTimeout cancela, chamados como método', [fired, !!id], [true, true]);

    const { createInactivityTimer } = await import('../src/sseStream.js');
    let err = null, timedOut = 0;
    try {
      const idle = createInactivityTimer(() => timedOut++, 5); // timers padrão
      idle.arm(); await new Promise(r => origSet(r, 30)); idle.arm(); idle.stop();
    } catch (e) { err = e.message; }
    check('createInactivityTimer com os timers padrão: dispara e para sem erro', [err, timedOut], [null, 1]);

    const { createScrollScheduler } = await import('../src/chatView.js');
    let scrolled = 0; err = null;
    try {
      const sc = createScrollScheduler({ scrollToEnd: () => scrolled++, animated: () => false, timers, now: () => Date.now() });
      sc.request(); await new Promise(r => origSet(r, 200)); sc.request(); sc.cancel();
    } catch (e) { err = e.message; }
    check('agendador de rolagem com src/timers.js: rola e cancela sem erro', [err, scrolled >= 1], [null, true]);

    const { createChatRequest } = await import('../src/chatRequest.js');
    err = null;
    try {
      // Mesmo formato do env do ChatScreen (timers.setTimeout/clearTimeout como propriedades).
      const xhr = { open() {}, setRequestHeader() {}, send() {}, abort() {} };
      const req = createChatRequest({ url: 'http://127.0.0.1:9/chat', payload: '{}', authToken: 't', requestId: 'parity_req_000001',
        texts: { auth: 'A', daily: 'D', provider: 'P' }, friendlyError: e => e.message, grounding: { source: 'x', fromManual: true },
        commit: () => {}, showDraft: () => {}, onSettled: () => {},
        env: { createXhr: () => xhr, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, now: () => Date.now(),
          appState: { addEventListener: () => ({ remove() {} }) }, batchedUpdates: fn => fn() } });
      req.start(); req.detach?.();
    } catch (e) { err = e.message; }
    check('controlador do chat com o env no formato do ChatScreen: inicia sem "Illegal invocation"', err, null);
    const chat = read('src/ChatScreen.js');
    check('ChatScreen passa timers.setTimeout/timers.clearTimeout e o agendador recebe timers',
      chat.includes('        setTimeout: timers.setTimeout,\n        clearTimeout: timers.clearTimeout,\n') && chat.includes('      timers,\n'), true);
  } finally {
    globalThis.setTimeout = origSet; globalThis.clearTimeout = origClear;
  }
}

console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
process.exit(fail ? 1 : 0);
