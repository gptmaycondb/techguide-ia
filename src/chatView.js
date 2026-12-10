// Lógica de tela do chat — pura, sem React Native (testável em Node).

export const SCROLL_INTERVAL_MS = 250;
export const NEAR_END_PX = 80;

// O técnico está perto do fim da conversa? (métricas do onScroll da ScrollView)
export function isNearEnd({ contentOffset, contentSize, layoutMeasurement }, threshold = NEAR_END_PX) {
  return contentSize.height - (contentOffset.y + layoutMeasurement.height) <= threshold;
}

// Único caminho de scroll automático do chat.
// - request(): só rola se o técnico estiver perto do fim (rolou para cima → não puxa de volta).
// - request({ force: true }): rola mesmo assim (técnico acabou de enviar uma pergunta).
// - No máximo 1 scroll a cada intervalMs e no máximo 1 timer pendente.
// - animated() decide na hora de rolar (sem animação durante o stream).
export function createScrollScheduler({ scrollToEnd, animated, timers, now, intervalMs = SCROLL_INTERVAL_MS }) {
  let id = null;
  let last = -Infinity;
  let nearEnd = true;
  let forced = false;
  let lastY = 0;
  const run = () => {
    id = null;
    if (!nearEnd && !forced) return;
    forced = false;
    last = now();
    scrollToEnd({ animated: animated() });
  };
  return {
    request({ force = false } = {}) {
      if (force) { forced = true; nearEnd = true; }
      if (!nearEnd && !forced) return;
      if (id !== null) return;
      id = timers.setTimeout(run, Math.max(0, intervalMs - (now() - last)));
    },
    // "Grudado no fim": só desgruda quando o TÉCNICO rola para cima (offset diminui).
    // Conteúdo crescendo (ex.: lote grande ao voltar do segundo plano) aumenta a distância
    // até o fim sem o técnico ter se mexido — isso não desgruda. Volta a grudar perto do fim.
    onScroll(metrics) {
      const y = metrics.contentOffset.y;
      if (isNearEnd(metrics)) nearEnd = true;
      else if (y < lastY - 1) nearEnd = false;
      lastY = y;
    },
    cancel() { if (id !== null) { timers.clearTimeout(id); id = null; } forced = false; },
    isNearEnd: () => nearEnd,
  };
}

// Mensagens da tela com o texto em andamento (estado local) aplicado na bolha da IA.
// Só a bolha em andamento vira objeto novo; as outras mantêm a mesma referência (React.memo).
export function withDraft(messages, draft) {
  if (!draft) return messages;
  return messages.map(m => (m.id === draft.id ? { ...m, text: draft.text } : m));
}

// Props de cada bolha. Bolhas de texto não recebem nada que mude durante o stream de OUTRA
// bolha; o card de código recebe a resposta seguinte (estrela de favorito) e os favoritos.
// ctx = { manual, favorites, copiedMessageId, onCopy, onDelete, onToggleFavorite } (estáveis).
export function messageItemProps(item, index, list, ctx) {
  const isCode = item.role === 'errorCode';
  return {
    item,
    manual: ctx.manual,
    copied: ctx.copiedMessageId === item.id,
    onCopy: ctx.onCopy,
    onDelete: ctx.onDelete,
    answer: isCode ? list[index + 1] : undefined,
    favorites: isCode ? ctx.favorites : undefined,
    onToggleFavorite: isCode ? ctx.onToggleFavorite : undefined,
  };
}

// Mesma comparação que o React.memo usa por padrão (Object.is em cada prop).
export function shallowEqualProps(a, b) {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => Object.is(a[k], b[k]));
}
