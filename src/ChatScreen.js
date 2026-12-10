import React, { useState, useRef, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView,
  StyleSheet, ActivityIndicator, SafeAreaView, Keyboard,
  Linking, KeyboardAvoidingView, Platform, Alert, AppState,
} from 'react-native';
import { searchManual, searchErrorCode, searchErrorCodeEntries, errorCodeExists, hasRelevantContent, computeFoundInManual, MANUAL_INDEX_MAP } from './search';
import { API_URL, DEFAULT_PROVIDER } from './data';
import { assembleChatContext } from './chatPrompt';
import {
  loadModel, loadEmbeddings, unloadEmbeddings,
  isModelReady, semanticSearchManual,
} from './semanticSearch';
import { colors as C, radius } from './theme';
import SurfaceCard from './components/SurfaceCard';
import IconButton from './components/IconButton';
import { favoriteId, isFavorite, textHash } from './favorites';
import { getErrorFamily } from './errorFamilies';
import { canSaveCodeFavorite, createCodeFavorite } from './codeFavorites';
import { getValidToken } from './auth';
import { takeCompleteSse, createInactivityTimer } from './sseStream';
import * as Clipboard from 'expo-clipboard';

const AUTH_REQUIRED_MESSAGE = 'Sessão expirada, faça login novamente.';
const DAILY_LIMIT_MESSAGE = 'Limite diário de consultas atingido. Libera à meia-noite.';
const PROVIDER_LIMIT_MESSAGE = 'Serviço de IA temporariamente indisponível. Tente em instantes.';

function friendlyError(err) {
  if (err.name === 'AbortError') return 'Tempo limite excedido. Servidor iniciando — tente novamente em 30s.';
  const msg = err.message || '';
  if (msg.includes('auth_required')) return AUTH_REQUIRED_MESSAGE;
  if (msg.includes('ANTHROPIC_API_KEY')) return 'Provedor Claude sem chave configurada no servidor.';
  if (msg.includes('OPENAI_API_KEY'))    return 'Provedor OpenAI não configurado. Troque o modelo de IA no Drawer.';
  if (msg.includes('GEMINI_API_KEY'))    return 'Provedor Gemini não configurado. Troque o modelo de IA no Drawer.';
  if (msg.includes('Resposta invalida')) return 'Resposta inesperada do servidor. Tente novamente.';
  if (msg.includes('Resposta vazia'))    return 'A IA não retornou resposta. Reformule a pergunta.';
  if (msg.includes('Failed to fetch') || msg.includes('Network request failed'))
    return 'Sem conexão com o servidor. Verifique sua internet.';
  return 'Erro: ' + msg;
}

export function createRequestId(now = Date.now(), random = Math.random) {
  const first = random().toString(36).slice(2, 12);
  const second = random().toString(36).slice(2, 12);
  return `${now.toString(36)}-${first}-${second}`;
}

// Histórico enviado à IA: só pares completos (pergunta + resposta válida da IA) e, no fim,
// a pergunta atual — recebida separada, nunca deduzida da ordem do array (o card de código e a
// bolha da IA em andamento podem estar em qualquer posição). Pergunta anterior sem resposta
// válida (vazia, travada, erro, offline) fica de fora, para a IA não responder uma pergunta
// antiga junto com a nova. Cards de código (errorCode) não vão para a IA. A conversa visível
// na tela não muda.
export const MAX_HISTORY_PAIRS = 2;

export function isCompleteAnswer(m) {
  return !!m && m.role === 'ai' && typeof m.text === 'string' && m.text.trim() !== '' &&
    !m.isError && !m.streaming && !m.offline;
}

export function buildChatHistory(previousMessages, currentQuestion) {
  const list = previousMessages.filter(m => m.role !== 'errorCode');
  const pairs = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.role !== 'user' || !m.text) continue;
    if (isCompleteAnswer(list[i + 1])) { pairs.push(m, list[i + 1]); i++; }
  }
  return [
    ...pairs.slice(-2 * MAX_HISTORY_PAIRS)
      .map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text })),
    { role: 'user', content: currentQuestion },
  ];
}

export function getMessageCopyText(message) {
  if (message.role === 'errorCode') {
    return (message.entries || [])
      .map(entry => `${entry.code}\n${entry.text}`)
      .join('\n\n');
  }
  return message.text || '';
}

