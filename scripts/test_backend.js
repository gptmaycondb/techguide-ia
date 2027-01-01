#!/usr/bin/env node
/**
 * TechGuide IA — Backend unit tests (PR-A / SDK migration)
 *
 * Testa buildGeminiMessages com sync guard + prova API Gemini rejeição-antes/aceitação-depois.
 *
 * Uso:  node scripts/test_backend.js
 * Exit: 0 = todos passaram | 1 = falha
 */

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT        = resolve(__dirname, '..');
const BACKEND_ROOT = resolve(ROOT, 'backend');

const srcServer = readFileSync(resolve(BACKEND_ROOT, 'server.js'), 'utf8');

const _require = createRequire(import.meta.url);
const { GoogleGenAI } = _require(
  resolve(BACKEND_ROOT, 'node_modules/@google/genai')
);

// ── Payload dos providers (temperature) — copiados VERBATIM de backend/server.js ──
const ANTHROPIC_MODEL = 'claude-sonnet-4-6';
function parseTemperature(value) {
  if (value === undefined || String(value).trim() === '') return 0.2;
  if (/^(off|none|false)$/i.test(String(value).trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.2;
}
let AI_TEMPERATURE = parseTemperature(undefined);
function claudeAcceptsTemperature(model) {
  return /^claude-(haiku-4-5|sonnet-4-5|sonnet-4-6)(?:-|$)/.test(String(model || ''));
}
function buildClaudeParams(systemPrompt, messages, maxTokens, model) {
  const resolvedModel = model || ANTHROPIC_MODEL;
  const sendTemperature = AI_TEMPERATURE !== null && claudeAcceptsTemperature(resolvedModel);
  return {
    model: resolvedModel,
    max_tokens: maxTokens || 3072,
    ...(sendTemperature ? { temperature: AI_TEMPERATURE } : {}),
    system: systemPrompt,
    messages,
  };
}

function parseHeadroom(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 32768 ? n : 8192;
}
const GEMINI_THINKING_HEADROOM = parseHeadroom(undefined);

function buildGeminiConfig(systemPrompt, maxTokens) {
  return {
    systemInstruction: systemPrompt,
    maxOutputTokens: (maxTokens || 3072) + GEMINI_THINKING_HEADROOM,
    ...(AI_TEMPERATURE === null ? {} : { temperature: AI_TEMPERATURE }),
  };
}

function isLengthStop(reason) {
  return reason === 'max_tokens' || reason === 'MAX_TOKENS' || reason === 'length';
}

// ── buildGeminiMessages copiado VERBATIM de backend/server.js ─────────────────
function buildGeminiMessages(messages) {
  const mapped = messages.map(m => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: m.content }],
  }));
  const lastMsg = mapped.pop() || null;
  // Gemini requires history[0].role === 'user'; strip any leading model turns
  while (mapped.length > 0 && mapped[0].role !== 'user') mapped.shift();
  return { history: mapped, userText: lastMsg?.parts[0]?.text || '' };
}

const AUTH_ERROR = {
  error: 'auth_required',
  message: 'Sessão expirada, faça login novamente.',
};

function parseDailyLimit(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 10;
}

const DAILY_LIMIT = parseDailyLimit(process.env.DAILY_LIMIT);
const RESERVATION_TTL_MS = 5 * 60 * 1000;

function createRequireAuth(firebaseAuth) {
  return async function requireAuth(req, res, next) {
    const match = req.headers.authorization?.match(/^Bearer\s+(.+)$/i);
    if (!firebaseAuth || !match) {
      return res.status(401).json(AUTH_ERROR);
    }
    try {
      const decoded = await firebaseAuth.verifyIdToken(match[1]);
      req.uid = decoded.uid;
      req.email = decoded.email || null;
      return next();
    } catch {
      return res.status(401).json(AUTH_ERROR);
    }
  };
}

function getSaoPauloDay(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const get = type => parts.find(part => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function isMasterEmail(email, masterEmail) {
  return Boolean(email && masterEmail)
    && email.trim().toLowerCase() === masterEmail.trim().toLowerCase();
}

function isValidRequestId(requestId) {
  return typeof requestId === 'string'
    && /^[A-Za-z0-9_-]{16,128}$/.test(requestId);
}

function cleanExpiredReservations(requests, nowMs) {
  const cleaned = {};
  for (const [requestId, entry] of Object.entries(requests || {})) {
    if (entry?.state === 'reserved' && Number(entry.expiresAtMs || 0) <= nowMs) continue;
    cleaned[requestId] = entry;
  }
  return cleaned;
}

function createUsageLimit({
  firestore,
  fieldValue,
  masterEmail = process.env.MASTER_EMAIL,
  dailyLimit = DAILY_LIMIT,
  now = () => new Date(),
  reservationTtlMs = RESERVATION_TTL_MS,
}) {
  return async function requireUsage(req, res, next) {
    const requestId = req.body?.requestId;
    if (!isValidRequestId(requestId)) {
      return res.status(400).json({
        error: 'request_id_required',
        message: 'Identificador da consulta ausente ou inválido.',
      });
    }
    if (isMasterEmail(req.email, masterEmail)) {
      req.usage = { unlimited: true };
      req.quotaReservation = { unlimited: true };
      return next();
    }
    if (!firestore) {
      return res.status(503).json({
        error: 'usage_unavailable',
        message: 'Controle de consultas temporariamente indisponível. Tente novamente.',
      });
    }

    const reservationTime = now();
    const day = getSaoPauloDay(reservationTime);
    const ref = firestore.collection('usage').doc(`${req.uid}_${day}`);
    const nowMs = reservationTime.getTime();
    let confirmed = 0;
    try {
      await firestore.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        const data = snapshot.exists ? snapshot.data() : {};
        confirmed = Number(data?.confirmed ?? data?.count ?? 0);
        const requests = cleanExpiredReservations(data?.requests, nowMs);
        const existing = requests[requestId];

        if (existing?.state === 'confirmed') return;
        if (existing?.state === 'reserved') {
          requests[requestId] = {
            ...existing,
            attempts: Number(existing.attempts || 1) + 1,
            expiresAtMs: nowMs + reservationTtlMs,
          };
        } else {
          const activeReservations = Object.values(requests)
            .filter(entry => entry?.state === 'reserved').length;
          if (confirmed + activeReservations >= dailyLimit) {
            const error = new Error('daily_limit_reached');
            error.code = 'daily_limit_reached';
            throw error;
          }
          requests[requestId] = {
            state: 'reserved',
            attempts: 1,
            createdAtMs: nowMs,
            expiresAtMs: nowMs + reservationTtlMs,
          };
        }

        transaction.set(ref, {
          uid: req.uid,
          day,
          confirmed,
          requests,
          updatedAt: fieldValue.serverTimestamp(),
        }, { merge: true });
      });
    } catch (error) {
      if (error.code === 'daily_limit_reached') {
        return res.status(429).json({
          error: 'rate_limit',
          message: 'Limite diário de consultas atingido. Libera à meia-noite.',
          used: confirmed,
          limit: dailyLimit,
        });
      }
      console.error(`Usage reservation failed for uid=${req.uid}:`, error.message);
      return res.status(503).json({
        error: 'usage_unavailable',
        message: 'Controle de consultas temporariamente indisponível. Tente novamente.',
      });
    }

    req.usage = { used: confirmed, limit: dailyLimit, remaining: dailyLimit - confirmed };
    req.quotaReservation = {
      firestore,
      fieldValue,
      ref,
      requestId,
      dailyLimit,
      now,
    };
    return next();
  };
}

async function confirmUsage(reservation) {
  if (reservation?.unlimited) return { unlimited: true };
  const { firestore, fieldValue, ref, requestId, dailyLimit, now } = reservation;
  let confirmed = 0;
  await firestore.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.exists ? snapshot.data() : {};
    confirmed = Number(data?.confirmed ?? data?.count ?? 0);
    const requests = cleanExpiredReservations(data?.requests, now().getTime());
    const existing = requests[requestId];
    if (existing?.state === 'confirmed') return;
    if (existing?.state !== 'reserved') {
      const error = new Error('usage_reservation_expired');
      error.code = 'usage_reservation_expired';
      throw error;
    }

    confirmed += 1;
    requests[requestId] = {
      state: 'confirmed',
      confirmedAtMs: now().getTime(),
    };
    transaction.set(ref, {
      confirmed,
      requests,
      updatedAt: fieldValue.serverTimestamp(),
    }, { merge: true });
  });
  return { used: confirmed, limit: dailyLimit, remaining: dailyLimit - confirmed };
}

async function releaseUsage(reservation) {
  if (!reservation || reservation.unlimited) {
    return reservation?.unlimited ? { unlimited: true } : null;
  }
  const { firestore, fieldValue, ref, requestId, dailyLimit, now } = reservation;
  let confirmed = 0;
  await firestore.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.exists ? snapshot.data() : {};
    confirmed = Number(data?.confirmed ?? data?.count ?? 0);
    const requests = cleanExpiredReservations(data?.requests, now().getTime());
    const existing = requests[requestId];
    if (existing?.state !== 'reserved') return;

    const attempts = Number(existing.attempts || 1);
    if (attempts > 1) {
      requests[requestId] = { ...existing, attempts: attempts - 1 };
    } else {
      delete requests[requestId];
    }
    transaction.set(ref, {
      requests,
      updatedAt: fieldValue.serverTimestamp(),
    }, { merge: true });
  });
  return { used: confirmed, limit: dailyLimit, remaining: dailyLimit - confirmed };
}

