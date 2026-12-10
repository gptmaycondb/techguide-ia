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
