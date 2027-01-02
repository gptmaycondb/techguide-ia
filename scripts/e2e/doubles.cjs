// Dublês para o backend real em teste (carregado com `node -r`, DEPOIS do netblock.cjs):
// firebase-admin (login mestre), fetch global (Anthropic / Google / GitHub) e node-fetch CJS.
// O node-fetch ESM (usado pelo SDK do Anthropic via import) é redirecionado por hooks.mjs.
// O cenário vem de um marcador "[e2e:nome]" no texto da pergunta.
'use strict';
const Module = require('module');
const fs = require('fs');
const path = require('path');

const LOG = process.env.E2E_LOG;
const BACKEND = path.resolve(__dirname, '../../backend');

// Firestore em memória (só o que o controle de cota usa: collection/doc/runTransaction get+set merge).
const store = new Map();
const fakeFirestore = {
  collection: c => ({ doc: id => ({ key: `${c}/${id}` }) }),
  runTransaction: async fn => {
    const writes = [];
    const tx = {
      get: async ref => { const v = store.get(ref.key); return { exists: !!v, data: () => (v ? JSON.parse(JSON.stringify(v)) : undefined) }; },
      set: (ref, data, opts) => { writes.push([ref, data, opts]); },
    };
    const out = await fn(tx);
    for (const [ref, data, opts] of writes) store.set(ref.key, opts?.merge ? { ...(store.get(ref.key) || {}), ...data } : data);
    return out;
  },
};
// Token "tok-user" = usuário comum (com cota); qualquer outro = conta mestre (sem limite).
const verifyIdToken = async token => (token === 'tok-user'
  ? { uid: 'tecnico', email: 'tecnico@example.test' }
  : { uid: 'u1', email: process.env.MASTER_EMAIL });
const fakeAdmin = {
  apps: [],
  credential: { cert: () => ({}) },
  initializeApp: () => ({ auth: () => ({ verifyIdToken }), firestore: () => fakeFirestore }),
  app: () => null,
  firestore: { FieldValue: { serverTimestamp: () => 0, increment: n => n } },
};
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'firebase-admin' ? fakeAdmin : origLoad.call(this, req, ...rest); };

const scenarioOf = body => (/\[e2e:([a-z0-9_]+)\]/.exec(body || '') || [])[1] || 'normal';
// Marca "<t:N>" na pergunta: identifica a consulta (conta as chamadas ao provedor de cada uma).
const tagOf = body => (/<t:(\d+)>/.exec(body || '') || [])[1] || null;
const callsByTag = new Map();
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const sse = chunks => new Response(new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(x)); c.close(); } }),
  { status: 200, headers: { 'content-type': 'text/event-stream' } });

