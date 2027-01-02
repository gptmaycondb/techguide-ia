import searchData from '../assets/search_index.json';
import errorCodesData from '../assets/error_codes_index.json';
import { extractErrorCodes, SERVICE_JOIN, SWAP_MARK, PLACES_OPEN, CHUNK_CAP } from './chatPrompt.js'; // mesma regra de "código de erro na pergunta" da linha do part number
import { partGroupsIn, searchTermsOf, asksPartNumber, procedureKind, procedureOnPart, procedureDone, procedureScore, foldText, voltageOf, prepareChunk, partScorePrepared, ROLLER_GROUP_IDS, placeOf, adfRollerGroup, trayRollerGroup, PART_GROUPS } from './partTerms.js';

const SYNONYMS = {
  jam:'atolamento', jams:'atolamento', atolado:'atolamento', preso:'atolamento',
  paper:'papel', feed:'alimentar', feeding:'alimentar', feeder:'alimentador',
  toner:'cartucho', cartridge:'cartucho', cartridges:'cartucho',
  supply:'suprimento', supplies:'suprimento',
  fuser:'fusor', fusing:'fusor',
  tray:'bandeja', trays:'bandeja', cassette:'bandeja',
  scan:'digitalizar', scanner:'digitalizacao', scanning:'digitalizacao',
  print:'imprimir', printing:'impressao', printed:'impressao',
  network:'rede', wifi:'rede', wireless:'rede', ethernet:'rede', ip:'rede',
  error:'erro', fault:'falha', failure:'falha', errors:'erro',
  replace:'substituir', replacement:'substituicao', install:'instalar',
  roller:'rolo', rollers:'rolo', pickup:'puxada',
  board:'placa', formatter:'formatadora', pcb:'placa',
  configure:'configurar', configuration:'configuracao', setup:'configurar',
  quality:'qualidade', streaks:'riscos', spots:'manchas', blurry:'borrado',
  document:'documento', adf:'alimentador',
  calibrate:'calibrar', calibration:'calibracao',
  reset:'reiniciar', restart:'reiniciar', reboot:'reiniciar',
  memory:'memoria', firmware:'firmware', driver:'driver',
};

export const MANUAL_INDEX_MAP = {
  // HP
  'mfpe52645':      'e52645_guia',
  'e52645_guia':    'e52645_guia',
  'cpmd':           'cpmd',
  'service':        'service',
  // HP E62655
  'mfpe62655':      'e62655_guia',
  'e62655_guia':    'e62655_guia',
  'e62655_cpmd':    'e62655_cpmd',
  'e62655_service': 'e62655_service',
  // HP E826 Series
  'hp_e826':         'hp_e826_guia',
  'hp_e826_guia':    'hp_e826_guia',
  'hp_e826_service': 'hp_e826_service',
  // Ricoh IM C3000/3500
  'ricoh_imc3000':         'ricoh_imc3000_guia',
  'ricoh_imc3000_guia':    'ricoh_imc3000_guia',
  'ricoh_imc3000_service': 'ricoh_imc3000_service',
  'ricoh_imc3000_parts':   'ricoh_imc3000_parts',
  // Ricoh MP C3004/3504
  'ricoh_mpc3004':         'ricoh_mpc3004_guia',
  'ricoh_mpc3004_guia':    'ricoh_mpc3004_guia',
  'ricoh_mpc3004_service': 'ricoh_mpc3004_service',
  // Ricoh SP 3710DN/SF
  'ricoh_sp3710':         'ricoh_sp3710_guia',
  'ricoh_sp3710_guia':    'ricoh_sp3710_guia',
  'ricoh_sp3710_service': 'ricoh_sp3710_service',
  'ricoh_sp3710_psg':     'ricoh_sp3710_psg',

  // Ricoh MP 2555/3055/3555
  'ricoh_mp2555':         'ricoh_mp2555_guia',
  'ricoh_mp3055':         'ricoh_mp2555_guia',
  'ricoh_mp3555':         'ricoh_mp2555_guia',
  'ricoh_mp2555_guia':    'ricoh_mp2555_guia',
  'ricoh_mp2555_service': 'ricoh_mp2555_service',
};

const STOPWORDS = new Set([
  'de','da','do','das','dos','em','no','na','nos','nas','para','por','com',
  'que','um','uma','ao','aos','se','ou','mas','e','a','o','as','os','este',
  'esta','esse','essa','ele','ela','eles','elas','seu','sua','seus','suas',
  'nao','sim','ja','mais','bem','muito','pode','ser','ter','tem','foi','era',
  'como','quando','onde','qual','todo','toda','todos','cada','pelo','pela',
  'the','and','for','this','that','with','from','are','has','was','not','but',
  'have','been','will','can','its','they','their','more','also','when','into',
  'use','each','which','see','note','following','using','used','then','after',
  'before','during','press','select','open','close','make','sure','you','your',
  'all','any','new','page','figure','table','step','section','chapter',
  'product','information','available','provides','refer',
  // Conversa (continuação/cortesia) e "não" com acento: sozinhas não são assunto técnico.
  // Sem isso, "continue", "depois", "não entendi", "bom dia" abriam o selo "● Manual" com
  // trechos sem relação (uma palavra qualquer que exista em algum trecho já passava no gate).
  'não','continue','continua','continuar','continuando','depois','melhor','explique','explica',
  'explicar','entendi','entender','detalhe','detalhar','detalhes','passo','passos','resposta',
  'resuma','resumo','novo','nova','restante','próximo','proximo','próxima','proxima','sobre',
  'isso','aquilo','agora','quem','bom','boa','dia','tarde','noite','olá','ola','obrigado',
  'obrigada','valeu','tchau','okay','parou','entendo','entendido','repete','repita','repetir',
  'tenta','tente','tentar','novamente','favor',
]);

