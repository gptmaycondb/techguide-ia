// Requisição de chat (XHR + SSE) — sem React Native; tudo injetado para testar em Node
// (scripts/test_findability.js) com XHR, timers, relógio e AppState falsos.
//
// C1 — resposta sem travar:
// - Cada lote de eventos (um onprogress, o resto do onload) passa pelo redutor puro e vira
//   NO MÁXIMO 1 atualização de tela (showDraft) e 1 pedido de scroll — nunca 1 por evento.
// - A tela recebe o texto em andamento no máximo a cada FLUSH_INTERVAL_MS (1 timer pendente).
//   done / error / timeout / fim da requisição / detach mostram o estado final NA HORA.
// - O App (setMessages) só recebe o resultado final (commit); o texto em andamento fica
//   no estado local do ChatScreen (showDraft) para não re-renderizar o App inteiro.
// - onprogress/onload/onerror e timers rodam dentro de batchedUpdates: na raiz legacy do
//   RN 0.74 cada setState fora de handler de toque vira um render síncrono; agrupado vira 1.
//   Nenhum destes callbacks lê estado do React depois de setar (só usa updaters funcionais).
// - AppState por REQUISIÇÃO: inscreve ao começar, remove ao terminar. O timeout de
//   inatividade continua pausando em segundo plano mesmo se o ChatScreen desmontar.
// - Retry (erro de rede) começa limpo: acumulador, buffer e timer de flush novos.
import { takeCompleteSse, createInactivityTimer, initialStreamState, reduceSseEvents, applyStreamState, withTruncatedNote, SERVER_TEXT_ERRORS } from './sseStream.js';

export const FLUSH_INTERVAL_MS = 100;
export const RETRY_DELAY_MS = 1200;
export const IDLE_TIMEOUT_MS = 60000;
export const MAX_ATTEMPTS = 2;

// requestIds das requisições em andamento NESTE processo (inclui as desanexadas por troca de
// equipamento). Ao restaurar a conversa salva, bolha "em andamento" cujo requestId não está
// aqui ficou órfã (app morto no meio) e é marcada como interrompida.
const ACTIVE_REQUEST_IDS = new Set();
export function activeRequestIds() { return new Set(ACTIVE_REQUEST_IDS); }

// Agrupa chamadas de flush: no máximo 1 a cada intervalMs, no máximo 1 timer pendente.
// request(): mostra já se o último flush foi há ≥ intervalMs; senão agenda o restante.
// flushNow(): cancela o pendente e mostra já. cancel(): descarta o pendente.
export function createFlushScheduler(flush, intervalMs, timers, now) {
  let id = null;
  let last = -Infinity;
  const run = () => { id = null; last = now(); flush(); };
  return {
    request() {
      if (id !== null) return;
      const wait = intervalMs - (now() - last);
      if (wait <= 0) run();
      else id = timers.setTimeout(run, wait);
    },
    flushNow() { this.cancel(); run(); },
    cancel() { if (id !== null) { timers.clearTimeout(id); id = null; } },
    pending() { return id !== null; },
  };
}

