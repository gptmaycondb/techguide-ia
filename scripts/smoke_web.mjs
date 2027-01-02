#!/usr/bin/env node
/**
 * TechGuide IA — smoke web (quality-gate): o SITE exportado, num Chromium de verdade, contra o
 * backend/server.js REAL (bloqueio de rede + dublês de IA/Firebase, como o test_chat_e2e).
 *
 * Pré-requisito: export web com o baseUrl do GitHub Pages:
 *   TG_WEB_BASE_URL=/techguide-ia npx expo export --platform web --output-dir dist-web
 * Uso: node scripts/smoke_web.mjs --dist dist-web [--shots <dir>]
 *
 * O que prova (cada item vira um ✓/✗):
 * - login web: "Manter conectado" DESMARCADO por padrão; desmarcado → sessão só na aba
 *   (recarregar mantém; aba nova pede login); marcado → continua em aba nova; senha nunca é
 *   guardada; sem marcar, e-mails recentes não são guardados; Sair limpa a sessão;
 * - chat: 66.80.03 no E52645 com selo "● Manual" e resposta em streaming; resposta longa
 *   (2001 pedaços) termina, com renderizações agrupadas (batchedUpdates do react-dom);
 * - CORS com o código final: o site lê o backend; o backend com outra origem é recusado;
 * - Manuais: "↗ Abrir no Drive" abre a página do arquivo no Drive;
 * - tutorial: aparece na 1ª vez; ✕ fecha com 1 toque (computador e 390 px, inclusive depois de a
 *   janela mudar de tamanho); recarregar e novo login não reabrem; "Ver tutorial" no menu reabre;
 *   assistente só dentro do tutorial; nenhuma dica no site nem no bundle;
 * - largura máxima ~820 px centralizada; nenhum erro de página; nenhuma saída de rede (ESCAPE).
 *
 * O endereço do backend no bundle (manuais-hp.onrender.com) é trocado SÓ NA CÓPIA de teste
 * pelo servidor local; o dist exportado não é alterado.
 */
