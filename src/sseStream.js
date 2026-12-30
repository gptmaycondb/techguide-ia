// Leitura do stream SSE do /chat — funções puras, testáveis em Node (scripts/test_findability.js).
import { INTERRUPTED_NOTE } from './conversationState.js';
import { timers as defaultTimers } from './timers.js';

// Erros que o servidor já manda com a mensagem pronta em português: o app mostra o message como
// veio (sem o "Erro: " do friendlyError). O texto cru do provedor fica só no log do servidor.
export const SERVER_TEXT_ERRORS = new Set([
  'provider_unavailable', 'provider_interrupted', 'provider_quota_day', 'provider_quota_minute',
  'provider_not_configured', 'provider_failed', 'empty_response',
]);

// Parser SSE puro — extrai eventos de um trecho de texto SSE.
// Puro (sem side-effects): testável fora do componente e compartilhado entre
// onprogress e onload para evitar duplicação da lógica de parsing.
export function parseSseText(text) {
  const events = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    const data = line.slice(6).trim();
    if (!data) continue;
    try { events.push(JSON.parse(data)); } catch {}
  }
  return events;
}

// Consome só as linhas completas do buffer e devolve o resto para o próximo onprogress.
// Um read() da rede pode cortar a linha "data: {...}" no meio; sem guardar o resto,
// as duas metades eram descartadas em silêncio (texto perdido, ou o "done" sumia e o
// onload caía em "Resposta inesperada"). final=true (onload) processa o que sobrou.
// Cada evento do backend é uma única linha (JSON.stringify não gera quebra de linha).
export function takeCompleteSse(buffer, final = false) {
  const cut = final ? buffer.length : buffer.lastIndexOf('\n') + 1;
  return { events: parseSseText(buffer.slice(0, cut)), rest: buffer.slice(cut) };
}

// ── Redutor do lote de eventos (C1) ─────────────────────────────────────────
// Um onprogress pode trazer centenas de eventos de uma vez (ex.: app volta do segundo
// plano). Em vez de 1 setState por evento, o lote inteiro vira 1 estado acumulado,
// aplicado na tela de uma vez. Semântica idêntica à do processamento evento a evento:
// delta acumula; done encerra e marca a fonte; error troca o texto pela mensagem de erro;
// eventos depois de done/error continuam sendo aplicados, como antes.
export function initialStreamState() {
  return { text: '', streaming: true, isError: false, grounded: false, doneReceived: false, sawText: false, truncated: false, usage: null };
}

// Aviso no fim da bolha quando o backend avisa que a IA parou pelo limite de tamanho
// (done {truncated:true} no SSE, ou truncated:true no JSON). Sem isso a resposta
// parecia completa, mas faltava o fim (ex.: os últimos passos do procedimento).
// "Continue" sozinho herda a busca da última pergunta anterior com assunto (resolveSearchQuery em
// src/chatPrompt.js), mas só enquanto ela está no histórico (2 pares) e a IA não sabe exatamente
// onde parou. Por isso o aviso pede para repetir a pergunta com o código e só a parte que faltou.
export const TRUNCATED_NOTE = '⚠ Resposta cortada pelo limite de tamanho. Para ver o restante, repita a pergunta pedindo só a parte que faltou (ex.: "SC370-03: só os ajustes após o reparo").';

// Texto final da bolha: o que chegou + a nota. Nunca duplica a nota. (Resposta vazia o backend
// já manda como erro "A IA não gerou resposta"; o "só a nota" aqui é só defesa.)
export function withTruncatedNote(text) {
  const t = text || '';
  if (t.endsWith(TRUNCATED_NOTE)) return t;
  return t ? `${t}\n\n${TRUNCATED_NOTE}` : TRUNCATED_NOTE;
}

// errorText(ev) → texto da bolha para um evento {type:'error'}. usage = último do lote (ou null).
export function reduceSseEvents(state, events, errorText) {
  const s = { ...state, usage: null };
  for (const ev of events) {
    if (ev.type === 'delta' && ev.text) {
      s.text += ev.text;
      s.sawText = true;
    } else if (ev.type === 'done') {
      s.doneReceived = true;
      s.streaming = false;
      s.grounded = true;
      if (ev.truncated === true) s.truncated = true;
    } else if (ev.type === 'usage') {
      s.usage = ev.unlimited
        ? { unlimited: true }
        : { used: ev.used, limit: ev.limit, remaining: ev.remaining };
    } else if (ev.type === 'error') {
      // Falha depois de já ter chegado texto: mantém o texto e acrescenta a nota de interrompida
      // (fica como erro, fora do histórico). Sem texto: a mensagem de erro.
      if (s.sawText && !s.doneReceived) {
        s.text = `${s.text.trim()}\n\n${INTERRUPTED_NOTE}`;
        s.interrupted = true;
      } else {
        s.text = errorText(ev);
      }
      s.doneReceived = true;
      s.isError = true;
      s.streaming = false;
    }
  }
  return s;
}

// Aplica o estado acumulado na mensagem da IA. grounding = { source, fromManual } (selo local).
export function applyStreamState(msg, s, grounding) {
  return {
    ...msg,
    text: s.truncated && !s.isError ? withTruncatedNote(s.text) : s.text,
    ...(s.streaming ? {} : { streaming: false }),
    ...(s.isError ? { isError: true } : {}),
    ...(s.interrupted ? { interrupted: true } : {}),
    ...(s.grounded ? { source: grounding.source, fromManual: grounding.fromManual } : {}),
  };
}

// Timeout de INATIVIDADE com pausa em segundo plano.
// arm(): reinicia a contagem (não faz nada se suspenso ou parado).
// suspend(): app foi para segundo plano — os timers JS do RN congelam e disparariam
// atrasados ao voltar, abortando uma resposta que ainda chegaria. Desliga a contagem.
// resume(): app voltou — contagem nova de `ms` a partir de agora.
// stop(): requisição terminou; nada mais dispara.
export function createInactivityTimer(onTimeout, ms, timers = defaultTimers) {
  let id = null;
  let suspended = false;
  let stopped = false;
  const clear = () => { if (id !== null) { timers.clearTimeout(id); id = null; } };
  return {
    arm() {
      if (stopped || suspended) return;
      clear();
      id = timers.setTimeout(() => { id = null; if (!stopped) onTimeout(); }, ms);
    },
    suspend() { if (stopped) return; suspended = true; clear(); },
    resume() { if (stopped) return; suspended = false; this.arm(); },
    stop() { stopped = true; clear(); },
  };
}