function normalize(w) { return SYNONYMS[w] || w; }

function tokenize(text) {
  const errCodes = (text.match(/\d{2}\.\d{2}(?:\.\d{2})?(?:\.\*+)?/g) || [])
    .map(c => 'EC_' + c.replace(/\./g,'_'));
  const partNums = (text.match(/\b[A-Z]{1,3}\d{3,}[A-Z]?\b|\b[A-Z]{1,2}\d-\d{4,}\b/g) || [])
    .map(p => p.toLowerCase());
  const words = (text.toLowerCase().match(/[a-záéíóúâêîôûãõçàèìòùä-ÿa-z][a-záéíóúâêîôûãõçàèìòùä-ÿa-z0-9]{2,}/g) || [])
    .filter(w => !STOPWORDS.has(w))
    .map(normalize);
  return [...words, ...errCodes, ...partNums];
}

// Termos de assunto da pergunta (sem stopwords): vazio = mensagem sem assunto técnico.
export function queryTerms(query) {
  return tokenize(query);
}

function bigrams(tokens) {
  const result = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i].length > 3 && tokens[i+1].length > 3) {
      result.push(tokens[i] + '+' + tokens[i+1]);
    }
  }
  return result;
}

export function searchManual(query, indexKey, topK = 6) {
  return scoreManual(query, indexKey).slice(0, topK).map(c => c.text);
}