import { spawn } from 'child_process';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, readdirSync, statSync, cpSync, existsSync } from 'fs';
import { resolve, dirname, join, extname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import http from 'http';
import net from 'net';
import { createRequire } from 'module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const DIST = resolve(opt('--dist', 'dist-web'));
const SHOTS = opt('--shots') ? resolve(opt('--shots')) : null;
const BASE = '/techguide-ia';
const API_PROD = 'https://manuais-hp.onrender.com';
const EMAIL = 'tecnico@example.test';
const PASSWORD = 'senha-smoke-9f3k2';
// Dublê do Firebase com tokens parecidos com os reais: o ID token é um JWT com o e-mail
// codificado (base64url) — a busca por texto do e-mail não o acharia; a varredura procura os tokens.
const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const ID_TOKEN = `${b64u({ alg: 'RS256', typ: 'JWT' })}.${b64u({ email: EMAIL, user_id: 'uid-smoke-7d1', iss: 'https://securetoken.google.com/duble' })}.assinatura-smoke`;
const REFRESH_TOKEN = 'AMf-refresh-smoke-4c2e9b1a';
const { chromium } = createRequire(join(ROOT, 'package.json'))('playwright');

let pass = 0, fail = 0;
const t = (label, ok, extra = '') => { console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}${!ok && extra ? ` — ${extra}` : ''}`); if (ok) pass++; else fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

if (!existsSync(join(DIST, 'index.html'))) { console.error(`dist web não encontrado em ${DIST} (rode o export web antes)`); process.exit(1); }
console.log('=== Smoke web: site exportado + server.js real (bloqueio de rede) ===\n');

const TMP = mkdtempSync(join(tmpdir(), 'smoke-web-'));
const BACK = await freePort(), BACK_OTHER = await freePort(), STATIC = await freePort();
const SITE_ORIGIN = `http://127.0.0.1:${STATIC}`;

// ── Cópia do site com o backend local ──
const SITE = join(TMP, 'site');
cpSync(DIST, SITE, { recursive: true });
const jsDir = join(SITE, '_expo/static/js/web');
let replaced = 0;
for (const f of readdirSync(jsDir)) {
  const p = join(jsDir, f);
  const s = readFileSync(p, 'utf8');
  const n = s.split(API_PROD).length - 1;
  if (n) { writeFileSync(p, s.split(API_PROD).join(`http://127.0.0.1:${BACK}`)); replaced += n; }
}
t(`bundle web aponta para o backend (${replaced} ocorrência(s) trocadas só na cópia de teste)`, replaced > 0);
const indexHtml = readFileSync(join(SITE, 'index.html'), 'utf8');
t('index.html: noindex, viewport-fit=cover, manifest e script sob /techguide-ia/',
  indexHtml.includes('<meta name="robots" content="noindex, nofollow" />') && indexHtml.includes('viewport-fit=cover')
  && indexHtml.includes('rel="manifest"') && /src="\/techguide-ia\/_expo\/static\/js\/web\/AppEntry-[0-9a-f]+\.js"/.test(indexHtml));
const bundleText = readdirSync(jsDir).map(f => readFileSync(join(jsDir, f), 'utf8')).join('\n');
t('bundle sem dicas: sem "Dica N de M", "ver dicas do equipamento", "arraste para fechar" nem textos do tips.js',
  !/ver dicas do equipamento|arraste para fechar|Toque para reabrir|ASSISTANT_TIPS|cardHeaderIcon/.test(bundleText) && !bundleText.includes('Dica ') && bundleText.includes('Ver tutorial'));
t('robots.txt com "Disallow: /"', existsSync(join(SITE, 'robots.txt')) && /Disallow: \//.test(readFileSync(join(SITE, 'robots.txt'), 'utf8')));

// ── Servidor estático (como o GitHub Pages: tudo sob /techguide-ia/) ──
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.txt': 'text/plain' };
const staticServer = http.createServer((req, res) => {
  const u = new URL(req.url, SITE_ORIGIN);
  if (!u.pathname.startsWith(BASE + '/') && u.pathname !== BASE) { res.writeHead(404); return res.end(); }
  let rel = decodeURIComponent(u.pathname.slice(BASE.length)) || '/';
  if (rel.endsWith('/')) rel += 'index.html';
  const file = join(SITE, rel);
  if (!file.startsWith(SITE) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(STATIC, '127.0.0.1');

// ── Backend real (bloqueio de rede + dublês) ──
const E2E = join(__dirname, 'e2e');
function childEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) { if (/proxy/i.test(k) || /API_KEY|TOKEN|SECRET|SERVICE_ACCOUNT/i.test(k)) continue; env[k] = v; }
  return { ...env, ...extra };
}
const servers = [];
async function startBackend(port, webOrigins, log) {
  const p = spawn(process.execPath, ['-r', join(E2E, 'netblock.cjs'), '-r', join(E2E, 'doubles.cjs'), '--import', new URL('file://' + join(E2E, 'register.mjs')).href, 'server.js'], {
    cwd: join(ROOT, 'backend'), stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv({ PORT: String(port), E2E_LOG: log, E2E_ALLOW_PORT: String(port), WEB_ORIGINS: webOrigins,
      ANTHROPIC_API_KEY: 'fake-key-for-local-validation', GEMINI_API_KEY: 'fake-key-for-local-validation',
      MASTER_EMAIL: EMAIL, FIREBASE_SERVICE_ACCOUNT: '{}', SEMANTIC_SEARCH: '0', DAILY_LIMIT: '100' }),
  });
  let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  servers.push(p);
  for (let i = 0; i < 300 && !out.includes(`Server listening on port ${port}`); i++) await sleep(50);
  return { ok: out.includes(`Server listening on port ${port}`), out: () => out };
}
const LOG = join(TMP, 'net.log'), LOG_OTHER = join(TMP, 'net_other.log');
const back = await startBackend(BACK, SITE_ORIGIN, LOG);
const backOther = await startBackend(BACK_OTHER, 'https://outro.example', LOG_OTHER);
t('backend real subiu (WEB_ORIGINS = origem do site) + 2º backend com outra origem', back.ok && backOther.ok, back.out().slice(-300));
const cleanup = () => { for (const p of servers) { try { p.kill('SIGKILL'); } catch {} } staticServer.close(); };
process.on('exit', cleanup);

// ── Navegador ──
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const external = [], pageErrors = [], driveOpened = [];
await ctx.addInitScript(() => {
  // Conta as renderizações (commits) do React, como o C1 no app.
  window.__commits = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    isDisabled: false, supportsFiber: true, renderers: new Map(),
    inject(r) { const id = this.renderers.size + 1; this.renderers.set(id, r); return id; },
    onCommitFiberRoot(id, root) {
      window.__commits++;
      window.__rootTag = root && root.tag; // 1 = raiz concorrente (createRoot)
      // Commits na MESMA tarefa síncrona (mesmo lote de rede/timer): sem batchedUpdates, cada
      // setState vira um commit separado dentro da mesma tarefa; com ele, viram 1.
      if (!window.__mark) { window.__mark = { n: 0 }; queueMicrotask(() => { window.__maxPerTask = Math.max(window.__maxPerTask || 0, window.__mark.n); window.__mark = null; }); }
      window.__mark.n++;
    },
    onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, checkDCE() {},
  };
  try { if (!localStorage.getItem('tg_provider')) localStorage.setItem('tg_provider', 'gemini'); } catch {}
});
const smokeRoute = async route => {
  const req = route.request();
  const u = new URL(req.url());
  if (u.hostname === '127.0.0.1') return route.continue();
  const json = obj => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(obj) });
  if (u.host === 'identitytoolkit.googleapis.com') return json({ idToken: ID_TOKEN, refreshToken: REFRESH_TOKEN, email: EMAIL, expiresIn: '3600' });
  if (u.host === 'securetoken.googleapis.com') return json({ id_token: ID_TOKEN, refresh_token: REFRESH_TOKEN, expires_in: '3600' });
  if (u.host === 'drive.google.com') { driveOpened.push(u.href); return route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Drive (dublê)</title>' }); }
  external.push(`${req.method()} ${u.host}${u.pathname}`);
  return route.abort();
};
await ctx.route("**/*", smokeRoute);
const page = await ctx.newPage();
const watch = p => {
  p.on('pageerror', e => pageErrors.push(String(e.message).slice(0, 300)));
  p.on('dialog', d => d.accept());
};
watch(page);
ctx.on('page', p => watch(p));
const shot = async (p, n) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: join(SHOTS, `${n}.png`) }); } };
const URL_SITE = `${SITE_ORIGIN}${BASE}/`;
const isLoginScreen = async p => (await p.getByPlaceholder('seu@email.com').count()) > 0;
const waitLoginOrApp = async p => { for (let i = 0; i < 100; i++) { if (await isLoginScreen(p) || await p.getByText('Bem-vindo').count() || await p.getByText('Pesquise no manual...').count()) return; await sleep(100); } };
const storage = p => p.evaluate(() => {
  const dump = s => Object.fromEntries(Array.from({ length: s.length }, (_, i) => s.key(i)).map(k => [k, s.getItem(k)]));
  return { local: dump(localStorage), session: dump(sessionStorage) };
});
// Varredura de TUDO que o site pode guardar: localStorage, sessionStorage, IndexedDB (todas as bases,
// todos os registros), cookies e Cache Storage. Devolve o conteúdo e o que é pessoal em cada lugar.
const NEEDLES = { email: EMAIL.toLowerCase(), idToken: ID_TOKEN, refreshToken: REFRESH_TOKEN, conversa: 'Passo 1 do GEMINI', pergunta: '66.80.03', favorito: 'model:mfpe52645' };
async function deepScan(p) {
  const raw = await p.evaluate(async needles => {
    const dump = s => Object.fromEntries(Array.from({ length: s.length }, (_, i) => s.key(i)).map(k => [k, s.getItem(k)]));
    const idb = [];
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    for (const { name } of dbs) {
      const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const stores = {};
      for (const sn of db.objectStoreNames) {
        const os = db.transaction(sn, 'readonly').objectStore(sn);
        const [keys, vals] = await Promise.all([os.getAllKeys(), os.getAll()].map(r => new Promise(res => { r.onsuccess = () => res(r.result); })));
        stores[sn] = keys.map((k, i) => [k, vals[i]]);
      }
      db.close();
      idb.push({ name, stores });
    }
    const cache = [];
    for (const n of (globalThis.caches ? await caches.keys() : [])) {
      const c = await caches.open(n);
      for (const req of await c.keys()) {
        const body = (await (await c.match(req)).text()).toLowerCase();
        cache.push({ cache: n, url: req.url, hits: Object.entries(needles).filter(([, v]) => body.includes(v.toLowerCase())).map(([k]) => k) });
      }
    }
    return { local: dump(localStorage), session: dump(sessionStorage), idb, cache };
  }, NEEDLES);
  raw.cookies = await p.context().cookies();
  // Pessoal: os textos acima e qualquer JWT cujo conteúdo decodificado tenha o e-mail.
  const jwtWithEmail = txt => (txt.match(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g) || []).some(j => { try { return Buffer.from(j.split('.')[1], 'base64url').toString().toLowerCase().includes(NEEDLES.email); } catch { return false; } });
  const hitsOf = txt => { const low = String(txt).toLowerCase(); const h = Object.entries(NEEDLES).filter(([, v]) => low.includes(v.toLowerCase())).map(([k]) => k); if (jwtWithEmail(String(txt))) h.push('jwt-com-email'); return h; };
  const found = [];
  for (const area of ['local', 'session']) for (const [k, v] of Object.entries(raw[area])) { const h = hitsOf(`${k} ${v}`); if (h.length) found.push({ onde: `${area}Storage`, chave: k, h }); }
  for (const db of raw.idb) for (const [sn, rows] of Object.entries(db.stores)) for (const [k, v] of rows) { const h = hitsOf(JSON.stringify([k, v])); if (h.length) found.push({ onde: `IndexedDB ${db.name}/${sn}`, chave: String(k), h }); }
  for (const ck of raw.cookies) { const h = hitsOf(`${ck.name} ${ck.value}`); if (h.length) found.push({ onde: 'cookie', chave: ck.name, h }); }
  for (const e of raw.cache) if (e.hits.length) found.push({ onde: `Cache ${e.cache}`, chave: e.url, h: e.hits });
  return { raw, found };
}
const showScan = (label, sc) => console.log(`      ${label}: IndexedDB=${JSON.stringify(sc.raw.idb.map(d => ({ base: d.name, lojas: Object.fromEntries(Object.entries(d.stores).map(([n, r]) => [n, r.length])) })))} cookies=${sc.raw.cookies.length} cache=${sc.raw.cache.length} | pessoal: ${JSON.stringify(sc.found)}`);
const hasPassword = st => JSON.stringify(st).includes(PASSWORD);
const authKeys = o => Object.keys(o).filter(k => k.startsWith('tg_secure:auth_'));
const tourOn = async p => (await p.getByLabel('Fechar tutorial').count()) > 0;
// O assistente (imagem) só pode existir com o tutorial aberto.
const assistantOn = p => p.evaluate(() => [...document.querySelectorAll('img')].some(i => i.src.includes('assistant') && i.getBoundingClientRect().width > 40));
const outsideWindow = p => p.evaluate(() => {
  // Nada do app pode ficar fora da janela (o cartão do tour ficava cortado à direita).
  let n = 0;
  for (const el of document.querySelectorAll('#root *')) { const r = el.getBoundingClientRect(); if (r.width && (r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1 || r.left < -1)) n++; }
  return n;
});
async function chooseHp(p) {
  if (await p.getByText('HP', { exact: true }).count() && !(await p.getByPlaceholder('Pesquise no manual...').count())) { await p.getByText('HP', { exact: true }).first().click(); await sleep(1200); }
}
async function doLogin(p, keep) {
  await p.getByPlaceholder('seu@email.com').fill(EMAIL);
  await p.locator('input[type=password]').fill(PASSWORD);
  if (keep) await p.getByText('Manter conectado', { exact: true }).click();
  await p.getByText('Entrar →').click();
  for (let i = 0; i < 100 && await isLoginScreen(p); i++) await sleep(100);
  await sleep(800);
}

