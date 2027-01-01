#!/usr/bin/env node
/**
 * TechGuide IA — avaliação automática com o Gemini REAL (workflow eval-gemini.yml).
 *
 * Sobe o backend/server.js REAL da branch (bloqueio de rede que só libera
 * generativelanguage.googleapis.com; Firebase em memória), monta o prompt de cada caso com o
 * código da branch (scripts/eval/assemble.mjs = o mesmo do app), faz POST /chat como o app
 * (contrato legado, provider "gemini", SSE) e confere a resposta com regras fixas
 * (scripts/eval/checks.mjs). Pergunta que falhou é repetida 1 vez (falha confirmada × instável).
 * 429 por minuto (provider_quota_minute / provider_rate_limit): espera e continua (até MINUTE_WAITS_MAX
 * esperas seguidas); os pedidos saem espaçados (MIN_GAP_MS) para caber no limite por minuto. Só o 429 do
 * DIA (provider_quota_day) para a rodada na hora (PR-2).
 *
 * Uso (CI):  GEMINI_EVAL_KEY=<secret> node scripts/eval_gemini_live.mjs --set roteiro|todos --out eval-out
 * Testes:    EVAL_GOOGLE_DOUBLE=<roteiro.json> (respostas roteirizadas; nenhuma rede sai).
 *
 * A chave: lida SÓ de process.env.GEMINI_EVAL_KEY e passada ao processo do servidor como
 * GEMINI_API_KEY. Nunca em argumento, arquivo, log, artefato ou comentário. Antes de escrever
 * qualquer saída, o texto é varrido atrás da chave: se aparecer, aborta sem escrever nada.
 *
 * Saídas em --out: summary.md (comentário do PR) e result.json (artefato).
 * Exit: 0 = rodou (passou ou falhou: é aviso) / sem chave / cota; 1 = infraestrutura
 * (servidor não subiu, rede escapou, chave na URL); 3 = vazamento da chave detectado.
 */
import { spawn } from 'child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import http from 'http';
import net from 'net';
import { loadEvalContext, buildCase } from './eval/assemble.mjs';
import { evaluateAnswer } from './eval/checks.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };
const SET = opt('--set', 'roteiro');
const OUT = resolve(opt('--out', 'eval-out'));
const CASES_FILE = resolve(opt('--cases', join(__dirname, 'hallucination_cases.json')));
const KEY = process.env.GEMINI_EVAL_KEY || '';
const DOUBLE = process.env.EVAL_GOOGLE_DOUBLE || '';
const GOOGLE_HOST = 'generativelanguage.googleapis.com';
const MARKER = '<!-- eval-gemini -->';
const QUOTA_ERRORS = new Set(['provider_quota_day', 'provider_quota_minute', 'provider_rate_limit']);
const MINUTE_ERRORS = new Set(['provider_quota_minute', 'provider_rate_limit']);
// Cota grátis do gemini-2.5-flash: 10 pedidos por minuto → 1 pedido a cada 6,5 s no máximo (~9/min).
// No dublê (testes), os tempos vêm das variáveis (sem variável = sem espera); fora dele, valem os fixos.
const msEnv = (name, def) => (DOUBLE ? Number(process.env[name] || 0) : def);
const MIN_GAP_MS = msEnv('EVAL_MIN_GAP_MS', 6500);
const MINUTE_WAIT_MS = msEnv('EVAL_MINUTE_WAIT_MS', 65000);
const MINUTE_WAITS_MAX = 3;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ANSWER_EXCERPT = 300;

if (!['roteiro', 'todos'].includes(SET)) { console.error(`--set inválido: ${SET} (use roteiro ou todos)`); process.exit(1); }

// ── Saída com varredura de vazamento (falha fechada) ──
function leaks(texts) {
  return !!KEY && texts.some(t => String(t).includes(KEY));
}
function emit(summary, result, code) {
  const resultText = JSON.stringify(result, null, 2);
  if (leaks([summary, resultText])) {
    console.error('VAZAMENTO: a chave apareceu na saída — nada foi escrito. Troque a chave (ver AGENTS.md).');
    process.exit(3);
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'summary.md'), summary);
  writeFileSync(join(OUT, 'result.json'), resultText);
  console.log(summary);
  process.exit(code);
}

const serverSrc = readFileSync(join(ROOT, 'backend/server.js'), 'utf8');
const MODEL = (/const GEMINI_MODEL\s*=\s*process\.env\.GEMINI_MODEL\s*\|\|\s*'([^']+)'/.exec(serverSrc) || [])[1] || '?';
// Commit do PR (head.sha); GITHUB_SHA num pull_request é o merge temporário (ex.: 8bbae03 na 1ª rodada).
const COMMIT = (process.env.PR_HEAD_SHA || process.env.GITHUB_SHA || '').slice(0, 7);
const header = (title, extra = '') => `${MARKER}\n### ${title}\nmodelo: ${MODEL} (padrão do código) · conjunto: ${SET}${COMMIT ? ` · commit ${COMMIT}` : ''}${extra}\n`;

