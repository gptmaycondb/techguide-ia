// Dicionário de peças — fonte única (app, site e avaliador leem daqui). Conferido pelo Maycon
// (respostas 1B–5B do PR da busca de peças). POR MARCA:
// - HP: "bandeja 1"/"tray 1" é a bandeja manual (multiuso); "gaveta 1" é a 1ª gaveta de papel = Tray 2;
//   "bandeja N"/"gaveta N"/"tray N"/"cassette N" com N ≥ 2 = Tray N (número da etiqueta).
// - Ricoh: "bandeja N" = "gaveta N" = Tray N desde o 1 (a Tray 1 é a 1ª gaveta); a manual é o bypass.
// Cada grupo: terms (valem uns pelos outros e são procurados nos trechos), aliases (só reconhecem a
// pergunta; não são procurados nos trechos), also (grupos que a pergunta também procura).
// status 'proposto' = achado nos manuais, ainda não conferido pelo Maycon.
import { PN_PATTERN } from './partPattern.js';

const HP = [
  { id: 'fusor', terms: ['fusor', 'unidade fusora', 'fusão', 'fuser', 'fuser unit', 'fuser assembly'] },
  { id: 'correia_fusor', terms: ['correia do fusor', 'fuser belt'] },
  { id: 'rolo_pressao', terms: ['rolo de pressão', 'pressure roller', 'fuser pressure roller'] },
  { id: 'cilindro', terms: ['cilindro', 'tambor', 'unidade de imagem', 'drum', 'drum unit', 'imaging drum'] },
  { id: 'revelador', terms: ['revelador', 'unidade de revelação', 'developer', 'developer unit'] },
  { id: 'rolo_pegador', terms: ['rolo pegador', 'pickup roller', 'pick-up roller'] },
  { id: 'rolo_alimentacao', terms: ['rolo de alimentação', 'feed roller', 'forward roller'] },
  { id: 'rolo_separador', terms: ['rolo separador', 'separation roller', 'reverse roller', 'separation pad'] },
  { id: 'kit_rolos', terms: ['kit de rolos', 'roller kit'] },
  { id: 'rolete', terms: [], aliases: ['rolete', 'roletes'], also: ['rolo_pegador', 'rolo_alimentacao', 'rolo_separador', 'kit_rolos'] },
  { id: 'rolo_transferencia', terms: ['rolo de transferência', 'transfer roller'] },
  { id: 'correia_transferencia', terms: ['correia de transferência', 'transfer belt', 'itb', 'ptb', 'paper transfer belt'] },
  { id: 'kit_manutencao', terms: ['kit de manutenção', 'maintenance kit'] },
  { id: 'bandeja_manual', terms: ['bandeja manual', 'bandeja 1', 'bypass', 'tray 1', 'multipurpose tray'], proposed: ['bandeja multiuso'] },
  { id: 'formatadora', terms: ['placa formatadora', 'placa lógica', 'formatadora', 'formatter', 'formatter board', 'formatter pca'] },
  { id: 'fonte', terms: ['fonte', 'fonte de alimentação', 'fonte de baixa tensão', 'lvps', 'low-voltage power supply', 'low voltage power supply', 'power supply'] },
  { id: 'fonte_alta', terms: ['fonte de alta tensão', 'hvps', 'high-voltage power supply', 'high voltage power supply'] },
  { id: 'laser', terms: ['unidade laser', 'scanner laser', 'laser', 'laser scanner', 'laser/scanner assembly', 'lsu'] },
  { id: 'painel', terms: ['painel', 'painel de controle', 'control panel'] },
  { id: 'adf', terms: ['alimentador de documentos', 'adf', 'document feeder'] },
  { id: 'kit_rolos_adf', terms: ['kit de rolos do adf', 'adf roller kit'], proposed: ['rolos do adf', 'document feeder rollers', 'document feeder roller kit'] },
  { id: 'toner', terms: ['toner', 'cartucho de toner', 'toner cartridge'] },
  // achados nos manuais, para o Maycon conferir
  { id: 'duplex', terms: ['duplex', 'unidade duplex', 'duplex unit', 'duplexer'], status: 'proposto' },
  { id: 'grampeador', terms: ['grampeador', 'stapler', 'staple cartridge', 'cartucho de grampos'], status: 'proposto' },
  { id: 'finalizador', terms: ['finalizador', 'finisher'], status: 'proposto' },
];

