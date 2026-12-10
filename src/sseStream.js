// Leitura do stream SSE do /chat — funções puras, testáveis em Node (scripts/test_findability.js).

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
  return { text: '', streaming: true, isError: false, grounded: false, doneReceived: false, sawText: false, usage: null };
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
    } else if (ev.type === 'usage') {
      s.usage = ev.unlimited
        ? { unlimited: true }
        : { used: ev.used, limit: ev.limit, remaining: ev.remaining };
    } else if (ev.type === 'error') {
      s.doneReceived = true;
      s.text = errorText(ev);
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
    text: s.text,
    ...(s.streaming ? {} : { streaming: false }),
    ...(s.isError ? { isError: true } : {}),
    ...(s.grounded ? { source: grounding.source, fromManual: grounding.fromManual } : {}),
  };
}

// Timeout de INATIVIDADE com pausa em segundo plano.
// arm(): reinicia a contagem (não faz nada se suspenso ou parado).
// suspend(): app foi para segundo plano — os timers JS do RN congelam e disparariam
// atrasados ao voltar, abortando uma resposta que ainda chegaria. Desliga a contagem.
// resume(): app voltou — contagem nova de `ms` a partir de agora.
// stop(): requisição terminou; nada mais dispara.
export function createInactivityTimer(onTimeout, ms, timers = { setTimeout, clearTimeout }) {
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