if (!KEY) {
  emit(header('Gemini real: não rodou — sem chave') +
    '\nO secret GEMINI_EVAL_KEY não está disponível neste job (environment gemini-eval ausente, PR de fork ou Dependabot).\n',
  { ran: false, reason: 'sem chave' }, 0);
}

// ── Casos ──
const casesDoc = JSON.parse(readFileSync(CASES_FILE, 'utf8'));
const MODE = casesDoc.mode || 'tech';
const cases = casesDoc.cases.filter(c => SET === 'todos' || c.roteiro);
const ctx = await loadEvalContext({ root: ROOT });

// ── Servidor real ──
const TMP = mkdtempSync(join(tmpdir(), 'eval-gemini-'));
const NET_LOG = join(TMP, 'net.log');
const REQ_LOG = join(TMP, 'google.log');
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
function childEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/proxy/i.test(k) || /API_KEY|TOKEN|SECRET|SERVICE_ACCOUNT|EVAL_KEY|GEMINI/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}
const PORT = await freePort();
const E2E = join(__dirname, 'e2e');
const server = spawn(process.execPath, ['-r', join(E2E, 'netblock.cjs'), '-r', join(E2E, 'doubles-eval.cjs'), 'server.js'], {
  cwd: join(ROOT, 'backend'), stdio: ['ignore', 'pipe', 'pipe'],
  env: childEnv({
    PORT: String(PORT), E2E_LOG: NET_LOG, E2E_ALLOW_PORT: String(PORT),
    E2E_ALLOW_HOSTS: DOUBLE ? '' : GOOGLE_HOST,
    GEMINI_API_KEY: KEY,
    ...(process.env.EVAL_KEEP_LIST_MODELS === '1' ? {} : { GEMINI_LIST_MODELS: '0' }),
    SEMANTIC_SEARCH: '0', MASTER_EMAIL: 'eval@example.test', FIREBASE_SERVICE_ACCOUNT: '{}', DAILY_LIMIT: '1000',
    EVAL_REQ_LOG: REQ_LOG, ...(DOUBLE ? { EVAL_GOOGLE_DOUBLE: DOUBLE } : {}),
  }),
});
let serverOut = '';
server.stdout.on('data', d => { serverOut += d; }); server.stderr.on('data', d => { serverOut += d; });
const stopServer = () => { try { server.kill('SIGKILL'); } catch {} };
process.on('exit', stopServer);

const readJsonl = f => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
function infraFail(why) {
  stopServer();
  emit(header('Gemini real: erro de infraestrutura') + `\n${why}\n`, { ran: false, reason: why }, 1);
}

for (let i = 0; i < 300 && !serverOut.includes(`Server listening on port ${PORT}`); i++) await new Promise(r => setTimeout(r, 50));
if (!serverOut.includes(`Server listening on port ${PORT}`)) infraFail('O servidor não subiu.');

// ── Pergunta como o app (contrato legado + SSE) ──
let seq = 0;
function ask(systemPrompt, q) {
  const requestId = `eval_${Date.now()}_${String(++seq).padStart(4, '0')}`;
  const body = JSON.stringify({ system: systemPrompt, messages: [{ role: 'user', content: q }], max_tokens: 3072, provider: 'gemini', requestId });
  return new Promise(res => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/chat', method: 'POST', timeout: 180000,
      headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer eval-master', 'content-length': Buffer.byteLength(body) } }, r => {
      let raw = '';
      r.setEncoding('utf8');
      r.on('data', d => { raw += d; });
      r.on('end', () => {
        const out = { answer: '', truncated: false, error: null, status: r.statusCode };
        if (!/text\/event-stream/.test(r.headers['content-type'] || '')) {
          try { const j = JSON.parse(raw); out.error = j.error || `HTTP ${r.statusCode}`; } catch { out.error = `HTTP ${r.statusCode}`; }
          return res(out);
        }
        for (const line of raw.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          let ev; try { ev = JSON.parse(line.slice(6)); } catch { continue; }
          if (ev.type === 'delta') out.answer += ev.text;
          else if (ev.type === 'done') out.truncated = !!ev.truncated;
          else if (ev.type === 'error') out.error = ev.error || 'erro';
        }
        res(out);
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', e => res({ answer: '', truncated: false, error: `rede local: ${e.message}`, status: 0 }));
    req.end(body);
  });
}

// ── Rodada ──
const rows = [];
let quotaHit = null, minuteWaits = 0, lastAsk = 0;
// Espaça os pedidos; no 429 por minuto, espera e pergunta de novo (não conta como tentativa).
async function askPaced(systemPrompt, q) {
  for (let waits = 0; ; waits++) {
    const gap = lastAsk + MIN_GAP_MS - Date.now();
    if (gap > 0) await sleep(gap);
    lastAsk = Date.now();
    const r = await ask(systemPrompt, q);
    if (!MINUTE_ERRORS.has(r.error) || waits >= MINUTE_WAITS_MAX) return r;
    minuteWaits++;
    console.error(`429 por minuto (${r.error}): esperando ${Math.round(MINUTE_WAIT_MS / 1000)} s e continuando`);
    await sleep(MINUTE_WAIT_MS);
  }
}
for (const c of cases) {
  const b = buildCase(ctx, c, MODE);
  if (!b) { rows.push({ id: c.id, q: c.q, status: 'erro', fails: [{ check: 'caso', detail: `manual ${c.manual} não existe` }], attempts: [] }); continue; }
  const selo = b.r.foundInManual ? 'manual' : 'geral';
  const attempts = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await askPaced(b.systemPrompt, c.q);
    if (QUOTA_ERRORS.has(r.error)) { quotaHit = r.error; break; }
    const fails = r.error
      ? [{ check: 'erro', detail: `o servidor respondeu erro: ${r.error}` }]
      : evaluateAnswer({ answer: r.answer, sentText: b.system, query: c.q, expect: c.expect || {}, mode: MODE, truncated: r.truncated, selo, expectSelo: c.expectSelo });
    attempts.push({ answer: r.answer, truncated: r.truncated, error: r.error, fails });
    if (!fails.length) break;
  }
  if (!attempts.length) break; // cota na 1ª tentativa deste caso
  const last = attempts[attempts.length - 1];
  const status = !attempts[0].fails.length ? 'ok' : (!last.fails.length ? 'instável' : (attempts.length === 2 ? 'falha' : 'falha (sem repetição)'));
  rows.push({ id: c.id, manual: c.manual, q: c.q, tipo: c.tipo, selo, expectSelo: c.expectSelo, status, attempts });
  if (quotaHit) break;
}
stopServer();