const RICOH = [
  { id: 'unidade_fusao', terms: ['unidade de fusão', 'fusor', 'fusing unit'] },
  { id: 'rolo_aquecedor', terms: ['rolo aquecedor', 'hot roller', 'heat roller', 'heating roller'] },
  { id: 'rolo_pressao', terms: ['rolo de pressão', 'pressure roller'] },
  { id: 'pcdu', terms: ['pcdu', 'unidade de cilindro e revelação'] },
  { id: 'unidade_cilindro', terms: ['unidade do cilindro', 'drum unit'] },
  { id: 'cilindro', terms: ['cilindro', 'tambor', 'drum', 'opc'] },
  { id: 'unidade_revelacao', terms: ['unidade de revelação', 'development unit'] },
  { id: 'revelador', terms: ['revelador', 'developer'], also: ['unidade_revelacao'] },
  { id: 'correia_transferencia', terms: ['correia de transferência', 'itb', 'transfer belt', 'image transfer belt'] },
  { id: 'rolo_transferencia', terms: ['rolo de transferência', 'transfer roller', 'ptr'] },
  { id: 'bandeja_manual', terms: ['bandeja manual', 'bypass', 'bypass tray'] },
  { id: 'rolo_pegador', terms: ['rolo pegador', 'pickup roller', 'pick-up roller'] },
  { id: 'rolo_alimentacao', terms: ['rolo de alimentação', 'paper feed roller', 'feed roller'] },
  { id: 'rolo_separador', terms: ['rolo separador', 'separation roller', 'friction pad'] },
  { id: 'frasco_toner', terms: ['frasco de toner', 'toner bottle'] },
  { id: 'frasco_residual', terms: ['frasco de toner residual', 'waste toner bottle'] },
  { id: 'rolo_carga', terms: ['rolo de carga', 'charge roller'] },
  { id: 'lamina_limpeza', terms: ['lâmina de limpeza', 'cleaning blade'] },
  // achados nos manuais, para o Maycon conferir
  { id: 'duplex', terms: ['duplex', 'unidade duplex', 'duplex unit'], status: 'proposto' },
  { id: 'finalizador', terms: ['finalizador', 'finisher'], status: 'proposto' },
  { id: 'adf', terms: ['alimentador de documentos', 'adf', 'ardf', 'spdf', 'dspf', 'document feeder'], status: 'proposto' },
];

// Bandejas numeradas (1 a 5). HP: a 1 é a manual (grupo acima); "gaveta 1" = 1ª gaveta = Tray 2.
for (let n = 2; n <= 5; n++) {
  HP.push({ id: `tray_${n}`, terms: [`bandeja ${n}`, `gaveta ${n}`, `tray ${n}`, `cassette ${n}`],
    ...(n === 2 ? { aliases: ['gaveta 1', 'primeira gaveta', 'primeira gaveta de papel'] } : {}) });
}
for (let n = 1; n <= 5; n++) {
  RICOH.push({ id: `tray_${n}`, terms: [`bandeja ${n}`, `gaveta ${n}`, `tray ${n}`],
    ...(n === 1 ? { aliases: ['primeira gaveta', 'primeira gaveta de papel'] } : {}) });
}

export const PART_GROUPS = { hp: HP, ricoh: RICOH };