function isProviderRateLimit(error) {
  return error?.status === 429
    || error?.statusCode === 429
    || /(?:429|rate.?limit|quota|resource_exhausted)/i.test(error?.message || '');
}

// ── Falhas do provedor de IA — copiados VERBATIM de backend/server.js ──
const EMPTY_RESPONSE_MESSAGE = 'A IA não gerou resposta — tente de novo.';
const RATE_LIMIT_MESSAGE = 'Serviço de IA temporariamente indisponível. Tente em instantes.';
const PROVIDER_NAMES = { gemini: 'Gemini', claude: 'Claude', 'claude-opus': 'Claude', openai: 'OpenAI' };

function geminiDailyResetHourBrasilia(now = new Date()) {
  const la = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = type => Number(la.find(p => p.type === type).value);
  for (const offsetHours of [7, 8]) {
    const candidate = new Date(Date.UTC(part('year'), part('month') - 1, part('day') + 1, offsetHours));
    const laTime = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(candidate);
    if (laTime === '00:00') {
      return Number(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23',
      }).format(candidate));
    }
  }
  return null;
}

function classifyProviderError(err) {
  const status = Number(err?.status || err?.statusCode) || null;
  const raw = String(err?.message || '');
  if (err?.code === 'empty_response') return 'empty';
  if (err?.code === 'client_disconnected') return 'disconnected';
  if (isProviderRateLimit(err)) {
    if (/PerDay/.test(raw)) return 'quota_day';
    if (/PerMinute/.test(raw)) return 'quota_minute';
    return 'rate_limit';
  }
  if (status === 401 || status === 403 || /API_KEY|API key/i.test(raw)) return 'not_configured';
  if (status && status >= 400 && status < 500) return 'other';
  if (err?.code === 'stream_interrupted') return 'transient';
  if ((status && status >= 500) ||
      /Incomplete JSON segment|terminated|ECONNRESET|socket hang up|overloaded|UNAVAILABLE|fetch failed/i.test(raw)) {
    return 'transient';
  }
  return 'other';
}

function shouldRetryProvider(ctx) {
  const { kind, err, provider, attempt, sentChars, disconnected } = ctx;
  if (attempt !== 1 || sentChars > 0 || disconnected || kind !== 'transient') return false;
  if ((provider === 'claude' || provider === 'claude-opus') && (err?.status || err?.statusCode)) return false;
  return true;
}

function providerErrorEvent(kind, provider, sentChars, now = new Date()) {
  const name = PROVIDER_NAMES[provider] || 'provedor de IA';
  if (sentChars > 0 && kind !== 'disconnected') {
    return { status: 502, error: 'provider_interrupted', message: `O ${name} interrompeu a resposta — tente de novo.` };
  }
  if (kind === 'transient') {
    return { status: 503, error: 'provider_unavailable', message: `O ${name} não conseguiu responder agora — tente de novo.` };
  }
  if (kind === 'quota_day') {
    const hour = geminiDailyResetHourBrasilia(now);
    return { status: 429, error: 'provider_quota_day', message: `O limite grátis do ${name} acabou por hoje. ` +
      (hour === null ? 'Tente amanhã ou use o Claude.' : `Volta às ${hour}h (horário de Brasília). Até lá, use o Claude.`) };
  }
  if (kind === 'quota_minute') {
    return { status: 429, error: 'provider_quota_minute', message: `Muitas perguntas seguidas no ${name}. Espere 1 minuto e tente de novo.` };
  }
  if (kind === 'rate_limit') return { status: 429, error: 'provider_rate_limit', message: RATE_LIMIT_MESSAGE };
  if (kind === 'empty') return { status: 502, error: 'empty_response', message: EMPTY_RESPONSE_MESSAGE };
  if (kind === 'not_configured') {
    return { status: 500, error: 'provider_not_configured', message: `O ${name} não está configurado no servidor. Troque o modelo de IA no menu.` };
  }
  return { status: 500, error: 'provider_failed', message: `Não foi possível obter a resposta do ${name} — tente de novo.` };
}
// ─────────────────────────────────────────────────────────────────────────────

let pass = 0, fail = 0;

function check(label, result, expected) {
  const ok = result === expected;
  console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`);
  if (!ok) {
    console.log(`         expected: ${JSON.stringify(expected)}`);
    console.log(`         got:      ${JSON.stringify(result)}`);
    fail++;
  } else {
    pass++;
  }
}

console.log('=== Backend Unit Tests ===\n');

// ── Sync guard: cópia verbatim deve ser idêntica ao server.js ─────────────────
console.log('[Sync guard] funções puras devem ser idênticas a backend/server.js');
{
  const testSelf = readFileSync(fileURLToPath(import.meta.url), 'utf8');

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
      .replace(/^export\s+/m, '')
      .replace(/\/\/[^\n]*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  for (const fnName of [
    'parseTemperature',
    'claudeAcceptsTemperature',
    'buildClaudeParams',
    'buildGeminiConfig',
    'parseHeadroom',
    'isLengthStop',
    'buildGeminiMessages',
    'parseDailyLimit',
    'createRequireAuth',
    'getSaoPauloDay',
    'isMasterEmail',
    'isValidRequestId',
    'cleanExpiredReservations',
    'createUsageLimit',
    'confirmUsage',
    'releaseUsage',
    'isProviderRateLimit',
    'geminiDailyResetHourBrasilia',
    'classifyProviderError',
    'shouldRetryProvider',
    'providerErrorEvent',
  ]) {
    const srcNorm  = normalize(extractFn(srcServer, fnName));
    const testNorm = normalize(extractFn(testSelf, fnName));
    const ok = srcNorm === testNorm;
    console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${fnName}`);
    if (ok) {
      pass++;
    } else {
      fail++;
      const diffAt = [...srcNorm].findIndex((c, i) => c !== testNorm[i]);
      console.log(`         diverge em posição ${diffAt}`);
      console.log(`         server: ...${srcNorm.slice(Math.max(0, diffAt - 20), diffAt + 40)}...`);
      console.log(`         test:   ...${testNorm.slice(Math.max(0, diffAt - 20), diffAt + 40)}...`);
    }
  }
}

// ── A1a: systemPrompt + 1 mensagem user ───────────────────────────────────────
console.log('\n[A1a] systemPrompt + 1 mensagem user');
{
  const { history, userText } = buildGeminiMessages([
    { role: 'user', content: 'Qual é o erro 49.XX.YZ?' },
  ]);
  check('history deve estar vazio (contents[0] será o userText)', history.length, 0);
  check('userText é a query do usuário', userText, 'Qual é o erro 49.XX.YZ?');
}

// ── A1b: histórico multi-turn correto ─────────────────────────────────────────
console.log('\n[A1b] histórico multi-turn (user → assistant → user)');
{
  const msgs = [
    { role: 'user',      content: 'Pergunta 1' },
    { role: 'assistant', content: 'Resposta 1' },
    { role: 'user',      content: 'Pergunta 2' },
  ];
  const { history, userText } = buildGeminiMessages(msgs);
  check('history tem 2 entradas',       history.length,   2);
  check('history[0].role === user',      history[0].role, 'user');
  check('history[1].role === model',     history[1].role, 'model');
  check('userText é a última mensagem',  userText,         'Pergunta 2');
}

// ── A1c: payload com leading model turn — prova comportamental ────────────────
// A API Gemini exige history[0].role === 'user' (retorna 400 se violado).
// Sem buildGeminiMessages: history[0] seria 'model' → rejeição certa.
// Com buildGeminiMessages: strip garante conformidade antes de qualquer chamada.
console.log('\n[A1c] leading model turn — ANTES produzia role=model / DEPOIS strip garante conformidade');
{
  const messagesComBug = [
    { role: 'assistant', content: 'Olá, como posso ajudar?' },
    { role: 'user',      content: 'O que é o erro SC285-00?' },
  ];

  // Código ANTIGO (sem strip): map + pop → history = [{role:'model',...}]
  const historyAntes = messagesComBug.map(m => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: m.content }],
  }));
  historyAntes.pop();
  check("ANTES: history[0].role seria 'model' (API Gemini rejeitaria com 400)",
    historyAntes[0].role, 'model');

  // Código NOVO: buildGeminiMessages faz o strip
  const { history: historyDepois, userText } = buildGeminiMessages(messagesComBug);
  check('DEPOIS: history stripped para vazio',                historyDepois.length, 0);
  check('DEPOIS: userText correto após strip',                userText, 'O que é o erro SC285-00?');
  check('DEPOIS: history vazio ou history[0].role===user (API aceita)',
    historyDepois.length === 0 || historyDepois[0].role === 'user', true);
}

