export function clearAllConversations() {
  return {};
}

export function clearConversation(allMessages, chatKey) {
  const next = { ...allMessages };
  delete next[chatKey];
  return next;
}

export function deleteConversationMessage(allMessages, chatKey, messageId) {
  const messages = (allMessages[chatKey] || []).filter(message => message.id !== messageId);
  return { ...allMessages, [chatKey]: messages };
}

export const INTERRUPTED_NOTE = '⚠ Resposta interrompida — pergunte de novo.';

// Ao restaurar a conversa salva: bolha da IA ainda "em andamento" cujo requestId não está entre
// as requisições ativas (app foi morto no meio) vira erro "interrompida". O texto parcial que
// já tinha chegado é mantido acima do aviso. isError tira a bolha do histórico enviado à IA.
// Sem mudança → devolve o mesmo objeto.
export function markInterruptedMessages(allMessages, activeIds = new Set()) {
  if (!allMessages || typeof allMessages !== 'object') return allMessages;
  let changed = false;
  const next = {};
  for (const [key, messages] of Object.entries(allMessages)) {
    if (!Array.isArray(messages)) { next[key] = messages; continue; }
    next[key] = messages.map(message => {
      if (!message || message.role !== 'ai' || message.streaming !== true) return message;
      if (message.requestId && activeIds.has(message.requestId)) return message;
      changed = true;
      const partial = (message.text || '').trim();
      return {
        ...message,
        text: partial ? `${partial}\n\n${INTERRUPTED_NOTE}` : INTERRUPTED_NOTE,
        streaming: false,
        isError: true,
        interrupted: true,
      };
    });
  }
  return changed ? next : allMessages;
}