export default function ChatScreen({ manual, mode, isOnline, pendingQuestion, onQuestionSent, messages, setMessages, provider = DEFAULT_PROVIDER, favorites = [], onToggleFavorite = () => {}, onDeleteMessage = () => {}, usage = null, onUsage = () => {}, onAuthRequired = () => {}, tourTarget, onTourTargetLayout }) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const copyFeedbackTimerRef = useRef(null);
  // Timer de inatividade da requisição em andamento (null quando não há nenhuma)
  const idleTimerRef = useRef(null);

  // searchKeys derivado do manual — estável durante a vida do componente (key={chatKey})
  const primaryKey = MANUAL_INDEX_MAP[manual.id] || manual.indexKey || 'e52645_guia';
  const searchKeys = (manual.searchKeys?.length ? manual.searchKeys : [primaryKey])
    .filter((v, i, a) => a.indexOf(v) === i);

  // Inicia download do modelo em background no 1º render (falha silenciosa → fallback keyword)
  useEffect(() => {
    loadModel().catch(() => {});
  }, []);

  useEffect(() => () => clearTimeout(copyFeedbackTimerRef.current), []);

  // Segundo plano: pausa o timeout de inatividade da requisição em andamento e, ao voltar,
  // dá 60 s novos. Sem isso o timer congelado disparava ao voltar e abortava a resposta.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const idle = idleTimerRef.current;
      if (!idle) return;
      if (state === 'active') idle.resume(); else idle.suspend();
    });
    return () => sub.remove();
  }, []);

  // Pré-carrega embeddings do manual atual; libera ao desmontar (manual trocado via key={})
  useEffect(() => {
    searchKeys.forEach(k => loadEmbeddings(k).catch(() => {}));
    return () => searchKeys.forEach(unloadEmbeddings);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (pendingQuestion) {
      send(pendingQuestion);
      onQuestionSent && onQuestionSent();
    }
  }, [pendingQuestion]);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => {
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 200);
    });
    return () => show.remove();
  }, []);

  const scrollToBottom = () => setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 150);

  function reportSearchTarget() {
    requestAnimationFrame(() => inputRef.current?.measureInWindow?.((x, y, width, height) => {
      if (width && height) onTourTargetLayout?.('search', { x, y, width, height });
    }));
  }

  useEffect(() => {
    if (tourTarget === 'search') reportSearchTarget();
  }, [tourTarget]);

  function confirmDeleteMessage(messageId) {
    Alert.alert(
      'Apagar mensagem',
      'Esta mensagem será removida da conversa. Esta ação não pode ser desfeita.',
      [{ text: 'Cancelar', style: 'cancel' }, { text: 'Apagar', style: 'destructive', onPress: () => onDeleteMessage(messageId) }]
    );
  }

  async function copyMessage(message) {
    const text = getMessageCopyText(message).trim();
    if (!text) return;
    try {
      await Clipboard.setStringAsync(text);
      setCopiedMessageId(message.id);
      clearTimeout(copyFeedbackTimerRef.current);
      copyFeedbackTimerRef.current = setTimeout(() => setCopiedMessageId(null), 1500);
    } catch {
      Alert.alert('Copiar mensagem', 'Nao foi possivel copiar esta mensagem.');
    }
  }

  async function send(question) {
    const q = (question || input).trim();
    if (!q || loading) return;
    setInput('');
    Keyboard.dismiss();

    const userMsg = { id: Date.now(), role: 'user', text: q };
    const newMsgs = [...messages, userMsg];
    setMessages(newMsgs);
    setLoading(true);
    scrollToBottom();

    // Até MAX_HISTORY_PAIRS pares completos das mensagens ANTERIORES + a pergunta atual (q) por último
    const history = buildChatHistory(messages, q);

    const errorEntries = searchErrorCodeEntries(q, searchKeys);
    // Busca semântica on-device quando modelo está pronto; fallback keyword se ainda não carregou
    const rawManualChunks = isModelReady()
      ? await semanticSearchManual(q, searchKeys, 5)
      : searchKeys.flatMap(k => searchManual(q, k, 3));
    // Fonte única de verdade (src/chatPrompt.js): a mesma decisão gera o selo e o bloco de
    // contexto do prompt. Código com formato de erro inexistente no índice deste equipamento
    // vira "não localizado", independente da busca semântica.
    const { systemPrompt, chunks, foundInManual } = assembleChatContext({
      query: q,
      searchKeys,
      basePrompt: manual.prompts?.[mode] || manual.prompts?.user || '',
      manualChunks: rawManualChunks,
      search: { searchErrorCode, errorCodeExists, hasRelevantContent, computeFoundInManual },
    });

    if (errorEntries.length) {
      setMessages(m => [...m, { id: `error-code-${Date.now()}`, role: 'errorCode', entries: errorEntries }]);
    }

    if (!isOnline) {
      const offlineText = foundInManual
        ? 'Modo offline — Trechos encontrados:\n\n' + chunks.map((c,i) => `[${i+1}] ${c.substring(0,1000)}${c.length>1000?'...':''}`).join('\n\n')
        : 'Modo offline — Nenhum resultado encontrado. Conecte-se para usar a IA.';
      setMessages(m => [...m, { id: Date.now()+1, role: 'ai', text: offlineText, source: 'Manual (offline)', offline: true, fromManual: foundInManual, streaming: false }]);
      setLoading(false);
      scrollToBottom();
      return;
    }

    let authToken = null;
    try {
      authToken = await getValidToken();
    } catch {}
    if (!authToken) {
      setMessages(m => [...m, {
        id: Date.now() + 1,
        role: 'ai',
        text: AUTH_REQUIRED_MESSAGE,
        isError: true,
        streaming: false,
      }]);
      setLoading(false);
      scrollToBottom();
      return;
    }

    const aiMsgId = Date.now() + 1;
    setMessages(m => [...m, { id: aiMsgId, role: 'ai', text: '', streaming: true }]);
    scrollToBottom();

    // Contrato legado: envia o systemPrompt já montado com os trechos corretos
    // (errorChunks de error_codes_index.json + manualChunks). O backend não refaz
    // a busca — evita alucinação em códigos de erro, que o backend não consegue resolver.
    const requestId = createRequestId();
    const payload = JSON.stringify({
      requestId,
      system: systemPrompt,
      messages: history,
      max_tokens: 4096,
      provider,
    });

    // Em erro de REDE (não do servidor), tenta de novo 1x: ao voltar do segundo
    // plano no Android a 1ª conexão costuma estar "stale" e falha; a 2ª funciona.
    function startRequest(attempt) {
      let firstChunk = true;
      let doneReceived = false;
      let lastIndex = 0;
      // Pedaço final ainda incompleto (linha "data: {...}" cortada por um read da rede)
      let pending = '';
      const xhr = new XMLHttpRequest();
      xhr.open('POST', API_URL);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Accept', 'text/event-stream');
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);

      // Timeout de INATIVIDADE: 60s sem nenhum chunk → aborta. Reinicia a cada dado
      // recebido, permitindo respostas longas (procedimentos completos) desde que
      // os tokens continuem fluindo. Pausado em segundo plano (listener de AppState).
      const idle = createInactivityTimer(() => {
        if (idleTimerRef.current === idle) idleTimerRef.current = null;
        xhr.abort();
        setMessages(m => m.map(msg =>
          msg.id === aiMsgId
            ? { ...msg, text: friendlyError({ name: 'AbortError' }), isError: true, streaming: false }
            : msg
        ));
        setLoading(false);
        scrollToBottom();
      }, 60000);
      idleTimerRef.current = idle;
      const finishIdle = () => {
        idle.stop();
        if (idleTimerRef.current === idle) idleTimerRef.current = null;
      };

      xhr.onprogress = () => {
        idle.arm();
        pending += xhr.responseText.slice(lastIndex);
        lastIndex = xhr.responseText.length;
        const { events, rest } = takeCompleteSse(pending);
        pending = rest;
        for (const ev of events) {
          if (ev.type === 'delta' && ev.text) {
            if (firstChunk) { firstChunk = false; setLoading(false); }
            setMessages(m => m.map(msg =>
              msg.id === aiMsgId ? { ...msg, text: msg.text + ev.text } : msg
            ));
            scrollToBottom();
          } else if (ev.type === 'done') {
            doneReceived = true;
            // foundInManual LOCAL — o backend (contrato legado) não sabe se houve trecho.
            setMessages(m => m.map(msg =>
              msg.id === aiMsgId ? {
                ...msg, streaming: false,
                source: foundInManual ? `Manual: ${manual.subtitle}` : 'Resposta geral',
                fromManual: foundInManual,
                } : msg
              ));
          } else if (ev.type === 'usage') {
            onUsage(ev.unlimited
              ? { unlimited: true }
              : { used: ev.used, limit: ev.limit, remaining: ev.remaining });
          } else if (ev.type === 'error') {
            doneReceived = true;
            setMessages(m => m.map(msg =>
              msg.id === aiMsgId
                ? {
                  ...msg,
                  text: ev.error === 'provider_rate_limit'
                    ? PROVIDER_LIMIT_MESSAGE
                    : friendlyError(new Error(ev.message)),
                  isError: true,
                  streaming: false,
                }
                : msg
            ));
          }
        }
      };

      xhr.onload = () => {
        finishIdle();
        if (xhr.status === 401) {
          setMessages(m => m.map(msg =>
            msg.id === aiMsgId
              ? { ...msg, text: AUTH_REQUIRED_MESSAGE, isError: true, streaming: false }
              : msg
          ));
          setLoading(false);
          scrollToBottom();
          onAuthRequired();
          return;
        }
        if (xhr.status === 429) {
          let response = {};
          try { response = JSON.parse(xhr.responseText); } catch {}
          const isPersonalLimit = response.error === 'rate_limit';
          if (isPersonalLimit) {
            onUsage({ used: response.used, limit: response.limit, remaining: 0 });
          }
          setMessages(m => m.map(msg =>
            msg.id === aiMsgId
              ? {
                ...msg,
                text: isPersonalLimit ? DAILY_LIMIT_MESSAGE : PROVIDER_LIMIT_MESSAGE,
                isError: true,
                streaming: false,
              }
              : msg
          ));
          setLoading(false);
          scrollToBottom();
          return;
        }
        if (!doneReceived) {
          // Processar SSE restante não lido pelo onprogress (offset lastIndex evita duplicação)
          // + a linha incompleta guardada em `pending`. Gemini e providers rápidos podem
          // entregar tudo antes do onprogress disparar.
          const { events: finalEvents } = takeCompleteSse(pending + xhr.responseText.slice(lastIndex), true);
          pending = '';
          lastIndex = xhr.responseText.length;
          for (const ev of finalEvents) {
            if (ev.type === 'delta' && ev.text) {
              setMessages(m => m.map(msg =>
                msg.id === aiMsgId ? { ...msg, text: msg.text + ev.text } : msg
              ));
            } else if (ev.type === 'done') {
              doneReceived = true;
              setMessages(m => m.map(msg =>
                msg.id === aiMsgId ? {
                  ...msg, streaming: false,
                  source: foundInManual ? `Manual: ${manual.subtitle}` : 'Resposta geral',
                  fromManual: foundInManual,
                } : msg
              ));
            } else if (ev.type === 'usage') {
              onUsage(ev.unlimited
                ? { unlimited: true }
                : { used: ev.used, limit: ev.limit, remaining: ev.remaining });
            } else if (ev.type === 'error') {
              doneReceived = true;
              setMessages(m => m.map(msg =>
                msg.id === aiMsgId
                  ? {
                    ...msg,
                    text: ev.error === 'provider_rate_limit'
                      ? PROVIDER_LIMIT_MESSAGE
                      : friendlyError(new Error(ev.message)),
                    isError: true,
                    streaming: false,
                  }
                  : msg
              ));
            }
          }
        }
        if (!doneReceived) {
          // Fallback JSON puro: backend antigo sem SSE ou resposta não-stream.
          try {
            const json = JSON.parse(xhr.responseText);
            if (json.error) throw new Error(typeof json.error === 'string' ? json.error : json.error.message);
            if (!json.content?.length) throw new Error('Resposta vazia');
            if (json.usage) onUsage(json.usage);
            const answer = json.content.map(b => b.text || '').join('');
            setMessages(m => m.map(msg =>
              msg.id === aiMsgId ? {
                ...msg, text: answer, streaming: false,
                source: foundInManual ? `Manual: ${manual.subtitle}` : 'Resposta geral',
                fromManual: foundInManual,
              } : msg
            ));
          } catch (parseErr) {
            const preview = xhr.responseText.slice(0, 300).replace(/\n/g, ' ');
            const errMsg = /Unexpected|JSON|token/i.test(parseErr.message)
              ? `Resposta inesperada do servidor: "${preview}"`
              : parseErr.message;
            setMessages(m => m.map(msg =>
              msg.id === aiMsgId
                ? { ...msg, text: friendlyError(new Error(errMsg)), isError: true, streaming: false }
                : msg
            ));
          }
        }
        setLoading(false);
        scrollToBottom();
      };

      xhr.onerror = () => {
        finishIdle();
        // Erro de rede: o request não chegou ao servidor → retry seguro (sem duplicar).
        if (attempt < 2) {
          setMessages(m => m.map(msg =>
            msg.id === aiMsgId ? { ...msg, text: '', streaming: true } : msg
          ));
          setTimeout(() => startRequest(attempt + 1), 1200);
          return;
        }
        setMessages(m => m.map(msg =>
          msg.id === aiMsgId
            ? { ...msg, text: friendlyError(new Error('Network request failed')), isError: true, streaming: false }
            : msg
        ));
        setLoading(false);
        scrollToBottom();
      };

      idle.arm();
      xhr.send(payload);
    }

    startRequest(1);
  }

  function extractLinks(text) {
    const links = [];
    const mdRe = /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g;
    const plainRe = /https?:\/\/[^\s\])"]+/g;
    let m;
    while ((m = mdRe.exec(text)) !== null) links.push({ label: m[1], url: m[2] });
    const stripped = text.replace(/\[[^\]]+\]\(https?:\/\/[^)]+\)/g, '');
    while ((m = plainRe.exec(stripped)) !== null) links.push({ label: m[0], url: m[0] });
    return links;
  }

  function renderMessage({ item, index }) {
    if (item.role === 'errorCode') {
      const entries = [...new Map(item.entries.map(entry => [entry.code, entry])).values()];
      const answer = messages[index + 1];
      const canFavorite = canSaveCodeFavorite(entries, answer);
      return <View style={styles.codeGroup}>
        {entries.map(entry => {
          const id = favoriteId('code', `${entry.code}:${entry.serviceKey}:${textHash(entry.text)}`);
          const family = item.savedCard?.family ?? getErrorFamily(entry.code, manual.id);
          const modelLabel = item.savedCard?.modelLabel || manual.label;
          const modelColor = item.savedCard?.modelColor || manual.color || C.accent;
          const source = item.savedCard?.source || sourceLabel(entry.serviceKey);
          const favorite = canFavorite ? createCodeFavorite({ entry, answer, manual, family, source }) : null;
          return <SurfaceCard key={id} style={styles.codeCard}>
            <View style={styles.codeHead}><View style={{ flex: 1 }}><Text style={styles.codeValue}>{entry.code}</Text><View style={styles.codeTags}>{family && <Text style={styles.codeFamily}>{family}</Text>}<Text style={[styles.codeModel, { color: modelColor, borderColor: modelColor + '80' }]}>{modelLabel}</Text><Text style={styles.codeSource}>{source}</Text></View></View>{canFavorite && <IconButton icon={isFavorite(favorites, favorite.id) ? '★' : '☆'} onPress={() => onToggleFavorite(favorite)} style={styles.codeStar} iconStyle={isFavorite(favorites, favorite.id) ? styles.codeStarFilled : styles.codeStarOutline} />}</View>
          </SurfaceCard>;
        })}
        {renderMessageActions(item)}
      </View>;
    }
    const isUser = item.role === 'user';
    return (
      <View style={[styles.msgRow, isUser ? styles.msgRowUser : styles.msgRowAi]}>
        <View style={[styles.avatar, isUser ? styles.avatarUser : styles.avatarAi]}>
          <Text style={[styles.avatarText, { color: isUser ? C.accent : C.accent2 }]}>{isUser ? 'EU' : (manual.brand === 'ricoh' ? 'RC' : 'HP')}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <View style={[styles.bubble,
            isUser ? styles.bubbleUser : styles.bubbleAi,
            item.isError && { backgroundColor: C.dangerSurface, borderColor: C.dangerBorder },
            item.offline && { backgroundColor: C.offlineSurface, borderColor: C.offlineBorder },
          ]}>
            <Text
              selectable
              style={[styles.bubbleText, item.isError && { color: C.error }]}
            >
              {item.streaming ? item.text + '▌' : item.text}
            </Text>
            {!isUser && !item.isError && extractLinks(item.text).map((lnk, i) => (
              <TouchableOpacity key={i} style={styles.linkBtn} onPress={() => Linking.openURL(lnk.url)}>
                <Text style={styles.linkBtnText} numberOfLines={1}>🔗 {lnk.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {item.source && (
            <Text style={[styles.source, !item.fromManual && { color: C.alert }]}>
              {item.fromManual ? '● ' : '⚠ '}{item.source}
            </Text>
          )}
          {renderMessageActions(item)}
        </View>
      </View>
    );
  }

  function renderMessageActions(item) {
    const hasText = Boolean(getMessageCopyText(item).trim());
    return <View style={styles.messageActions}>
      {hasText && <TouchableOpacity style={styles.messageAction} onPress={() => copyMessage(item)} activeOpacity={0.75}>
        <Text style={styles.messageActionText}>{copiedMessageId === item.id ? 'Copiado' : 'Copiar'}</Text>
      </TouchableOpacity>}
      <TouchableOpacity style={[styles.messageAction, styles.deleteMessageAction]} onPress={() => confirmDeleteMessage(item.id)} activeOpacity={0.75}>
        <Text style={[styles.messageActionText, styles.deleteMessageActionText]}>Apagar</Text>
      </TouchableOpacity>
    </View>;
  }

  function sourceLabel(serviceKey) {
    if (serviceKey.includes('cpmd')) return 'Manual (CPMD)';
    if (serviceKey.includes('service')) return 'Service Manual';
    return 'Manual';
  }

  function renderWelcome() {
    const topics = manual.topics?.[mode] || manual.topics?.user || {};
    const questions = Object.values(topics).flat().slice(0, 4);
    return (
      <View style={styles.welcome}>
        <View style={[styles.welcomeIcon, { backgroundColor: manual.color || C.accent }]}>
          <Text style={styles.welcomeIconText}>{manual.brand === 'ricoh' ? 'RC' : 'HP'}</Text>
        </View>
        <Text style={styles.welcomeTitle}>{manual.label}</Text>
        <Text style={styles.welcomeSub}>{manual.subtitle}</Text>
        <Text style={styles.welcomeHint}>Sugestoes de pesquisa:</Text>
        {questions.map((q, i) => (
          <SurfaceCard as={TouchableOpacity} key={i} variant="compact" style={styles.suggBtn} onPress={() => send(q)}>
            <Text style={styles.suggText}>→ {q}</Text>
          </SurfaceCard>
        ))}
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        {messages.length === 0
          ? <ScrollView style={styles.list} contentContainerStyle={{ flexGrow: 1 }}>
              {renderWelcome()}
            </ScrollView>
          : <ScrollView ref={listRef} style={styles.list}
              contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 12 }}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}>
              {messages.map((item, index) => (
                <View key={item.id}>
                  {renderMessage({ item, index })}
                </View>
              ))}
            </ScrollView>
        }

        {loading && (
          <View style={styles.typingRow}>
            <ActivityIndicator size="small" color={C.accent2} />
            <Text style={[styles.typingText, { color: C.accent2 }]}>Consultando manual...</Text>
          </View>
        )}

        {usage && (
          <View style={styles.usageBar}>
            <Text style={styles.usageText}>
              {usage.unlimited ? 'Consultas: ilimitado' : `${usage.used}/${usage.limit} hoje`}
            </Text>
          </View>
        )}
        <View style={styles.inputBar}>
          <TextInput
            ref={inputRef}
            onLayout={tourTarget === 'search' ? reportSearchTarget : undefined}
            style={styles.input}
            value={input}
            onChangeText={setInput}
            placeholder="Pesquise no manual..."
            placeholderTextColor={C.muted}
            multiline={false}
            maxLength={300}
            textAlignVertical="center"
            returnKeyType="send"
            onSubmitEditing={() => send(input)}
            blurOnSubmit={false}
          />
          <TouchableOpacity
            style={[styles.sendBtn, { backgroundColor: (!input.trim() || loading) ? C.border : C.accent }]}
            onPress={() => send(input)}
            disabled={!input.trim() || loading}
          >
            <Text style={styles.sendIcon}>▶</Text>
          </TouchableOpacity>
        </View>
      </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  list: { flex: 1 },
  welcome: { padding: 20, alignItems: 'center', gap: 10, marginTop: 16 },
  codeGroup: { gap: 8, paddingHorizontal: 14 },
  codeCard: { backgroundColor: C.alert + '12', borderColor: C.alert + '70', borderLeftWidth: 3, borderLeftColor: C.alert, padding: 12 },
  codeHead: { flexDirection: 'row', alignItems: 'center' },
  codeValue: { color: C.alert, fontSize: 18, fontWeight: '800' },
  codeTags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 7 },
  codeFamily: { color: C.alert, backgroundColor: C.alert + '1f', borderColor: C.alert + '80', borderWidth: 1, borderRadius: 10, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 3, fontSize: 11, fontWeight: '700' },
  codeModel: { backgroundColor: 'transparent', borderWidth: 1, borderRadius: 10, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 3, fontSize: 11, fontWeight: '700' },
  codeSource: { color: '#AEB6C4', backgroundColor: C.surface2, borderRadius: 10, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 3, fontSize: 11 },
  codeStar: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'transparent', borderWidth: 0 },
  codeStarFilled: { color: C.alert, fontSize: 20 },
  codeStarOutline: { color: '#AEB6C4', fontSize: 20 },
  welcomeIcon: { width: 56, height: 56, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  welcomeIconText: { color: C.white, fontWeight: '800', fontSize: 18 },
  welcomeTitle: { color: C.text, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  welcomeSub: { color: C.dim, fontSize: 12, textAlign: 'center' },
  welcomeHint: { color: C.muted, fontSize: 11, marginTop: 6 },
  suggBtn: { width: '100%', backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 12 },
  suggText: { color: C.dim, fontSize: 13 },
  msgRow: { flexDirection: 'row', gap: 8 },
  msgRowUser: { alignSelf: 'flex-end', flexDirection: 'row-reverse' },
  msgRowAi: { alignSelf: 'flex-start' },
  avatar: { width: 28, height: 28, borderRadius: 7, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  avatarUser: { backgroundColor: C.userBubble, borderWidth: 1, borderColor: C.accent + '80' },
  avatarAi: { backgroundColor: C.surface2, borderWidth: 1, borderColor: C.border },
  avatarText: { fontSize: 10, fontWeight: '700' },
  bubble: { padding: 10, borderRadius: 14 },
  bubbleUser: { backgroundColor: C.userBubble, borderWidth: 1, borderColor: C.accent + '80', borderTopRightRadius: radius.sm / 2 },
  bubbleAi: { backgroundColor: C.aiBubble, borderWidth: 1, borderColor: C.border, borderTopLeftRadius: 4 },
  bubbleText: {
    color: C.white, fontSize: 13, lineHeight: 20,
    padding: 0, borderWidth: 0, backgroundColor: 'transparent',
  },
  linkBtn: { marginTop: 6, backgroundColor: C.infoSurface, borderRadius: radius.sm, borderWidth: 1, borderColor: C.accent + '50', paddingHorizontal: 10, paddingVertical: 6 },
  linkBtnText: { color: C.accent, fontSize: 11, fontWeight: '600' },
  source: { color: C.muted, fontSize: 10, marginTop: 4, marginLeft: 2 },
  messageActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 6, marginTop: 6 },
  messageAction: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.sm, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.border },
  messageActionText: { color: C.dim, fontSize: 10, fontWeight: '700' },
  deleteMessageAction: { backgroundColor: C.dangerSurface, borderColor: C.dangerBorder },
  deleteMessageActionText: { color: C.danger },
  typingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, paddingLeft: 16 },
  typingText: { fontSize: 12 },
  usageBar: { alignItems: 'flex-end', paddingHorizontal: 14, paddingTop: 6, backgroundColor: C.surface },
  usageText: { color: C.dim, fontSize: 11, fontWeight: '700' },
  inputBar: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 12, paddingVertical: 10,
    borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.surface,
  },
  input: {
    flex: 1, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.border,
    borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12,
    color: C.white, fontSize: 15, height: 50,
  },
  sendBtn: { width: 50, height: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  sendIcon: { color: C.white, fontSize: 18 },
});