// ── A1d: array vazio (edge case) ──────────────────────────────────────────────
console.log('\n[A1d] array de mensagens vazio (edge case)');
{
  const { history, userText } = buildGeminiMessages([]);
  check('history vazio', history.length, 0);
  check('userText vazio', userText, '');
}

// ── A1e: payload realista do contrato legado ───────────────────────────────────
// Prova: systemPrompt chega intacto em config.systemInstruction (@google/genai);
// history[0].role === 'user' → API aceita.
console.log('\n[A1e] payload realista do contrato legado (systemPrompt + histórico multi-turn)');
{
  const systemPrompt = [
    'Você é um assistente técnico especializado em impressoras HP E52645.',
    '\nTRECHOS DO MANUAL:\n\n[1]\n49.38.07 PRINTER ERROR\n',
    'Turn the product off then on. If the error persists, reseat the formatter.',
    '\n\nResponda baseando-se nos trechos acima.',
  ].join('');

  const messages = [
    { role: 'user',      content: 'O que significa o erro 49.38.07?' },
    { role: 'assistant', content: 'O erro 49.38.07 indica falha no formatter.' },
    { role: 'user',      content: 'Como resolver definitivamente?' },
  ];

  const { history, userText } = buildGeminiMessages(messages);

  check('history[0].role === user (contents[0] será user)',  history[0]?.role, 'user');
  check('history tem 2 entradas (multi-turn preservado)',    history.length,    2);
  check('userText é a última query (contents final = user)', userText, 'Como resolver definitivamente?');

  // Instanciar com @google/genai (SDK atual) e fake key — validação local
  const ai = new GoogleGenAI({ apiKey: 'fake-key-for-local-validation' });
  let session = null;
  let threw = false;
  try {
    session = ai.chats.create({
      model: 'gemini-2.5-flash',
      config: { systemInstruction: systemPrompt },
      history,
    });
  } catch (e) { threw = true; }
  check('ai.chats.create não lança erro com payload legado',       threw, false);
  // chat.config.systemInstruction acessível diretamente no novo SDK
  check('systemInstruction íntegro em chat.config (não descartado)',
    session?.config?.systemInstruction, systemPrompt);
}

// ── Resultado ─────────────────────────────────────────────────────────────────
console.log('\n[Config] DAILY_LIMIT aceita somente inteiro positivo');
{
  check('DAILY_LIMIT=5 usa 5', parseDailyLimit('5'), 5);
  check('DAILY_LIMIT ausente usa 10', parseDailyLimit(undefined), 10);
  check('DAILY_LIMIT=abc usa 10', parseDailyLimit('abc'), 10);
  check('DAILY_LIMIT=0 usa 10', parseDailyLimit('0'), 10);
  check('DAILY_LIMIT=-3 usa 10', parseDailyLimit('-3'), 10);
  check('DAILY_LIMIT decimal usa 10', parseDailyLimit('5.5'), 10);
}