// Minúsculas, sem acento, espaços simples; "gaveta 02"/"bandeja02"/"cassette 02" → "gaveta 2"…
export function normalizeText(s) {
  return String(s == null ? '' : s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(gaveta|bandeja|tray|cassette)\s*0*([1-9])\b/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

const escapeRx = t => t.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
export const termRegex = (t, flags = '') => new RegExp(`(^|[^a-z0-9])(${escapeRx(normalizeText(t))})(?=$|[^a-z0-9])`, flags);

// Grupos da marca citados na pergunta. O termo mais longo ganha ("fonte de alta tensão" é só a HVPS,
// não a "fonte"; "drum unit" não é o "drum"). Depois entram os grupos de "also". Marca desconhecida → [].
// Ocorrências dos termos na pergunta (texto normalizado), sem sobreposição; o termo mais longo ganha.
function partHits(text, brand) {
  const groups = PART_GROUPS[brand];
  if (!groups) return [];
  const t = normalizeText(text);
  const hits = [];
  for (const g of groups) {
    for (const term of [...g.terms, ...(g.aliases || []), ...(g.proposed || [])]) {
      for (const m of t.matchAll(termRegex(term, 'g'))) {
        const start = m.index + m[1].length;
        hits.push({ g, start, end: start + m[2].length });
      }
    }
  }
  hits.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const taken = [];
  for (const h of hits) if (!taken.some(x => h.start < x.end && x.start < h.end)) taken.push(h);
  return taken;
}

export function partGroupsIn(text, brand) {
  const groups = PART_GROUPS[brand];
  if (!groups) return [];
  const found = [];
  for (const h of partHits(text, brand)) if (!found.includes(h.g)) found.push(h.g);
  for (const g of [...found]) for (const id of g.also || []) {
    const extra = groups.find(x => x.id === id);
    if (extra && !found.includes(extra)) found.push(extra);
  }
  return found;
}

// Termos procurados nos trechos (sem os aliases: "gaveta 1" da HP procura a Tray 2, não "gaveta 1").
export function searchTermsOf(groups) {
  return [...new Set(groups.flatMap(g => [...g.terms, ...(g.proposed || [])]).map(normalizeText))];
}

// A pergunta pede o número da peça (e não o procedimento)?
export function asksPartNumber(text) {
  const t = normalizeText(text);
  return /\bpart\s*numbers?\b|\bp\/n\b|\bpn\b|\bcodigo\b|\bnumero d[ao] peca\b|\bqual (a )?peca\b|\bqual o numero\b/.test(t)
    // "qual fusor eu peço?", "qual rolo eu compro?"
    || /\bqual (o |a )?[a-z ]{2,30}? (eu )?(peco|pedir|compro|comprar|encomendo)\b/.test(t);
}

// ── Procedimento (PR-1b) ─────────────────────────────────────────────────────
// Tipo de procedimento pedido, pelas formas do verbo (PT e EN). "zerar/resetar" só conta como zerar contador
// com contador/kit/suprimento ou peça do dicionário na pergunta ("reset" sozinho é reiniciar).
const PROC_KINDS = [
  { id: 'reset', rx: /\b(zer(ar|o|a|ei|ou|ando|ado)|reset(ar|ei|o|e|a|ando|ado)?|redefin(ir|o|a|i|indo))\b/ },
  { id: 'clean', rx: /\b(limp(ar|o|a|e|ei|ou|ando|eza)|clean(ing)?)\b/ },
  { id: 'adjust', rx: /\b(ajust(ar|o|a|e|ei|ou|ando|ado)|adjust(ment|ing)?)\b/ },
  { id: 'replace', rx: /\b(troc(ar|a|o|ando|ou|ado|ada|as)|troqu(ei|e|em|es)|substitu(ir|i|o|a|indo|iu|icao|ido|ida)|remov(er|o|a|e|endo|eu|i|ido|ida|al|ing)|retir(ar|o|a|e|ando|ou|ei|ada|ado)|tir(ar|o|a|e|ando|ei|ou)|desmont(ar|o|a|e|agem)|remont(ar|o|a|e|agem)|mont(ar|o|e|agem)|instal(ar|o|a|e|ando|acao|ei|ou)|coloc(ar|o|a|ando|ou)|coloqu(ei|e|em)|replac(e|ing|ement)|remove|install(ation|ing)?|reinstall|reassembl(e|y)|disassembl(e|y)|procedimento|passo a passo)\b/ },
];
const RESET_CONTEXT = /\b(contador|contadores|counter|counters|kit|suprimento|suprimentos|supplies|supply|pm)\b/;

export function procedureKind(text, brand) {
  const t = normalizeText(text);
  for (const k of PROC_KINDS) {
    if (!k.rx.test(t)) continue;
    if (k.id === 'reset' && !RESET_CONTEXT.test(t) && !partGroupsIn(text, brand || 'hp').length) continue;
    return k.id;
  }
  return null;
}

// O verbo do procedimento pega a peça do dicionário? Entre o verbo e a peça só artigo/preposição ("trocar o rolo
// pegador", "tirar a unidade de fusão"), ou a peça vem antes ("o fusor, como eu troco?"). "trocar o idioma do painel"
// e "tirar o papel preso do fusor" não: o objeto do verbo é outra coisa. Verbo SEM objeto (fim da frase, "?",
// "isso", "ele/ela") + peça em outra parte da pergunta também vale: "o fusor está fazendo barulho, como trocar?".
const GLUE_AFTER = new Set(['o', 'a', 'os', 'as', 'um', 'uma', 'do', 'da', 'dos', 'das', 'de', 'no', 'na', 'meu', 'minha', 'esse', 'essa', 'este', 'esta',
  'novo', 'nova', 'the', 'an', 'of', 'new']);
const GLUE_BEFORE = new Set(['como', 'eu', 'faco', 'para', 'pra', 'posso', 'devo', 'se', 'que', 'e', 'o', 'a', 'how', 'to', 'do', 'i']);
const NO_OBJECT = new Set(['isso', 'isto', 'ele', 'ela', 'eles', 'elas', 'lo', 'la', 'los', 'las', 'it', 'them', 'agora', 'entao', 'ai']);
export function procedureOnPart(text, brand) {
  const t = normalizeText(text);
  const k = PROC_KINDS.find(x => x.rx.test(t));
  if (!k) return false;
  const verbs = [...t.matchAll(new RegExp(k.rx.source, 'g'))].map(m => ({ start: m.index, end: m.index + m[0].length }));
  const gap = (a, b, glue) => (t.slice(a, b).match(/[a-z0-9]+/g) || []).every(w => glue.has(w));
  const hits = partHits(text, brand);
  if (!hits.length) return false;
  const objectless = v => (t.slice(v.end).split(/[.?!,;:]/)[0].match(/[a-z0-9]+/g) || []).every(w => NO_OBJECT.has(w));
  if (verbs.some(objectless)) return true;
  return hits.some(h => verbs.some(v =>
    (v.end <= h.start && gap(v.end, h.start, GLUE_AFTER)) || (h.end <= v.start && t.slice(h.end, v.start).split(/\s+/).length <= 6 && gap(h.end, v.start, GLUE_BEFORE))));
}

// Verbo só no passado ("Troquei a PCDU. Em qual SP…", "já troquei o fusor e continua"): a troca já foi feita e a
// pergunta é outra coisa; a busca de troca/limpeza/ajuste não entra (zerar contador entra: "troquei o fusor, como zerar").
const PROC_PAST = /\b(troquei|trocou|trocamos|trocaram|substituiu|substituimos|substituiram|coloquei|colocou|instalei|instalou|retirei|retirou|removi|removeu|tirei|tirou|montei|remontei|desmontei|limpei|limpou|ajustei|ajustou|replaced|removed|installed|cleaned|adjusted)\b/;
export function procedureDone(text) {
  const t = normalizeText(text);
  if (!PROC_PAST.test(t)) return false;
  const rest = t.replace(new RegExp(PROC_PAST.source, 'g'), ' ');
  return !PROC_KINDS.some(k => k.id !== 'reset' && k.rx.test(rest));
}

// A pergunta pede um procedimento ("como trocar o fusor")?
export function asksProcedure(text) {
  return procedureKind(text) !== null;
}

// Texto dobrado (minúsculas, sem acento) de um trecho, para a busca de procedimento.
export function foldText(text) {
  return String(text == null ? '' : text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
}

const PROC_VERBS = {
  replace: 'remove|removing|removal and replacement:|remove and replace|replace|replacing|install|reinstall|substituir|substitua|substituicao d[oa]|trocar|troque|troca d[oa]|remover|remova|retire|retirar|instalar|instale',
  clean: 'clean|cleaning|limpar|limpe|limpeza d[oa]',
  adjust: 'adjust|adjustment of|ajustar|ajuste|ajuste d[oa]',
};
const PROC_FILLER = '(?:(?:the|a|an|new|o|os|as|um|uma|novo|nova|secondary|primary|tray\\s+\\d(?:\\s*[,/-]\\s*\\d)*)\\s+)*';
// Frases de zerar contador. "Reset Supplies Level" é outra função (alertas de suprimento, MPS): sai antes.
const RESET_STRONG = [
  /\breset supplies\b/, /\breset(?:ting)? (?:the )?(?:\w+ ){0,3}counters?\b/, /\b(?:select|touch|click|press)(?: the)? reset\b/,
  /\bresets? to zero\b/, /\bcounter reset after\b/, /\bnew unit set\b/, /\bpm counter\b/, /\bredefinir suprimentos\b/,
  /\b(?:zerar|redefinir) o contador\b/,
];
const RESET_WEAK = /\bcounters? reset\b/;
const STEPS_RX = /(?:^|\s)\d{1,2}\.\s+[a-z]{3,}/g;
const procCache = new Map();

// Pontos de um trecho (texto dobrado) para o procedimento pedido. Troca/limpeza/ajuste: o verbo colado ao
// nome da peça ("Remove the fuser", "Removal and replacement: Fuser", "substituir o cartucho"), sem subpeça
// ("Remove the fuser out sensor" não conta) e sem linha de sumário ("....."); +1 se o trecho tem passos
// numerados. Vale a melhor ocorrência (título "Removal and replacement:" ou "steps to remove" = 5, passo
// "3. Remove the fuser" = 3), +1 por ocorrência extra (até 2) — trecho de desatolamento que repete o verbo
// não passa o procedimento da peça. Zerar contador: 3 + 2 por frase forte distinta (menu "Reset Supplies", botão
// Reset, "reset the … counter"; até 4); só "counter reset" (linha de tabela) = 1; +3 se cita a peça; +1 pelos passos.
export function procedureScore(fold, kind, terms) {
  if (!fold) return 0;
  const steps = (fold.match(STEPS_RX) || []).length >= 2 ? 1 : 0;
  if (kind === 'reset') {
    const f = fold.replace(/\breset supplies level\b/g, ' ');
    const strong = RESET_STRONG.filter(rx => rx.test(f)).length;
    if (!strong && !RESET_WEAK.test(f)) return 0;
    const part = terms.some(t => f.includes(normalizeText(t))) ? 3 : 0;
    return (strong ? 3 + 2 * Math.min(strong, 4) : 1) + part + steps;
  }
  const verbs = PROC_VERBS[kind];
  if (!verbs || !terms.length) return 0;
  let best = 0, hits = 0;
  for (const term of terms) {
    const first = normalizeText(term).split(' ')[0];
    if (!first || !fold.includes(first)) continue;
    const key = kind + '|' + term;
    if (!procCache.has(key)) {
      const body = normalizeText(term).split(' ').map(escapeRx).join('\\s+');
      procCache.set(key, new RegExp(`\\b(${verbs})\\s+${PROC_FILLER}(${body}s?)(?=$|[^a-z0-9])`, 'g'));
      // Ricoh: título de seção numerado ("4.13.1 fusing unit") ou nome da peça seguido do passo 1 ("Fusing Unit 1. Remove").
      if (kind === 'replace') procCache.set(key + '|h', new RegExp(`(?:\\b\\d\\.\\d{1,2}\\.\\d{1,2}\\s+(?:paper\\s+|image\\s+)?(${body}s?)(?=\\s)(?!\\s*\\.{3})|\\b(${body}s?)\\s+(?:\\[[a-z]\\]\\s+)?1\\.\\s+[a-z])`, 'g'));
    }
    const rx = procCache.get(key);
    rx.lastIndex = 0;
    let h;
    while ((h = rx.exec(fold))) {
      const end = h.index + h[0].length;
      const next = fold.slice(end, end + 40);
      if (/\.{5,}/.test(next)) continue;
      if (/\b(not|nao|never|nunca)\s+$/.test(fold.slice(Math.max(0, h.index - 12), h.index))) continue;
      const after = next.split(/[^a-z0-9]+/).filter(Boolean).slice(0, 2);
      const sub = after.find(w => SUBPART_AFTER.test(w) && !terms.some(x => normalizeText(x).split(' ').includes(w)));
      if (/^\s*(,|and\b)/.test(next) || sub) continue;
      const intro = /removal and replacement:|remove and replace/.test(h[1]) || /(steps|procedure) to $/.test(fold.slice(Math.max(0, h.index - 14), h.index));
      best = Math.max(best, intro ? 5 : 3);
      hits++;
    }
    const hx = procCache.get(key + '|h');
    if (hx) {
      hx.lastIndex = 0;
      while ((h = hx.exec(fold))) {
        const end = h.index + h[0].length;
        const after = fold.slice(end, end + 30).split(/[^a-z0-9]+/).filter(Boolean)[0];
        if (h[1] && after && SUBPART_AFTER.test(after) && !terms.some(x => normalizeText(x).split(' ').includes(after))) continue;
        best = Math.max(best, 5);
        hits++;
      }
    }
  }
  return best ? best + Math.min(hits - 1, 2) + steps : 0;
}

// Tensão pedida (110/220 V…), para preferir a linha certa da tabela.
export function voltageOf(text) {
  const m = normalizeText(text).match(/\b(100|110|115|120|127|220|230|240)\s?v(ac)?\b/);
  return m ? m[1] : null;
}

// Part number nas tabelas: o padrão único do mapa (src/partPattern.js, gerado junto com backend/part_models.json)
// + o formato Samsung das peças do E826 ("JC93-01850A", "JC44-00235C"), que o mapa ainda não reconhece (mapa v2).
export const SAMSUNG_PN = '\\b[A-Z]{2}\\d{2}-\\d{5}[A-Z]\\b';
export const PART_NUMBER_SOURCE = `(?:${PN_PATTERN})|${SAMSUNG_PN}`;

// Palavras que, coladas ao nome da peça, indicam uma subpeça ("Holder, transfer roller", "Fuser motor",
// "Cable, control panel", "Formatter cover"): a linha não é a da peça pedida.
// Também: linha de chicote ("Control panel 22pin"), placa ("Control panel PCA", a não ser que a PCA seja a peça
// pedida, como "formatter PCA") e peça do ADF ("document feeder pickup roller").
const SUBPART = /^(\d*pin|pca|usb|host|adf|feeder|holder|cable|cover|gear|spring|bezel|case|lever|guide|shaft|bushing|screw|label|nameplate|sensor|motor|fan|solenoid|clutch|switch|duct|frame|plate|bracket|connector|harness|crum|drive|film|sleeve|door|hinge|interface|thermistor|powder|damper|stopper|seal|flag|lock|knob|arm|link|cap|shutter|mount|base|rail|foot|pin|bearing|collar|ring|tape|sheet|pad|belt)$/;

// Texto em minúsculas e sem acento, com o MESMO comprimento (as posições batem com o original).
function foldSameLength(text) {
  let out = '';
  for (const ch of String(text)) {
    const f = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    out += (f.length === ch.length ? f : ' '.repeat(ch.length));
  }
  return out.replace(/\s/g, ' ');
}

// Preparo de um trecho (feito uma vez por trecho): texto dobrado + posições dos part numbers.
export function prepareChunk(text) {
  const src = String(text == null ? '' : text);
  const pns = [...src.matchAll(new RegExp(PART_NUMBER_SOURCE, 'g'))].map(m => ({ start: m.index, end: m.index + m[0].length }));
  return { fold: pns.length ? foldSameLength(src) : '', pns };
}

// Termo nos trechos: espaços/quebras de linha quaisquer entre as palavras; plural com "s" aceito.
const termCache = new Map();
function looseTermRegex(term) {
  if (!termCache.has(term)) {
    const body = normalizeText(term).split(' ').map(escapeRx).join('\\s+');
    termCache.set(term, new RegExp(`(^|[^a-z0-9])(${body}s?)(?=$|[^a-z0-9])`, 'g'));
  }
  const rx = termCache.get(term);
  rx.lastIndex = 0;
  return rx;
}

// Palavra logo depois do nome da peça que indica outra peça ("Remove the fuser out sensor", "developer suction duct").
const SUBPART_AFTER = /^(dispense|dispenser|out|gap|exit|sensor|motor|fan|cable|harness|cover|gear|drive|solenoid|clutch|switch|guide|holder|bracket|power|connector|door|frame|hinge|base|lock|duct|thermistor|case|suction|fdb|color|powder|crum|shutter|interface|\d*pin)$/;

// Pontos de um trecho para a peça. Cada vez que o nome da peça aparece, ele é ligado ao part number
// MAIS PRÓXIMO (antes ou depois, até 60 caracteres): é a linha da tabela. Pegador, alimentação e
// separador da mesma tabela não se misturam. Nome com palavra de subpeça colada ("Holder, transfer
// roller", "Fuser motor") não conta. 2 pontos por part number ligado, +1 se a linha tem a tensão pedida.
export function partScorePrepared(prep, terms, volt) {
  if (!prep || !prep.pns.length) return 0;
  const { fold, pns } = prep;
  const linked = new Map();
  for (const term of terms) {
    const first = normalizeText(term).split(' ')[0];
    if (!first || !fold.includes(first)) continue;
    const rx = looseTermRegex(term);
    let h;
    while ((h = rx.exec(fold))) {
      const start = h.index + h[1].length, end = start + h[2].length;
      let best = null, dist = 61;
      for (const p of pns) {
        const d = p.start >= end ? p.start - end : (p.end <= start ? start - p.end : 0);
        if (d < dist) { dist = d; best = p; }
      }
      if (!best) continue;
      const before = fold.slice(Math.max(0, start - 30), start).split(/[^a-z0-9]+/).filter(Boolean).slice(-3);
      const after = fold.slice(end).split(/[^a-z0-9]+/).filter(Boolean).slice(0, 1);
      const sub = w => SUBPART.test(w) && !terms.some(x => x.split(' ').includes(w));
      if (before.some(sub) || after.some(sub)) continue;
      const a = Math.min(start, best.start), b = Math.max(end, best.end);
      const row = fold.slice(a, Math.min(fold.length, b + 25));
      const v = volt ? new RegExp(`\\b${volt}\\s?v`).test(row) : false;
      linked.set(best.start, (linked.get(best.start) || false) || v);
    }
  }
  let s = 0;
  for (const v of linked.values()) s += v ? 3 : 2;
  return Math.min(s, 6);
}

export function partScore(text, terms, volt) {
  return partScorePrepared(prepareChunk(text), terms, volt);
}