export function createChatRequest({
  url, payload, authToken,
  requestId = null, // registrado em activeRequestIds() do start() ao fim
  texts,          // { auth, daily, provider }
  friendlyError,  // (err) => string
  grounding,      // { source, fromManual } — selo local, aplicado em done / fallback JSON
  commit,         // (msg => msg) → atualiza a mensagem da IA no App
  showDraft,      // (texto | null) → texto em andamento na tela (null = sem rascunho)
  onFirstText = () => {},
  onUsage = () => {},
  onAuthRequired = () => {},
  onSettled = () => {},   // fim da requisição (some o "Consultando…")
  onTextShown = () => {}, // depois de cada flush de tela (pedido de scroll)
  env,            // { createXhr, setTimeout, clearTimeout, now, appState, batchedUpdates }
}) {
  const batched = fn => (...args) => env.batchedUpdates(() => fn(...args));
  // Todo timer desta requisição (flush, timeout, retry) também roda dentro de batchedUpdates
  const timers = { setTimeout: (fn, ms) => env.setTimeout(batched(fn), ms), clearTimeout: env.clearTimeout };
  const serverText = body => (body && SERVER_TEXT_ERRORS.has(body.error) && typeof body.message === 'string' && body.message
    ? body.message : null);
  const errorText = ev => (ev.error === 'provider_rate_limit'
    ? texts.provider
    : serverText(ev) || friendlyError(new Error(ev.message)));

  let settled = false;
  let detached = false;
  let attemptNo = 0;
  let idle = null;
  let sub = null;
  let acc = initialStreamState();
  let committed = null; // último acc já enviado ao App (evita commit repetido idêntico)
  let firstTextShown = false; // por tentativa: "Consultando…" some no 1º texto

  const ui = fn => { if (!detached) fn(); };
  const commitAcc = () => {
    if (committed === acc) return;
    committed = acc;
    commit(msg => applyStreamState(msg, acc, grounding));
  };
  const flusher = createFlushScheduler(() => {
    ui(() => { showDraft(acc.text); onTextShown(); });
  }, FLUSH_INTERVAL_MS, timers, env.now);

  function settle() {
    settled = true;
    if (requestId) ACTIVE_REQUEST_IDS.delete(requestId);
    flusher.cancel();
    if (idle) { idle.stop(); idle = null; }
    if (sub) { sub.remove(); sub = null; }
    ui(() => { showDraft(null); onSettled(); });
  }

  // Aplica um lote: 1 redução, no máximo 1 onUsage, 1 atualização de tela.
  function applyBatch(events, final) {
    if (events.length === 0) return;
    acc = reduceSseEvents(acc, events, errorText);
    if (acc.usage) onUsage(acc.usage);
    if (acc.doneReceived) {
      // done/error: estado final vai para o App na hora, sem esperar timer
      flusher.cancel();
      commitAcc();
      ui(() => { showDraft(null); onTextShown(); });
      return;
    }
    if (final) return; // onload: o estado final vai para o App logo em seguida
    if (acc.sawText && !firstTextShown) { firstTextShown = true; ui(onFirstText); }
    flusher.request();
  }

  function startAttempt(attempt) {
    attemptNo = attempt;
    const mine = () => attemptNo === attempt && !settled;
    // Retry começa limpo
    acc = initialStreamState();
    committed = null;
    firstTextShown = false;
    flusher.cancel();
    let lastIndex = 0;
    // Pedaço final ainda incompleto (linha "data: {...}" cortada por um read da rede)
    let pending = '';

    const xhr = env.createXhr();
    xhr.open('POST', url);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('Accept', 'text/event-stream');
    xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);

    // Timeout de INATIVIDADE: 60 s sem nenhum chunk → aborta. Pausado em segundo plano.
    idle = createInactivityTimer(() => {
      if (!mine()) return;
      xhr.abort();
      commit(msg => ({ ...msg, text: friendlyError({ name: 'AbortError' }), isError: true, streaming: false }));
      settle();
    }, IDLE_TIMEOUT_MS, timers);

    xhr.onprogress = batched(() => {
      if (!mine()) return;
      idle.arm();
      pending += xhr.responseText.slice(lastIndex);
      lastIndex = xhr.responseText.length;
      const { events, rest } = takeCompleteSse(pending);
      pending = rest;
      applyBatch(events, false);
    });

    xhr.onload = batched(() => {
      if (!mine()) return;
      if (xhr.status === 401) {
        commit(msg => ({ ...msg, text: texts.auth, isError: true, streaming: false }));
        settle();
        onAuthRequired();
        return;
      }
      if (xhr.status === 429) {
        let response = {};
        try { response = JSON.parse(xhr.responseText); } catch {}
        const isPersonalLimit = response.error === 'rate_limit';
        if (isPersonalLimit) onUsage({ used: response.used, limit: response.limit, remaining: 0 });
        const text = isPersonalLimit ? texts.daily : serverText(response) || texts.provider;
        commit(msg => ({ ...msg, text, isError: true, streaming: false }));
        settle();
        return;
      }
      if (!acc.doneReceived) {
        // Resto do SSE não lido pelo onprogress + a linha incompleta guardada em `pending`.
        // Gemini e providers rápidos podem entregar tudo antes do onprogress disparar.
        const { events } = takeCompleteSse(pending + xhr.responseText.slice(lastIndex), true);
        pending = '';
        lastIndex = xhr.responseText.length;
        applyBatch(events, true);
      }
      if (acc.doneReceived) {
        commitAcc();
      } else {
        // Fallback JSON puro: backend antigo sem SSE ou resposta não-stream.
        try {
          const json = JSON.parse(xhr.responseText);
          if (serverText(json)) {
            commit(msg => ({ ...msg, text: serverText(json), isError: true, streaming: false }));
            settle();
            return;
          }
          if (json.error) throw new Error(typeof json.error === 'string' ? json.error : json.error.message);
          if (!json.content?.length) throw new Error('Resposta vazia');
          if (json.usage) onUsage(json.usage);
          const text = json.content.map(b => b.text || '').join('');
          const answer = json.truncated === true ? withTruncatedNote(text) : text;
          commit(msg => ({ ...msg, text: answer, streaming: false, source: grounding.source, fromManual: grounding.fromManual }));
        } catch (parseErr) {
          const preview = xhr.responseText.slice(0, 300).replace(/\n/g, ' ');
          const errMsg = /Unexpected|JSON|token/i.test(parseErr.message)
            ? `Resposta inesperada do servidor: "${preview}"`
            : parseErr.message;
          commit(msg => ({ ...msg, text: friendlyError(new Error(errMsg)), isError: true, streaming: false }));
        }
      }
      settle();
    });

    xhr.onerror = batched(() => {
      if (!mine()) return;
      idle.stop();
      flusher.cancel();
      // Erro de rede: o request não chegou ao servidor → retry seguro (mesmo payload/requestId).
      if (attempt < MAX_ATTEMPTS) {
        acc = initialStreamState();
        committed = null;
        commit(msg => ({ ...msg, text: '', streaming: true }));
        ui(() => showDraft(''));
        timers.setTimeout(() => { if (!settled) startAttempt(attempt + 1); }, RETRY_DELAY_MS);
        return;
      }
      commit(msg => ({ ...msg, text: friendlyError(new Error('Network request failed')), isError: true, streaming: false }));
      settle();
    });

    idle.arm();
    xhr.send(payload);
  }

  return {
    start() {
      if (requestId) ACTIVE_REQUEST_IDS.add(requestId);
      // Segundo plano: pausa o timeout da requisição; ao voltar, 60 s novos.
      sub = env.appState.addEventListener('change', (state) => {
        if (!idle) return;
        if (state === 'active') idle.resume(); else idle.suspend();
      });
      startAttempt(1);
    },
    // ChatScreen desmontou (troca de equipamento): o texto até aqui vai para o App na hora;
    // a requisição continua e o resultado final cai na conversa do equipamento anterior.
    detach() {
      if (detached) return;
      flusher.cancel();
      if (!settled && acc.sawText) commitAcc();
      detached = true;
    },
    // Para testes
    _state: () => ({ settled, detached, attemptNo, acc, subscribed: !!sub, flushPending: flusher.pending() }),
  };
}