// ── Segurança da rodada ──
const escapes = readJsonl(NET_LOG).filter(x => x.ESCAPE);
if (escapes.length) infraFail(`Tentativa de saída de rede bloqueada: ${[...new Set(escapes.map(e => e.ESCAPE))].join(', ')}`);
const googleReqs = readJsonl(REQ_LOG);
if (googleReqs.some(r => r.keyInUrl)) infraFail('Pedido ao Google com a chave na URL (?key=).');
const used = googleReqs.filter(r => r.kind === 'generate').length;
const listModels = googleReqs.filter(r => r.kind === 'list_models').length;

// ── Resumo ──
const okCount = rows.filter(r => r.status === 'ok').length;
const pending = cases.length - rows.length;
const title = quotaHit === 'provider_quota_day'
  ? `Gemini real: cota grátis do dia esgotada — rodada adiada (${okCount}/${cases.length} conferidas antes)`
  : quotaHit
  ? `Gemini real: limite por minuto não liberou depois de ${MINUTE_WAITS_MAX} esperas — rodada parada (${okCount}/${cases.length} conferidas antes)`
  : `Gemini real: ${okCount}/${cases.length} ${okCount === cases.length ? '✓' : '⚠'}`;
const excerpt = t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, ANSWER_EXCERPT);
let md = header(title, ` · pedidos usados: ${used}${listModels ? ` (+${listModels} ListModels)` : ''}${minuteWaits ? ` · esperas de 1 min (429 por minuto): ${minuteWaits}` : ''}`);
md += '\n| caso | pergunta | resultado |\n|---|---|---|\n';
for (const r of rows) md += `| ${r.id} | ${r.q.replace(/\|/g, '/')} | ${r.status === 'ok' ? '✓' : r.status} |\n`;
if (pending) md += `| … | ${pending} caso(s) não rodaram | ${quotaHit ? 'cota' : '—'} |\n`;
const bad = rows.filter(r => r.status !== 'ok');
if (bad.length) {
  md += '\n**Falhas**\n';
  for (const r of bad) {
    // instável: mostra a tentativa que falhou (a 2ª passou)
    const a = (r.status === 'instável' ? r.attempts[0] : r.attempts[r.attempts.length - 1]) || { fails: r.fails || [] };
    md += `\n**${r.id}** \`${r.q}\` — ${r.status}\n`;
    for (const f of (a.fails || r.fails || []).slice(0, 5)) md += `- ${f.check}: ${f.detail}${f.line ? ` → "${excerpt(f.line).slice(0, 160)}"` : ''}\n`;
    if (a.answer) md += `> ${excerpt(a.answer)}${a.answer.length > ANSWER_EXCERPT ? '…' : ''}\n`;
  }
}
if (quotaHit) md += `\nO Google respondeu 429 (${quotaHit}). A rodada parou para não gastar mais; no mesmo período o app também fica sem Gemini.\n`;
else if (minuteWaits) md += `\nO Google respondeu 429 por minuto ${minuteWaits} vez(es); a rodada esperou e continuou.\n`;
md += '\nÉ aviso, não bloqueia o merge: a IA varia entre rodadas ("instável" = falhou e passou na repetição). Detalhes no artefato **eval-gemini**.\n';

emit(md, {
  ran: true, set: SET, mode: MODE, model: MODEL, commit: COMMIT || undefined, quota: quotaHit, minuteWaits,
  requests: { generate: used, list_models: listModels, keyInHeaderAll: googleReqs.every(r => r.keyHeader), keyInUrlAny: googleReqs.some(r => r.keyInUrl) },
  summary: { total: cases.length, ok: okCount, notRun: pending },
  rows: rows.map(r => ({ ...r, attempts: r.attempts })),
}, 0);
