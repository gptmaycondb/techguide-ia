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
  { id: 'kit_rolos_adf', terms: ['kit de rolos do adf', 'adf roller kit'] },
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
export function partGroupsIn(text, brand) {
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
  const taken = [], found = [];
  for (const h of hits) {
    if (taken.some(x => h.start < x.end && x.start < h.end)) continue;
    taken.push(h);
    if (!found.includes(h.g)) found.push(h.g);
  }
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

// A pergunta pede um procedimento ("como trocar o fusor")? Aí a busca não mexe na ordem.
export function asksProcedure(text) {
  const t = normalizeText(text);
  return /\b(trocar|troca|substituir|substituicao|remover|remocao|retirar|tirar|instalar|instalacao|desmontar|montar|limpar|limpeza|ajustar|ajuste|procedimento|passo a passo|replace|replacement|remove|removal|install)\b/.test(t);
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
