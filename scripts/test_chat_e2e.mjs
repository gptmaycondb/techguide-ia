#!/usr/bin/env node
/**
 * TechGuide IA — teste ponta a ponta do /chat com o backend REAL (backend/server.js).
 *
 * Regra do projeto: todo teste que roda o backend real instala, ANTES de carregar o
 * server.js, um bloqueio de rede que só permite localhost (na porta do próprio teste) e
 * FALHA se algo tentar sair (fetch, node-fetch, http/https, ESM e CJS).
 *   - scripts/e2e/netblock.cjs  → bloqueio (node -r, primeiro de tudo)
 *   - scripts/e2e/doubles.cjs   → dublês de firebase-admin, fetch e node-fetch CJS
 *   - scripts/e2e/register.mjs  → hook ESM que troca `import 'node-fetch'` pelo dublê
 * Nenhuma chave real: o servidor recebe uma chave falsa e nada chega à internet.
 *
 * Parte 0: autoteste do bloqueio (cada via de saída é recusada e registrada).
 * Parte 1: aviso de resposta cortada (Claude max_tokens, Gemini MAX_TOKENS, Gemini vazio),
 *          maxOutputTokens do Gemini, JSON não-stream, log com provider/model (inclusive erro),
 *          e a bolha final do app (createChatRequest real) com a nota.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import net from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const E2E = join(ROOT, 'scripts', 'e2e');
const BACKEND = join(ROOT, 'backend');
const TMP = mkdtempSync(join(tmpdir(), 'tg-e2e-'));

let pass = 0, fail = 0;
const t = (label, ok, extra = '') => { console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}${!ok && extra ? ` — ${extra}` : ''}`); if (ok) pass++; else fail++; };
const readLog = file => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

// Ambiente do filho: sem variáveis de proxy (o bloqueio já recusa, isto é defesa extra) e sem chaves reais.
function childEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/proxy/i.test(k) || /API_KEY|TOKEN|SECRET|SERVICE_ACCOUNT/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}
const run = (args, env, cwd = ROOT) => new Promise(res => {
  const p = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('close', code => res({ code, out }));
});

// ── Parte 0: autoteste do bloqueio ──────────────────────────────────────────
console.log('\n[netblock] autoteste: toda via de saída é recusada e registrada; só a porta do teste passa');
{
  const log = join(TMP, 'selftest.log');
  const allow = await freePort();
  const other = await freePort();
  const probe = join(TMP, 'probe.mjs');
  writeFileSync(probe, `
import http from 'node:http'; import https from 'node:https'; import net from 'node:net'; import dns from 'node:dns';
import { createRequire } from 'node:module';
const require = createRequire(${JSON.stringify(join(BACKEND, 'server.js'))});
const R = {};
const tryIt = async (name, fn) => { try { await fn(); R[name] = 'SAIU'; } catch (e) { R[name] = String(e.message).includes('BLOQUEADO') ? 'bloqueado' : 'erro:' + e.message; } };
const req = (mod, url) => new Promise((ok, ko) => { const r = mod.get(url, s => { s.resume(); ok(); }); r.on('error', ko); });
await tryIt('fetch', () => fetch('https://example.com/').then(r => r.text()).catch(e => { throw e.cause || e; }));
await tryIt('http', () => req(http, 'http://example.com/'));
await tryIt('https', () => req(https, 'https://example.com/'));
await tryIt('net', () => new Promise((ok, ko) => { const s = net.connect(443, 'example.com', ok); s.on('error', ko); }));
await tryIt('node-fetch CJS', () => require('node-fetch')('https://example.com/'));
await tryIt('node-fetch ESM', async () => (await import(${JSON.stringify(new URL('file://' + join(BACKEND, 'node_modules', 'node-fetch', 'lib', 'index.mjs')).href)})).default('https://example.com/'));
await tryIt('localhost outra porta', () => req(http, 'http://127.0.0.1:${other}/'));
await tryIt('dns', () => dns.promises.lookup('example.com'));
const srv = http.createServer((q, s) => s.end('ok')).listen(${allow}, '127.0.0.1');
await new Promise(r => srv.on('listening', r));
await tryIt('porta do teste', () => req(http, 'http://127.0.0.1:${allow}/'));
srv.close();
console.log(JSON.stringify(R));
`);
  const { out } = await run(['-r', join(E2E, 'netblock.cjs'), probe], childEnv({ E2E_LOG: log, E2E_ALLOW_PORT: String(allow) }));
  const line = out.split('\n').find(l => l.startsWith('{'));
  const R = line ? JSON.parse(line) : {};
  const blocked = ['fetch', 'http', 'https', 'net', 'node-fetch CJS', 'node-fetch ESM', 'localhost outra porta', 'dns'];
  for (const name of blocked) t(`${name} → bloqueado`, R[name] === 'bloqueado', R[name] || out.slice(0, 300));
  t('porta do próprio teste (127.0.0.1) → liberada', R['porta do teste'] === 'SAIU', R['porta do teste']);
  const esc = readLog(log).filter(e => e.ESCAPE);
  t(`cada tentativa ficou registrada como ESCAPE (${esc.length} ≥ ${blocked.length})`, esc.length >= blocked.length && esc.some(e => e.ESCAPE.startsWith('dns:')) && esc.some(e => e.ESCAPE === `127.0.0.1:${other}`));
}

// ── Parte 1: servidor real ──────────────────────────────────────────────────
console.log('\n[/chat real] resposta cortada, limite do Gemini, log com provider/model');
const PORT = await freePort();
const LOG = join(TMP, 'upstream.log');
const server = spawn(process.execPath, ['-r', join(E2E, 'netblock.cjs'), '-r', join(E2E, 'doubles.cjs'), '--import', new URL('file://' + join(E2E, 'register.mjs')).href, 'server.js'], {
  cwd: BACKEND, stdio: ['ignore', 'pipe', 'pipe'],
  env: childEnv({
    PORT: String(PORT), E2E_LOG: LOG, E2E_ALLOW_PORT: String(PORT),
    ANTHROPIC_API_KEY: 'fake-key-for-local-validation', GEMINI_API_KEY: 'fake-key-for-local-validation',
    MASTER_EMAIL: 'mestre@example.test', FIREBASE_SERVICE_ACCOUNT: '{}', SEMANTIC_SEARCH: '0', DAILY_LIMIT: '100',
  }),
});
let serverOut = '';
server.stdout.on('data', d => { serverOut += d; }); server.stderr.on('data', d => { serverOut += d; });
const stopServer = () => { try { server.kill('SIGKILL'); } catch {} };
process.on('exit', stopServer);

try {
  for (let i = 0; i < 200 && !serverOut.includes(`Server listening on port ${PORT}`); i++) await new Promise(r => setTimeout(r, 50));
  t('servidor real subiu com o bloqueio e os dublês', serverOut.includes(`Server listening on port ${PORT}`), serverOut.slice(-500));

  // Cliente do app: createChatRequest real + XHR sobre http do Node.
  const R = await import(new URL('file://' + join(ROOT, 'src', 'chatRequest.js')).href);
  const S = await import(new URL('file://' + join(ROOT, 'src', 'sseStream.js')).href);
  class NodeXhr {
    constructor() { this.responseText = ''; this.status = 0; this.headers = {}; }
    open(m, u) { this.m = m; this.u = new URL(u); }
    setRequestHeader(k, v) { this.headers[k] = v; }
    abort() { this.req?.destroy(); }
    send(body) {
      this.req = http.request({ host: '127.0.0.1', port: PORT, path: this.u.pathname, method: this.m, headers: this.headers }, res => {
        res.setEncoding('utf8');
        res.on('data', d => { this.responseText += d; this.onprogress && this.onprogress(); });
        res.on('end', () => { this.status = res.statusCode; this.onload && this.onload(); });
      });
      this.req.on('error', () => this.onerror && this.onerror());
      this.req.end(body);
    }
  }
  let rid = 0;
  const ask = (provider, q) => new Promise(done => {
    let msg = { id: 1, role: 'ai', text: '', streaming: true };
    const requestId = 'e2e_request_' + String(++rid).padStart(8, '0');
    const payload = JSON.stringify({ requestId, system: 'PROMPT', messages: [{ role: 'user', content: q }], max_tokens: 4096, provider });
    R.createChatRequest({ url: `http://127.0.0.1:${PORT}/chat`, payload, authToken: 'tok', requestId,
      texts: { auth: 'AUTH', daily: 'DAILY', provider: 'PROV' }, friendlyError: e => 'ERR:' + e.message,
      grounding: { source: 'Manual: X', fromManual: true },
      commit: patch => { msg = patch(msg); }, showDraft: () => {}, onSettled: () => done(msg),
      env: { createXhr: () => new NodeXhr(), setTimeout, clearTimeout, now: Date.now, appState: { addEventListener: () => ({ remove() {} }) }, batchedUpdates: fn => fn() } }).start();
  });
  const raw = (provider, q, stream, token = 'tok') => new Promise((ok, ko) => {
    const requestId = 'e2e_request_' + String(++rid).padStart(8, '0');
    const body = JSON.stringify({ requestId, system: 'PROMPT', messages: [{ role: 'user', content: q }], max_tokens: 4096, provider });
    const r = http.request({ host: '127.0.0.1', port: PORT, path: '/chat', method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(stream ? { accept: 'text/event-stream' } : {}) } }, res => {
      let txt = ''; res.setEncoding('utf8'); res.on('data', d => { txt += d; }); res.on('end', () => ok({ status: res.statusCode, txt }));
    });
    r.on('error', ko); r.end(body);
  });
  const doneOf = txt => S.parseSseText(txt).find(e => e.type === 'done');
  const NOTE = S.TRUNCATED_NOTE;

  // SSE cru: o evento done leva truncated só quando a IA parou pelo limite.
  const cn = await raw('claude', 'q [e2e:normal]', true);
  const cm = await raw('claude', 'q [e2e:claude_max]', true);
  const gm = await raw('gemini', 'q [e2e:gemini_max]', true);
  const ge = await raw('gemini', 'q [e2e:gemini_empty_max]', true);
  const gs = await raw('gemini', 'q [e2e:normal]', true);
  t('Claude end_turn → done sem truncated', doneOf(cn.txt) && !('truncated' in doneOf(cn.txt)), cn.txt.slice(-200));
  t('Claude stop_reason max_tokens → done {truncated:true}', doneOf(cm.txt)?.truncated === true, cm.txt.slice(-200));
  t('Gemini finishReason MAX_TOKENS → done {truncated:true}', doneOf(gm.txt)?.truncated === true, gm.txt.slice(-200));
  const errOf = txt => S.parseSseText(txt).find(e => e.type === 'error');
  t('Gemini vazio + MAX_TOKENS → sem delta e sem done; evento error "A IA não gerou resposta — tente de novo."',
    !doneOf(ge.txt) && !S.parseSseText(ge.txt).some(e => e.type === 'delta') &&
    errOf(ge.txt)?.error === 'empty_response' && errOf(ge.txt)?.message === 'A IA não gerou resposta — tente de novo.', ge.txt.slice(-200));
  t('Gemini STOP → done sem truncated', doneOf(gs.txt) && !('truncated' in doneOf(gs.txt)), gs.txt.slice(-200));

  // JSON (sem Accept SSE): mesmo campo.
  const jm = await raw('claude', 'q [e2e:claude_max]', false);
  const jn = await raw('claude', 'q [e2e:normal]', false);
  const jmb = JSON.parse(jm.txt), jnb = JSON.parse(jn.txt);
  t('JSON não-stream: max_tokens → truncated:true; normal → sem o campo',
    jmb.truncated === true && jmb.content?.[0]?.text === 'Passo 1 do CLAUDE' && !('truncated' in jnb), jm.txt.slice(0, 200));

  // Corpo enviado ao Gemini: limite = max_tokens do app (4096) + folga padrão (8192); thinking intocado.
  const geminiCalls = readLog(LOG).filter(e => e.target === 'gemini');
  const cfgs = geminiCalls.map(e => JSON.parse(e.body).generationConfig || {});
  t(`Gemini: generationConfig.maxOutputTokens = 4096 + 8192 em todas as ${cfgs.length} chamadas`,
    cfgs.length >= 3 && cfgs.every(c => c.maxOutputTokens === 12288), JSON.stringify(cfgs[0]));
  t('Gemini: sem thinkingConfig no corpo (modelo decide o raciocínio)', cfgs.every(c => !('thinkingConfig' in c)));
  const claudeCalls = readLog(LOG).filter(e => e.target === 'anthropic').map(e => JSON.parse(e.body));
  t('Claude: max_tokens do app (4096) inalterado', claudeCalls.length >= 4 && claudeCalls.every(b => b.max_tokens === 4096));

  // App: bolha final com a nota (controlador real, SSE real).
  const an = await ask('claude', 'q [e2e:normal]');
  const ac = await ask('claude', 'q [e2e:claude_max]');
  const ag = await ask('gemini', 'q [e2e:gemini_max]');
  const ae = await ask('gemini', 'q [e2e:gemini_empty_max]');
  t('app: resposta completa → sem nota', an.text === 'Passo 1 do CLAUDE' && an.streaming === false, an.text);
  t('app: Claude cortado → texto + nota no fim, selo mantido', ac.text === `Passo 1 do CLAUDE\n\n${NOTE}` && ac.fromManual === true && !ac.isError, ac.text);
  t('app: Gemini cortado → texto + nota no fim', ag.text === `Passo 1 do GEMINI\n\n${NOTE}` && !ag.isError, ag.text);
  t('app: Gemini sem texto → bolha de erro com a mensagem do servidor (isError, fica fora do histórico), sem a nota',
    ae.text === 'A IA não gerou resposta — tente de novo.' && ae.isError === true && ae.streaming === false, ae.text);

  // Cota (usuário comum, Firestore em memória): só resposta com texto é cobrada.
  const usageOf = txt => S.parseSseText(txt).filter(e => e.type === 'usage').pop();
  const u1 = await raw('claude', 'q [e2e:normal]', true, 'tok-user');
  const u2 = await raw('gemini', 'q [e2e:gemini_empty_max]', true, 'tok-user');
  const u3 = await raw('claude', 'q [e2e:claude_max]', true, 'tok-user');
  const u4 = await raw('gemini', 'q [e2e:gemini_empty_max]', false, 'tok-user');
  const u4b = JSON.parse(u4.txt);
  t('cota: resposta normal → cobrada (used 0 → 1)', usageOf(u1.txt)?.used === 1 && !!doneOf(u1.txt), JSON.stringify(usageOf(u1.txt)));
  t('cota: Gemini vazio → NÃO cobrada (used continua 1) + evento error', usageOf(u2.txt)?.used === 1 && errOf(u2.txt)?.error === 'empty_response', JSON.stringify(usageOf(u2.txt)));
  t('cota: cortada com texto → cobrada (used 2) + done {truncated:true}', usageOf(u3.txt)?.used === 2 && doneOf(u3.txt)?.truncated === true, JSON.stringify(usageOf(u3.txt)));
  t('cota: Gemini vazio sem stream → HTTP 502 {error:"empty_response"}, used continua 2',
    u4.status === 502 && u4b.error === 'empty_response' && u4b.usage?.used === 2, u4.txt.slice(0, 200));

  // Erros: linha de log com provider e model.
  const e1 = await raw('claude', 'q [e2e:claude_500]', true);
  const e2 = await raw('gemini', 'q [e2e:gemini_500]', true);
  await new Promise(r => setTimeout(r, 100));
  t('erro do Claude chega ao app como evento error', S.parseSseText(e1.txt).some(e => e.type === 'error'));
  t('log de erro: "chat error provider=claude model=claude-sonnet-4-6 status=…"', /chat error provider=claude model=claude-sonnet-4-6 status=\d+/.test(serverOut));
  t('log de erro: "chat error provider=gemini model=gemini-2.5-flash status=…"', /chat error provider=gemini model=gemini-2.5-flash status=\d+/.test(serverOut) && S.parseSseText(e2.txt).some(e => e.type === 'error'));

  // Log de sucesso: provider, model, motivo de parada, truncated e thoughts (Gemini).
  const okLines = serverOut.split('\n').filter(l => l.startsWith('{"provider"')).map(l => JSON.parse(l));
  t('log de sucesso: Claude cortado → provider, model, stop=max_tokens, truncated=true',
    okLines.some(l => l.provider === 'claude' && l.model === 'claude-sonnet-4-6' && l.stop === 'max_tokens' && l.truncated === true));
  t('log de erro da resposta vazia: provider=gemini model=gemini-2.5-flash status=502', /chat error provider=gemini model=gemini-2.5-flash status=502 kind=empty retry=0 .*: A IA não gerou resposta/.test(serverOut));
  t('log da resposta vazia: stop=MAX_TOKENS, truncated=true, chars=0, thoughts=12288, empty=true',
    okLines.some(l => l.provider === 'gemini' && l.model === 'gemini-2.5-flash' && l.stop === 'MAX_TOKENS' && l.truncated === true && l.chars === 0 && l.thoughts === 12288 && l.empty === true));
  t('log de sucesso: Gemini STOP → truncated=false, thoughts=321',
    okLines.some(l => l.provider === 'gemini' && l.stop === 'STOP' && l.truncated === false && l.thoughts === 321));
  t('log não contém a chave (nem a falsa)', !serverOut.includes('fake-key-for-local-validation') && !/sk-ant|AIza/.test(serverOut));

  // ── Falhas do provedor: mensagem em português, nova tentativa, texto parcial, cota ─────────
  console.log('\n[falhas da IA] bolha, eventos, log, cota e chamadas ao provedor em cada caso');
  {
    const INTERRUPTED = '⚠ Resposta interrompida — pergunte de novo.';
    let tagN = 0;
    const callsOf = tag => readLog(LOG).filter(e => e.tag === String(tag)).length;
    // Hora de Brasília da próxima meia-noite do Pacífico (cálculo independente do servidor).
    const resetHour = () => {
      const base = Math.ceil(Date.now() / 3600000) * 3600000;
      for (let h = 0; h < 48; h++) {
        const d = new Date(base + h * 3600000);
        const la = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: '2-digit', hourCycle: 'h23' }).format(d);
        if (la === '00') return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(d));
      }
      return null;
    };
    const askU = (provider, q, token) => new Promise(done => {
      let msg = { id: 1, role: 'ai', text: '', streaming: true }; const usages = [];
      const requestId = 'e2e_request_' + String(++rid).padStart(8, '0');
      const payload = JSON.stringify({ requestId, system: 'PROMPT', messages: [{ role: 'user', content: q }], max_tokens: 4096, provider });
      R.createChatRequest({ url: `http://127.0.0.1:${PORT}/chat`, payload, authToken: token, requestId,
        texts: { auth: 'AUTH', daily: 'DAILY', provider: 'PROV' }, friendlyError: e => 'ERR:' + e.message,
        grounding: { source: 'Manual: X', fromManual: true }, onUsage: u => usages.push(u),
        commit: patch => { msg = patch(msg); }, showDraft: () => {}, onSettled: () => done({ msg, usages }),
        env: { createXhr: () => new NodeXhr(), setTimeout, clearTimeout, now: Date.now, appState: { addEventListener: () => ({ remove() {} }) }, batchedUpdates: fn => fn() } }).start();
    });
    const unavailable = n => `O ${n} não conseguiu responder agora — tente de novo.`;
    const interrupted = (n, partial) => ({ code: 'provider_interrupted', msg: `O ${n} interrompeu a resposta — tente de novo.`, bubble: `${partial}\n\n${INTERRUPTED}` });
    const G1 = 'Passo 1 do GEMINI.', C1 = 'Passo 1 do CLAUDE.';
    const hour = resetHour();
    const CASES = [
      // [cenário, provider, esperado, chamadas ao provedor, trecho do log]
      ['g_partial_before', 'gemini', { code: 'provider_unavailable', msg: unavailable('Gemini') }, 2, 'kind=transient retry=1'],
      ['g_reset_before', 'gemini', { code: 'provider_unavailable', msg: unavailable('Gemini') }, 2, 'kind=transient retry=1'],
      ['g_err_raw_split_before', 'gemini', { code: 'provider_unavailable', msg: unavailable('Gemini') }, 2, 'kind=transient retry=1'],
      ['g_503_http', 'gemini', { code: 'provider_unavailable', msg: unavailable('Gemini') }, 2, 'status=503 kind=transient retry=1'],
      ['g_nofinish_empty', 'gemini', { code: 'provider_unavailable', msg: unavailable('Gemini') }, 2, 'stop=null→interrompida'],
      ['g_partial_after', 'gemini', interrupted('Gemini', G1), 1, 'kind=transient retry=0'],
      ['g_reset_after', 'gemini', interrupted('Gemini', G1), 1, 'kind=transient retry=0'],
      ['g_err_raw_after', 'gemini', interrupted('Gemini', G1), 1, 'status=503 kind=transient retry=0'],
      ['g_err_raw_split_after', 'gemini', interrupted('Gemini', G1), 1, 'kind=transient retry=0'],
      ['g_err_event_after', 'gemini', interrupted('Gemini', G1), 1, 'stop=null→interrompida'],
      ['g_nofinish_text', 'gemini', interrupted('Gemini', 'Passo 1 do GEMINI'), 1, 'stop=null→interrompida'],
      ['g_400_http', 'gemini', { code: 'provider_failed', msg: 'Não foi possível obter a resposta do Gemini — tente de novo.' }, 1, 'status=400 kind=other retry=0'],
      ['g_429_day', 'gemini', { code: 'provider_quota_day', msg: `O limite grátis do Gemini acabou por hoje. Volta às ${hour}h (horário de Brasília). Até lá, use o Claude.` }, 1, 'quotaId=GenerateRequestsPerDayPerProjectPerModel-FreeTier'],
      ['g_429_min', 'gemini', { code: 'provider_quota_minute', msg: 'Muitas perguntas seguidas no Gemini. Espere 1 minuto e tente de novo.' }, 1, 'quotaId=GenerateRequestsPerMinutePerProjectPerModel-FreeTier'],
      ['g_429_plain', 'gemini', { code: 'provider_rate_limit', msg: 'Serviço de IA temporariamente indisponível. Tente em instantes.', bubble: 'PROV' }, 1, 'status=429 kind=rate_limit retry=0'],
      ['c_overloaded_before', 'claude', { code: 'provider_unavailable', msg: unavailable('Claude') }, 2, 'kind=transient retry=1'],
      ['c_overloaded_after', 'claude', interrupted('Claude', C1), 1, 'kind=transient retry=0'],
      ['c_reset_after', 'claude', interrupted('Claude', C1), 1, 'kind=transient retry=0'],
      ['c_529_http', 'claude', { code: 'provider_unavailable', msg: unavailable('Claude') }, 3, 'status=529 kind=transient retry=0'],
    ];
    for (const [sc, provider, exp, calls, logPart] of CASES) {
      const tag = ++tagN;
      const mark = serverOut.length;
      const r = await raw(provider, `q [e2e:${sc}] <t:${tag}>`, true, 'tok-user');
      await new Promise(res => setTimeout(res, 50));
      const evs = S.parseSseText(r.txt);
      const usage = evs.filter(e => e.type === 'usage');
      const err = evs.find(e => e.type === 'error');
      const logs = serverOut.slice(mark);
      const errLine = logs.split('\n').find(l => l.startsWith(`chat error provider=${provider} `)) || '';
      const bubble = (await ask(provider, `q [e2e:${sc}] <t:${++tagN}>`)).text;
      const expBubble = exp.bubble || exp.msg;
      const ok = err?.error === exp.code && err?.message === exp.msg && !evs.some(e => e.type === 'done') &&
        usage.length === 2 && usage[0].used === usage[1].used && callsOf(tag) === calls &&
        errLine.includes(logPart) && bubble === expBubble;
      t(`${sc}: ${exp.code} "${expBubble.replace(/\n/g, ' ')}" · cota estornada · ${calls} chamada(s) ao provedor · log "${logPart}"`, ok,
        JSON.stringify({ err, usage, calls: callsOf(tag), errLine: errLine.slice(0, 260), bubble }));
    }
    t('quota_day: a hora calculada é 4h ou 5h (meia-noite do Pacífico em Brasília)', hour === 4 || hour === 5, String(hour));

    // Nenhuma mensagem de erro em inglês ou com JSON chega ao app nesses casos.
    // (conferido acima: o message de cada evento é exatamente o texto em português)

    // D: finishReason num pedaço do meio e o último só com usageMetadata → resposta normal, cobrada.
    {
      const tag = ++tagN; const mark = serverOut.length;
      const r = await raw('gemini', `q [e2e:g_finish_then_usage] <t:${tag}>`, true, 'tok-user');
      const evs = S.parseSseText(r.txt); const usage = evs.filter(e => e.type === 'usage');
      t('g_finish_then_usage: finishReason em algum pedaço (não no último) → done, cobrada 1×, sem nova tentativa',
        !!evs.find(e => e.type === 'done') && usage[1].used === usage[0].used + 1 && callsOf(tag) === 1 && !serverOut.slice(mark).includes('chat_retry'),
        r.txt.slice(-300));
    }

    // B: sucesso na 2ª tentativa — cobrada UMA vez, ": retry" no stream, contador do app certo, retry=1 no log.
    for (const sc of ['g_fail_once', 'g_nofinish_once']) {
      const tag = ++tagN; const mark = serverOut.length;
      const r = await raw('gemini', `q [e2e:${sc}] <t:${tag}>`, true, 'tok-user');
      const evs = S.parseSseText(r.txt); const usage = evs.filter(e => e.type === 'usage');
      const okLine = serverOut.slice(mark).split('\n').find(l => l.startsWith('{"provider":"gemini"'));
      const ok = JSON.parse(okLine || '{}');
      t(`${sc}: 2ª tentativa dá certo → ": retry" no stream, done, cobrada 1× (used +1), 2 chamadas, log retry=1 e firstTextMs`,
        r.txt.includes('\n: retry\n\n') && !!evs.find(e => e.type === 'done') && !evs.some(e => e.type === 'error') &&
        usage.length === 2 && usage[1].used === usage[0].used + 1 && callsOf(tag) === 2 &&
        serverOut.slice(mark).includes('"event":"chat_retry"') && ok.retry === 1 && typeof ok.firstTextMs === 'number',
        JSON.stringify({ usage, calls: callsOf(tag), okLine }));
      const tag2 = ++tagN;
      const a = await askU('gemini', `q [e2e:${sc}] <t:${tag2}>`, 'tok-user');
      const last = a.usages[a.usages.length - 1], first = a.usages[0];
      t(`${sc}: app mostra a resposta e o contador "Consultas" sobe 1 (${first?.used} → ${last?.used})`,
        a.msg.text === 'Passo 1 do GEMINI' && !a.msg.isError && last.used === first.used + 1, JSON.stringify(a));
    }

    // Resposta normal: log com firstTextMs e retry=0 (só números, nunca o texto).
    {
      const mark = serverOut.length;
      await raw('gemini', 'q [e2e:normal]', true);
      const okLine = JSON.parse(serverOut.slice(mark).split('\n').find(l => l.startsWith('{"provider"')) || '{}');
      t('resposta normal: log com firstTextMs (número) e retry=0, sem o texto da pergunta/resposta',
        typeof okLine.firstTextMs === 'number' && okLine.retry === 0 && !JSON.stringify(okLine).includes('GEMINI') && !JSON.stringify(okLine).includes('[e2e'));
    }

    // B: app já desconectou → nunca tenta de novo.
    {
      const tag = ++tagN; const mark = serverOut.length;
      await new Promise(done => {
        const body = JSON.stringify({ requestId: 'e2e_request_' + String(++rid).padStart(8, '0'), system: 'P',
          messages: [{ role: 'user', content: `q [e2e:g_slow_fail_before] <t:${tag}>` }], max_tokens: 4096, provider: 'gemini' });
        const r = http.request({ host: '127.0.0.1', port: PORT, path: '/chat', method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer tok-user', accept: 'text/event-stream' } }, res => { res.resume(); });
        r.on('error', () => {}); r.end(body);
        setTimeout(() => { r.destroy(); done(); }, 200);
      });
      await new Promise(res => setTimeout(res, 2000));
      t('app desconectou antes da falha → 1 chamada ao provedor, nenhuma nova tentativa',
        callsOf(tag) === 1 && !serverOut.slice(mark).includes('chat_retry'), serverOut.slice(mark).slice(0, 300));
    }

    // B: app desconecta DURANTE a espera de 1 s antes da nova tentativa → chat_retry no log,
    // nenhuma 2ª chamada, cota estornada.
    {
      const before = S.parseSseText((await raw('gemini', 'q [e2e:normal]', true, 'tok-user')).txt).filter(e => e.type === 'usage');
      const tag = ++tagN; const mark = serverOut.length;
      let sawRetryBeforeDestroy = false;
      await new Promise(done => {
        const body = JSON.stringify({ requestId: 'e2e_request_' + String(++rid).padStart(8, '0'), system: 'P',
          messages: [{ role: 'user', content: `q [e2e:g_partial_before] <t:${tag}>` }], max_tokens: 4096, provider: 'gemini' });
        const r = http.request({ host: '127.0.0.1', port: PORT, path: '/chat', method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer tok-user', accept: 'text/event-stream' } }, res => {
          res.setEncoding('utf8');
          res.on('data', chunk => {
            // ": retry" chegou → o servidor está na espera de 1 s; o app "fecha" agora.
            if (chunk.includes(': retry')) { sawRetryBeforeDestroy = serverOut.slice(mark).includes('"event":"chat_retry"'); r.destroy(); done(); }
          });
        });
        r.on('error', () => {}); r.end(body);
        setTimeout(done, 5000);
      });
      await new Promise(res => setTimeout(res, 2000));
      const logs = serverOut.slice(mark);
      const after = S.parseSseText((await raw('gemini', 'q [e2e:normal]', true, 'tok-user')).txt).filter(e => e.type === 'usage');
      t('app desconectou durante a espera de 1 s → chat_retry no log, nenhuma 2ª chamada, cota estornada',
        sawRetryBeforeDestroy && callsOf(tag) === 1 && logs.includes('"event":"chat_retry"') &&
        after[0].used === before[1].used,
        JSON.stringify({ sawRetryBeforeDestroy, calls: callsOf(tag), before, after, logs: logs.slice(0, 400) }));
    }
  }

  // ── PR1: cauda do stream do Gemini no log do "Incomplete JSON" ──
  console.log('\n[cauda do Gemini] o erro real por trás do "Incomplete JSON" vai para o log');
  {
    const errLineOf = logs => logs.split('\n').find(l => l.startsWith('chat error provider=gemini ')) || '';
    const G503 = '{"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}';
    const PARTIAL = 'data: {"candidates":[{"content":{"parts":[{"text":"Pas';
    {
      const mark = serverOut.length;
      const r = await raw('gemini', 'q [e2e:g_err_raw_split_after]', true, 'tok-user');
      await new Promise(res => setTimeout(res, 50));
      const line = errLineOf(serverOut.slice(mark));
      const rest = (/ rest=(.*?):\s*Incomplete JSON/.exec(line) || [])[1] || '';
      t('erro do Google cortado em 2 pedaços depois de texto → log com restLen e rest={"error":{"code":503,…}} (≤ 300)',
        line.includes(`restLen=${G503.length} startsWithData=não rest=${G503}:`) && rest.length <= 300 &&
        S.parseSseText(r.txt).find(e => e.type === 'error')?.error === 'provider_interrupted', line);
      t('o app continua recebendo só a mensagem em português (sem o JSON do Google)', !r.txt.includes('UNAVAILABLE') && !r.txt.includes('restLen'), r.txt.slice(-300));
    }
    {
      const mark = serverOut.length;
      await raw('gemini', 'q [e2e:g_partial_after]', true, 'tok-user');
      await new Promise(res => setTimeout(res, 50));
      const line = errLineOf(serverOut.slice(mark));
      t('pedaço de resposta cortado → só "restLen=N startsWithData=sim", sem "rest=" e sem o texto',
        line.includes(` restLen=${PARTIAL.length} startsWithData=sim:`) && !line.includes(' rest=') && !line.includes('"text"') && !line.includes('Pas'), line);
    }
    {
      const mark = serverOut.length;
      await raw('gemini', 'q [e2e:g_partial_before]', true, 'tok-user');
      await new Promise(res => setTimeout(res, 1500));
      const logs = serverOut.slice(mark);
      const retry = JSON.parse(logs.split('\n').find(l => l.includes('"event":"chat_retry"')) || '{}');
      t('quebra antes de texto: a linha chat_retry também traz restLen, e o erro final também',
        retry.rest === `restLen=${PARTIAL.length} startsWithData=sim` && errLineOf(logs).includes(`retry=1`) && errLineOf(logs).includes(`restLen=${PARTIAL.length}`), logs.slice(0, 600));
    }
    {
      const mark = serverOut.length;
      const r1 = await raw('gemini', 'q [e2e:normal]', true);
      const r2 = await raw('gemini', 'q [e2e:g_err_raw_after]', true);
      const r3 = await raw('gemini', 'q [e2e:g_reset_after]', true);
      const r4 = await raw('claude', 'q [e2e:normal]', true);
      await new Promise(res => setTimeout(res, 50));
      const logs = serverOut.slice(mark);
      t('sem "Incomplete JSON" (normal, erro JSON inteiro, conexão cortada, Claude) → nenhuma linha com restLen',
        !logs.includes('restLen') && !!doneOf(r1.txt) && !!doneOf(r4.txt) &&
        /status=503 kind=transient retry=0/.test(logs) && /kind=transient retry=0 .*terminated/.test(logs) && !!r2 && !!r3, logs.slice(0, 600));
    }
    {
      const mark = serverOut.length;
      const r = await raw('gemini', 'q [e2e:g_big]', true);
      const evs = S.parseSseText(r.txt);
      const text = evs.filter(e => e.type === 'delta').map(e => e.text).join('');
      const exp = Array.from({ length: 2000 }, (_, i) => `pedaço ${i} ${'x'.repeat(500)} `).join('') + 'fim';
      await new Promise(res => setTimeout(res, 50));
      const okLine = JSON.parse(serverOut.slice(mark).split('\n').find(l => l.startsWith('{"provider":"gemini"')) || '{}');
      t(`resposta grande (${(exp.length / 1e6).toFixed(1)} MB, 2001 pedaços) → texto idêntico, done, sem restLen`,
        text === exp && !!doneOf(r.txt) && okLine.chars === exp.length && !serverOut.slice(mark).includes('restLen'), JSON.stringify(okLine));
    }
    {
      // App desconecta no meio de um stream do Gemini → o servidor termina sem travar, nada pendurado.
      const mark = serverOut.length;
      await new Promise(done => {
        const body = JSON.stringify({ requestId: 'e2e_request_' + String(++rid).padStart(8, '0'), system: 'P',
          messages: [{ role: 'user', content: 'q [e2e:g_slow_partial_after]' }], max_tokens: 4096, provider: 'gemini' });
        const r = http.request({ host: '127.0.0.1', port: PORT, path: '/chat', method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer tok-user', accept: 'text/event-stream' } }, res => {
          res.setEncoding('utf8');
          res.on('data', c => { if (c.includes('"delta"')) { r.destroy(); done(); } });
        });
        r.on('error', () => {}); r.end(body);
        setTimeout(done, 3000);
      });
      await new Promise(res => setTimeout(res, 1500));
      const logs = serverOut.slice(mark);
      const after = await raw('gemini', 'q [e2e:normal]', true);
      t('app desconecta no meio do stream → servidor fecha a requisição (1 linha de erro), sem exceção solta, e segue respondendo',
        (logs.match(/chat error provider=gemini /g) || []).length === 1 && !/Unhandled|uncaught|ERR_INVALID_STATE/i.test(logs) && !!doneOf(after.txt), logs.slice(0, 600));
    }
    t('servidor sem exceção solta em todo o teste', !/UnhandledPromiseRejection|Uncaught|ERR_INVALID_STATE/i.test(serverOut));
  }

  // ── W0: CORS — só o site (padrão https://gptmaycondb.github.io) + o app nativo (sem Origin) ──
  console.log('\n[CORS] servidor real: site lê, outro site não lê, app (novo e antigo, sem Origin) continua igual');
  {
    const SITE = 'https://gptmaycondb.github.io', EVIL = 'https://evil.example';
    const http1 = (method, path, headers, body) => new Promise((ok, ko) => {
      const r = http.request({ host: '127.0.0.1', port: PORT, path, method, headers }, res => {
        let txt = ''; res.setEncoding('utf8'); res.on('data', d => { txt += d; }); res.on('end', () => ok({ status: res.statusCode, h: res.headers, txt }));
      });
      r.on('error', ko); r.end(body);
    });
    const preflight = origin => http1('OPTIONS', '/chat', { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' });
    const chatBody = () => JSON.stringify({ requestId: 'e2e_request_' + String(++rid).padStart(8, '0'), system: 'PROMPT', messages: [{ role: 'user', content: 'q [e2e:normal]' }], max_tokens: 4096, provider: 'gemini' });
    const post = (origin, token = 'tok') => http1('POST', '/chat', { ...(origin ? { origin } : {}), 'content-type': 'application/json', accept: 'text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, chatBody());
    const acao = r => r.h['access-control-allow-origin'];

    t('log de início mostra as origens web permitidas', serverOut.includes(`cors web origins: ${SITE}`), serverOut.slice(0, 400));
    const p1 = await preflight(SITE);
    t('preflight do site → 204, ACAO = site, Authorization e Content-Type permitidos, GET/POST, max-age 600, Vary: Origin',
      p1.status === 204 && acao(p1) === SITE && /Authorization/.test(p1.h['access-control-allow-headers']) && /Content-Type/.test(p1.h['access-control-allow-headers']) &&
      p1.h['access-control-allow-methods'] === 'GET,POST' && p1.h['access-control-max-age'] === '600' && /Origin/.test(p1.h.vary || ''), JSON.stringify(p1.h));
    const p2 = await preflight(EVIL);
    t('preflight de outro site → sem Access-Control-Allow-Origin (o navegador bloqueia)', !acao(p2) && !p2.h['access-control-allow-headers'], JSON.stringify(p2.h));
    const s1 = await post(SITE);
    t('POST SSE do site → ACAO = site, text/event-stream, resposta completa (done)',
      s1.status === 200 && acao(s1) === SITE && /text\/event-stream/.test(s1.h['content-type']) && !!doneOf(s1.txt) && s1.txt.includes('Passo 1 do '), JSON.stringify(s1.h));
    const s2 = await post(EVIL);
    t('POST SSE de outro site → sem ACAO (navegador não deixa ler); nunca "*"', !acao(s2) && acao(s1) !== '*', JSON.stringify(s2.h));
    const s3 = await post(null);
    t('app nativo (novo ou APK antigo: sem Origin) → resposta completa igual a hoje', s3.status === 200 && !!doneOf(s3.txt) && /text\/event-stream/.test(s3.h['content-type']), s3.txt.slice(-200));
    const j3 = await http1('POST', '/chat', { 'content-type': 'application/json', authorization: 'Bearer tok' }, chatBody());
    t('APK antigo sem SSE (JSON puro, sem Origin) → 200 com content', j3.status === 200 && JSON.parse(j3.txt).content?.[0]?.text === 'Passo 1 do GEMINI', j3.txt.slice(0, 200));
    const a1 = await post(SITE, null);
    t('erro de login (401) do site também tem ACAO = site (o site consegue mostrar "faça login")', a1.status === 401 && acao(a1) === SITE, JSON.stringify({ status: a1.status, h: a1.h }));
    for (const path of ['/ping', '/providers']) {
      const g1 = await http1('GET', path, { origin: SITE }), g2 = await http1('GET', path, { origin: EVIL }), g3 = await http1('GET', path, {});
      t(`GET ${path}: site → ACAO = site; outro site → sem ACAO; app → 200`, g1.status === 200 && acao(g1) === SITE && !acao(g2) && g3.status === 200, JSON.stringify([acao(g1), acao(g2), g3.status]));
    }
  }
} finally {
  stopServer();
  // Opcional: E2E_SERVER_OUT=<arquivo> guarda o log do servidor de teste (para relatório).
  if (process.env.E2E_SERVER_OUT) writeFileSync(process.env.E2E_SERVER_OUT, serverOut);
}

// ── Nada saiu para a rede ───────────────────────────────────────────────────
const escapes = readLog(LOG).filter(e => e.ESCAPE);
t(`nenhuma tentativa de sair para a rede durante o teste do servidor (ESCAPE = ${escapes.length})`, escapes.length === 0, JSON.stringify(escapes));
const upstream = readLog(LOG).filter(e => e.target);
t('todas as chamadas de IA passaram pelos dublês (Anthropic e Google)', upstream.some(e => e.target === 'anthropic') && upstream.some(e => e.target === 'gemini'));

console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
process.exit(fail ? 1 : 0);