// Todos os trechos da chave com pontuação > 0, do maior para o menor ({ score, text }).
export function scoreManual(query, indexKey) {
  const chunks = searchData[indexKey];
  if (!chunks?.length) return [];

  const qAll = scoringTerms(query);
  if (qAll.size === 0) return [];
  const scored = chunks.map(chunk => ({ score: scoreChunk(qAll, chunk), text: chunk.t })).filter(c => c.score > 0);
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

function scoringTerms(query) {
  const qTokens = tokenize(query);
  return new Set([...qTokens, ...bigrams(qTokens)]);
}

// Pontuação por palavra de um trecho (a mesma da busca de sempre).
function scoreChunk(qAll, chunk) {
  {
    const kTerms = new Set(chunk.k.split(' '));
    const tTokens = new Set(tokenize(chunk.t));
    const tBigrams = new Set(bigrams(Array.from(tTokens)));

    let score = 0;
    for (const term of qAll) {
      if (kTerms.has(term)) score += 3;
      else if (tTokens.has(term) || tBigrams.has(term)) score += 1;
      // Partial match — limita comprimento para evitar "ricoh" inflar contra "ricohlearninginstitute"
      if (term.length > 4) {
        for (const kt of kTerms) {
          if (kt !== term && (kt.includes(term) || term.includes(kt))
              && kt.length <= term.length * 2.5 && term.length <= kt.length * 2.5) {
            score += 0.5;
          }
        }
      }
    }
    return score;
  }
}

// ── Busca do chat (app, site, offline e avaliador usam esta) ─────────────────
// Base: a busca por palavra de sempre (3 por chave, na ordem das chaves do equipamento). Só muda quando a
// pergunta cita uma peça do dicionário da marca (src/partTerms.js):
// - pede o número (part number, código, PN, "qual fusor eu peço"): na frente vão até 3 trechos em que o nome
//   da peça está na linha de um part number (tabela), com bônus pela tensão; depois, a base.
// - pede procedimento ("como trocar/limpar/ajustar o fusor", "como zerar o contador do kit"): na frente vão
//   até 2 trechos do procedimento da peça (verbo colado ao nome da peça, título "Removal and replacement:",
//   passos numerados; zerar: a frase de reset do contador); depois, a base.
// - só cita a peça ("fusor", "fuser 220V"): os 4 primeiros da base ficam; a 5ª vaga (o app usa 5 trechos
//   do manual) vai para o melhor trecho com o número da peça (se a base ainda não o tem) ou, sem tabela
//   (Ricoh), para o melhor trecho da pergunta com os sinônimos do dicionário.
export const PART_SLOT = 4;
const preparedByKey = {};
function preparedChunks(key) {
  if (!preparedByKey[key]) preparedByKey[key] = (searchData[key] || []).map(c => prepareChunk(c.t));
  return preparedByKey[key];
}
const foldedByKey = {};
function foldedChunks(key) {
  if (!foldedByKey[key]) foldedByKey[key] = (searchData[key] || []).map(c => foldText(c.t));
  return foldedByKey[key];
}
const PROC_EN = { replace: 'remove removal replace', clean: 'clean cleaning', adjust: 'adjust adjustment', reset: 'reset counter supplies' };
export const PROC_FRONT = 2;

// Preparo das tabelas de UMA chave (o ChatScreen chama em segundo plano ao abrir o chat, uma chave por vez,
// para a 1ª pergunta de peça não pagar o preparo). Devolve true se preparou agora, false se já estava pronto.
export function preparePartIndex(key) {
  if ((preparedByKey[key] && foldedByKey[key]) || !searchData[key]) return false;
  preparedChunks(key);
  foldedChunks(key);
  return true;
}

// Código de erro na pergunta = extractErrorCodes do chatPrompt.js (a MESMA regra da linha do part number) e trecho que
// é seção de código de erro (começa pelo código, ou traz a "Recommended action" do CPMD). Só na ordem da vaga da peça (5b).
export const hasErrorCodeInQuery = query => extractErrorCodes(String(query || '')).length > 0;
const ERROR_CHUNK_HEAD = /^\s*(?:●\s*)?(?:SC\s?\d{3}|\d{2}\.[0-9A-FXYZ]{2,3}\.[0-9A-FXYZ]{2}\b)/i;
export function isErrorCodeChunk(text) {
  return ERROR_CHUNK_HEAD.test(text) || /\bRecommended action for (customers|call-center|onsite)/i.test(text);
}

// Selo (PR "selo geral falso"): searchManualForChatDetailed devolve também a EVIDÊNCIA — os trechos que a busca
// achou pela peça (procedimento da peça; peça a até 60 caracteres de um part number) e não só por palavra. O selo
// "● Manual" também vale quando um deles está entre os enviados (src/chatPrompt.js → assembleChatContext).
export function searchManualForChat(query, searchKeys, brand) {
  return searchManualForChatDetailed(query, searchKeys, brand).chunks;
}
export function searchManualForChatDetailed(query, searchKeys, brand) {
  const keys = [...new Set(searchKeys || [])];
  const out = (chunks, evidence = []) => ({ chunks, evidence: evidence.filter(t => chunks.includes(t)) });
  const base = keys.flatMap(k => searchManual(query, k, 3));
  const groups = partGroupsIn(query, brand);
  const asksNumber = asksPartNumber(query);
  let kind = asksNumber || !brand ? null : procedureKind(query, brand);
  if (kind && kind !== 'reset' && procedureDone(query)) kind = null; // "Troquei a PCDU. Em qual SP…": a troca já foi feita
  // "rolo"/"rolo pegador" + ADF = kit de rolos do ADF (decisão 2 do PR "troca na limpeza"): "como trocar o rolo do ADF"
  const adfRoll = kind && kind !== 'reset' ? adfRollerGroup(query, brand) : null;
  if (adfRoll) return procedureSearch(query, keys, base, kind, searchTermsOf([adfRoll]), searchTermsOf([adfRoll]), brand, [adfRoll.id]);
  // "rolo" + bandeja/gaveta sem outra peça = kit de rolos daquele lugar (acréscimo A): "como trocar o rolo da bandeja 3"
  // Só quando o manual tem a seção de rolo desse lugar (E52645); sem ela (E826, E62655) a busca fica a de antes.
  const trayRoll = kind && kind !== 'reset' && keys.some(k => procedureSections(k).some(x => x.roller && x.place === placeOf(query)))
    ? trayRollerGroup(query, brand) : null;
  if (trayRoll) return procedureSearch(query, keys, base, kind, searchTermsOf([trayRoll]), searchTermsOf([trayRoll]), brand, [trayRoll.id]);
  if (kind && (kind === 'reset' || procedureOnPart(query, brand))) {
    return procedureSearch(query, keys, base, kind, searchTermsOf(groups), searchTermsOf(partGroupsIn(query, brand, { also: false })), brand,
      partGroupsIn(query, brand, { also: false }).map(g => g.id));
  }
  if (kind || !groups.length) return out(base);
  const terms = searchTermsOf(groups);
  if (!terms.length) return out(base);
  const volt = voltageOf(query);
  const expanded = query + ' ' + terms.join(' ');
  const qAll = scoringTerms(expanded);
  // melhor trecho da pergunta com os sinônimos: só calculado quando não há tabela com a peça
  const expandedBestText = () => {
    let best = null;
    for (const k of keys) { const top = scoreManual(expanded, k)[0]; if (top && (!best || top.score > best.score)) best = top; }
    return best && best.text;
  };
  // a peça pedida vem antes da peça do "also" (a correia do fusor antes do fusor; o fusor entra se a correia não tem número)
  const ownTerms = searchTermsOf(partGroupsIn(query, brand, { also: false }));
  const hasAlso = ownTerms.length < terms.length;
  // desempate entre linhas da peça PEDIDA pelas palavras dela (sem as do "also"): "forward roller" no E62655 = o kit das
  // bandejas (J8J70-67903), não o kit do ADF que empata na pontuação da peça
  const qOwn = hasAlso ? scoringTerms(query + ' ' + ownTerms.join(' ')) : null;
  const part = new Map();
  for (const k of keys) {
    const prep = preparedChunks(k), chunks = searchData[k] || [];
    prep.forEach((p, i) => {
      const s = partScorePrepared(p, terms, volt, brand);
      if (s > 0 && !part.has(chunks[i].t)) {
        const own = hasAlso && ownTerms.length ? partScorePrepared(p, ownTerms, volt, brand) : 0;
        part.set(chunks[i].t, { part: s, own, kwOwn: own > 0 ? scoreChunk(qOwn, chunks[i]) : 0, kw: scoreChunk(qAll, chunks[i]) });
      }
    });
  }
  const withPart = [...part.entries()].map(([text, v]) => ({ text, ...v }))
    .sort((a, b) => b.own - a.own || b.part - a.part || b.kwOwn - a.kwOwn || (a.own > 0 && b.own > 0 ? 0 : b.kw - a.kw));
  const uniq = list => list.filter((t, i) => typeof t === 'string' && t && list.indexOf(t) === i);
  if (asksNumber) {
    // sem linha de tabela (Ricoh, ou peça sem número): o melhor trecho com os sinônimos; sem ele, a base
    let ranked = withPart.map(c => c.text);
    // "código" aqui é o part number (item 5b): sem código de erro na pergunta, trecho de tabela/lista de peças vem antes
    // de trecho de código de erro ("Qual o código do cooler?": a tabela com "Fan (FM1) RK2-8068-000CN" antes do
    // "57.00.01 … Main fan (FM1) failure"). O trecho de erro continua como reserva: se estava entre os 3, fica.
    if (!hasErrorCodeInQuery(query)) {
      const top3 = ranked.slice(0, 3), reserve = top3.find(isErrorCodeChunk);
      ranked = [...ranked.filter(t => !isErrorCodeChunk(t)), ...ranked.filter(isErrorCodeChunk)];
      if (reserve && !ranked.slice(0, 3).includes(reserve)) ranked = [...ranked.slice(0, 2), reserve, ...ranked.slice(2)];
    }
    const front = ranked.length ? ranked.slice(0, 3) : [expandedBestText()].filter(Boolean);
    return out(uniq([...front, ...base]), ranked.slice(0, 3));
  }
  const top = base.slice(0, PART_SLOT + 1);
  const head = base.slice(0, PART_SLOT);
  let slot = null;
  if (withPart.length) {
    // a peça pedida vem antes da do "also": com número da peça pedida, a base só basta se já tem a linha DELA
    const byOwn = hasAlso && withPart[0].own > 0, pts = t => (part.has(t) ? (byOwn ? part.get(t).own : part.get(t).part) : 0);
    if (top.some(t => pts(t) >= (byOwn ? withPart[0].own : withPart[0].part))) return out(base, top.filter(t => pts(t) > 0));
    const next = withPart.find(c => !head.includes(c.text));
    slot = next ? next.text : null;
  } else {
    const best = expandedBestText();
    if (best && !top.includes(best)) slot = best;
  }
  const chunks = slot ? uniq([...head, slot, ...base.slice(PART_SLOT)]) : base;
  return out(chunks, chunks.filter(t => part.has(t)));
}

// Procedimento: até 2 trechos do procedimento na frente, depois a base. Sem peça do dicionário, só o zerar
// contador procura (pela frase de reset); troca/limpeza/ajuste sem peça ficam na busca de antes.
// A peça pedida vem antes da peça do "also" (o rolo pegador antes do kit de rolos). Sem procedimento achado, a
// frente são até 2 trechos de tabela com o part number da peça (ou do "also"): a IA recebe o número da peça
// (E52645 "como trocar o rolo pegador": os kits de rolos das bandejas) e o selo vale.
function procedureSearch(query, keys, base, kind, terms, ownTerms = [], brand, ownIds = []) {
  const out = (chunks, evidence = []) => ({ chunks, evidence: evidence.filter(t => chunks.includes(t)) });
  if (!terms.length && kind !== 'reset') return out(base);
  const hasAlso = ownTerms.length > 0 && ownTerms.length < terms.length;
  const qAll = scoringTerms(query + ' ' + terms.join(' ') + ' ' + PROC_EN[kind]);
  const cands = [];
  for (const k of keys) {
    const folded = foldedChunks(k), chunks = searchData[k] || [];
    folded.forEach((f, i) => {
      const d = {}, s = procedureScore(f, kind, terms, d);
      if (s <= 0) return;
      const own = hasAlso ? procedureScore(f, kind, ownTerms) : 0;
      // procedimento só da peça do "also" (o kit de rolos na pergunta do rolo pegador): só o título do procedimento
      // conta; a frase solta ("Install a new roller kit" numa ação recomendada) não é o procedimento
      if (hasAlso && own === 0 && d.best < 5) return;
      cands.push({ text: chunks[i].t, own, proc: s, best: d.best, kw: scoreChunk(qAll, chunks[i]), key: k, i });
    });
  }
  // peça sem "Removal and replacement" (título, 5 pontos): a seção "Clean the …" que tira e põe a peça (PR "troca na limpeza")
  const sec = sectionFront(query, keys, base, kind, terms, ownTerms, hasAlso, brand, qAll, ownIds, cands);
  if (sec) return sec;
  if (!cands.length) return kind === 'reset' ? out(base) : partTableFront(keys, base, terms, ownTerms, hasAlso, brand, qAll);
  cands.sort((a, b) => b.own - a.own || b.proc - a.proc || b.kw - a.kw);
  const front = [];
  for (const c of cands) { if (!front.some(f => f.text === c.text)) front.push(c); if (front.length >= PROC_FRONT) break; }
  const list = [...front.map(c => c.text), ...base].filter((t, i, l) => typeof t === 'string' && t && l.indexOf(t) === i);
  // só os trechos da frente do procedimento ganham o bloco "Before performing service" (decisão 3 do plano)
  const chunks = list.map(t => { const c = front.find(f => f.text === t); return c ? withServiceBefore(c.key, c.i) : t; });
  return out(chunks, chunks.slice(0, front.length));
}

// ── Troca dentro da limpeza (PR "troca na limpeza") ──────────────────────────
// No service do E52645 os rolos das bandejas não têm "Removal and replacement": a troca está dentro das seções de limpeza
// "Clean the Tray 1 roller and separation pad" (Step 1 Remove the roller … Step 5 Install the roller) e "Clean the Tray
// 2-X rollers" (NOTE "the procedure is correct for replacing the Tray 2 pickup and feed roller…"). Seção = título
// "Clean the …" seguido de "Use the following procedure(s)" (o sumário não tem essa frase; "Step 3: Clean the …" é passo,
// não seção), até o próximo título de seção. É de TROCA quando tira e põe a mesma coisa ("Step n: Remove the X" e
// "Step n: Install the X") ou diz "correct for replacing". Peça da seção: rolos (título com roller(s)/separation pad);
// "Tray 1", "Tray 2-X" e "document feeder" só dão o lugar.
const SECTION_RX = /\bClean the ([^.]{3,90}?) Use the following procedures?\b/g;
const SECTION_END_RX = /\bClean the (?:(?!Step \d)[^.]){3,90}? Use the following procedures?\b|\bSolve [a-z ]{3,40} problems Review\b|\bRemoval and replacement: [^.]{1,80}?\bLearn\b/g;
// "Step 3: Clean the …" é passo e "Figure 4-150 Clean the rollers and pad" é legenda: nenhum dos dois abre nem fecha seção
const isStepTitle = (text, at) => /(Step \d+:|Figure \d+-\d+)\s*$/.test(text.slice(Math.max(0, at - 16), at));
const sectionsByKey = {};
// Trechos seguidos do índice se sobrepõem: o fim de a é o começo de b. Procura o ponto em que o resto de a é o começo de b
// (o começo de b pode aparecer antes em a: "CAUTION: When handling the roller assembly…" se repete na seção).
function joinOverlap(a, b) {
  const head = b.slice(0, 60);
  for (let k = a.indexOf(head); k >= 0; k = a.indexOf(head, k + 1)) if (b.startsWith(a.slice(k))) return a.slice(0, k) + b;
  const k = a.lastIndexOf(head);
  return k >= 0 ? a.slice(0, k) + b : a + ' ' + b;
}
function sectionEnd(text, from) {
  SECTION_END_RX.lastIndex = from;
  let m;
  while ((m = SECTION_END_RX.exec(text))) if (!isStepTitle(text, m.index)) return m.index;
  return -1;
}
export function procedureSections(key) {
  if (sectionsByKey[key]) return sectionsByKey[key];
  const n = (searchData[key] || []).map(c => String(c.t).replace(/\s+/g, ' ').trim());
  const out = [], seen = new Set();
  n.forEach((t, i) => {
    SECTION_RX.lastIndex = 0;
    let m;
    while ((m = SECTION_RX.exec(t))) {
      const title = 'Clean the ' + m[1];
      if (isStepTitle(t, m.index) || /\bStep \d+:/.test(m[1]) || seen.has(title)) continue;
      let text = t.slice(m.index), j = i, end = sectionEnd(text, title.length);
      while (end < 0 && j + 1 < n.length && j < i + 4) { j++; text = joinOverlap(text, n[j]); end = sectionEnd(text, title.length); }
      text = (end < 0 ? text : text.slice(0, end)).trim();
      const objs = verb => new Set([...text.matchAll(new RegExp(`Step \\d+: ${verb} the ([a-z]+(?: [a-z]+)?)`, 'g'))].map(x => x[1]));
      const rem = objs('Remove'), ins = objs('Install');
      const swap = [...rem].some(o => ins.has(o)) || /\bcorrect for replacing\b/.test(text);
      const place = /\bTray 1\b/.test(title) ? 'tray1' : /\bTray 2/.test(title) ? 'tray2' : /\bdocument feeder\b/i.test(title) ? 'adf' : null;
      seen.add(title);
      out.push({ key, title, text, from: i, to: j, swap, place, roller: /\b(rollers?|separation pad)\b/i.test(title) });
    }
  });
  return (sectionsByKey[key] = out);
}
// A seção em até 2 trechos de CHUNK_CAP; na troca, o título vai com a marca SWAP_MARK (o offline a tira).
export function sectionPieces(sec, swap) {
  const mark = swap ? SWAP_MARK : '', body = sec.text.slice(sec.title.length);
  const head1 = sec.title + mark;
  if (head1.length + body.length <= CHUNK_CAP) return [head1 + body];
  let cut = body.lastIndexOf('. ', CHUNK_CAP - head1.length);
  cut = cut < 0 ? CHUNK_CAP - head1.length : cut + 1;
  return [head1 + body.slice(0, cut), `${sec.title} (continuação)${mark} ${body.slice(cut).trim()}`];
}
// Troca/limpeza de rolo: com lugar na pergunta, só a seção desse lugar; sem lugar, as das bandejas (bandeja 1 e 2-X; o ADF
// vai só com o número da tabela). Na troca, só quando a peça pedida não tem título "Removal and replacement" (E826 e
// E62655 têm: nada muda). Depois das seções, a melhor tabela com o part number (os kits de cada lugar), depois a base.
const PLACE_ORDER = ['tray1', 'tray2'];
function sectionFront(query, keys, base, kind, terms, ownTerms, hasAlso, brand, qAll, ownIds, cands) {
  if (kind !== 'replace' && kind !== 'clean') return null;
  if (!ownIds.some(id => ROLLER_GROUP_IDS.has(id))) return null;
  // R&R da peça (rolo) pedida: "Removal and replacement: Tray 1 roller kit" (E826), "… pickup roller assembly" (E62655).
  // Só os termos de rolo contam (o R&R da bandeja 2 não é dos rolos) e trecho de dentro da própria seção não conta
  // ("Use the following procedure to remove the separation pad assembly" é passo da seção de limpeza).
  const all = keys.flatMap(k => procedureSections(k));
  const inSection = c => all.some(s => s.key === c.key && c.i >= s.from && c.i <= s.to);
  const ownRoller = searchTermsOf(partGroupsIn(query, brand, { also: false }).filter(g => ROLLER_GROUP_IDS.has(g.id)));
  const rollerTerms = ownRoller.length ? ownRoller : ownTerms; // "rolo da bandeja 3": os termos do kit de rolos
  if (kind === 'replace' && rollerTerms.length && cands.some(c => {
    if (inSection(c)) return false;
    const d = {}; procedureScore(foldText(c.text), kind, rollerTerms, d); return d.best >= 5;
  })) return null;
  const place = placeOf(query);
  const secs = all.filter(s => s.roller && (kind === 'clean' || s.swap)
    && (place ? s.place === place : PLACE_ORDER.includes(s.place)))
    .sort((a, b) => PLACE_ORDER.indexOf(a.place) - PLACE_ORDER.indexOf(b.place));
  if (!secs.length) return null;
  const pieces = secs.flatMap(s => sectionPieces(s, kind === 'replace'));
  // Tabela dos kits de rolo em toda seção de rolo das bandejas: procurada pelos termos do kit de rolos ("roller kit",
  // "roller and pad"…), não pelos da peça pedida — "rolo de alimentação" achava um trecho do CPMD com o kit obsoleto e
  // "rolo separador" o diagrama de peças (service #555 é a tabela, com "Replaces F2A68-67913 that is obsolete").
  const kit = (PART_GROUPS[brand] || []).find(g => g.id === 'kit_rolos');
  const tTerms = kit && secs.some(s => s.place !== 'adf') ? searchTermsOf([kit]) : terms;
  let table = kitTable(keys, tTerms);
  if (!table.length) table = partTableFront(keys, [], tTerms, tTerms, false, brand, qAll).chunks.slice(0, 1);
  // Troca sem lugar: a linha dos lugares (o que tem passos, o que só tem o número) no começo da tabela
  if (kind === 'replace' && !place && table.length) table = [placesLine(secs, table[0]) + table[0]];
  const chunks = [...pieces, ...table, ...base].filter((t, i, l) => typeof t === 'string' && t && l.indexOf(t) === i);
  return { chunks, evidence: [...pieces, ...table] };
}

// Tabela de kits ("Kit Description … Part number") que mais cita os termos do kit: escolha direta, sem a pontuação da
// pergunta (no "rolo separador" a busca por palavra preferia o diagrama de conectores).
function kitTable(keys, tTerms) {
  let best = null, bestN = 0;
  for (const k of keys) (searchData[k] || []).forEach(c => {
    const t = foldText(String(c.t).replace(/\s+/g, ' '));
    if (!/kit description/.test(t)) return;
    const n = tTerms.reduce((a, term) => a + t.split(foldText(term)).length - 1, 0);
    if (n > bestN) { best = c.t; bestN = n; }
  });
  return best ? [best] : [];
}

const PLACE_NAME = { tray1: 'bandeja 1', tray2: 'bandejas 2/3' };
export function placesLine(secs, table) {
  const withSteps = [...new Set(secs.map(s => PLACE_NAME[s.place]).filter(Boolean))];
  const adf = /document feeder maintenance kit/i.test(String(table).replace(/\s+/g, ' '));
  const n = withSteps.length + (adf ? 1 : 0), count = ['', 'o lugar', 'os dois', 'os três'][n] || 'todos';
  return PLACES_OPEN + `${withSteps.join(' e ')} ${withSteps.length > 1 ? 'têm' : 'tem'} os passos nos trechos` +
    (adf ? "; ADF: só o número na tabela ('Document feeder maintenance kit' = kit de rolos do ADF)" : '') +
    `. Responda ${count}, cada um com o seu part number` + (adf ? "; para o ADF, não mande ao PDF: sugira perguntar 'como trocar os rolos do ADF' (o app tem esse procedimento)" : '') + '.]\n';
}

// Procedimento sem procedimento achado: até 2 trechos de tabela com o part number da peça (peça pedida antes da do
// "also"), depois a base. Sem tabela (Ricoh, peça sem número), a base, sem evidência.
function partTableFront(keys, base, terms, ownTerms, hasAlso, brand, qAll) {
  const seen = new Set(), rows = [];
  for (const k of keys) {
    const prep = preparedChunks(k), chunks = searchData[k] || [];
    prep.forEach((p, i) => {
      const s = partScorePrepared(p, terms, null, brand);
      if (s > 0 && !seen.has(chunks[i].t)) { seen.add(chunks[i].t); rows.push({ text: chunks[i].t, own: hasAlso ? partScorePrepared(p, ownTerms, null, brand) : 0, part: s, kw: scoreChunk(qAll, chunks[i]) }); }
    });
  }
  if (!rows.length) return { chunks: base, evidence: [] };
  rows.sort((a, b) => b.own - a.own || b.part - a.part || b.kw - a.kw);
  const front = rows.slice(0, PROC_FRONT).map(r => r.text);
  const chunks = [...front, ...base].filter((t, i, l) => typeof t === 'string' && t && l.indexOf(t) === i);
  return { chunks, evidence: front };
}

// Procedimento completo (PR "procedimento + µ"): os trechos do índice se sobrepõem, e o bloco "Before performing
// service" (desligar, tirar o cabo, esperar o fusor esfriar) às vezes fica no fim do trecho ANTERIOR — o T1 do #97
// (E826 "como trocar o fusor") saiu sem "desligue e tire o cabo". Quando o trecho tem "After performing service" sem
// "Before" antes dele, junta na frente (antes da marca SERVICE_JOIN) o bloco do trecho anterior da mesma chave: do
// último "Before" até o 1º de "After performing service", "Use the table below" (tabela de peças não é passo) ou o
// começo da sobreposição. Só se o "Before" for do mesmo procedimento: nenhum "Removal and replacement: … Learn"
// (começo de procedimento; "Removal and replacement: Fuser 757" é cabeçalho de página) entre o começo do trecho e o
// "After", nem entre o "Before" usado e o fim do trecho anterior. Na prática, só os manuais de service HP.
const SVC_BEFORE = 'Before performing service', SVC_AFTER = 'After performing service';
const PROC_TITLE_RX = /Removal and replacement: [^.]{1,80}?\bLearn\b/;
export function serviceBeforeBlock(prev, cur) {
  if (typeof prev !== 'string' || typeof cur !== 'string') return null;
  const ai = cur.indexOf(SVC_AFTER);
  if (ai < 0 || cur.lastIndexOf(SVC_BEFORE, ai) >= 0 || PROC_TITLE_RX.test(cur.slice(0, ai))) return null;
  const pb = prev.lastIndexOf(SVC_BEFORE);
  if (pb < 0 || PROC_TITLE_RX.test(prev.slice(pb))) return null;
  let end = prev.length;
  for (const stop of [SVC_AFTER, 'Use the table below']) { const x = prev.indexOf(stop, pb); if (x >= 0 && x < end) end = x; }
  const overlap = prev.indexOf(cur.slice(0, 60));
  if (overlap > pb && overlap < end) end = overlap;
  const block = prev.slice(pb, end).trim();
  return block || null;
}
export function withServiceBefore(key, i) {
  const chunks = searchData[key] || [], cur = chunks[i] && chunks[i].t;
  const block = i > 0 ? serviceBeforeBlock(chunks[i - 1].t, cur) : null;
  return block ? block + SERVICE_JOIN + cur : cur;
}

// Verifica se uma chave do índice (ex: "50.2X.YZ") é um padrão wildcard HP
// que corresponde a um código real (ex: "50.2F.00") com dígitos hex.
function wildcardMatchHP(pattern, code) {
  if (!/[XYZ]/.test(pattern)) return false;
  const regex = new RegExp(
    '^' + pattern.replace(/\./g, '\\.').replace(/[XYZ]/g, '[0-9A-Fa-f]') + '$',
    'i'
  );
  return regex.test(code);
}

// indexKey aceita string (key única) ou array de strings (todas as keys do modelo).
// Array = isolamento cross-model preservado; as keys do modelo delimitam o filtro.
// NÃO "simplificar" de volta para uma key única — ver CLAUDE.md § searchErrorCode.
export function searchErrorCode(query, indexKey) {
  const keySet = indexKey
    ? new Set(Array.isArray(indexKey) ? indexKey : [indexKey])
    : null;
  const matchKey = keySet ? e => keySet.has(e.key) : () => true;

  // Normaliza "SC 400" → "SC400", "SC 543-00" → "SC543-00"
  const q = query.trim().replace(/\b(SC)\s+(\d)/gi, '$1$2');
  const codes = [
    // Captura o sufixo "-NN" quando presente (ex: "SC681-12") para acertar o
    // subcódigo exato; sem hífen continua casando a base/forma canônica (SC68112).
    ...(q.toUpperCase().match(/SC\d{3,6}(?:-\d{2})?/g) || []),
    ...(q.match(/\b\d{2}\.\d{2}(?:\.\d{2}(?:\.\d{2})?)?\b/g) || []),
    // HP codes com dígitos hex (ex: 50.2F.00, 49.38.07 com letra)
    ...(q.toUpperCase().match(/\b\d{2}\.[0-9A-F]{2,3}(?:\.[0-9A-F]{2})?\b/g) || []),
    ...(q.toUpperCase().match(/\bJ\d{3,6}\b/g) || []),
  ];

  const direct = q.toUpperCase().replace(/^(ERRO|ERROR|CODIGO|CODE|FALHA)\s+/i, '').trim();
  const toTry = codes.length > 0 ? codes : [direct];

  const raw = [];
  for (const code of toTry) {
    let matchedForModel = false;
    if (errorCodesData[code]) {
      const filtered = errorCodesData[code].filter(matchKey);
      if (filtered.length) {
        raw.push(...filtered.map(e => e.text));
        matchedForModel = true;
      }
    }
    if (!matchedForModel) {
      for (const [k, entries] of Object.entries(errorCodesData)) {
        if (k === code) continue;
        if (k.startsWith(code) || (code.length >= 4 && k.includes(code)) || wildcardMatchHP(k, code)) {
          const filtered = entries.filter(matchKey);
          if (filtered.length) raw.push(...filtered.map(e => e.text));
          if (raw.length >= 5) break;
        }
      }
    }
    if (raw.length >= 5) break;
  }
  // Dedup by leading 80 chars (same text may appear under multiple matching keys)
  const seen = new Set();
  const results = [];
  for (const t of raw) {
    const sig = t.slice(0, 80);
    if (!seen.has(sig)) { seen.add(sig); results.push(t); }
    if (results.length >= 5) break;
  }
  return results;
}

// Existência de um código no índice para as keys do modelo — pela CHAVE do índice, não pelo texto.
// Conta: chave exata, família digitada (ex.: "13.B2" → chaves 13.B2.*) ou padrão HP curinga
// (ex.: chave "50.2X.YZ" cobre "50.2F.00"). Usado pela regra "código inexistente = não localizado".
export function errorCodeExists(code, indexKey) {
  const keySet = new Set(Array.isArray(indexKey) ? indexKey : [indexKey]);
  const hasForModel = k => (errorCodesData[k] || []).some(e => keySet.has(e.key));
  if (hasForModel(code)) return true;
  for (const k of Object.keys(errorCodesData)) {
    if ((k.length > code.length && k.startsWith(code)) || wildcardMatchHP(k, code)) {
      if (hasForModel(k)) return true;
    }
  }
  return false;
}

// Structured variant for UI cards. Keep searchErrorCode above untouched: it feeds AI context.
export function searchErrorCodeEntries(query, indexKey) {
  const keySet = indexKey ? new Set(Array.isArray(indexKey) ? indexKey : [indexKey]) : null;
  const matchKey = keySet ? entry => keySet.has(entry.key) : () => true;
  const q = query.trim().replace(/\b(SC)\s+(\d)/gi, '$1$2');
  const codes = [
    ...(q.toUpperCase().match(/SC\d{3,6}(?:-\d{2})?/g) || []),
    ...(q.match(/\b\d{2}\.\d{2}(?:\.\d{2}(?:\.\d{2})?)?\b/g) || []),
    ...(q.toUpperCase().match(/\b\d{2}\.[0-9A-F]{2,3}(?:\.[0-9A-F]{2})?\b/g) || []),
    ...(q.toUpperCase().match(/\bJ\d{3,6}\b/g) || []),
  ];
  if (codes.length === 0) return [];

  const raw = [];
  for (const code of codes) {
    let matchedForModel = false;
    if (errorCodesData[code]) {
      const filtered = errorCodesData[code].filter(matchKey);
      if (filtered.length) {
        raw.push(...filtered.map(entry => ({ code, serviceKey: entry.key, text: entry.text })));
        matchedForModel = true;
      }
    }
    if (!matchedForModel) {
      for (const [matchedCode, entries] of Object.entries(errorCodesData)) {
        if (matchedCode === code) continue;
        if (matchedCode.startsWith(code) || (code.length >= 4 && matchedCode.includes(code)) || wildcardMatchHP(matchedCode, code)) {
          raw.push(...entries.filter(matchKey).map(entry => ({ code: matchedCode, serviceKey: entry.key, text: entry.text })));
          if (raw.length >= 5) break;
        }
      }
    }
    if (raw.length >= 5) break;
  }
  const seen = new Set();
  return raw.filter(entry => {
    const sig = `${entry.code}:${entry.serviceKey}:${entry.text.slice(0, 80)}`;
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  }).slice(0, 5);
}

export function hasRelevantContent(query, indexKey, minScore = 2) {
  const chunks = searchData[indexKey];
  if (!chunks) return false;
  const qTokens = new Set(tokenize(query));
  for (const chunk of chunks) {
    const kTerms = new Set(chunk.k.split(' '));
    let score = 0;
    for (const t of qTokens) {
      if (kTerms.has(t)) score += 3;
      if (score >= minScore) return true;
    }
  }
  return false;
}

// Gate booleano para o selo "● Manual" e o modo offline.
// errorChunks>0 é condição suficiente: a entrada vem do error_codes_index.json,
// que é construído a partir dos PDFs — logo o conteúdo é "do manual" por definição.
// hasRelevantContent verifica keywords EC_* no search_index, que não cobre subcódigos
// bullet nem stubs adicionados fora da extração textual (ex: Lote 1, PR-2).
// Confirmado via APK diagnóstico (device Hermes): q=66.80.03, errorChunks=1,
// hasRC=[false,false,false] → resultado correto é true.
export function computeFoundInManual(errorChunks, chunks, hasRC, evidence = false) {
  if (errorChunks.length > 0) return true;
  return chunks.length > 0 && (hasRC.some(Boolean) || evidence === true);
}