// ── Cenários de falha ──
const enc = x => new TextEncoder().encode(x);
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Corpo entregue pedaço a pedaço; error = conexão cortada depois dos pedaços.
const streamOf = (parts, { error, gapMs = 5 } = {}) => new Response(new ReadableStream({ async start(c) {
  for (const x of parts) { if (typeof x === 'number') { await sleep(x); continue; } c.enqueue(enc(x)); await sleep(gapMs); }
  if (error) c.error(error); else c.close();
} }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const gtext = (t, extra = {}) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }], role: 'model' }, index: 0, ...extra }] })}\r\n\r\n`;
const G_PARTIAL = 'data: {"candidates":[{"content":{"parts":[{"text":"Pas';
const G503 = '{"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}';
// Formato QuotaFailure/RetryInfo do Google (simulado).
const quota429 = (quotaId, retryDelay) => json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED',
  message: 'You exceeded your current quota, please check your plan and billing details.',
  details: [
    { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaId, quotaDimensions: { location: 'global', model: 'gemini-2.5-flash' }, quotaValue: '250' }] },
    { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay },
  ] } }, 429);
const G_OK = () => sse([gtext('Passo 1 do '), gtext('GEMINI', { finishReason: 'STOP' })]);
function geminiFailure(s, n) {
  if (s === 'g_partial_before') return streamOf([G_PARTIAL]);
  if (s === 'g_partial_after') return streamOf([gtext('Passo 1 do GEMINI. '), 300, G_PARTIAL]);
  if (s === 'g_reset_before') return streamOf([], { error: new TypeError('terminated') });
  if (s === 'g_reset_after') return streamOf([gtext('Passo 1 do GEMINI. ')], { error: new TypeError('terminated') });
  if (s === 'g_err_event_after') return streamOf([gtext('Passo 1 do GEMINI. '), `data: ${G503}\r\n\r\n`]);
  if (s === 'g_err_raw_after') return streamOf([gtext('Passo 1 do GEMINI. '), G503]);
  if (s === 'g_err_raw_split_before') return streamOf([G503.slice(0, 30), G503.slice(30)]);
  if (s === 'g_err_raw_split_after') return streamOf([gtext('Passo 1 do GEMINI. '), G503.slice(0, 30), G503.slice(30)]);
  if (s === 'g_503_http') return json(JSON.parse(G503), 503);
  if (s === 'g_400_http') return json({ error: { code: 400, message: 'Request contains an invalid argument.', status: 'INVALID_ARGUMENT' } }, 400);
  if (s === 'g_429_day') return quota429('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '41s');
  if (s === 'g_429_min') return quota429('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '17s');
  if (s === 'g_429_plain') return json({ error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED' } }, 429);
  // D: nenhum pedaço trouxe finishReason
  if (s === 'g_nofinish_text') return streamOf([gtext('Passo 1 do '), gtext('GEMINI')]);
  if (s === 'g_nofinish_empty') return streamOf([`data: ${JSON.stringify({ candidates: [{ content: { parts: [], role: 'model' }, index: 0 }] })}\r\n\r\n`]);
  // finishReason num pedaço do meio e o último só com usageMetadata → resposta normal
  if (s === 'g_finish_then_usage') return streamOf([gtext('Passo 1 do '), gtext('GEMINI', { finishReason: 'STOP' }),
    `data: ${JSON.stringify({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 } })}\r\n\r\n`]);
  // Nova tentativa: 1ª chamada falha antes de qualquer texto, 2ª dá certo
  if (s === 'g_fail_once') return n === 1 ? streamOf([G_PARTIAL]) : G_OK();
  if (s === 'g_nofinish_once') return n === 1 ? streamOf([`data: ${JSON.stringify({ candidates: [{ content: { parts: [], role: 'model' }, index: 0 }] })}\r\n\r\n`]) : G_OK();
  // Resposta grande (≈1 MB em 2000 pedaços), normal
  if (s === 'g_big') return streamOf([...Array.from({ length: 2000 }, (_, i) => gtext(`pedaço ${i} ${'x'.repeat(500)} `)),
    gtext('fim', { finishReason: 'STOP' })], { gapMs: 0 });
  // Link longo e linha sem espaço (PR de ajustes, item 1: o balão não pode passar da tela no site)
  if (s === 'g_longlink') return streamOf([gtext('Veja https://support.example.invalid/' + 'a'.repeat(260) + '/manual.pdf\n'),
    gtext('RM2-2585-000CN/' + 'B'.repeat(240), { finishReason: 'STOP' })]);
  // Pedaços lentos depois de texto (o app desconecta no meio) e depois pedaço cortado
  if (s === 'g_slow_partial_after') return streamOf([gtext('Passo 1 do GEMINI. '), 400, gtext('Passo 2. '), 400, G_PARTIAL]);
  // Falha lenta (o app desconecta antes)
  if (s === 'g_slow_fail_before') return streamOf([600, G_PARTIAL]);
  return null;
}
function claudeFailure(s) {
  const ev = (t, d) => `event: ${t}\ndata: ${JSON.stringify(d)}\n\n`;
  const start = [
    ev('message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }),
    ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
  ];
  const text = ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Passo 1 do CLAUDE. ' } });
  const over = ev('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
  if (s === 'c_overloaded_before') return streamOf([...start, over]);
  if (s === 'c_overloaded_after') return streamOf([...start, text, 300, over]);
  if (s === 'c_reset_after') return streamOf([...start, text], { error: new TypeError('terminated') });
  if (s === 'c_529_http') return json({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 529);
  return null;
}

function anthropic(scenario) {
  { const f = claudeFailure(scenario); if (f) return f; }
  if (scenario === 'claude_500') return json({ type: 'error', error: { type: 'api_error', message: 'falha simulada do Claude' } }, 500);
  const ev = (t, d) => `event: ${t}\ndata: ${JSON.stringify(d)}\n\n`;
  const stop = scenario === 'claude_max' ? 'max_tokens' : 'end_turn';
  return sse([
    ev('message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }),
    ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Passo 1 do ' } }),
    ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'CLAUDE' } }),
    ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
    ev('message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 3 } }),
    ev('message_stop', { type: 'message_stop' }),
  ]);
}

function gemini(scenario, n) {
  { const f = geminiFailure(scenario, n); if (f) return f; }
  if (scenario === 'gemini_500') return json({ error: { code: 500, message: 'falha simulada do Gemini', status: 'INTERNAL' } }, 500);
  const d = o => `data: ${JSON.stringify(o)}\r\n\r\n`;
  const part = text => ({ content: { parts: [{ text }], role: 'model' }, index: 0 });
  if (scenario === 'gemini_empty_max') {
    // Raciocínio consumiu o limite inteiro: nenhum texto, só o motivo de parada.
    return sse([d({ candidates: [{ content: { parts: [], role: 'model' }, finishReason: 'MAX_TOKENS', index: 0 }],
      usageMetadata: { promptTokenCount: 10, thoughtsTokenCount: 12288, totalTokenCount: 12298 } })]);
  }
  const reason = scenario === 'gemini_max' ? 'MAX_TOKENS' : 'STOP';
  return sse([
    d({ candidates: [part('Passo 1 do ')] }),
    d({ candidates: [{ ...part('GEMINI'), finishReason: reason }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 321, totalTokenCount: 335 } }),
  ]);
}

globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  const body = init.body ? String(init.body) : null;
  const scenario = scenarioOf(body);
  const tag = tagOf(body);
  const n = (callsByTag.get(tag) || 0) + 1;
  if (tag) callsByTag.set(tag, n);
  let target = 'other';
  if (url.includes('api.anthropic.com')) target = 'anthropic';
  else if (url.includes('generativelanguage.googleapis.com')) target = url.includes('streamGenerateContent') ? 'gemini' : 'gemini_other';
  else if (url.includes('raw.githubusercontent.com')) target = 'github';
  fs.appendFileSync(LOG, JSON.stringify({ target, url: url.replace(/key=[^&]+/, 'key=***'), scenario, tag, body }) + '\n');
  if (target === 'anthropic') return anthropic(scenario);
  if (target === 'gemini') return gemini(scenario, n);
  if (target === 'gemini_other') return json({ models: [] });
  return new Response('not found', { status: 404 });
};

// node-fetch CJS: mesma interceptação (a versão ESM fica em hooks.mjs → fake-node-fetch.mjs).
{
  const file = require.resolve('node-fetch', { paths: [BACKEND] });
  const orig = require(file);
  const { Readable } = require('stream');
  const fake = async (url, init = {}) => {
    const r = await globalThis.fetch(String(url), init);
    // Entrega o corpo aos poucos (como a rede), para os cenários de falha no meio do stream.
    return new orig.Response(r.body ? Readable.fromWeb(r.body) : Readable.from([]), { status: r.status, headers: Object.fromEntries(r.headers) });
  };
  Object.assign(fake, orig, { default: fake });
  require.cache[file].exports = fake;
}