try {
  // ── Login: "Manter conectado" desmarcado ──
  console.log('\n[login web] "Manter conectado" desmarcado por padrão; nunca guarda senha');
  await page.goto(URL_SITE, { waitUntil: 'load', timeout: 120000 });
  await waitLoginOrApp(page);
  await shot(page, '1_login');
  const loginText = await page.innerText('body');
  t('tela de login com "Manter conectado" (e sem "Lembrar senha")', loginText.includes('Manter conectado') && !loginText.includes('Lembrar senha'));
  t('"Manter conectado" começa DESMARCADO (sem ✓)', !loginText.includes('✓'));
  await doLogin(page, false);
  t('login sem "Manter conectado" entra no app', !(await isLoginScreen(page)));
  let st = await storage(page);
  t('sessão só na aba: tokens no sessionStorage, nada de auth no localStorage', authKeys(st.session).includes('tg_secure:auth_idToken') && authKeys(st.local).length === 0, JSON.stringify(Object.keys(st.local)));
  t('senha não está em nenhum armazenamento', !hasPassword(st));
  t('sem marcar, e-mails recentes não são guardados', !st.local.recent_emails || !st.local.recent_emails.includes(EMAIL));
  await page.reload({ waitUntil: 'load' }); await waitLoginOrApp(page); await sleep(500);
  t('recarregar a aba mantém a sessão', !(await isLoginScreen(page)));
  const tab2 = await ctx.newPage(); await tab2.goto(URL_SITE, { waitUntil: 'load' }); await waitLoginOrApp(tab2);
  t('aba nova (= fechar e reabrir) pede login', await isLoginScreen(tab2));
  await tab2.close();

  // ── Chat: 66.80.03 + resposta longa ──
  console.log('\n[chat] streaming, selo "● Manual", resposta longa com renderizações agrupadas, CORS');
  await page.getByText('HP', { exact: true }).first().click(); await sleep(1200);
  const tourVisible = await tourOn(page);
  await shot(page, '1a_tour');
  const outside = await outsideWindow(page);
  t('tutorial aparece na 1ª vez, com o assistente, e nada fica fora da janela', tourVisible && await assistantOn(page) && outside === 0, `tour=${tourVisible} fora=${outside}`);
  await page.getByLabel('Fechar tutorial').click(); await sleep(600);
  t('✕ fecha o tutorial com 1 clique (e o assistente some junto)', !(await tourOn(page)) && !(await assistantOn(page)));
  st = await storage(page);
  t('fechar grava o visto com HASH do e-mail na chave (tg_onboarding_done_h_<hash>), sem a chave com o e-mail',
    Object.entries(st.local).some(([k, v]) => /^tg_onboarding_done_h_[0-9a-f]{32}$/.test(k) && v === '1') && !(`tg_onboarding_done_${EMAIL}` in st.local), JSON.stringify(Object.keys(st.local)));
  await page.reload({ waitUntil: 'load' }); await waitLoginOrApp(page); await sleep(800); await chooseHp(page); await sleep(800);
  t('recarregar não reabre o tutorial nem mostra o assistente', !(await isLoginScreen(page)) && !(await tourOn(page)) && !(await assistantOn(page)));
  // Com 1 modelo HP lembrado, o app já abre o E52645; senão, escolhe na lista.
  if (!(await page.getByPlaceholder('Pesquise no manual...').count())) { await page.getByText('E52645', { exact: false }).first().click({ timeout: 8000 }); await sleep(1200); }
  await shot(page, '1b_e52645');
  const input = page.getByPlaceholder('Pesquise no manual...');
  const send = async q => { await input.fill(q); await input.press('Enter'); await sleep(200); if (await input.inputValue()) await page.getByText('▶').last().click(); };
  await send('66.80.03');
  let body = '';
  for (let i = 0; i < 100; i++) { body = await page.innerText('body'); if (body.includes('Passo 1 do GEMINI') && body.includes('● Manual')) break; await sleep(100); }
  await shot(page, '2_chat');
  t('66.80.03 (E52645): resposta do backend real chegou ao site (CORS ok) com selo "● Manual"', body.includes('Passo 1 do GEMINI') && body.includes('● Manual'), body.slice(-300));
  const before = await page.evaluate(() => { window.__maxPerTask = 0; return window.__commits; });
  const t0 = Date.now();
  await send('66.80.03 [e2e:g_big]');
  for (let i = 0; i < 600; i++) { body = await page.innerText('body'); if (/pedaço 1999 x+ fim/.test(body.replace(/\s+/g, ' '))) break; await sleep(100); }
  const commits = await page.evaluate(() => window.__commits) - before;
  const maxPerTask = await page.evaluate(() => window.__maxPerTask);
  const rootTag = await page.evaluate(() => window.__rootTag);
  const ms = Date.now() - t0;
  t(`resposta longa (2001 pedaços, ~1 MB) termina no site (${ms} ms)`, /pedaço 1999 x+ fim/.test(body.replace(/\s+/g, ' ')));
  t(`renderizações agrupadas: ${commits} commits do React para 2001 pedaços (< 300)`, commits > 0 && commits < 300, `commits=${commits}`);
  // O react-native-web 0.19 monta a raiz concorrente (AppRegistry: mode 'concurrent'): o React 18 já agrupa
  // XHR e timers. O batch.web.js (unstable_batchedUpdates do react-dom) garante o mesmo se a raiz mudar.
  t(`raiz do React concorrente (createRoot; tag ${rootTag})`, rootTag === 1, `tag=${rootTag}`);
  t(`no máximo 1 commit por lote de rede/timer (maior lote: ${maxPerTask})`, maxPerTask === 1, `maxPerTask=${maxPerTask}`);
  const corsOk = await page.evaluate(async back => { try { const r = await fetch(back + '/providers'); return r.status; } catch (e) { return 'erro: ' + e.message; } }, `http://127.0.0.1:${BACK}`);
  const corsBlocked = await page.evaluate(async back => {
    try { await fetch(back + '/chat', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok-smoke' }, body: '{}' }); return 'leu'; }
    catch (e) { return 'bloqueado'; }
  }, `http://127.0.0.1:${BACK_OTHER}`);
  t('CORS: backend com a origem do site → o navegador lê (200)', corsOk === 200, String(corsOk));
  t('CORS: backend com OUTRA origem → o navegador bloqueia', corsBlocked === 'bloqueado', corsBlocked);

  // ── Manuais: abrir no Drive ──
  console.log('\n[manuais] PDF abre no Google Drive (sem download na web)');
  await page.getByText('Manuais', { exact: true }).last().click(); await sleep(800);
  const driveBtn = page.getByText('↗ Abrir no Drive', { exact: true });
  t('botão "↗ Abrir no Drive" no lugar de "Baixar e Abrir"', (await driveBtn.count()) > 0 && (await page.getByText('⬇ Baixar e Abrir').count()) === 0);
  const popup = ctx.waitForEvent('page', { timeout: 10000 }).catch(() => null);
  await driveBtn.first().click();
  const pop = await popup; if (pop) { await pop.waitForLoadState().catch(() => {}); await pop.close(); }
  t('abre a página do arquivo no Drive (drive.google.com/file/d/<id>/view) numa aba nova', driveOpened.length > 0 && /^https:\/\/drive\.google\.com\/file\/d\/[A-Za-z0-9_-]+\/view$/.test(driveOpened[0]), driveOpened.join(' '));
  await shot(page, '3_manuais');

  // ── Largura máxima ──
  console.log('\n[layout] largura máxima ~820 px centralizada');
  const box = await page.getByPlaceholder('Pesquise no manual...').evaluate(el => {
    // sobe até o bloco de conteúdo com a moldura (o maior ancestral com largura < janela)
    let n = el, best = null;
    while (n && n !== document.body) { const r = n.getBoundingClientRect(); if (r.width < window.innerWidth - 1) best = { x: r.x, width: r.width }; n = n.parentElement; }
    return best;
  });
  t(`conteúdo com ${Math.round(box?.width)} px, centralizado (janela de 1400 px)`, !!box && box.width <= 820 && box.width >= 700 && Math.abs(box.x - (1400 - box.width) / 2) <= 1, JSON.stringify(box));

  // ── Sair + "Manter conectado" marcado ──
  console.log('\n[login web] Sair; "Manter conectado" marcado');
  await page.getByText('Consulta', { exact: true }).last().click().catch(() => {}); await sleep(500);
  await page.getByText('☰').first().click(); await sleep(600);
  t('menu lateral sem "Desbloqueio por biometria" (biometria indisponível na web)', (await page.getByText('Desbloqueio por biometria').count()) === 0);
  const menuText = await page.innerText('body');
  t('menu: botão "Ver tutorial" no lugar do antigo "Assistente · arraste para fechar"', menuText.includes('Ver tutorial') && !/arraste para fechar|Toque para reabrir/.test(menuText));
  const ver = await page.getByText(/^Versão \d+\.\d+\.\d+ · /).first().innerText().catch(() => '');
  t(`menu mostra a versão ("${ver}")`, new RegExp(`^Versão ${process.env.SMOKE_EXPECT_VERSION || '\\d+\\.\\d+\\.\\d+ · (local|[0-9a-f]{7})'}$`).test(ver), ver);
  await shot(page, '3b_menu');
  t('nenhuma dica na tela (nem "Dica N de M", nem "ver dicas")', !/Dica \d+ de \d+|ver dicas|💡/.test(await page.innerText('body')) && !(await assistantOn(page)));
  await page.getByText('Ver tutorial', { exact: true }).click(); await sleep(1200);
  t('"Ver tutorial" fecha o menu e reabre o tutorial (boas-vindas)', await tourOn(page) && (await page.innerText('body')).includes('Boas-vindas') && (await page.getByText('Sair', { exact: true }).count()) === 0);
  const steps = [];
  for (let i = 0; i < 8 && await tourOn(page); i++) {
    steps.push((await page.innerText('body')).match(/Boas-vindas|Passo \d de \d/)?.[0]);
    const nx = page.getByText(/^(Próximo|Concluir)$/);
    if (!(await nx.count())) break;
    await nx.first().click(); await sleep(700);
  }
  t(`tutorial completo: ${steps.join(' → ')}; "Concluir" fecha`, steps.length === 6 && steps[5] === 'Passo 5 de 5' && !(await tourOn(page)) && !(await assistantOn(page)), steps.join(','));
  await page.getByText('☰').first().click(); await sleep(600);
  await page.getByText('Ver tutorial', { exact: true }).click(); await sleep(1000);
  await page.getByText('Pular', { exact: true }).click(); await sleep(600);
  t('"Pular" também fecha com 1 clique', !(await tourOn(page)) && !(await assistantOn(page)));
  await page.getByText('☰').first().click(); await sleep(600);
  await page.getByText('Sair', { exact: true }).first().click(); await sleep(1000);
  st = await storage(page);
  t('Sair volta ao login e apaga a sessão dos dois armazenamentos', await isLoginScreen(page) && authKeys(st.local).length === 0 && authKeys(st.session).length === 0);
  const leaks = [...Object.entries(st.local), ...Object.entries(st.session)].filter(([k, v]) => `${k} ${v}`.toLowerCase().includes(EMAIL.toLowerCase()));
  t('depois de sair (sem "Manter conectado"): nenhum e-mail em nenhuma chave ou valor do armazenamento', leaks.length === 0, leaks.map(([k]) => k).join(', '));
  await doLogin(page, true);
  st = await storage(page);
  t('marcado: tokens no localStorage (nada de auth no sessionStorage)', authKeys(st.local).includes('tg_secure:auth_idToken') && authKeys(st.session).length === 0);
  t('marcado: e-mail recente guardado; senha em nenhum armazenamento', String(st.local.recent_emails || '').includes(EMAIL) && !hasPassword(st));
  await chooseHp(page); await sleep(600);
  t('novo login do mesmo usuário não reabre o tutorial', !(await isLoginScreen(page)) && !(await tourOn(page)) && !(await assistantOn(page)));
  const tab3 = await ctx.newPage(); await tab3.goto(URL_SITE, { waitUntil: 'load' }); await waitLoginOrApp(tab3); await sleep(500);
  t('marcado: aba nova continua conectada', !(await isLoginScreen(tab3)));
  await tab3.close();

  // ── Privacidade: favorito + pergunta; fechar a aba SEM "Sair" ──
  console.log('\n[privacidade] sem "Manter conectado", nada pessoal sobrevive ao fechar a aba; com, volta sem e-mail nas chaves');
  const openLogged = async keep => {
    const c = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await c.route('**/*', smokeRoute);
    const p1 = await c.newPage(); watch(p1);
    await p1.goto(URL_SITE, { waitUntil: 'load' }); await waitLoginOrApp(p1);
    await doLogin(p1, keep); await chooseHp(p1);
    for (let i = 0; i < 30 && !(await tourOn(p1)); i++) await sleep(100); // 1ª vez deste navegador: o tutorial abre
    if (await tourOn(p1)) { await p1.getByLabel('Fechar tutorial').click(); await sleep(500); }
    if (!(await p1.getByPlaceholder('Pesquise no manual...').count())) { await p1.getByText('E52645', { exact: false }).first().click(); await sleep(1000); }
    // favorito + pergunta
    await p1.getByText('Trocar ▾').click(); await sleep(600);
    await p1.getByText('☆').locator('visible=true').first().click(); await sleep(500);
    const starred = await p1.getByText('★').locator('visible=true').count();
    await p1.getByText('✕', { exact: true }).locator('visible=true').first().click(); await sleep(400); // fecha a lista
    const inp = p1.getByPlaceholder('Pesquise no manual...'); await inp.fill('66.80.03'); await inp.press('Enter');
    for (let i = 0; i < 100 && !(await p1.innerText('body')).includes('Passo 1 do GEMINI'); i++) await sleep(100);
    await sleep(1500); // gravação da conversa (debounce de 800 ms)
    return { c, p1, starred };
  };
  const reopen = async (c, p1) => { await p1.close(); const p2 = await c.newPage(); watch(p2); await p2.goto(URL_SITE, { waitUntil: 'load' }); await waitLoginOrApp(p2); await sleep(800); return p2; };
  const signOut = async p => { await p.getByText('☰').first().click(); await sleep(600); await p.getByText('Sair', { exact: true }).first().click(); await sleep(1200); };
  const personalKeys = st => Object.keys(st.local).concat(Object.keys(st.session)).filter(k => /^tg_(favorites|messages)_/.test(k));
  const kinds = (sc, names) => sc.found.filter(f => f.h.some(h => names.includes(h)));
  const TOKENS = ['idToken', 'refreshToken', 'jwt-com-email'], CONVERSA = ['conversa', 'pergunta'];
  {
    const { c, p1, starred } = await openLogged(false);
    const before = await deepScan(p1); showScan('sem "Manter conectado", aba aberta', before);
    const bk = personalKeys({ local: before.raw.local, session: before.raw.session });
    t(`sem "Manter conectado": favorito marcado (${starred}) e conversa gravados só na aba, com hash na chave`,
      starred > 0 && bk.length === 2 && bk.every(k => k in before.raw.session && /_h_[0-9a-f]{32}$/.test(k)), JSON.stringify(bk));
    t('a varredura enxerga o token: com a aba aberta, o ID token (JWT com o e-mail) e o refresh estão no sessionStorage',
      kinds(before, ['jwt-com-email']).some(f => f.onde === 'sessionStorage') && kinds(before, ['refreshToken']).some(f => f.onde === 'sessionStorage'), JSON.stringify(before.found));
    const p2 = await reopen(c, p1);
    const after = await deepScan(p2); showScan('sem "Manter conectado", aba fechada SEM "Sair" e site aberto de novo', after);
    t('sem "Manter conectado", fechar a aba SEM "Sair": pede login; nada pessoal (e-mail, token, conversa, favorito) em localStorage, sessionStorage, IndexedDB, cookies e Cache',
      await isLoginScreen(p2) && after.found.length === 0, JSON.stringify(after.found));
    await c.close();
  }
  {
    const { c, p1 } = await openLogged(false);
    await signOut(p1);
    const sc = await deepScan(p1); showScan('sem "Manter conectado", "Sair" com a aba aberta', sc);
    t('sem "Manter conectado", "Sair" com a aba aberta: nenhum token, conversa nem e-mail em nenhum lugar (só o favorito, com hash)',
      await isLoginScreen(p1) && kinds(sc, [...TOKENS, ...CONVERSA, 'email']).length === 0 && kinds(sc, ['favorito']).every(f => /^tg_favorites_h_[0-9a-f]{32}$/.test(f.chave)), JSON.stringify(sc.found));
    await c.close();
  }
  {
    const { c, p1 } = await openLogged(true);
    const p2 = await reopen(c, p1);
    await chooseHp(p2); await sleep(800);
    if (!(await p2.getByPlaceholder('Pesquise no manual...').count())) { await p2.getByText('E52645', { exact: false }).first().click(); await sleep(1000); }
    const body = await p2.innerText('body');
    await p2.getByText('Trocar ▾').click(); await sleep(600);
    const starredAgain = await p2.getByText('★').locator('visible=true').count();
    await p2.getByText('✕', { exact: true }).locator('visible=true').first().click(); await sleep(400);
    t(`com "Manter conectado": ao reabrir continua logado, com a conversa e o favorito (${starredAgain})`,
      !(await isLoginScreen(p2)) && body.includes('66.80.03') && body.includes('Passo 1 do GEMINI') && starredAgain > 0, body.slice(-200));
    const st = await deepScan(p2); showScan('com "Manter conectado", reaberto', st);
    t('com "Manter conectado": favoritos e conversa no localStorage com hash na chave; nenhuma chave com o e-mail',
      personalKeys({ local: st.raw.local, session: {} }).length === 2 && personalKeys(st.raw).every(k => /_h_[0-9a-f]{32}$/.test(k)) && !Object.keys(st.raw.local).some(k => k.toLowerCase().includes(EMAIL.toLowerCase())),
      JSON.stringify(Object.keys(st.raw.local)));
    await signOut(p2);
    const out = await deepScan(p2); showScan('com "Manter conectado", depois de "Sair"', out);
    t('com "Manter conectado", "Sair": nenhum token nem conversa; e-mail só nos e-mails recentes (de propósito); favorito só com hash',
      await isLoginScreen(p2) && kinds(out, [...TOKENS, ...CONVERSA]).length === 0 && kinds(out, ['email']).every(f => f.chave === 'recent_emails' && f.onde === 'localStorage') && kinds(out, ['favorito']).every(f => /^tg_favorites_h_[0-9a-f]{32}$/.test(f.chave)),
      JSON.stringify(out.found));
    await c.close();
  }
  {
    // A própria varredura funciona? Planta e-mail, JWT e refresh em IndexedDB, cookie e Cache (página de teste, contexto descartável).
    const c = await browser.newContext(); await c.route('**/*', smokeRoute);
    const pz = await c.newPage(); await pz.goto(URL_SITE, { waitUntil: 'load' });
    await pz.evaluate(async ([jwt, ref]) => {
      await new Promise(res => { const r = indexedDB.open('plantada', 1); r.onupgradeneeded = () => r.result.createObjectStore('s'); r.onsuccess = () => { const tx = r.result.transaction('s', 'readwrite'); tx.objectStore('s').put({ t: jwt }, 'k1'); tx.oncomplete = () => { r.result.close(); res(); }; }; });
      document.cookie = `plant=${ref}; path=/`;
      const ch = await caches.open('plantado'); await ch.put(location.href + '?x', new Response('{"conversa":"Passo 1 do GEMINI"}'));
    }, [ID_TOKEN, REFRESH_TOKEN]);
    const z = await deepScan(pz);
    const where = new Set(z.found.map(f => f.onde.split(' ')[0]));
    t('a varredura acha o que foi plantado: JWT com e-mail no IndexedDB, refresh no cookie, conversa no Cache',
      where.has('IndexedDB') && where.has('cookie') && where.has('Cache') && z.found.some(f => f.h.includes('jwt-com-email')), JSON.stringify(z.found));
    await c.close();
  }
  {
    // 1ª versão do site: conversa e favoritos com o e-mail na chave, no localStorage
    const c = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await c.route('**/*', smokeRoute);
    await c.addInitScript(e => { if (!sessionStorage.getItem('seeded2')) { localStorage.setItem(`tg_favorites_${e}`, JSON.stringify([{ type: 'model', id: 'model:mfpe52645', label: 'MFP E52645', modelId: 'mfpe52645' }])); localStorage.setItem(`tg_messages_${e}`, JSON.stringify({ mfpe52645: [{ id: 'u1', role: 'user', text: 'pergunta antiga 13.B9.A1' }] })); sessionStorage.setItem('seeded2', '1'); } }, EMAIL);
    const p3 = await c.newPage(); watch(p3);
    await p3.goto(URL_SITE, { waitUntil: 'load' }); await waitLoginOrApp(p3);
    await doLogin(p3, false); await chooseHp(p3); await sleep(600);
    for (let i = 0; i < 30 && !(await tourOn(p3)); i++) await sleep(100);
    if (await tourOn(p3)) { await p3.getByLabel('Fechar tutorial').click(); await sleep(400); }
    if (!(await p3.getByPlaceholder('Pesquise no manual...').count())) { await p3.getByText('E52645', { exact: false }).first().click(); await sleep(1000); }
    const st3 = await storage(p3);
    t('migração: conversa e favoritos da 1ª versão aparecem, vão para a aba e as chaves com o e-mail são apagadas',
      (await p3.innerText('body')).includes('pergunta antiga 13.B9.A1') && personalKeys({ local: st3.local, session: {} }).length === 0 && !Object.entries(st3.local).some(([k, v]) => `${k} ${v}`.toLowerCase().includes(EMAIL.toLowerCase()) && k !== 'recent_emails'),
      JSON.stringify(Object.keys(st3.local)));
    await c.close();
  }

  // ── Migração: a 1ª versão do site gravou tg_onboarding_done_<email> ──
  console.log('\n[tutorial] chave antiga com o e-mail: vira hash, sem mostrar o tutorial de novo');
  const mig = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await mig.route('**/*', smokeRoute);
  await mig.addInitScript(e => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(`tg_onboarding_done_${e}`, '1'); sessionStorage.setItem('seeded', '1'); } }, EMAIL);
  const mp = await mig.newPage(); watch(mp);
  await mp.goto(URL_SITE, { waitUntil: 'load' }); await waitLoginOrApp(mp);
  await doLogin(mp, false); await chooseHp(mp); await sleep(600);
  const migSt = await storage(mp);
  t('quem já viu na 1ª versão do site não vê de novo; a chave com o e-mail é apagada e vira hash',
    !(await tourOn(mp)) && !(`tg_onboarding_done_${EMAIL}` in migSt.local) && Object.keys(migSt.local).some(k => /^tg_onboarding_done_h_[0-9a-f]{32}$/.test(k)), JSON.stringify(Object.keys(migSt.local)));
  await mig.close();

  // ── Celular (390×844): sem moldura, sem rolagem lateral ──
  console.log('\n[celular] 390×844: tela de login inteira, sem rolagem lateral');
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phone.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.hostname === '127.0.0.1') return route.continue();
    const json = obj => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(obj) });
    if (u.host === 'identitytoolkit.googleapis.com') return json({ idToken: ID_TOKEN, refreshToken: REFRESH_TOKEN, email: EMAIL, expiresIn: '3600' });
    if (u.host === 'securetoken.googleapis.com') return json({ id_token: ID_TOKEN, refresh_token: REFRESH_TOKEN, expires_in: '3600' });
    external.push(`celular ${u.host}${u.pathname}`); return route.abort();
  });
  const pp = await phone.newPage(); watch(pp);
  await pp.goto(URL_SITE, { waitUntil: 'load' }); await waitLoginOrApp(pp);
  const dims = await pp.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  t(`celular: login aparece e não há rolagem lateral (${dims.sw}px ≤ ${dims.iw}px)`, await isLoginScreen(pp) && dims.sw <= dims.iw, JSON.stringify(dims));
  await shot(pp, '4_celular_login');
  await doLogin(pp, false); await chooseHp(pp);
  const phoneOut = await outsideWindow(pp);
  t(`celular: tutorial aparece na 1ª vez, dentro da janela (${phoneOut} fora)`, await tourOn(pp) && phoneOut === 0);
  await shot(pp, '4a_celular_tutorial');
  // A janela muda de tamanho depois de carregar (barra do navegador / teclado): a causa do "não fecha" antigo.
  await pp.setViewportSize({ width: 390, height: 600 }); await sleep(800);
  const phoneOut2 = await outsideWindow(pp);
  t(`celular: janela encolheu para 390×600 → tutorial continua dentro da janela (${phoneOut2} fora)`, await tourOn(pp) && phoneOut2 === 0);
  await pp.getByLabel('Fechar tutorial').tap(); await sleep(600);
  t('celular: ✕ fecha o tutorial com 1 toque, depois de a janela mudar', !(await tourOn(pp)) && !(await assistantOn(pp)));
  // PR de ajustes, item 1: link longo e linha sem espaço (na pergunta e na resposta) não esticam o balão além da tela
  if (!(await pp.getByPlaceholder('Pesquise no manual...').count())) { await pp.getByText('E52645', { exact: false }).first().tap({ timeout: 8000 }); await sleep(1200); }
  const pin = pp.getByPlaceholder('Pesquise no manual...');
  await pin.fill('66.80.03 [e2e:g_longlink] https://example.invalid/' + 'q'.repeat(200) + ' ' + 'Z'.repeat(200)); await pin.press('Enter'); await sleep(200);
  if (await pin.inputValue()) await pp.getByText('▶').last().tap();
  let wb = '';
  for (let i = 0; i < 100; i++) { wb = await pp.innerText('body'); if (wb.includes('BBBBBBBBBB') && wb.includes('● Manual')) break; await sleep(100); }
  const wide = await pp.evaluate(() => {
    const W = window.innerWidth, out = [];
    for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (r.width && r.right > W + 1) out.push(`${el.tagName}:${Math.round(r.right)}`); }
    const bubbles = [...document.querySelectorAll('div')].filter(d => /aaaaaaaaaa|qqqqqqqqqq/.test(d.textContent) && d.children.length === 1 && getComputedStyle(d).borderTopWidth !== '0px');
    const lists = [...document.querySelectorAll('div')].filter(d => ['auto', 'scroll'].includes(getComputedStyle(d).overflowY) && /BBBBBBBBBB/.test(d.textContent));
    return { W, sw: document.documentElement.scrollWidth, outside: out.length, sample: out.slice(0, 3),
      bubbles: bubbles.map(b => [b.scrollWidth, b.clientWidth]), lists: lists.map(l => [l.scrollWidth, l.clientWidth]) };
  });
  await shot(pp, '4b_celular_link_longo');
  t(`celular: link longo e linha sem espaço não passam da tela (página ${wide.sw}px ≤ ${wide.W}px; ${wide.outside} elementos fora)`,
    wb.includes('BBBBBBBBBB') && wide.sw <= wide.W && wide.outside === 0, JSON.stringify(wide));
  t(`celular: balões (${wide.bubbles.length}) e lista de mensagens (${wide.lists.length}) sem rolagem lateral (scrollWidth ≤ clientWidth)`,
    wide.bubbles.length >= 2 && wide.lists.length >= 1 && [...wide.bubbles, ...wide.lists].every(([s, c]) => s <= c), JSON.stringify(wide));
  await phone.close();
} catch (e) {
  t('fluxo do smoke sem exceção', false, String(e.stack || e.message).slice(0, 500));
}

await browser.close();
cleanup();
const escapes = [LOG, LOG_OTHER].flatMap(f => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(l => l.includes('ESCAPE')) : []));
t('nenhum erro de página (pageerror)', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
t('nenhuma requisição externa inesperada do site', external.length === 0, external.slice(0, 5).join(', '));
t('bloqueio de rede do backend: ESCAPE = 0', escapes.length === 0, escapes.slice(0, 3).join(' '));

console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
process.exit(fail ? 1 : 0);