console.log('\n[Auth] /chat exige Bearer válido e preserva o handler autenticado');
{
  const makeRes = () => ({
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });
  const expectedError = JSON.stringify(AUTH_ERROR);

  const missingRes = makeRes();
  let missingNext = 0;
  await createRequireAuth(null)(
    { headers: {} },
    missingRes,
    () => { missingNext++; }
  );
  check('auth não inicializada falha fechada com 401', missingRes.statusCode, 401);
  check('auth não inicializada retorna auth_required', JSON.stringify(missingRes.body), expectedError);
  check('auth não inicializada não chama handler', missingNext, 0);

  const invalidRes = makeRes();
  let invalidNext = 0;
  await createRequireAuth({ verifyIdToken: async () => { throw new Error('expired'); } })(
    { headers: { authorization: 'Bearer invalid-token' } },
    invalidRes,
    () => { invalidNext++; }
  );
  check('token inválido/expirado retorna 401', invalidRes.statusCode, 401);
  check('token inválido retorna auth_required', JSON.stringify(invalidRes.body), expectedError);
  check('token inválido não chama handler', invalidNext, 0);

  const validReq = { headers: { authorization: 'Bearer valid-token' } };
  const validRes = makeRes();
  let validNext = 0;
  await createRequireAuth({ verifyIdToken: async token => ({
    uid: `uid-for-${token}`,
    email: 'tecnico@example.com',
  }) })(
    validReq,
    validRes,
    () => { validNext++; }
  );
  check('token válido anexa uid', validReq.uid, 'uid-for-valid-token');
  check('token válido anexa email', validReq.email, 'tecnico@example.com');
  check('token válido segue para handler/SSE', validNext, 1);
  check('token válido não escreve resposta antecipada', validRes.statusCode, null);

  check('/chat usa auth e limite antes do handler',
    /app\.post\('\/chat',\s*requireAuth,\s*requireUsage,\s*async\s*\(req,\s*res\)/.test(srcServer), true);
  check('/providers continua público',
    /app\.get\('\/providers',\s*\(req,\s*res\)/.test(srcServer), true);
  check('SSE autenticado continua emitindo delta e done',
    srcServer.includes("type: 'delta'") && srcServer.includes("type: 'done'"), true);
}

console.log('\n[Usage] reserva, confirmação, estorno, retry, concorrência e expiração');
{
  const fieldValue = {
    serverTimestamp: () => ({ serverTimestamp: true }),
  };
  const makeFirestore = (initialData = {}) => {
    const state = {
      data: {
        ...initialData,
        requests: { ...(initialData.requests || {}) },
      },
      writes: 0,
    };
    let queue = Promise.resolve();
    const firestore = {
      state,
      collection: name => ({
        doc: id => ({ name, id }),
      }),
      runTransaction(callback) {
        const run = queue.then(() => callback({
          get: async () => ({
            exists: true,
            data: () => state.data,
          }),
          set: (ref, data) => {
            state.data = { ...state.data, ...data };
            state.writes++;
            state.ref = ref;
          },
        }));
        queue = run.catch(() => {});
        return run;
      },
    };
    return firestore;
  };
  const makeRes = () => ({
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });
  const reserve = async ({
    firestore,
    requestId,
    dailyLimit = 10,
    now = () => new Date('2026-06-29T12:00:00Z'),
    email = 'user@example.com',
  }) => {
    const req = { uid: 'uid-1', email, body: { requestId } };
    const res = makeRes();
    let next = 0;
    await createUsageLimit({
      firestore,
      fieldValue,
      masterEmail: 'master@example.com',
      dailyLimit,
      now,
    })(req, res, () => { next++; });
    return { req, res, next };
  };

  const firestore = makeFirestore();
  const success = await reserve({ firestore, requestId: 'request-success-0001' });
  check('reserva aceita sem subir used', success.req.usage.used, 0);
  check('reserva fica ativa', firestore.state.data.requests['request-success-0001'].state, 'reserved');
  const confirmedUsage = await confirmUsage(success.req.quotaReservation);
  check('sucesso completo confirma e conta 1', confirmedUsage.used, 1);
  check('request fica confirmado', firestore.state.data.requests['request-success-0001'].state, 'confirmed');

  const legacyFirestore = makeFirestore({ count: 3 });
  const legacy = await reserve({ firestore: legacyFirestore, requestId: 'request-legacy-00001' });
  check('contador legado count é preservado na migração', legacy.req.usage.used, 3);
  await releaseUsage(legacy.req.quotaReservation);

  const failed = await reserve({ firestore, requestId: 'request-failure-0001' });
  const releasedUsage = await releaseUsage(failed.req.quotaReservation);
  check('falha estorna sem subir used', releasedUsage.used, 1);
  check('reserva da falha é removida',
    Object.hasOwn(firestore.state.data.requests, 'request-failure-0001'), false);

  for (const [failure, requestId] of [
    ['provider error', 'request-provider-error'],
    ['backend 500', 'request-backend-5000'],
    ['stream cortado', 'request-stream-cut-01'],
    ['timeout', 'request-timeout-0001'],
  ]) {
    const attempt = await reserve({ firestore, requestId });
    const usageAfterFailure = await releaseUsage(attempt.req.quotaReservation);
    check(`${failure} estorna e mantém used`, usageAfterFailure.used, 1);
  }

  const retryOne = await reserve({ firestore, requestId: 'request-retry-000001' });
  const retryTwo = await reserve({ firestore, requestId: 'request-retry-000001' });
  check('retry reutiliza uma reserva',
    Object.keys(firestore.state.data.requests).filter(id => id === 'request-retry-000001').length, 1);
  check('retry registra duas tentativas ativas',
    firestore.state.data.requests['request-retry-000001'].attempts, 2);
  await releaseUsage(retryOne.req.quotaReservation);
  check('falha de uma tentativa preserva a outra',
    firestore.state.data.requests['request-retry-000001'].attempts, 1);
  const retryUsage = await confirmUsage(retryTwo.req.quotaReservation);
  check('retry que completa conta só uma vez', retryUsage.used, 2);
  const confirmedRetry = await reserve({ firestore, requestId: 'request-retry-000001' });
  const confirmedRetryUsage = await confirmUsage(confirmedRetry.req.quotaReservation);
  check('retry após confirmação continua idempotente', confirmedRetryUsage.used, 2);

  const concurrentFirestore = makeFirestore();
  const concurrent = await Promise.all([
    reserve({ firestore: concurrentFirestore, requestId: 'request-concurrent-01', dailyLimit: 2 }),
    reserve({ firestore: concurrentFirestore, requestId: 'request-concurrent-02', dailyLimit: 2 }),
    reserve({ firestore: concurrentFirestore, requestId: 'request-concurrent-03', dailyLimit: 2 }),
  ]);
  check('concorrência aceita somente duas reservas',
    concurrent.filter(result => result.next === 1).length, 2);
  check('concorrência bloqueia excedente com 429',
    concurrent.filter(result => result.res.statusCode === 429).length, 1);

  const expiredFirestore = makeFirestore({
    requests: {
      'request-expired-0001': {
        state: 'reserved',
        attempts: 1,
        expiresAtMs: 1000,
      },
    },
  });
  const afterExpiry = await reserve({
    firestore: expiredFirestore,
    requestId: 'request-after-expiry',
    dailyLimit: 1,
    now: () => new Date(2000),
  });
  check('reserva expirada libera vaga', afterExpiry.next, 1);
  check('reserva expirada é limpa',
    Object.hasOwn(expiredFirestore.state.data.requests, 'request-expired-0001'), false);

  const configuredFirestore = makeFirestore({ confirmed: 5 });
  const configured = await reserve({
    firestore: configuredFirestore,
    requestId: 'request-limit-five',
    dailyLimit: parseDailyLimit('5'),
  });
  check('DAILY_LIMIT=5 bloqueia após 5 sucessos', configured.res.statusCode, 429);

  const invalidRequest = await reserve({ firestore, requestId: 'short' });
  check('requestId inválido é rejeitado', invalidRequest.res.statusCode, 400);

  const master = await reserve({
    firestore: null,
    requestId: 'request-master-00001',
    email: 'MASTER@example.com',
  });
  check('mestre ignora limite e Firestore', master.next, 1);
  check('mestre recebe unlimited', master.req.usage.unlimited, true);

  check('23:59 em Brasília ainda é o dia anterior',
    getSaoPauloDay(new Date('2026-06-29T02:59:59Z')), '2026-06-28');
  check('00:00 em Brasília inicia novo dia',
    getSaoPauloDay(new Date('2026-06-29T03:00:00Z')), '2026-06-29');
  check('email mestre é case-insensitive',
    isMasterEmail('Maycon@Example.com', 'maycon@example.com'), true);
  check('rota confirma no sucesso e estorna no catch',
    srcServer.includes('await confirmUsage(req.quotaReservation)')
      && srcServer.includes('await releaseUsage(req.quotaReservation)'), true);
  check('desconexão antes de completar entra no estorno',
    srcServer.includes('client_disconnected_before_completion')
      && srcServer.includes("res.on('close'"), true);
}


console.log('\n[Falhas da IA] classificação, nova tentativa, mensagens em português, hora do limite diário');
{
  const checkObj = (label, result, expected) => check(label, JSON.stringify(result), JSON.stringify(expected));
  const extractFnSrc = name => srcServer.slice(srcServer.indexOf(`function ${name}(`), srcServer.indexOf('async function callClaude('));
  // Constantes iguais às do server.js
  for (const c of [
    "const EMPTY_RESPONSE_MESSAGE = 'A IA não gerou resposta — tente de novo.';",
    "const RATE_LIMIT_MESSAGE = 'Serviço de IA temporariamente indisponível. Tente em instantes.';",
    "const PROVIDER_NAMES = { gemini: 'Gemini', claude: 'Claude', 'claude-opus': 'Claude', openai: 'OpenAI' };",
    'const CHAT_RETRY_DELAY_MS = 1000;',
  ]) check(`server.js: ${c.slice(0, 60)}`, srcServer.includes(c), true);

  // Hora calculada: meia-noite do Pacífico em Brasília
  check('limite diário volta às 5h em dezembro (horário padrão dos EUA)', geminiDailyResetHourBrasilia(new Date('2026-12-15T09:53:00Z')), 5);
  check('limite diário volta às 4h em julho (horário de verão dos EUA)', geminiDailyResetHourBrasilia(new Date('2026-07-15T12:00:00Z')), 4);
  check('às 23h de Brasília em dezembro: ainda 5h (dia seguinte)', geminiDailyResetHourBrasilia(new Date('2026-12-16T02:00:00Z')), 5);
  check('dia da mudança para o horário de verão nos EUA (08/03/2026): 4h', geminiDailyResetHourBrasilia(new Date('2026-03-08T12:00:00Z')), 4);
  check('dia da volta ao horário padrão nos EUA (01/11/2026): 5h', geminiDailyResetHourBrasilia(new Date('2026-11-01T12:00:00Z')), 5);
  check('mensagem PerDay usa a hora calculada (julho → 4h)',
    providerErrorEvent('quota_day', 'gemini', 0, new Date('2026-07-15T12:00:00Z')).message,
    'O limite grátis do Gemini acabou por hoje. Volta às 4h (horário de Brasília). Até lá, use o Claude.');
  check('mensagem PerDay em dezembro → 5h',
    providerErrorEvent('quota_day', 'gemini', 0, new Date('2026-12-15T09:53:00Z')).message,
    'O limite grátis do Gemini acabou por hoje. Volta às 5h (horário de Brasília). Até lá, use o Claude.');
  check('texto da mensagem não tem a hora fixa', /Volta às 5h|Volta às 4h/.test(extractFnSrc('providerErrorEvent')), false);

  // Classificador
  const quota = id => ({ status: 429, message: `{"error":{"code":429,"details":[{"violations":[{"quotaId":"${id}"}]}]}}` });
  const C = [
    ['429 PerDay', quota('GenerateRequestsPerDayPerProjectPerModel-FreeTier'), 'quota_day'],
    ['429 PerMinute', quota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier'), 'quota_minute'],
    ['429 sem quotaId', { status: 429, message: 'Resource has been exhausted' }, 'rate_limit'],
    ['Incomplete JSON segment', new Error('Incomplete JSON segment at the end'), 'transient'],
    ['conexão cortada (terminated)', new TypeError('terminated'), 'transient'],
    ['HTTP 503', { status: 503, message: '{"error":{"code":503,"status":"UNAVAILABLE"}}' }, 'transient'],
    ['HTTP 500', { status: 500, message: 'internal' }, 'transient'],
    ['Claude 529 overloaded', { status: 529, message: '529 overloaded_error' }, 'transient'],
    ['Claude overloaded no stream (sem status)', new Error('{"type":"error","error":{"type":"overloaded_error"}}'), 'transient'],
    ['stream sem finishReason', Object.assign(new Error('gemini_stream_without_finish_reason'), { code: 'stream_interrupted' }), 'transient'],
    ['HTTP 400', { status: 400, message: 'INVALID_ARGUMENT' }, 'other'],
    ['HTTP 404 com "overloaded" no texto continua 4xx', { status: 404, message: 'overloaded' }, 'other'],
    ['HTTP 401', { status: 401, message: 'unauthorized' }, 'not_configured'],
    ['chave ausente', new Error('GEMINI_API_KEY is not set'), 'not_configured'],
    ['resposta vazia', Object.assign(new Error('x'), { code: 'empty_response' }), 'empty'],
    ['app desconectou', Object.assign(new Error('x'), { code: 'client_disconnected' }), 'disconnected'],
    ['erro desconhecido', new Error('algo estranho'), 'other'],
  ];
  for (const [label, err, kind] of C) check(`classifica: ${label} → ${kind}`, classifyProviderError(err), kind);

  // Nova tentativa: só 1, só passageira, só sem texto, só com o app conectado; Claude só erro dentro do stream
  const base = { kind: 'transient', err: new Error('Incomplete JSON segment at the end'), provider: 'gemini', attempt: 1, sentChars: 0, disconnected: false };
  check('tenta de novo: Gemini passageira, sem texto, 1ª tentativa', shouldRetryProvider(base), true);
  check('não tenta uma 3ª vez (attempt 2)', shouldRetryProvider({ ...base, attempt: 2 }), false);
  check('não tenta depois de texto', shouldRetryProvider({ ...base, sentChars: 5 }), false);
  check('não tenta com o app desconectado', shouldRetryProvider({ ...base, disconnected: true }), false);
  for (const kind of ['quota_day', 'quota_minute', 'rate_limit', 'other', 'not_configured', 'empty', 'disconnected'])
    check(`não tenta: ${kind}`, shouldRetryProvider({ ...base, kind }), false);
  check('Gemini HTTP 503: tenta de novo (o SDK do Gemini não repete)', shouldRetryProvider({ ...base, err: { status: 503 } }), true);
  check('Claude HTTP 529: não tenta (o SDK do Claude já repete)', shouldRetryProvider({ ...base, provider: 'claude', err: { status: 529 } }), false);
  check('Claude erro dentro do stream: tenta de novo', shouldRetryProvider({ ...base, provider: 'claude' }), true);

  // Mensagens ao app: sempre português, nunca o texto cru
  const ev = (kind, provider = 'gemini', sent = 0) => providerErrorEvent(kind, provider, sent);
  checkObj('passageira sem texto (Gemini)', ev('transient'), { status: 503, error: 'provider_unavailable', message: 'O Gemini não conseguiu responder agora — tente de novo.' });
  check('passageira sem texto (Claude Opus)', ev('transient', 'claude-opus').message, 'O Claude não conseguiu responder agora — tente de novo.');
  checkObj('qualquer falha depois de texto → interrompida', ev('other', 'gemini', 10), { status: 502, error: 'provider_interrupted', message: 'O Gemini interrompeu a resposta — tente de novo.' });
  checkObj('PerMinute', ev('quota_minute'), { status: 429, error: 'provider_quota_minute', message: 'Muitas perguntas seguidas no Gemini. Espere 1 minuto e tente de novo.' });
  checkObj('429 sem quotaId → mensagem genérica de limite que já existia', ev('rate_limit'), { status: 429, error: 'provider_rate_limit', message: 'Serviço de IA temporariamente indisponível. Tente em instantes.' });
  checkObj('vazia → empty_response de antes', ev('empty'), { status: 502, error: 'empty_response', message: 'A IA não gerou resposta — tente de novo.' });
  check('não configurado', ev('not_configured').message, 'O Gemini não está configurado no servidor. Troque o modelo de IA no menu.');
  checkObj('outros → genérica em português', ev('other'), { status: 500, error: 'provider_failed', message: 'Não foi possível obter a resposta do Gemini — tente de novo.' });
  check('provider desconhecido → "provedor de IA"', ev('transient', 'xyz').message, 'O provedor de IA não conseguiu responder agora — tente de novo.');

  // Rota: D só no Gemini, regra "nenhum pedaço"; nova tentativa com ": retry"; texto cru só no log
  check('D: só Gemini e sem finishReason em nenhum pedaço', srcServer.includes("if (provider === 'gemini' && !result.stopReason) {") && srcServer.includes('if (reason) stopReason = reason;'), true);
  check('nova tentativa escreve ": retry" antes de esperar', srcServer.includes("res.write(': retry\\n\\n');"), true);
  check('catch manda ao app o message do providerErrorEvent (não err.message)',
    srcServer.includes('const { status, error, message } = providerErrorEvent(kind, provider, sentChars);'), true);
}

console.log('\n[Provider 429] cota global não é mascarada como erro genérico');
{
  check('status 429 é reconhecido', isProviderRateLimit({ status: 429 }), true);
  check('RESOURCE_EXHAUSTED é reconhecido',
    isProviderRateLimit({ message: 'RESOURCE_EXHAUSTED: quota exceeded' }), true);
  check('erro comum não é classificado como 429',
    isProviderRateLimit({ status: 500, message: 'internal error' }), false);
  check('SSE inclui uso e provider_rate_limit',
    srcServer.includes("type: 'usage'") && srcServer.includes("'provider_rate_limit'"), true);
}

// ── Temperature: constante do servidor + payload HTTP real gerado por cada SDK ─
// Sem chave de API: fetch interceptado captura o corpo da requisição e aborta.
console.log('\n[Temperature] AI_TEMPERATURE = 0.2 entra no payload de Claude e Gemini');
{
  check('server.js lê AI_TEMPERATURE do ambiente', srcServer.includes('const AI_TEMPERATURE = parseTemperature(process.env.AI_TEMPERATURE);'), true);
  check('padrão (env ausente) = 0.2', parseTemperature(undefined), 0.2);
  check('env vazia = 0.2', parseTemperature(''), 0.2);
  check('AI_TEMPERATURE=off desliga (null)', parseTemperature('off'), null);
  check('AI_TEMPERATURE=0.5 respeitado', parseTemperature('0.5'), 0.5);
  check('valor inválido/fora de 0..1 volta para 0.2', [parseTemperature('abc'), parseTemperature('1.5')].join(), '0.2,0.2');
  check('callClaude usa buildClaudeParams', srcServer.includes('client.messages.stream(buildClaudeParams('), true);
  check('callGemini usa buildGeminiConfig com o max_tokens do pedido', srcServer.includes('config: buildGeminiConfig(systemPrompt, maxTokens)'), true);

  const captured = {};
  const capture = name => async (url, init) => {
    captured[name] = { url: String(url), body: JSON.parse(init.body) };
    throw new Error('captured-no-network');
  };

  const { default: Anthropic } = await import(resolve(BACKEND_ROOT, 'node_modules/@anthropic-ai/sdk/index.mjs'));
  const claude = new Anthropic({ apiKey: 'fake-key-for-local-validation', fetch: capture('claude'), maxRetries: 0 });
  try {
    const stream = claude.messages.stream(buildClaudeParams('SYS', [{ role: 'user', content: 'oi' }], 3072));
    await stream.finalMessage();
  } catch {}
  check('Claude: corpo HTTP tem temperature 0.2', captured.claude?.body?.temperature, 0.2);
  check('Claude: corpo HTTP mantém system e stream', captured.claude?.body?.system === 'SYS' && captured.claude?.body?.stream === true, true);

  const realFetch = globalThis.fetch;
  globalThis.fetch = capture('gemini');
  try {
    const ai = new GoogleGenAI({ apiKey: 'fake-key-for-local-validation' });
    const chat = ai.chats.create({ model: 'gemini-2.5-flash', config: buildGeminiConfig('SYS'), history: [] });
    const s = await chat.sendMessageStream({ message: 'oi' });
    for await (const _ of s) { /* noop */ }
  } catch {} finally { globalThis.fetch = realFetch; }
  check('Gemini: corpo HTTP tem generationConfig.temperature 0.2', captured.gemini?.body?.generationConfig?.temperature, 0.2);
  check('Gemini: systemInstruction preservado no corpo', JSON.stringify(captured.gemini?.body?.systemInstruction || '').includes('SYS'), true);

  // Allowlist fail-safe: corpo HTTP real por modelo (dentro → COM temperature; fora → SEM)
  const bodyFor = async model => {
    delete captured.claude;
    try { await claude.messages.stream(buildClaudeParams('SYS', [{ role: 'user', content: 'oi' }], 3072, model)).finalMessage(); } catch {}
    return captured.claude?.body;
  };
  for (const model of ['claude-haiku-4-5-20251001', 'claude-haiku-4-5', 'claude-sonnet-4-6', 'claude-sonnet-4-5-20250929']) {
    const b = await bodyFor(model);
    check(`allowlist: ${model} → corpo HTTP COM temperature 0.2`, b?.model === model && b?.temperature, 0.2);
  }
  for (const model of ['claude-opus-4-8', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-sonnet-4-60', 'claude-3-haiku-20240307']) {
    const b = await bodyFor(model);
    check(`fora da allowlist: ${model} → corpo HTTP SEM temperature`, !!b && b.model === model && !('temperature' in b), true);
  }

  // Chave de desligar: AI_TEMPERATURE=off → parâmetro some do corpo HTTP do Claude
  AI_TEMPERATURE = parseTemperature('off');
  delete captured.claude;
  try { await claude.messages.stream(buildClaudeParams('SYS', [{ role: 'user', content: 'oi' }], 3072)).finalMessage(); } catch {}
  check('AI_TEMPERATURE=off: corpo HTTP do Claude sem temperature', !!captured.claude && !('temperature' in captured.claude.body), true);
  check('AI_TEMPERATURE=off: config do Gemini sem temperature', 'temperature' in buildGeminiConfig('SYS'), false);
  AI_TEMPERATURE = parseTemperature(undefined);
}

// ── FORMAT_INSTRUCTION: regras de fidelidade (seções, SP só Ricoh, Complemento, trecho cortado) ─
console.log('\n[FORMAT_INSTRUCTION] regras de fidelidade presentes no servidor');
{
  const m = srcServer.match(/const FORMAT_INSTRUCTION = ([\s\S]*?);\n/);
  const fi = m ? eval(m[1]) : '';
  check('seções só quando os trechos sustentam', fi.includes('apenas as seções que os trechos sustentam') && fi.includes('Omita as seções'), true);
  check('SP só para Ricoh; HP não usa SP', fi.includes('SP (Service Program) só existe na Ricoh') && fi.includes('equipamentos HP não usam SP'), true);
  check('Complemento proibido para números específicos', fi.includes('É PROIBIDO dar, mesmo como (Complemento), números específicos') && fi.includes('Esse número não consta no manual deste equipamento.'), true);
  check('trecho cortado com "…" não é completado', fi.includes('Trechos que terminam em "…" estão incompletos') && fi.includes('Não complete de memória'), true);
  check('não exige mais as 5 seções fixas', !fi.includes('com seções (Defeito, Causas'), true);
  // Orçamento: regra nova só entra tirando outra (ou com decisão explícita do revisor).
  check(`orçamento: FORMAT_INSTRUCTION com até 5000 caracteres (hoje ${fi.length})`, fi.length > 3000 && fi.length <= 5000, true);
  check('FORMAT_INSTRUCTION aplicado a todo systemPrompt (depois da anotação das peças)', srcServer.includes('systemPrompt = annotateParts(systemPrompt, req.body.manualId, undefined, { removeOther: true }) + FORMAT_INSTRUCTION;'), true);

  // Brevidade e proibições novas (roteiro "antes": respostas enormes e invenção)
  const RULES = {
    'só o que foi perguntado, curto e direto': 'Responda só o que foi perguntado, de forma curta e direta',
    'sem introdução': 'Sem introdução (ex.: "Como técnico especialista..."',
    'sem resumo no fim': 'sem resumo no fim',
    'sem oferecer ajuda extra': 'sem oferecer ajuda extra',
    'sem pedir mais dados (exceto conferir o código)': 'sem pedir mais dados ao usuário (exceto pedir para conferir o código digitado)',
    'sem caixas desenhadas': 'Não use caixas desenhadas com caracteres',
    'sem emojis/checklists/fluxogramas': 'emojis, checklists, fluxogramas',
    'sem tabelas de severidade/frequência/eficácia': 'tabelas de severidade, frequência ou eficácia',
    'sem "possíveis interpretações"': 'seções de "possíveis interpretações"',
    'sem repetir informação': 'Não repita a mesma informação',
    'código encontrado: 1ª linha = código + descrição original + tradução': 'a primeira linha é o código, a descrição original do manual e a tradução entre parênteses',
    'procedimento do manual vai completo, traduzido': 'O procedimento do manual vai completo, traduzido',
    'sem procedimento: até ~8 linhas': 'resposta curta, de até cerca de 8 linhas',
    'não localizado: no máximo 3 linhas': 'Código não localizado: no máximo 3 linhas',
    'proibido: porcentagens/estatísticas': 'porcentagens e estatísticas',
    'proibido: números de página': 'números de página',
    'proibido: caminhos de menu': 'caminhos de menu',
    'proibido: faixas de SP': 'faixas de SP (ex.: "SP3-7xx")',
    'proibido: códigos alternativos': 'códigos alternativos (ex.: "pode ser o código X")',
    'proibido: tabelas de famílias de códigos': 'tabelas ou listas de famílias de códigos',
    'citação exata SÓ para códigos/números/nomes, com o nome da peça do trecho': 'A cópia exata vale só para códigos, part numbers, números e valores de SP, nomes de peças, placas, conectores e sinais, e menus: escreva como no trecho, junto com o nome da peça ou função que aparece com o número. Nunca associe um número a outra peça ou função. O restante do texto do trecho vai só em português, sem o original ao lado.',
    'idioma: sempre português do Brasil': '- Responda sempre em português do Brasil.',
    'só a 1ª linha leva o original; o resto só em português, sem "inglês (tradução)"': 'Só a primeira linha leva o texto original do manual: "<código> <descrição do manual> (<tradução>)". Em todas as outras linhas (descrição, causas, passos, observações) escreva só em português: não copie a frase em inglês e não ponha tradução entre parênteses',
    'exemplo errado/certo do formato': '(errado: "Controller stalled (Controlador travado)"; certo: "Controlador travado")',
    'nomes de peças/placas/conectores/sinais ficam como no manual, sem parênteses': 'Ficam exatamente como no manual, sem traduzir e sem tradução entre parênteses: códigos, part numbers, números e valores de SP, nomes de peças, placas, conectores e sinais (ex.: "Reconecte os conectores entre a Imaging IOB e a ID Chip Contact Board.").',
    'só menu leva tradução entre parênteses (decisão C); causa, descrição e passo nunca; menu em português fica igual': '- Só nome e caminho de menu levam tradução entre parênteses, como no manual (ex.: "Manage Supplies (Gerenciar suprimentos)"); causa, descrição e passo, nunca. Menu em português fica igual.',
    'procedimento: ligar/página de teste/zerar contador são de DEPOIS do serviço; "After performing service" vai no fim': '- Procedimento: passos na ordem; no fim, os de DEPOIS do serviço (ligar, página de teste, zerar contador): o bloco "After performing service" vai no fim, mesmo que venha antes nos trechos.',
    'texto simples, sem markdown': 'Texto simples, sem markdown: não use **, __, #, ##, crases nem tabelas.',
    'títulos curtos em linha própria; listas com • ou números': 'Títulos curtos em linha própria (ex.: "Causas:", "Solução:"); listas com • ou com números (1., 2., 3.).',
    'precedência sobre idioma/formato de instruções anteriores': 'Se alguma instrução anterior pedir outro idioma ou formato (inclusive copiar o texto do manual como está ou usar markdown), siga estas regras.',
    'responde só à última mensagem; histórico só contexto': 'Responda somente à última mensagem do usuário; use o histórico apenas como contexto.',
    'seção de recuperação e ajustes pós-reparo (SPs)': 'verificação de recuperação e ajustes após o reparo (SPs)',
    'não preenche seção com suposições': 'não preencha seção com suposições.',
  };
  for (const [label, text] of Object.entries(RULES)) check(`regra: ${label}`, fi.includes(text), true);
  check('não localizado: sugere o service manual em PDF na aba Manuais', fi.includes('sugira consultar o service manual (PDF na aba Manuais). Nada além disso.'), true);
  check('sem "manual físico" (o técnico consulta o PDF no app)', /manual f[ií]sico/.test(fi), false);
  check('não incentiva mais tabelas ("Use tabelas onde couber")', fi.includes('Use tabelas onde couber'), false);
  check('regra da série saiu do FORMAT_INSTRUCTION (mora só na linha da série do part_annotate.js)', /Série \(ex\.:/.test(fi) || fi.includes('grupo por grupo'), false);
  check('regra antiga de cópia literal ("copie exatamente como está") removida', fi.includes('copie exatamente como está'), false);
  // Formato só em português (decisão do Maycon): nenhuma regra antiga que permita o original fora da 1ª linha
  check('regra antiga "Traduza para o português a descrição…" removida', fi.includes('Traduza para o português a descrição do código'), false);
  check('regra antiga "O restante … vai traduzido para o português." removida', fi.includes('O restante do texto do trecho vai traduzido para o português.'), false);
  check('o padrão "(<tradução>)" aparece só na regra da 1ª linha (2 vezes: IDIOMA e TAMANHO)', (fi.match(/\(<tradução>\)/g) || []).length, 2);
  check('IDIOMA vem antes de PRECEDÊNCIA e a regra de idioma fica na seção IDIOMA',
    fi.indexOf('IDIOMA:') < fi.indexOf('Só a primeira linha leva o texto original') && fi.indexOf('Só a primeira linha leva o texto original') < fi.indexOf('FORMATO (o app mostra texto puro):'), true);
  check('PRECEDÊNCIA é a última seção do FORMAT_INSTRUCTION (vem depois do prompt do app)',
    fi.trimEnd().split('\n').slice(-2)[0] === 'PRECEDÊNCIA:', true);
  // Nenhum pedido de markdown no servidor: a única menção a markdown/negrito/tabela é a proibição
  const askMarkdown = srcServer.split('\n').filter(l => /markdown|negrito|\*\*\S|\btabela/i.test(l) &&
    !l.includes('Texto simples, sem markdown: não use **') && !l.includes('tabelas de severidade') &&
    !l.includes('tabelas ou listas de famílias de códigos') && !l.includes('siga estas regras.') && !/^\s*\/\//.test(l));
  check('servidor sem pedido de markdown/tabela fora das proibições', askMarkdown.join(' | '), '');
  check('FORMAT_INSTRUCTION somado antes de escolher o provider',
    srcServer.indexOf('+ FORMAT_INSTRUCTION;') > 0 &&
    srcServer.indexOf('+ FORMAT_INSTRUCTION;') < srcServer.indexOf("if (provider === 'claude' || provider === 'claude-opus')"), true);

  // Corpo HTTP real dos dois providers leva todas as regras (sem rede: fetch capturado)
  const sys = 'PROMPT DO EQUIPAMENTO' + fi;
  const cap = {};
  const grab = name => async (url, init) => { cap[name] = JSON.parse(init.body); throw new Error('captured-no-network'); };
  const { default: Anthropic } = await import(resolve(BACKEND_ROOT, 'node_modules/@anthropic-ai/sdk/index.mjs'));
  const claudeFI = new Anthropic({ apiKey: 'fake-key-for-local-validation', fetch: grab('claude'), maxRetries: 0 });
  try { await claudeFI.messages.stream(buildClaudeParams(sys, [{ role: 'user', content: 'oi' }], 3072)).finalMessage(); } catch {}
  const realFetchFI = globalThis.fetch;
  globalThis.fetch = grab('gemini');
  try {
    const ai = new GoogleGenAI({ apiKey: 'fake-key-for-local-validation' });
    const s = await ai.chats.create({ model: 'gemini-2.5-flash', config: buildGeminiConfig(sys), history: [] }).sendMessageStream({ message: 'oi' });
    for await (const _ of s) { /* noop */ }
  } catch {} finally { globalThis.fetch = realFetchFI; }
  const claudeSys = String(cap.claude?.system || '');
  const geminiSys = JSON.stringify(cap.gemini?.systemInstruction || '');
  const missing = prov => Object.values(RULES).filter(r => !(prov === 'claude' ? claudeSys.includes(r) : geminiSys.includes(JSON.stringify(r).slice(1, -1))));
  check('Claude: corpo HTTP tem todas as regras novas', missing('claude').join(' | '), '');
  check('Gemini: corpo HTTP tem todas as regras novas', missing('gemini').join(' | '), '');
}

// ── Cauda do stream do Gemini (PR1: erro real por trás do "Incomplete JSON") ──
// Roda o código REAL do server.js (extraído do arquivo, não copiado) com um fetch falso
// por baixo: nada sai para a rede.
console.log('\n[Cauda do Gemini] embrulho do fetch só no callGemini e só no host do Gemini');
{
  const { AsyncLocalStorage } = await import('node:async_hooks');
  const fnSrc = name => {
    const start = srcServer.search(new RegExp(`function\\s+${name}\\b`));
    if (start === -1) throw new Error(`${name} não achada no server.js`);
    let depth = 0, i = srcServer.indexOf('{', start);
    for (; i < srcServer.length; i++) {
      if (srcServer[i] === '{') depth++;
      else if (srcServer[i] === '}' && --depth === 0) break;
    }
    return srcServer.slice(start, i + 1);
  };
  const constOf = name => (new RegExp(`const ${name} = ([^;]+);`).exec(srcServer) || [])[1];
  const enc = s => new TextEncoder().encode(s);
  const calls = [];
  let nextBody = null;
  let cancelReason;
  const baseFetch = async (input) => {
    calls.push(String(input));
    const parts = nextBody || [enc('ok')];
    return new Response(new ReadableStream({
      async pull(c) { if (!parts.length) { c.close(); return; } const p = parts.shift(); if (p instanceof Error) c.error(p); else c.enqueue(p); },
      cancel(r) { cancelReason = r; },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const sandboxGlobal = { fetch: baseFetch };
  const factory = new Function('globalThis', 'AsyncLocalStorage', 'Buffer', 'TransformStream', 'Response', 'URL', `
    const GEMINI_HOST = ${constOf('GEMINI_HOST')};
    const GEMINI_TAIL_BYTES = ${constOf('GEMINI_TAIL_BYTES')};
    const GEMINI_REST_LOG_CHARS = ${constOf('GEMINI_REST_LOG_CHARS')};
    const geminiTapScope = new AsyncLocalStorage();
    ${fnSrc('createTailTap')}
    ${fnSrc('installGeminiTailTap')}
    ${fnSrc('describeGeminiRest')}
    return { geminiTapScope, createTailTap, installGeminiTailTap, describeGeminiRest, GEMINI_TAIL_BYTES };`);
  const T = factory(sandboxGlobal, AsyncLocalStorage, Buffer, TransformStream, Response, URL);
  T.installGeminiTailTap();
  const wrapped = sandboxGlobal.fetch;
  T.installGeminiTailTap();
  check('instalar 2× não embrulha 2× (mesma função)', sandboxGlobal.fetch === wrapped && wrapped.geminiTailTap === true, true);
  check('server.js instala o embrulho uma vez, no carregamento', (srcServer.match(/^installGeminiTailTap\(\);$/gm) || []).length, 1);
  check('callGemini roda o SDK dentro do escopo (geminiTapScope.run)', /await geminiTapScope\.run\(scope, async \(\) => \{\s*const chat = ai\.chats\.create/.test(srcServer), true);

  const readAll = async res => Buffer.concat(await (async () => { const out = []; for await (const c of res.body) out.push(Buffer.from(c)); return out; })());
  const G = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse';

  // Fora do callGemini: a MESMA resposta (objeto idêntico), para qualquer host.
  const others = ['https://api.anthropic.com/v1/messages', 'https://firestore.googleapis.com/v1/projects/x',
    'https://identitytoolkit.googleapis.com/v1/x', 'https://raw.githubusercontent.com/a/b/main/x.json', G];
  let identical = 0;
  {
    let underlying; const s = { fetch: async i => (underlying = await baseFetch(i)) };
    factory(s, AsyncLocalStorage, Buffer, TransformStream, Response, URL).installGeminiTailTap();
    for (const u of others) { const r = await s.fetch(u); if (r === underlying) identical++; }
  }
  check('fora do callGemini: Anthropic, Firebase, GitHub e até o Google recebem a resposta original (mesmo objeto)', identical, others.length);

  // Dentro do callGemini, outro host: também intocado.
  {
    let underlying; const s = { fetch: async i => (underlying = await baseFetch(i)) };
    const T3 = factory(s, AsyncLocalStorage, Buffer, TransformStream, Response, URL); T3.installGeminiTailTap();
    let same = 0;
    for (const u of others.slice(0, 4)) {
      await T3.geminiTapScope.run({ tap: null }, async () => { const r = await s.fetch(u); if (r === underlying) same++; });
    }
    check('dentro do callGemini, outros hosts (Anthropic/Firebase/GitHub): resposta original, sem cauda', same, 4);
  }

  // Dentro do callGemini, host do Gemini: bytes iguais e cauda = últimos 2048 bytes.
  {
    const big = Array.from({ length: 1000 }, (_, i) => enc(`data: {"candidates":[{"content":{"parts":[{"text":"pedaço ${i} ${'x'.repeat(5000)}"}]}}]}\r\n\r\n`));
    const expected = Buffer.concat(big.map(b => Buffer.from(b)));
    nextBody = big.slice();
    const scope = { tap: null };
    let maxTail = 0, got;
    await T.geminiTapScope.run(scope, async () => {
      const r = await sandboxGlobal.fetch(G);
      const out = [];
      for await (const c of r.body) { out.push(Buffer.from(c)); maxTail = Math.max(maxTail, scope.tap.tail().length); }
      got = Buffer.concat(out);
    });
    check(`resposta grande (${(expected.length / 1e6).toFixed(1)} MB em 1000 pedaços): o SDK recebe os mesmos bytes`, got.equals(expected), true);
    check('memória limitada: a cauda nunca passa de 2048 bytes durante a leitura', maxTail <= T.GEMINI_TAIL_BYTES && maxTail === 2048, true);
    check('cauda = exatamente os últimos 2048 bytes', scope.tap.tail().equals(expected.subarray(expected.length - 2048)), true);
    const backing = scope.tap.tail().buffer.byteLength;
    check('cauda não segura o buffer grande por trás (cópia própria)', backing <= 8192, true);
  }
  {
    // Um único pedaço de 3 MB
    nextBody = [new Uint8Array(3 * 1024 * 1024).fill(97)];
    const scope = { tap: null };
    await T.geminiTapScope.run(scope, async () => { await readAll(await sandboxGlobal.fetch(G)); });
    check('pedaço único de 3 MB: cauda = 2048 bytes', scope.tap.tail().length, 2048);
  }

  // Cancelamento: quem lê cancela → o stream de origem é cancelado (sem leitura pendurada).
  {
    cancelReason = undefined;
    nextBody = [enc('data: {"a":1}\r\n\r\n'), enc('data: {"a":2}\r\n\r\n'), enc('data: {"a":3}\r\n\r\n')];
    await T.geminiTapScope.run({ tap: null }, async () => {
      const r = await sandboxGlobal.fetch(G);
      const reader = r.body.getReader();
      await reader.read();
      await reader.cancel(new Error('app desconectou'));
    });
    await new Promise(res => setTimeout(res, 10));
    check('cancelar a leitura cancela o stream de origem (mesmo motivo)', cancelReason?.message, 'app desconectou');
  }
  // Erro de rede no meio: chega igual ao SDK (a classificação "terminated" continua valendo).
  {
    nextBody = [enc('data: {"a":1}\r\n\r\n'), new TypeError('terminated')];
    let caught;
    await T.geminiTapScope.run({ tap: null }, async () => {
      try { await readAll(await sandboxGlobal.fetch(G)); } catch (e) { caught = e; }
    });
    check('conexão cortada: o mesmo erro (TypeError "terminated") chega a quem lê', `${caught?.name}:${caught?.message}`, 'TypeError:terminated');
  }

  // SDK real (@google/genai) por cima do embrulho: mesmo erro e mesmo texto de antes.
  {
    const realFetch = globalThis.fetch;
    const runSdk = async parts => {
      nextBody = parts.map(p => (p instanceof Error ? p : enc(p)));
      const scope = { tap: null }; let text = ''; let err = null;
      globalThis.fetch = (...a) => sandboxGlobal.fetch(...a);
      try {
        await T.geminiTapScope.run(scope, async () => {
          const ai = new GoogleGenAI({ apiKey: 'fake-key-for-local-validation' });
          const s = await ai.chats.create({ model: 'gemini-2.5-flash', history: [] }).sendMessageStream({ message: 'oi' });
          for await (const c of s) text += c.text || '';
        });
      } catch (e) { err = e; } finally { globalThis.fetch = realFetch; }
      return { text, err, scope };
    };
    const okText = 'data: {"candidates":[{"content":{"parts":[{"text":"Passo 1. "}],"role":"model"},"index":0}]}\r\n\r\n';
    const G503 = '{"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}';
    const a = await runSdk([okText, G503.slice(0, 30), G503.slice(30)]);
    const rest = T.describeGeminiRest(a.scope.tap.tail().toString('utf8'), false);
    check('SDK real: texto antes da quebra chega igual', a.text, 'Passo 1. ');
    check('SDK real: o erro continua "Incomplete JSON segment at the end"', a.err?.message, 'Incomplete JSON segment at the end');
    check('cauda mostra o erro real do Google', rest, ` restLen=${G503.length} startsWithData=não rest=${G503}`);
    const PARTIAL = 'data: {"candidates":[{"content":{"parts":[{"text":"Pas';
    const b = await runSdk([okText, PARTIAL]);
    const restB = T.describeGeminiRest(b.scope.tap.tail().toString('utf8'), false);
    check('pedaço de resposta cortado: só tamanho, sem o texto', restB, ` restLen=${PARTIAL.length} startsWithData=sim`);
  }

  // describeGeminiRest (pura)
  const D = T.describeGeminiRest;
  check('rest vazio (stream terminou no delimitador)', D('data: {"a":1}\r\n\r\n', false), ' restLen=0 startsWithData=não');
  check('JSON de erro longo: corta em 300 caracteres',
    D(`data: {"a":1}\n\n{"error":{"code":500,"message":"${'m'.repeat(600)}"}}`, false).split(' rest=')[1].length, 300);
  check('texto da resposta que contém "error": (escapado) NÃO é logado',
    D('data: {"candidates":[{"content":{"parts":[{"text":"o campo \\"error\\": aparece', false).includes(' rest='), false);
  check('erro misturado com "candidates" NÃO é logado',
    D('data: {"candidates":[],"error":{"code":500}', false).includes(' rest='), false);
  check('sem delimitador e cauda cheia → restLen com "+" (resto maior que a cauda)',
    D('x'.repeat(2048), true), ' restLen=2048+ startsWithData=não');
  check('quebras de linha do JSON de erro viram espaço (1 linha de log)',
    D('data: {}\n\n{\n  "error": {\n    "code": 503\n  }\n}\n', false), ` restLen=${'{\n  "error": {\n    "code": 503\n  }\n}\n'.length} startsWithData=não rest={ "error": { "code": 503 } }`);
  check('só no "Incomplete JSON": callGemini testa a mensagem antes de descrever a cauda',
    srcServer.includes("if (scope.tap && /Incomplete JSON segment/.test(String(e.message))) {"), true);
}

// ── CORS (W0): só o site + o app (sem Origin) ──
// Código REAL do server.js (extraído do arquivo, não copiado).
console.log('\n[CORS] origens permitidas: site (WEB_ORIGINS) + app nativo (sem Origin)');
{
  const fnSrc = name => {
    const start = srcServer.search(new RegExp(`function\\s+${name}\\b`));
    if (start === -1) throw new Error(`${name} não achada no server.js`);
    let depth = 0, i = srcServer.indexOf('{', start);
    for (; i < srcServer.length; i++) {
      if (srcServer[i] === '{') depth++;
      else if (srcServer[i] === '}' && --depth === 0) break;
    }
    return srcServer.slice(start, i + 1);
  };
  const def = (/const DEFAULT_WEB_ORIGINS = ([^;]+);/.exec(srcServer) || [])[1];
  const C = new Function(`const DEFAULT_WEB_ORIGINS = ${def};\n${fnSrc('parseWebOrigins')}\n${fnSrc('isAllowedOrigin')}\nreturn { parseWebOrigins, isAllowedOrigin };`)();
  const SITE = 'https://gptmaycondb.github.io';
  check('sem WEB_ORIGINS → padrão = o site do GitHub Pages', JSON.stringify(C.parseWebOrigins(undefined)), JSON.stringify([SITE]));
  check('WEB_ORIGINS com 2 origens, espaços e barra no fim', JSON.stringify(C.parseWebOrigins(' https://a.example/ , https://b.example ')), JSON.stringify(['https://a.example', 'https://b.example']));
  check('WEB_ORIGINS vazio → nenhuma origem web (só o app)', JSON.stringify(C.parseWebOrigins('')), '[]');
  const allowed = C.parseWebOrigins(undefined);
  check('app nativo (sem Origin) → permitido', C.isAllowedOrigin(undefined, allowed), true);
  check('site → permitido', C.isAllowedOrigin(SITE, allowed), true);
  check('outro site → negado', C.isAllowedOrigin('https://evil.example', allowed), false);
  check('subdomínio/variação do site → negado (comparação exata)', C.isAllowedOrigin('https://gptmaycondb.github.io.evil.example', allowed), false);
  check('http (sem s) do site → negado', C.isAllowedOrigin('http://gptmaycondb.github.io', allowed), false);
  check('origem "null" (arquivo local/sandbox) → negada', C.isAllowedOrigin('null', allowed), false);
  check('WEB_ORIGINS vazio: app continua permitido', C.isAllowedOrigin(undefined, []), true);
  check('server.js não tem mais cors() aberto', /app\.use\(cors\(\)\)/.test(srcServer), false);
  check('server.js não fixa Access-Control-Allow-Origin "*" em lugar nenhum', /Access-Control-Allow-Origin', '\*'/.test(srcServer), false);
  check('server.js lê WEB_ORIGINS do ambiente (Render)', srcServer.includes('const WEB_ORIGINS = parseWebOrigins(process.env.WEB_ORIGINS);'), true);
  check('server.js usa isAllowedOrigin no middleware cors', srcServer.includes('origin: (origin, cb) => cb(null, isAllowedOrigin(origin, WEB_ORIGINS)),'), true);
}

// ── ListModels do início: chave no cabeçalho, nunca na URL; GEMINI_LIST_MODELS=0 pula ──
// Código REAL do server.js (extraído do arquivo, não copiado).
console.log('\n[ListModels] chave do Gemini no cabeçalho x-goog-api-key, nunca na URL');
{
  const fnSrc = name => {
    const start = srcServer.search(new RegExp(`function\\s+${name}\\b`));
    if (start === -1) throw new Error(`${name} não achada no server.js`);
    let depth = 0, i = srcServer.indexOf('{', start);
    for (; i < srcServer.length; i++) {
      if (srcServer[i] === '{') depth++;
      else if (srcServer[i] === '}' && --depth === 0) break;
    }
    return srcServer.slice(start, i + 1);
  };
  const host = (/const GEMINI_HOST = ([^;]+);/.exec(srcServer) || [])[1];
  const L = new Function(`const GEMINI_HOST = ${host};\n${fnSrc('shouldListGeminiModels')}\nasync ${fnSrc('listGeminiModels')}\nreturn { shouldListGeminiModels, listGeminiModels };`)();
  const KEY = 'FAKE-gemini-chave-de-teste-123';
  const calls = [];
  const fakeFetch = async (url, init) => { calls.push({ url: String(url), headers: init?.headers || {} }); return { ok: true, json: async () => ({ models: [{ name: 'models/gemini-2.5-flash' }, { name: 'models/x' }] }) }; };
  const r = await L.listGeminiModels(KEY, fakeFetch);
  check('ListModels: 1 chamada', calls.length, 1);
  check('ListModels: URL sem a chave e sem "key="', !calls[0].url.includes(KEY) && !/[?&]key=/.test(calls[0].url), true);
  check('ListModels: URL = host do Gemini /v1beta/models', calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models');
  check('ListModels: chave no cabeçalho x-goog-api-key', calls[0].headers['x-goog-api-key'], KEY);
  check('ListModels: devolve os nomes sem "models/"', JSON.stringify(r), JSON.stringify({ ok: true, names: ['gemini-2.5-flash', 'x'] }));
  const r404 = await L.listGeminiModels(KEY, async () => ({ ok: false, status: 403 }));
  check('ListModels: HTTP de erro → { ok:false, status }', JSON.stringify(r404), JSON.stringify({ ok: false, status: 403 }));
  check('GEMINI_LIST_MODELS ausente → lista (produção igual)', L.shouldListGeminiModels({}), true);
  check('GEMINI_LIST_MODELS=1 → lista', L.shouldListGeminiModels({ GEMINI_LIST_MODELS: '1' }), true);
  check('GEMINI_LIST_MODELS=0 → pula (avaliação)', L.shouldListGeminiModels({ GEMINI_LIST_MODELS: '0' }), false);
  check('server.js: nenhuma URL do Google com ?key= / &key=', /googleapis\.com[^`'"\n]*[?&]key=/.test(srcServer), false);
  check('server.js: o início usa shouldListGeminiModels(process.env) + listGeminiModels(GEMINI_API_KEY)',
    srcServer.includes('if (shouldListGeminiModels(process.env)) {') && srcServer.includes('await listGeminiModels(process.env.GEMINI_API_KEY);'), true);
}

console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
process.exit(fail > 0 ? 1 : 0);
