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
import { readFileSync, existsSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, chmodSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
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
  const exportsOf = s => [
    ...[...s.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+([A-Za-z0-9_$]+)/g)].map(m => m[1]),
    ...[...s.matchAll(/export\s*\{([^}]*)\}/g)].flatMap(m => m[1].split(',').map(x => x.trim().split(/\s+as\s+/).pop()).filter(Boolean)),
  ].sort();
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

// ── Módulos só da web (W1b) ──
console.log('\n[web] secureStore, login, manuais no Drive, moldura, batch');
{
  const fakeStorage = () => { const m = new Map(); return { get length() { return m.size; }, key: i => [...m.keys()][i] ?? null, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m }; };
  const { createWebSecureStore } = await import('../src/secureStore.web.js');
  const win = { localStorage: fakeStorage(), sessionStorage: fakeStorage() };
  const S = createWebSecureStore(() => win);
  const names = st => [...st._m.keys()].sort();
  // Mesma ordem do login() do auth.js: tokens primeiro, depois auth_remember.
  const loginLike = async keep => {
    for (const [k, v] of [['auth_idToken', 'tok'], ['auth_refreshToken', 'ref'], ['auth_email', 'a@b.c'], ['auth_expiry', '1']]) await S.setItemAsync(k, v);
    await S.setItemAsync('auth_saved_password', 'SENHA-NAO');
    await S.setItemAsync('auth_remember', keep ? 'true' : 'false');
  };
  await loginLike(false);
  check('desmarcado: tudo no sessionStorage, nada no localStorage', [names(win.localStorage), names(win.sessionStorage).length], [[], 5]);
  check('senha nunca é guardada (set ignorado, get = null)', [JSON.stringify([...win.sessionStorage._m, ...win.localStorage._m]).includes('SENHA-NAO'), await S.getItemAsync('auth_saved_password')], [false, null]);
  check('desmarcado: restoreSession enxerga a sessão da aba (auth_remember lido como "true")', await S.getItemAsync('auth_remember'), 'true');
  await loginLike(true);
  check('marcado: tudo vai para o localStorage, nada sobra no sessionStorage', [names(win.sessionStorage), names(win.localStorage).length], [[], 5]);
  await S.setItemAsync('auth_idToken', 'tok2');
  check('marcado: renovação do token grava no localStorage', [win.localStorage.getItem('tg_secure:auth_idToken'), win.sessionStorage.getItem('tg_secure:auth_idToken')], ['tok2', null]);
  await loginLike(false);
  check('desmarcar de novo: volta tudo para o sessionStorage', [names(win.localStorage), await S.getItemAsync('auth_idToken')], [[], 'tok']);
  for (const k of ['auth_idToken', 'auth_refreshToken', 'auth_email', 'auth_expiry', 'auth_remember', 'auth_saved_password']) await S.deleteItemAsync(k);
  check('logout (delete) limpa os dois armazenamentos', [names(win.localStorage), names(win.sessionStorage)], [[], []]);
  check('auth.js usa o secureStore do app (./secureStore), não o expo-secure-store direto',
    read('src/auth.js').includes("import * as SecureStore from './secureStore';") && !read('src/auth.js').includes("from 'expo-secure-store'"), true);
  check('nativo do secureStore = repasse exato do expo-secure-store',
    read('src/secureStore.js').includes("export { getItemAsync, setItemAsync, deleteItemAsync } from 'expo-secure-store';"), true);
  check('biometrics.js (app) continua no expo-secure-store; a web usa o biometrics.web.js',
    read('src/biometrics.js').includes("from 'expo-secure-store'") && !read('src/biometrics.js').includes("'./secureStore'"), true);

  // Biometria na web: explícita, nunca grava nem lê credencial (não depende do expo-secure-store ser vazio).
  check('biometrics.web.js existe (sem ele, o app cairia no biometrics.js com expo-secure-store)', existsSync(resolve(ROOT, 'src/biometrics.web.js')), true);
  if (existsSync(resolve(ROOT, 'src/biometrics.web.js'))) {
    const src = read('src/biometrics.web.js');
    check('biometrics.web.js não importa nada (nem expo-secure-store, nem expo-local-authentication, nem armazenamento)',
      [/\bimport\b|require\(/.test(src), /localStorage|sessionStorage|AsyncStorage|indexedDB|document\.cookie/.test(src)], [false, false]);
    const writes = [];
    const spy = name => ({ setItem: (k) => writes.push(`${name}.setItem ${k}`), getItem: (k) => { writes.push(`${name}.getItem ${k}`); return null; }, removeItem: () => {} });
    const prevL = globalThis.localStorage, prevS = globalThis.sessionStorage;
    globalThis.localStorage = spy('localStorage'); globalThis.sessionStorage = spy('sessionStorage');
    const B = await import('../src/biometrics.web.js');
    const got = [await B.isBiometricAvailable(), await B.saveBiometricCredentials('a@b.c', 'SENHA-X'), await B.hasBiometricCredentials(),
      await B.readBiometricCredentials(), await B.authenticateBiometric(), await B.setBiometricPreference('a@b.c', 'on'), await B.getBiometricPreference('a@b.c'),
      B.getBiometricBootState('a@b.c', 'on', true), B.shouldOfferBiometric('a@b.c', undefined, true)];
    await B.clearBiometricCredentials();
    globalThis.localStorage = prevL; globalThis.sessionStorage = prevS;
    check('web: biometria indisponível; salvar credencial devolve false; ler devolve vazio; nunca trava nem oferece',
      got, [false, false, false, { status: 'empty' }, false, false, undefined, 'unlocked', false]);
    check('web: nenhuma leitura/gravação de armazenamento pela biometria', writes, []);
  }

  const nat = (await import('../src/loginPolicy.js')).loginPolicy;
  const web = (await import('../src/loginPolicy.web.js')).loginPolicy;
  check('login no app igual a antes: "Lembrar senha", marcado, segue a escolha salva, guarda senha e e-mails',
    [nat.rememberLabel, nat.rememberDefault, nat.initialRemember({ remember: false }), nat.initialRemember({ remember: true }), nat.savePassword(true), nat.savePassword(false), nat.keepRecentEmail(false)],
    ['Lembrar senha', true, false, true, true, false, true]);
  check('login na web: "Manter conectado" DESMARCADO, nunca guarda senha, e-mails só se marcado',
    [web.rememberLabel, web.rememberDefault, web.initialRemember({ remember: true }), web.savePassword(true), web.keepRecentEmail(false), web.keepRecentEmail(true)],
    ['Manter conectado', false, false, false, false, true]);
  const login = read('src/LoginScreen.js');
  check('LoginScreen usa a política (rótulo, padrão, senha e e-mails recentes)',
    ['useState(loginPolicy.rememberDefault)', 'setRememberMe(loginPolicy.initialRemember(pref))', 'login(trimmed, password, rememberMe, loginPolicy.savePassword(rememberMe))',
      'if (loginPolicy.keepRecentEmail(rememberMe)) await saveRecentEmail(confirmed);', '{loginPolicy.rememberLabel}'].every(x => login.includes(x)), true);

  const MA = await import('../src/manualAccess.web.js');
  check('Drive: link de download → página do arquivo', MA.driveViewUrl('https://drive.usercontent.google.com/download?id=1AbC_d-9&export=download&confirm=t'), 'https://drive.google.com/file/d/1AbC_d-9/view');
  const opened = []; MA.openManualInBrowser({ url: 'https://drive.usercontent.google.com/download?id=XYZ&export=download' }, { open: (...a) => opened.push(a) });
  check('Drive: abre em aba nova, sem acesso de volta à página (noopener)', opened, [['https://drive.google.com/file/d/XYZ/view', '_blank', 'noopener']]);
  check('app nativo continua baixando o PDF (OPENS_IN_BROWSER = false)', (await import('../src/manualAccess.js')).OPENS_IN_BROWSER, false);
  const { BRAND_GROUPS } = await import('../src/data.js');
  const urls = BRAND_GROUPS.flatMap(b => b.models.flatMap(m => m.manuals)).filter(m => m.url).map(m => m.url);
  check(`todo manual com url (${urls.length}) vira link do Drive válido na web`, urls.filter(u => !/^https:\/\/drive\.google\.com\/file\/d\/[A-Za-z0-9_-]+\/view$/.test(MA.driveViewUrl(u))), []);

  check('moldura: nativo sem moldura (null); web 820 px centralizada',
    [(await import('../src/appFrame.js')).appFrame, (await import('../src/appFrame.web.js')).appFrame], [null, { width: '100%', maxWidth: 820, alignSelf: 'center' }]);
  check('batch.web.js usa o unstable_batchedUpdates do react-dom',
    read('src/batch.web.js').includes("import { unstable_batchedUpdates } from 'react-dom';") && read('src/batch.web.js').includes('export const batchedUpdates = unstable_batchedUpdates;'), true);

  const appJson = JSON.parse(read('app.json')).expo;
  check('app.json sem experiments.baseUrl (no APK mudaria o endereço das imagens embutidas)', appJson.experiments?.baseUrl, undefined);
  const cfgFn = (await import('../app.config.js')).default;
  const prev = process.env.TG_WEB_BASE_URL;
  delete process.env.TG_WEB_BASE_URL;
  const noVar = cfgFn({ config: appJson });
  process.env.TG_WEB_BASE_URL = '/techguide-ia';
  const withVar = cfgFn({ config: appJson });
  if (prev === undefined) delete process.env.TG_WEB_BASE_URL; else process.env.TG_WEB_BASE_URL = prev;
  check('app.config.js: sem TG_WEB_BASE_URL = app.json intacto; com ela = baseUrl só no export web',
    [noVar === appJson, withVar.experiments?.baseUrl, withVar.android?.package], [true, '/techguide-ia', 'com.techguide.ia']);
  check('quality-gate: export Android + export web (com TG_WEB_BASE_URL) + smoke web',
    ['npx expo export --platform android --no-bytecode', 'TG_WEB_BASE_URL=/techguide-ia npx expo export --platform web', 'node scripts/smoke_web.mjs --dist dist-web'].every(x => read('.github/workflows/quality-gate.yml').includes(x)), true);
}

// ── Tutorial por plataforma (passo 4 + chave do "visto" sem e-mail no site) ──
console.log('\n[tutorialPlatform] passo 4 por plataforma; no site, a chave do visto não tem o e-mail');
{
  const app = await import('../src/tutorialPlatform.js');
  const web = await import('../src/tutorialPlatform.web.js');
  const E = 'Tecnico.Cliente@Empresa.com.br';
  const kw = await web.onboardingStorageKey(E);
  check('site: chave com hash do e-mail (tg_onboarding_done_h_<32 hex>), sem o e-mail nem pedaços dele', [/^tg_onboarding_done_h_[0-9a-f]{32}$/.test(kw), /tecnico|cliente|empresa|@/i.test(kw)], [true, false]);
  check('site: mesma pessoa → mesma chave (maiúsculas/espaços não importam); outra pessoa → outra chave',
    [await web.onboardingStorageKey(` ${E.toLowerCase()} `) === kw, await web.onboardingStorageKey('outro@empresa.com.br') !== kw], [true, true]);
  check('site: migra e apaga a chave antiga com o e-mail; app: sem migração', [web.legacyOnboardingKeys(E), app.legacyOnboardingKeys(E)], [[`tg_onboarding_done_${E}`], []]);
  check('app: chave de sempre (quem já viu não vê de novo)', app.onboardingStorageKey(E), `tg_onboarding_done_${E}`);
  check('passo 4: app fala de baixar e consultar sem internet; site, do Google Drive (e não de baixar)',
    [/baixar e consultar sem internet/.test(app.PLATFORM_STEP_TEXT.manualsTab), /Google Drive/.test(web.PLATFORM_STEP_TEXT.manualsTab), /baixar|internet/i.test(web.PLATFORM_STEP_TEXT.manualsTab), /Drive|site/.test(app.PLATFORM_STEP_TEXT.manualsTab)], [true, true, false, false]);
  const appJs = read('App.js');
  check('App.js: chave do visto sempre com await (no site é assíncrona) e migração antes de ler',
    [appJs.includes('const onboardingKey = await onboardingStorageKey(email);'), appJs.includes("AsyncStorage.setItem(await onboardingStorageKey(authEmail), '1')"), /onboardingStorageKey\((?!email\);|authEmail\), '1')/.test(appJs.replace(/await onboardingStorageKey\(/g, 'X('))], [true, true, false]);
}

// ── W2: publicação amarrada ao APK + "Versão · commit" igual nos dois ──
console.log('\n[W2] deploy do site depois do build do APK, mesmo commit; versão no menu');
{
  const { versionLabel } = await import('../src/versionLabel.js');
  const SHA = '0123456789abcdef0123456789abcdef01234567';
  check('rótulo: "Versão <versão> · <7 primeiros do commit>"', versionLabel('1.0.0', SHA), 'Versão 1.0.0 · 0123456');
  check('rótulo sem commit (build local / quality-gate) → "local"', [versionLabel('1.0.0', undefined), versionLabel('1.0.0', ''), versionLabel('1.0.0', 'xyz')], ['Versão 1.0.0 · local', 'Versão 1.0.0 · local', 'Versão 1.0.0 · local']);
  check('rótulo: commit em maiúsculas vira minúsculas', versionLabel('1.0.0', SHA.toUpperCase()), 'Versão 1.0.0 · 0123456');
  const av = read('src/appVersion.js');
  check('APP_VERSION do appVersion.js = "version" do app.json', (av.match(/APP_VERSION = '([^']+)'/) || [])[1], JSON.parse(read('app.json')).expo.version);
  check('appVersion.js usa process.env.EXPO_PUBLIC_COMMIT escrito por extenso (o Expo só troca assim) e não importa o app.json',
    [av.includes('versionLabel(APP_VERSION, process.env.EXPO_PUBLIC_COMMIT)'), /app\.json'/.test(av)], [true, false]);
  check('menu (DrawerContent) mostra o rótulo', read('src/DrawerContent.js').includes('{APP_VERSION_LABEL}'), true);

  const build = read('.github/workflows/build.yml'), dep = read('.github/workflows/deploy-web.yml');
  const buildName = (build.match(/^name: (.+)$/m) || [])[1];
  check('APK: EXPO_PUBLIC_COMMIT = github.sha no build e o Verify APK confere o commit no bundle',
    [build.includes('EXPO_PUBLIC_COMMIT: ${{ github.sha }}'), build.includes('grep -q "$GITHUB_SHA" bundle.bin')], [true, true]);
  check(`deploy-web roda depois do workflow "${buildName}" terminar (workflow_run), e só por ele`,
    [dep.includes(`workflows: ["${buildName}"]`), dep.includes('types: [completed]'), /^\s*(push|pull_request|pull_request_target|workflow_dispatch|schedule):/m.test(dep)], [true, true, false]);
  check('deploy-web só publica build com sucesso, de push, na main (ajuste E)',
    ["github.event.workflow_run.conclusion == 'success'", "github.event.workflow_run.event == 'push'", "github.event.workflow_run.head_branch == 'main'"].every(x => dep.includes(x)), true);
  check('deploy-web: mesmo commit do APK (checkout, EXPO_PUBLIC_COMMIT e conferência com o head_sha)',
    [dep.includes('ref: ${{ github.event.workflow_run.head_sha }}'), dep.includes('EXPO_PUBLIC_COMMIT: ${{ github.event.workflow_run.head_sha }}'), dep.includes('HEAD_SHA: ${{ github.event.workflow_run.head_sha }}')], [true, true, true]);
  const steps = dep.split('\n      - name: ').slice(1);
  const after = steps.slice(steps.findIndex(x => x.startsWith('Conferir que o commit ainda é o topo')) + 1);
  check('deploy-web: todo passo depois da conferência do topo só roda se publish == true', after.length > 0 && after.every(x => x.includes("if: steps.topo.outputs.publish == 'true'")), true);
  check('deploy-web: export web com o baseUrl do Pages, conferência do site e Pages oficial',
    ['TG_WEB_BASE_URL: /techguide-ia', 'bash scripts/deploy_web_check.sh dist-web "$HEAD_SHA"', 'actions/upload-pages-artifact@v3', 'actions/deploy-pages@v4', 'pages: write', 'id-token: write'].every(x => dep.includes(x)), true);
  check('deploy-web: permissões mínimas no topo (contents: read) e deploys em fila (sem cancelar)',
    [/^permissions:\n  contents: read$/m.test(dep), dep.includes('cancel-in-progress: false')], [true, true]);

  // scripts do deploy, com gh falso (sem rede)
  const T = mkdtempSync(join(tmpdir(), 'w2-'));
  const fakeGh = (out, code = 0) => { const d = mkdtempSync(join(T, 'bin-')); writeFileSync(join(d, 'gh'), `#!/bin/sh\necho '${out}'\nexit ${code}\n`); chmodSync(join(d, 'gh'), 0o755); return d; };
  const topo = (ghDir, head) => {
    const outFile = join(mkdtempSync(join(T, 'o-')), 'out');
    writeFileSync(outFile, '');
    const r = spawnSync('bash', [resolve(ROOT, 'scripts/deploy_web_topo.sh')], { env: { PATH: `${ghDir}:${process.env.PATH}`, HEAD_SHA: head, REPO: 'x/y', GITHUB_OUTPUT: outFile }, encoding: 'utf8' });
    return [r.status, readFileSync(outFile, 'utf8').trim()];
  };
  const OTHER = 'fedcba9876543210fedcba9876543210fedcba98';
  check('topo: commit do build = topo da main → publish=true', topo(fakeGh(SHA), SHA), [0, 'publish=true']);
  check('topo: a main já andou → publish=false, sem falhar (o build novo publica)', topo(fakeGh(OTHER), SHA), [0, 'publish=false']);
  check('topo: erro ao consultar a main → falha (vermelho), sem publicar', topo(fakeGh('erro', 1), SHA)[0] !== 0 && topo(fakeGh('erro', 1), SHA)[1] === '', true);
  check('topo: resposta inválida → falha, sem publicar', topo(fakeGh('null'), SHA), [1, '']);

  const mkDist = (over = {}) => {
    const d = mkdtempSync(join(T, 'dist-')); mkdirSync(join(d, '_expo/static/js/web'), { recursive: true });
    writeFileSync(join(d, 'index.html'), over.index ?? '<meta name="robots" content="noindex, nofollow" /><script src="/techguide-ia/_expo/static/js/web/AppEntry-abc123.js" defer></script>');
    writeFileSync(join(d, 'robots.txt'), over.robots ?? 'User-agent: *\nDisallow: /\n');
    writeFileSync(join(d, '_expo/static/js/web/AppEntry-abc123.js'), over.js ?? `x("${SHA}");y("https://manuais-hp.onrender.com")`);
    return d;
  };
  const chk = d => spawnSync('bash', [resolve(ROOT, 'scripts/deploy_web_check.sh'), d, SHA], { encoding: 'utf8' }).status;
  const good = mkDist();
  check('conferência do site: completo passa (e cria .nojekyll)', [chk(good), existsSync(join(good, '.nojekyll'))], [0, true]);
  check('conferência do site reprova: sem noindex / fora de /techguide-ia/ / robots sem Disallow / sem o commit / sem o backend',
    [chk(mkDist({ index: '<script src="/techguide-ia/_expo/static/js/web/AppEntry-abc123.js">' })),
     chk(mkDist({ index: '<meta name="robots" content="noindex, nofollow" /><script src="/_expo/static/js/web/AppEntry-abc123.js">' })),
     chk(mkDist({ robots: 'User-agent: *\n' })), chk(mkDist({ js: 'y("https://manuais-hp.onrender.com")' })), chk(mkDist({ js: `x("${SHA}")` }))], [1, 1, 1, 1, 1]);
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
