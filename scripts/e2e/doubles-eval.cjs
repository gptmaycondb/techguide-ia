// Dublês da avaliação com o Gemini real (carregado com `node -r`, DEPOIS do netblock.cjs):
// - firebase-admin em memória (login mestre, sem cota) — nunca acessa o Firebase;
// - fetch global: GitHub → 404; Google → REAL (passa ao fetch de verdade, que o netblock só
//   libera para o host em E2E_ALLOW_HOSTS) ou, com EVAL_GOOGLE_DOUBLE=<arquivo.json>, respostas
//   roteirizadas (testes sem chave);
// - EVAL_REQ_LOG: uma linha por pedido ao Google { kind, path, keyHeader, keyInUrl, status } —
//   só booleanos e o caminho sem query; NUNCA a chave.
'use strict';
const Module = require('module');
const fs = require('fs');

const REQ_LOG = process.env.EVAL_REQ_LOG;
const DOUBLE_FILE = process.env.EVAL_GOOGLE_DOUBLE;

// ── firebase-admin em memória ──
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
const fakeAdmin = {
  apps: [],
  credential: { cert: () => ({}) },
  initializeApp: () => ({ auth: () => ({ verifyIdToken: async () => ({ uid: 'eval', email: process.env.MASTER_EMAIL }) }), firestore: () => fakeFirestore }),
  app: () => null,
  firestore: { FieldValue: { serverTimestamp: () => 0, increment: n => n } },
};
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'firebase-admin' ? fakeAdmin : origLoad.call(this, req, ...rest); };

// ── Google roteirizado (só testes) ──
const enc = x => new TextEncoder().encode(x);
const gtext = (t, extra = {}) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }], role: 'model' }, index: 0, ...extra }] })}\r\n\r\n`;
const json = (obj, status) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const callsByQuery = new Map();
function scripted(body) {
  const script = JSON.parse(fs.readFileSync(DOUBLE_FILE, 'utf8'));
  let q = '';
  try { const b = JSON.parse(body); const last = (b.contents || []).filter(c => c.role === 'user').pop(); q = (last?.parts || []).map(p => p.text || '').join(''); } catch {}
  const n = (callsByQuery.get(q) || 0) + 1;
  callsByQuery.set(q, n);
  let entry = script[q] ?? script['*'];
  if (Array.isArray(entry)) entry = entry[Math.min(n, entry.length) - 1];
  if (entry && typeof entry === 'object' && entry.status === 429) {
    const quotaId = entry.quota === 'minute' ? 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' : 'GenerateRequestsPerDayPerProjectPerModel-FreeTier';
    return json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota.',
      details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId }] },
        { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '41s' }] } }, 429);
  }
  const text = typeof entry === 'string' ? entry : entry?.text ?? 'sem roteiro';
  const finishReason = (entry && entry.finish) || 'STOP';
  const pieces = text.match(/[\s\S]{1,200}/g) || [''];
  const chunks = pieces.map((p, i) => gtext(p, i === pieces.length - 1 ? { finishReason } : {}));
  return new Response(new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(enc(x)); c.close(); } }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const realFetch = globalThis.fetch;
globalThis.fetch = async function (input, init = {}) {
  const url = String(typeof input === 'string' || input instanceof URL ? input : input.url);
  let u;
  try { u = new URL(url); } catch { return realFetch(input, init); }
  if (u.host === 'raw.githubusercontent.com') return new Response('not found', { status: 404 });
  if (u.host !== 'generativelanguage.googleapis.com') return realFetch(input, init);
  const headers = new Headers(init.headers || (typeof input === 'object' && input.headers) || {});
  const kind = u.pathname.includes('streamGenerateContent') ? 'generate' : (u.pathname.endsWith('/models') ? 'list_models' : 'other');
  const rec = { kind, path: u.pathname, keyHeader: headers.has('x-goog-api-key'), keyInUrl: u.searchParams.has('key') };
  let res;
  if (DOUBLE_FILE) res = kind === 'generate' ? scripted(init.body ? String(init.body) : '') : json({ models: [] }, 200);
  else res = await realFetch(input, init);
  if (REQ_LOG) fs.appendFileSync(REQ_LOG, JSON.stringify({ ...rec, status: res.status }) + '\n');
  return res;
};
