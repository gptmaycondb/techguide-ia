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
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const sse = chunks => new Response(new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(x)); c.close(); } }),
  { status: 200, headers: { 'content-type': 'text/event-stream' } });

function anthropic(scenario) {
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

function gemini(scenario) {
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
  let target = 'other';
  if (url.includes('api.anthropic.com')) target = 'anthropic';
  else if (url.includes('generativelanguage.googleapis.com')) target = url.includes('streamGenerateContent') ? 'gemini' : 'gemini_other';
  else if (url.includes('raw.githubusercontent.com')) target = 'github';
  fs.appendFileSync(LOG, JSON.stringify({ target, url: url.replace(/key=[^&]+/, 'key=***'), scenario, body }) + '\n');
  if (target === 'anthropic') return anthropic(scenario);
  if (target === 'gemini') return gemini(scenario);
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
    const text = await r.text();
    return new orig.Response(Readable.from([Buffer.from(text)]), { status: r.status, headers: Object.fromEntries(r.headers) });
  };
  Object.assign(fake, orig, { default: fake });
  require.cache[file].exports = fake;
}
