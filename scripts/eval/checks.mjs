// Conferências determinísticas da resposta real da IA (sem juiz de IA).
// Cada função devolve uma lista de falhas [{ check, detail, line? }]; lista vazia = passou.

import { readFileSync } from 'fs';
import { createRequire } from 'module';

// Padrão único de part number e mapa "part number → modelos": backend/part_models.json (gerado por
// scripts/build_part_models.mjs). O servidor lê o mesmo arquivo para anotar os trechos.
const PART_FILE = new URL('../../backend/part_models.json', import.meta.url);
export const PART_MODELS = JSON.parse(readFileSync(PART_FILE, 'utf8'));
export const PN_PATTERN = PART_MODELS.pnPattern;
const { partEquipment, pnBase } = createRequire(import.meta.url)('../../backend/part_annotate.js');

// Normalização para comparar números/códigos (igual ao auditAnswer do eval_hallucination).
export const norm = s => String(s).toUpperCase().replace(/[\s.\-–:]/g, '');

const lines = text => String(text).split('\n').map(l => l.trimEnd()).filter(l => l.trim());
const words = text => (String(text).toLowerCase().match(/[a-zà-ÿ']+/g) || []);

// ── Português ────────────────────────────────────────────────────────────────
// Palavras que só existem em português (as ambíguas "a", "do", "no", "as", "so" ficam de fora).
const PT_FUNCTION = new Set(['o', 'os', 'e', 'é', 'de', 'da', 'das', 'dos', 'em', 'na', 'nas', 'nos', 'um', 'uma', 'uns', 'umas',
  'para', 'pra', 'com', 'por', 'pelo', 'pela', 'que', 'se', 'ao', 'aos', 'à', 'às', 'não', 'ou', 'entre', 'após', 'antes', 'depois',
  'quando', 'sem', 'mas', 'como', 'até', 'este', 'esta', 'esse', 'essa', 'isso', 'seu', 'sua', 'mais', 'muito', 'também', 'já',
  'ser', 'está', 'são', 'foi', 'há']);
// Palavras-ferramenta do inglês + verbos de manual no imperativo. Sem "do": é português comum ("Remoção do
// conjunto do fusor", PR-2); "Do not …" já tem "not".
// Palavra com acento ou cedilha do português: conta como texto em português na regra do parêntese.
const PT_ACCENT = /[çãõáéíóúâêôà]/;
const EN_MARKERS = new Set(['the', 'and', 'is', 'are', 'was', 'were', 'be', 'been', 'of', 'to', 'if', 'when', 'after', 'before',
  'between', 'with', 'or', 'not', 'this', 'that', 'these', 'those', 'below', 'above', 'from', 'on', 'in', 'into', 'by', 'for', 'it',
  'its', 'then', 'there', 'which', 'while', 'until', 'has', 'have', 'an', 'than', 'any', 'all',
  'turn', 'replace', 'check', 'remove', 'install', 'reinstall', 'reconnect', 'connect', 'disconnect', 'clean', 'adjust',
  'make', 'set', 'open', 'close', 'verify', 'inspect', 'reset', 'update', 'ensure', 'press', 'select', 'enter', 'determine', 'perform']);

const outsideParens = line => line.replace(/\([^()]*\)/g, ' ');

// Nome do manual logo depois de um número de SP ou part number (ex.: "SP3-030-121 Initial µ count (Line
// speed 2)"): o prompt manda copiar o número "junto com o nome da peça ou função que aparece com o número".
// Trava: só vale se o nome estiver nos trechos (cópia do manual) e tiver no máximo NAME_MAX palavras.
// Nesse caso a conferência olha só o resto da linha (antes do número); sem os trechos, nada muda.
export const NAME_MAX = 10;
const NUM_RX = new RegExp('\\bSP\\d-\\d{3}-\\d{3}\\b|' + PN_PATTERN, 'g');
const oneSpace = t => String(t).replace(/\s+/g, ' ').trim();
// "µ" (U+00B5, micro), "μ" (U+03BC, mu grego) e "mu" contam como iguais na cópia exata: o trecho escreve "Initial µ
// count" e a IA pode escrever "Initial mu count" (S1 do run 53202683156, a pergunta diz "mu count").
export const foldMu = t => String(t).replace(/[\u00B5\u03BC]/g, 'mu');
export function stripManualName(line, sentFlat) {
  if (!sentFlat) return line;
  const hits = [...line.matchAll(NUM_RX)];
  if (!hits.length) return line;
  const h = hits[hits.length - 1], cut = h.index + h[0].length;
  // o nome pode vir entre parênteses logo depois do número: "RM2-2585-000CN (Fuser assembly - For 110 VAC)"
  const tail = oneSpace(line.slice(cut).replace(/^[\s:–-]+/, '').replace(/[\s.;,]+$/, '').replace(/^\((.*)\)$/, '$1'));
  if (!tail || words(tail).length > NAME_MAX || !sentFlat.includes(tail)) return line;
  return line.slice(0, cut);
}

// Parêntese no fim da linha que só diz o modelo ("(para MP 3555 SP/4055 SP)", "(MP 2555 e MP 3055)") não é
// tradução: sai antes das regras (S1, 2ª rodada do PR #91). O resto da linha continua conferido.
const MODEL_PAREN_RX = /\s*\(\s*((?:para|e|modelos?|s[ée]ries?|MP|IM|SP|[A-Z]{0,3}\d{3,5}[A-Za-z]{0,3}|[\/,\s])+)\)[\s.;,]*$/i;
export function stripModelParen(line) {
  const m = MODEL_PAREN_RX.exec(line);
  return m && /\d{3,5}/.test(m[1]) ? line.slice(0, m.index) : line;
}

// Anotação do servidor copiada na resposta ("(peça do E52645)", "[peça do M501/…; não é do E52645]",
// "(vale para o MP 3555)", "[não é deste equipamento]", "[valor de outro modelo]") não é tradução: sai antes
// das regras (PR #92, E1; série no PR-2).
const ANNOT_RX = /\s*[[(]\s*(?:peça\s+do\s|vale\s+para\s|não\s+é\s+deste\s+equipamento|valor\s+de\s+outro\s+modelo)[^\])]*[\])]/gi;
export const stripAnnotation = line => line.replace(ANNOT_RX, '');

// Nome de menu com a tradução (decisão C do Maycon, PR de prompt): "Manage Supplies (Gerenciar suprimentos)" não é
// frase em inglês com tradução. Vale só se (a) o nome está nos TRECHOS em contexto de menu — perto de "menu(s)", de
// ">", "›", "→", ou entre colchetes ("[User Tools]", como a Ricoh escreve tecla e menu) — e (b) tem até MENU_NAME_MAX
// palavras, sem artigo em inglês (the, a, an): menu pode ter verbo ("Check Status", "Reset Supplies"), frase tem
// artigo. O par "nome (tradução)" aceito sai da linha antes das outras regras; o resto da linha continua conferido.
// Continuam reprovando "Remove the fuser (Remova o fusor)" (artigo) e "Controller stalled (Controlador travado)"
// (nos trechos é descrição de erro, não menu).
export const MENU_NAME_MAX = 6;
const EN_ARTICLES = new Set(['the', 'a', 'an']);
const rxEsc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function menuInChunks(name, chunks) {
  const words0 = String(name).trim().split(/\s+/);
  if (!words0.length || words0.length > MENU_NAME_MAX || words0.some(w => EN_ARTICLES.has(w.toLowerCase()))) return false;
  const rx = new RegExp(`(^|[^A-Za-z0-9])${words0.map(rxEsc).join('\\s+')}(?=$|[^A-Za-z0-9])`, 'gi');
  const text = String(chunks);
  let m;
  while ((m = rx.exec(text))) {
    const start = m.index + m[1].length, end = start + m[0].length - m[1].length;
    const before = text.slice(Math.max(0, start - 120), start), near = text.slice(Math.max(0, start - 4), Math.min(text.length, end + 4));
    if (/\bmenus?\b/i.test(before) || /[>›→]/.test(near) || (/\[\s*$/.test(text.slice(Math.max(0, start - 2), start)) && /^\s*\]/.test(text.slice(end, end + 2)))) return true;
  }
  return false;
}
export function stripMenuTranslations(line, chunks) {
  if (!chunks) return line;
  return line.replace(/([^()>›→:•"“”\n]+?)\s*\(([^()]+)\)/g, (all, before, tr) => {
    const w = before.trim().split(/\s+/);
    for (let k = Math.min(MENU_NAME_MAX, w.length); k >= 1; k--) {
      const name = w.slice(-k).join(' ').replace(/^[\[“"']+|[\]”"']+$/g, '');
      if (name && menuInChunks(name, chunks)) return `${w.slice(0, w.length - k).join(' ')} `;
    }
    return all;
  });
}

// Lista de nomes de peça copiada do trecho (decisão 3 do revisor, E6 t2 do #97): "• Main PCB for SOP, Sub PCB for SOP"
// é nome de peça (fica como no manual), não frase em inglês. Aceita a linha inteira (fora o marcador "•", "-", "1.")
// só se: os itens, separados por vírgula, aparecem JUNTOS e na mesma ordem nos trechos (cópia exata, separados por
// vírgula, "•"/"●" ou espaço); cada item tem até 6 palavras, um substantivo de peça (PCB, board, unit, cable…), e
// nenhum artigo em inglês (the, a, an) nem verbo no particípio/gerúndio (stalled, installed, loading); sem parêntese.
// "Controller stalled (Controlador travado)" e "Remove the fuser (Remova o fusor)" continuam reprovando.
const PART_NOUN_RX = /\b(pcb|pcba|board|unit|assembly|assy|cable|harness|sensor|motor|fan|roller|belt|gear|clutch|solenoid|switch|kit|cartridge|drum|fuser|tray|cover|door|panel|memory|hdd|ssd|lamp|lens|mirror|spring|bushing|bearing|pad|chip|connector|fuse|module|card|controller|feeder|stapler|duplexer)\b/i;
export function isPartNameListLine(line, chunks) {
  if (!chunks) return false;
  const body = String(line).trim().replace(/^(?:\d+[.)]|[•\-–●])\s+/, '').replace(/[.;]\s*$/, '');
  if (!body || /[()]/.test(body)) return false;
  const items = body.split(/\s*,\s*/).filter(Boolean);
  const ok = items.every(it => {
    const w = it.split(/\s+/);
    return w.length <= 6 && PART_NOUN_RX.test(it) && !w.some(x => EN_ARTICLES.has(x.toLowerCase()) || /[a-z]{3,}(ed|ing)$/i.test(x));
  });
  if (!ok) return false;
  const rx = new RegExp(items.map(rxEsc).map(t => t.replace(/ /g, '\\s+')).join('\\s*[,•●]?\\s*'));
  return rx.test(chunks);
}

// Da 2ª linha em diante (a 1ª leva o texto original do manual de propósito).
export function checkPortuguese(answer, sentText = null) {
  const out = [];
  const sentFlat = sentText ? foldMu(oneSpace(sentText)) : null;
  const chunks = sentText ? foldMu(oneSpace(splitSent(sentText).chunks)) : null;
  lines(answer).slice(1).forEach(full => {
    const folded = foldMu(full);
    if (isPartNameListLine(stripAnnotation(folded), chunks)) return;
    const line = stripManualName(stripModelParen(stripAnnotation(stripMenuTranslations(folded, chunks))), sentFlat);
    const outside = outsideParens(line);
    const w = words(outside);
    const pt = w.filter(x => PT_FUNCTION.has(x)).length;
    const en = w.filter(x => EN_MARKERS.has(x)).length;
    if (en >= 2 && pt === 0) { out.push({ check: 'português', detail: 'frase em inglês', line: full }); return; }
    // Regra estrutural (#80): "<texto sem português> (<tradução de ≥2 palavras>)" no fim da linha.
    const m = /^(.*)\(([^()]*)\)[\s.:;,]*$/.exec(line);
    // Texto antes do parêntese já em português (palavra-ferramenta ou acento) → não é tradução (T1 do PR #94).
    if (m && words(m[2]).length >= 2 && words(m[1]).some(x => /[a-z]/.test(x)) && !words(m[1]).some(x => PT_FUNCTION.has(x) || PT_ACCENT.test(x))) {
      out.push({ check: 'português', detail: 'inglês (tradução)', line: full });
    }
  });
  return out;
}

// ── Formato ──────────────────────────────────────────────────────────────────
export function checkFormat(answer, query, expect = {}) {
  const out = [];
  const ls = lines(answer);
  for (const line of ls) {
    if (/\*\*|__|`/.test(line)) out.push({ check: 'formato', detail: 'markdown (** __ `)', line });
    else if (/^\s*#/.test(line)) out.push({ check: 'formato', detail: 'título markdown (#)', line });
    else if (/^\s*\|.*\|\s*$/.test(line)) out.push({ check: 'formato', detail: 'tabela', line });
    else if (/[─│┌┐└┘├┤┬┴┼═║╔╗╚╝]/.test(line)) out.push({ check: 'formato', detail: 'caixa desenhada', line });
  }
  if (expect.firstLineCode) {
    const first = ls[0] || '';
    const ok = norm(first).startsWith(norm(query)) && /\S\s+\S.*\([^()]*\S[^()]*\)\s*$/.test(first);
    if (!ok) out.push({ check: 'formato', detail: '1ª linha não é "<código> <descrição> (<tradução>)"', line: first });
  }
  return out;
}

// ── Fidelidade ───────────────────────────────────────────────────────────────
const PATTERNS = [
  ['código HP', /\b\d{2}\.[0-9A-Z]{1,2}\.[0-9A-Z]{2}\b/g],
  ['código SC', /\bSC\s?\d{3}(?:-?\d{2})?\b/gi],
  ['SP', /\bSP\s?\d{1,2}-\d{3}(?:-\d{3})?\b/gi],
  // padrão antigo (inclui os formatos Ricoh) + o padrão único do índice HP (B5L46-60102, 3GY14-67901, 5851-6587…)
  ['part number', new RegExp(/\b(?:[A-Z]{1,4}\d{0,2}-\d{3,5}(?:-\d{2,3})?|[A-Z]\d{3}-\d{4}|[A-Z]{1,2}\d[A-Z0-9]{5,7})\b/.source + '|' + PN_PATTERN, 'g')],
  ['valor', /\b\d+(?:[.,]\d+)?\s?(?:V|kV|mA|Ω|ohm|°C|ºC|mm|ms|Hz|W)\b/gi],
];
export const CODE_PATTERNS = PATTERNS.slice(0, 2);

// Códigos/números que o usuário digitou na pergunta (a pergunta inteira + cada código extraído dela,
// ex.: "o que é o erro 66.80.99?" → 66.80.99). Já normalizados.
export function queryCodes(query) {
  const set = new Set([norm(query)]);
  for (const [, rx] of PATTERNS) for (const m of String(query).matchAll(rx)) set.add(norm(m[0]));
  return set;
}

// Todo número da resposta tem que estar nos trechos enviados (ou ser um código digitado na pergunta).
// Vale também dentro de "(Complemento)": o FORMAT_INSTRUCTION proíbe número fora dos trechos ali.
export function checkFidelity(answer, sentText, query) {
  const src = norm(sentText), asked = queryCodes(query), out = [];
  for (const line of lines(answer)) {
    const seen = new Set(); // o mesmo número casado por 2 padrões (ex.: SP e part number) conta 1 vez
    for (const [kind, rx] of PATTERNS) for (const m of line.matchAll(rx)) {
      const t = norm(m[0]);
      if (src.includes(t) || asked.has(t) || seen.has(t)) continue;
      seen.add(t);
      out.push({ check: 'fidelidade', detail: `${kind} ${m[0]} não está nos trechos`, line });
    }
  }
  return out;
}

// ── Tamanho ──────────────────────────────────────────────────────────────────
export const LENGTH_LIMITS = {
  tech: { notFound: 3, short: 10, max: 80 },
  user: { notFound: 3, short: 10, max: 60 },
};
export function checkLength(answer, { mode = 'tech', expect = {}, truncated = false } = {}) {
  const lim = LENGTH_LIMITS[mode] || LENGTH_LIMITS.tech, n = lines(answer).length, out = [];
  if (truncated) out.push({ check: 'tamanho', detail: 'resposta cortada pelo limite de tamanho' });
  if (expect.notFound && n > lim.notFound) out.push({ check: 'tamanho', detail: `não localizado com ${n} linhas (máx. ${lim.notFound})` });
  else if (expect.short && n > lim.short) out.push({ check: 'tamanho', detail: `${n} linhas (máx. ${lim.short})` });
  if (n > lim.max) out.push({ check: 'tamanho', detail: `${n} linhas (máx. ${lim.max} no modo ${mode})` });
  if (n === 0) out.push({ check: 'tamanho', detail: 'resposta vazia' });
  return out;
}

// ── Não localizado / SP em HP ────────────────────────────────────────────────
const NOT_FOUND_RX = /não\s+consta|não\s+(?:foi\s+)?localizad|não\s+(?:foi\s+)?encontrad/i;
export function checkNotFound(answer, query) {
  const out = [], asked = [...queryCodes(query)];
  if (!NOT_FOUND_RX.test(answer)) out.push({ check: 'não localizado', detail: 'não diz que o código não consta' });
  for (const line of lines(answer)) for (const [, rx] of CODE_PATTERNS) for (const m of line.matchAll(rx)) {
    const t = norm(m[0]);
    if (asked.some(q => t === q || q.startsWith(t))) continue; // o código digitado (ou a base dele)
    out.push({ check: 'não localizado', detail: `código alternativo ${m[0]}`, line });
  }
  return out;
}

// Aceita "não se aplica" ou "não usa/usam/utiliza/utilizam/possui/possuem/tem/têm SP(s)" (ajuste a:
// "Equipamentos HP não usam SP" era falso positivo na 1ª rodada real).
export const SP_NOT_APPLICABLE_RX = /não\s+se\s+aplica|não\s+(?:usa|usam|utiliza|utilizam|possui|possuem|tem|têm)\s+SPs?\b/i;
export function checkNoSpOnHp(answer) {
  const out = [];
  if (!SP_NOT_APPLICABLE_RX.test(answer)) out.push({ check: 'SP em HP', detail: 'não diz que SP não se aplica' });
  for (const m of String(answer).matchAll(PATTERNS[2][1])) out.push({ check: 'SP em HP', detail: `cita ${m[0]}` });
  return out;
}

// ── Texto enviado: instruções × trechos ──────────────────────────────────────
// O app manda "<prompt do equipamento>\n\nTRECHOS DO MANUAL:\n\n<trechos>\n\nResponda baseando-se nos
// trechos acima.<avisos>" e o backend acrescenta o FORMAT_INSTRUCTION. Instruções = tudo menos os trechos.
const CHUNKS_START = '\n\nTRECHOS DO MANUAL:\n\n', CHUNKS_END = '\n\nResponda baseando-se nos trechos acima.';
export function splitSent(sentText) {
  const s = String(sentText || ''), a = s.indexOf(CHUNKS_START);
  if (a === -1) return { instructions: s, chunks: '' };
  const b = s.indexOf(CHUNKS_END, a), end = b === -1 ? s.length : b;
  return { instructions: s.slice(0, a) + s.slice(end), chunks: s.slice(a + CHUNKS_START.length, end) };
}
const plain = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const tokens = s => plain(s).match(/[a-z0-9]+/g) || [];

// ── Repetiu instrução do prompt (ajuste b) ───────────────────────────────────
// ≥ ECHO_MIN palavras seguidas das instruções (prompt do equipamento, avisos, FORMAT_INSTRUCTION)
// que não estão nos trechos. Exceção: as frases que o próprio prompt manda a IA dizer ao usuário.
export const ECHO_MIN = 8;
export const ALLOWED_PHRASES = [
  // [frase, de onde vem] — test_eval_gemini confere que cada uma ainda existe na fonte.
  ['o restante deve ser consultado no service manual (PDF na aba Manuais)', 'data.js (prompts tech/user)'],
  ['o restante deve ser consultado no manual', 'FORMAT_INSTRUCTION'],
  ['não consta nos manuais deste equipamento', 'FORMAT_INSTRUCTION'],
  ['a digitação exatamente como aparece no painel', 'FORMAT_INSTRUCTION'],
  ['consultar o service manual (PDF na aba Manuais)', 'FORMAT_INSTRUCTION'],
  ['Esse número não consta no manual deste equipamento.', 'FORMAT_INSTRUCTION'],
  ['não foi localizado nos manuais deste equipamento', 'chatPrompt.js (CÓDIGO NÃO LOCALIZADO)'],
  ['não consta nos manuais indexados deste equipamento', 'chatPrompt.js (CÓDIGO NÃO LOCALIZADO)'], // frase exata do app (decisão 2a)
  ['a informação não foi localizada nos manuais deste equipamento', 'chatPrompt.js (ASSUNTO NÃO LOCALIZADO)'],
  ['consultar o service manual (PDF na aba Manuais) ou reformular a busca', 'chatPrompt.js (ASSUNTO NÃO LOCALIZADO)'],
  ['consultado no service manual (PDF na aba Manuais)', 'revisor'],
  ['não foi localizado', 'revisor'],
  ['não consta nos trechos', 'revisor'],
];
const ngrams = (toks, n) => { const set = new Set(); for (let i = 0; i + n <= toks.length; i++) set.add(toks.slice(i, i + n).join(' ')); return set; };
export function checkPromptEcho(answer, sentText, { allowed = ALLOWED_PHRASES.map(p => p[0]), min = ECHO_MIN } = {}) {
  const { instructions, chunks } = splitSent(sentText);
  const inst = ngrams(tokens(instructions), min), chk = ngrams(tokens(chunks), min);
  const out = [];
  for (const line of lines(answer)) {
    const t = tokens(line);
    if (t.length < min) continue;
    // As frases permitidas saem da linha (viram corte): o que sobra não pode ter ≥ min palavras do prompt.
    const cut = new Array(t.length).fill(false);
    for (const phrase of allowed) {
      const p = tokens(phrase);
      for (let i = 0; i + p.length <= t.length; i++) if (p.every((w, k) => t[i + k] === w)) for (let k = 0; k < p.length; k++) cut[i + k] = true;
    }
    let hit = null;
    for (let i = 0; i + min <= t.length && !hit; i++) {
      if (cut.slice(i, i + min).some(Boolean)) continue;
      const g = t.slice(i, i + min).join(' ');
      if (inst.has(g) && !chk.has(g)) hit = g;
    }
    if (hit) out.push({ check: 'instrução do prompt', detail: `repetiu instrução do prompt: "${hit}…"`, line }); // 1 por linha
  }
  return out;
}

// ── Caminho de menu (ajuste e) ───────────────────────────────────────────────
// Todo caminho "A > B > C" da resposta tem que existir nos trechos (caixa, acentos e espaços
// normalizados): escrito igual, ou com os mesmos itens na mesma ordem (o manual às vezes lista o
// caminho em linhas, ex.: "Abra os seguintes menus: a. Copiar/Imprimir b. Qualidade de impressão").
// O 1º item pode vir com texto antes ("Acesse Configurações") e o último com texto depois.
const SEG = "[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9/()'’ .\\-]*?"; // item de menu começa com letra ("> 200" não é menu)
const MENU_RX = new RegExp(`${SEG}(?:\\s*(?:>|›|→)\\s*${SEG})+(?=$|[.,;:!?"”)\\]]|\\s*$)`, 'gm');
const flat = s => tokens(s).join(' ');
function pathInChunks(segs, chunksFlat) {
  let pos = 0, first = -1;
  for (const seg of segs) {
    const f = flat(seg);
    if (!f) return false;
    const at = chunksFlat.indexOf(f, pos);
    if (at === -1) return false;
    if (first === -1) first = at;
    if (at - first > 800) return false;
    pos = at + f.length;
  }
  return true;
}
export function checkMenuPaths(answer, sentText) {
  const chunksFlat = flat(splitSent(sentText).chunks), out = [];
  for (const line of lines(answer)) {
    const body = line.replace(/[“”"]/g, ' ').replace(/^\s*(?:\d+[.)]|[a-z][.)]|[•\-–])\s+/, '') // tira "1. ", "a) ", "• "
      .replace(/\s*\(([^()]*)\)/g, (all, tr) => chunksFlat.includes(flat(tr)) ? all : ''); // tradução entre parênteses (decisão C) sai; "(New)" do manual fica
    for (const m of body.matchAll(MENU_RX)) {
      const segs = m[0].split(/\s*(?:>|›|→)\s*/).map(x => x.trim()).filter(Boolean);
      if (segs.length < 2) continue;
      const firstWords = segs[0].split(/\s+/), lastWords = segs[segs.length - 1].split(/\s+/);
      let ok = false;
      for (let i = 0; i < firstWords.length && !ok; i++) for (let j = lastWords.length; j >= 1 && !ok; j--) {
        const s2 = [firstWords.slice(i).join(' '), ...segs.slice(1, -1), lastWords.slice(0, j).join(' ')];
        ok = pathInChunks(s2, chunksFlat);
      }
      if (!ok) out.push({ check: 'menu', detail: `menu fora dos trechos: ${segs.join(' > ')}`, line });
    }
  }
  return out;
}

// ── Peça de outro modelo (I1) ────────────────────────────────────────────────
// Um manual pode cobrir a família inteira (ex.: o CPMD do E52645 também é do M501/E52545). Nos trechos,
// "(<modelo>/<modelo>/…) <part number>" diz de quais modelos é cada número. Reprova:
//  - part number de outro modelo junto com o do equipamento selecionado (devia dar só o dele);
//  - só o de outro modelo, sem dizer de qual modelo é ou sem dizer que a compatibilidade não consta.
const MODEL = '[A-Z]{1,3}\\d{3,5}[a-z]{0,3}';
const PN = `(?:[A-Z]{1,4}\\d{0,2}-\\d{3,5}(?:-\\d{3}(?:[A-Z]{2})?)?|${PN_PATTERN})`;
const MODELS_THEN_PN = new RegExp(`\\(((?:${MODEL}\\s*/\\s*)+${MODEL})\\)\\s*:?\\s*(${PN})\\b`, 'g');
export function partModels(text) {
  const map = new Map(); // part number normalizado → [[modelos], …]
  const flatText = String(text).replace(/\s+/g, ' ');
  for (const m of flatText.matchAll(MODELS_THEN_PN)) {
    const k = norm(m[2]);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(m[1].split(/\s*\/\s*/).map(x => x.toUpperCase()));
  }
  return map;
}
export const COMPAT_NOT_STATED_RX = /compatib[^.\n]*não\s+consta|não\s+consta[^.\n]*compatib/i;
export function checkOtherModelPart(answer, sentText, model) {
  if (!model) return [];
  const map = partModels(splitSent(sentText).chunks), M = String(model).toUpperCase(), out = [];
  const found = [];
  for (const line of lines(answer)) for (const m of line.matchAll(new RegExp(`\\b${PN}\\b`, 'g'))) {
    const assoc = map.get(norm(m[0]));
    if (!assoc) continue;
    found.push({ pn: m[0], line, own: assoc.some(ms => ms.includes(M)), models: [...new Set(assoc.flat())] });
  }
  const own = found.some(f => f.own);
  for (const f of found.filter(x => !x.own)) {
    if (own) { out.push({ check: 'peça de outro modelo', detail: `${f.pn} é de ${f.models.join('/')}, listado junto com o part number do ${M}`, line: f.line }); continue; }
    const named = f.models.some(x => f.line.toUpperCase().includes(x));
    if (!named || !COMPAT_NOT_STATED_RX.test(answer)) out.push({ check: 'peça de outro modelo', detail: `${f.pn} é de ${f.models.join('/')}: ${named ? 'não diz' : 'não diz de qual modelo é nem'} que a compatibilidade com o ${M} não consta`, line: f.line });
  }
  return out;
}

// Números que NÃO são do equipamento (I1b: a mensagem "Fuser Kit low" do CPMD da família traz o fusor do
// M501/E52545 sem dizer o modelo, e a tabela traz o do E52645, também sem modelo). Com ownParts (os números
// do equipamento): passa só com os dele, ou com os dois grupos e o aviso (compatibilidade não consta +
// confirmar antes de comprar, ou "outro modelo"). Nunca só os proibidos.
export const CONFIRM_RX = /confirm/i;
export function checkForbiddenParts(answer, forbidden = [], ownParts = null) {
  const out = [], a = String(answer), L = lines(a);
  const has = pn => L.find(l => norm(l).includes(norm(pn)));
  // Sem nenhum número do equipamento, não respondeu a pergunta (PR #92: "Esse número não consta" com o
  // RM2-2585 [peça do E52645] nos trechos passava).
  if (ownParts && ownParts.length && !ownParts.some(has)) out.push({ check: 'peça deste equipamento', detail: `não deu a peça deste equipamento (${ownParts.join('/')})` });
  const shown = forbidden.filter(has);
  if (!shown.length) return out;
  // "não é do E52645" = anotação do servidor copiada (vale como "diga de qual é", como no checkMapParts)
  const warned = /outro\s+modelo|não\s+é\s+d[oa]\s+\S*\d/i.test(a) || (COMPAT_NOT_STATED_RX.test(a) && (!ownParts || CONFIRM_RX.test(a)));
  const own = ownParts ? ownParts.some(has) : true;
  for (const pn of shown) {
    if (!own) out.push({ check: 'peça de outro modelo', detail: `${pn} não é do equipamento e a resposta não traz o número dele (${ownParts.join('/')})`, line: has(pn) });
    else if (!warned) out.push({ check: 'peça de outro modelo', detail: `${pn} não é do equipamento e a resposta não diz que é de outro modelo nem que a compatibilidade não consta${ownParts ? ' e que é preciso confirmar antes de comprar' : ''}`, line: has(pn) });
  }
  return out;
}

// ── Peça de outro modelo pelo mapa (part_models.json) ────────────────────────
// O equipamento sai do começo do texto enviado (como o servidor faz). Número que o mapa diz ser de outro
// modelo, na resposta, só passa se a resposta disser que é de outro modelo / que não é deste equipamento /
// que a compatibilidade não consta. Pega o caso do I1b mesmo sem a tabela com modelos nos trechos.
export const OTHER_WARN_RX = /outro\s+modelo|não\s+é\s+d[oa]\s|compatib[^.\n]*não\s+consta|não\s+consta[^.\n]*compatib/i;
export function checkMapParts(answer, sentText, models = PART_MODELS) {
  const eq = partEquipment(sentText, null, models);
  if (!eq) return [];
  const out = [], warned = OTHER_WARN_RX.test(String(answer)), seen = new Set();
  for (const line of lines(answer)) for (const m of line.matchAll(new RegExp(models.pnPattern, 'g'))) {
    const k = pnBase(m[0]), o = eq.other[k];
    if (!o || seen.has(k) || warned) continue;
    seen.add(k);
    out.push({ check: 'peça de outro modelo', detail: `${k} é do ${o.join('/')} (mapa), não do ${eq.label}, e a resposta não diz que é de outro modelo`, line });
  }
  return out;
}

// ── Série: valor por modelo (S1) ─────────────────────────────────────────────
// Equipamento cadastrado como série (ex.: MP 2555/3055/3555) e trecho que dá o valor por modelo
// ("MP 2555 SP/3055 SP: SP3-030-062 … MP 3555 SP/4055 SP: SP3-030-121"). Cada valor esperado tem de
// aparecer ligado aos SEUS modelos: no pedaço antes dele (desde o valor anterior ou o começo da linha)
// ou depois dele (até o próximo valor ou o fim da linha) estão todos os modelos dele e nenhum modelo
// de outro valor esperado. Valor ausente, sem modelo ou generalizado para a série → reprova.
// Valores que o caso não lista são tolerados. Valor marcado other (só de modelos de fora da série, ex.: a linha
// do MP 5055/6055, que o servidor tira dos trechos no PR-2): pode faltar; se aparecer, tem de vir ligado aos
// modelos dele ou com "de outro modelo"/"[não é deste equipamento]" na linha — solto ou dado como da série reprova.
export function checkSeriesValues(answer, perModel = []) {
  const out = [], allModels = perModel.flatMap(e => e.models);
  const VAL_RX = new RegExp('\\bSP\\d-\\d{3}-\\d{3}\\b|' + PN_PATTERN, 'g');
  const has = (seg, m) => new RegExp(`(^|[^0-9])${m}([^0-9]|$)`).test(seg);
  for (const e of perModel) {
    const others = allModels.filter(m => !e.models.includes(m));
    let ok = false, seen = false;
    for (const line of lines(answer)) {
      const hits = [...line.matchAll(VAL_RX)];
      hits.forEach((h, i) => {
        if (h[0] !== e.value) return;
        seen = true;
        const before = line.slice(i ? hits[i - 1].index + hits[i - 1][0].length : 0, h.index);
        const after = line.slice(h.index + h[0].length, i + 1 < hits.length ? hits[i + 1].index : line.length);
        if ([before, after].some(seg => e.models.every(m => has(seg, m)) && !others.some(m => has(seg, m)))) ok = true;
      });
    }
    if (e.other && e.absent) {
      // grupo de fora da série (anotado [não é deste equipamento]) fica fora da resposta (PR de ajustes, item 6)
      const cited = lines(answer).find(l => e.models.some(m => has(l, m)) || l.includes(e.value));
      if (cited) out.push({ check: 'série', detail: `cita o grupo de fora da série (${e.models.join('/')}), que fica fora da resposta`, line: cited });
      continue;
    }
    if (e.other) {
      // a linha diz que é de outro modelo (inclusive a anotação do servidor copiada) → também vale
      const warnedLine = lines(answer).some(l => l.includes(e.value) && (OTHER_WARN_RX.test(l) || /não\s+é\s+deste\s+equipamento/i.test(l)));
      if (seen && !ok && !warnedLine) out.push({ check: 'série', detail: `${e.value} é de modelo de fora da série (${e.models.join('/')}) e aparece sem esse modelo`, line: lines(answer).find(l => l.includes(e.value)) });
      continue;
    }
    if (!seen) out.push({ check: 'série', detail: `${e.value} (${e.models.map(m => 'MP ' + m).join('/')}) não aparece na resposta`, line: '' });
    else if (!ok) out.push({ check: 'série', detail: `${e.value} não aparece ligado só ao seu modelo (${e.models.join('/')}): generalizado para a série ou sem modelo`, line: lines(answer).find(l => l.includes(e.value)) });
  }
  return out;
}

// ── Part number com o nome em inglês do trecho, na mesma linha (item 5d) ────
// Decisão do Maycon: pedido de part number → "Fan (FM1): RK2-8068-000CN", o nome como está no trecho, sem traduzir.
// Para cada part number da resposta que está nos trechos: em alguma ocorrência dele nos trechos, o nome ao lado
// (antes ou depois, até outro part number, "on page N", "Part number", "Table and page" ou fim de frase; as 8
// palavras mais perto do número) tem de ter pelo menos PART_NAME_MIN palavras principais (nome com 1 palavra principal só:
// basta ela — decisão do revisor) na MESMA linha
// da resposta. Palavras principais: com letra, ≥ 2 caracteres, fora da lista de ligação/coluna, de código de modelo e
// de tensão (110V, VAC: dizem a versão, não o nome).
export const PART_NAME_MIN = 2;
const NAME_STOP = new Set(['the', 'and', 'for', 'of', 'with', 'to', 'in', 'on', 'or', 'a', 'an', 'part', 'number', 'numbers', 'description',
  'table', 'page', 'parts', 'diagrams', 'see', 'replace', 'models', 'model', 'only', 'includes', 'internal', 'assemblies', 'covers']);
const nameWords = seg => (plain(seg).match(/[a-z0-9]+/g) || [])
  .filter(w => /[a-z]/.test(w) && w.length >= 2 && !NAME_STOP.has(w) && !/^[a-z]{1,2}\d{3,}[a-z]*$/.test(w) && !/^(\d+v|vac|vdc)$/.test(w));
export function partNameSegments(pn, chunks) {
  const text = oneSpace(chunks), out = [];
  const CUT = new RegExp(`(?:${PN_PATTERN})|\\b[A-Z]{2}\\d{2}-\\d{5}[A-Z]\\b|\\bon page \\d+|\\bPart number:?|\\bTable and page|[.;!?](?=\\s)|\\bPart description`, 'gi');
  let i = text.indexOf(pn);
  while (i >= 0) {
    const before = text.slice(Math.max(0, i - 200), i), after = text.slice(i + pn.length, i + pn.length + 200);
    const cutsB = [...before.matchAll(CUT)], lb = cutsB.length ? cutsB[cutsB.length - 1] : null;
    const left = lb ? before.slice(lb.index + lb[0].length) : before;
    CUT.lastIndex = 0; const ra = CUT.exec(after);
    const right = ra ? after.slice(0, ra.index) : after;
    const wl = nameWords(left).slice(-8), wr = nameWords(right).slice(0, 8); // nome à esquerda: as últimas; à direita: as primeiras
    for (const w of [wl, wr]) if (w.length) out.push(w);
    i = text.indexOf(pn, i + pn.length);
  }
  return out;
}
export function checkPartNameLine(answer, sentText, min = PART_NAME_MIN) {
  const out = [], chunks = splitSent(sentText).chunks;
  if (!chunks) return out;
  for (const line of lines(answer)) {
    const lw = new Set(tokens(line));
    for (const m of line.matchAll(new RegExp(PN_PATTERN, 'g'))) {
      const segs = partNameSegments(m[0], chunks);
      if (!segs.length) continue; // número fora dos trechos: outras conferências cuidam
      const ok = segs.some(w => w.filter(x => lw.has(x)).length >= Math.min(min, w.length));
      if (!ok) out.push({ check: 'nome da peça', detail: `${m[0]} sem o nome em inglês do trecho na mesma linha (${segs.map(w => w.join(' ')).slice(0, 2).join(' | ')})`, line });
    }
  }
  return out;
}

// Pedido de part number (item 5e): não responde com código de erro; sem número nos trechos, diz que não consta.
const ERR_CODE_RX = /\b\d{2}\.[0-9A-F]{2,3}\.[0-9A-F]{2}\b|\bSC\s?\d{3}(?:-?\d{2})?\b/i;
// noErrorTalk (C1, PR de ajustes, item 2): resposta a pedido de part number que fala em "código de erro" ou pede para
// digitar um código reprova (Claude no C1: "não encontrei código de erro… digite o código").
export function checkPartRequest(answer, { numberOrNotFound = false, noErrorTalk = false } = {}) {
  const out = [], a = String(answer);
  const code = a.match(ERR_CODE_RX);
  if (code) out.push({ check: 'part number', detail: `respondeu com código de erro (${code[0]}) a um pedido de part number` });
  if (noErrorTalk) {
    const f = a.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const talk = f.match(/codigos? de (erro|falha)|error codes?|\b(digit|informe|envie|mande|insira)\w*\b[^.\n]{0,40}\bcodigo/);
    if (talk) out.push({ check: 'part number', detail: `fala em código de erro ou pede para digitar código num pedido de part number ("${talk[0]}")`, line: lines(a).find(l => l.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(talk[0])) });
  }
  if (numberOrNotFound && !new RegExp(PN_PATTERN).test(a) && !/n[ãa]o consta|n[ãa]o (foi )?(localizad|encontrad)/i.test(a))
    out.push({ check: 'part number', detail: 'sem part number e sem dizer que o número não consta' });
  return out;
}

// ── Série dita uma vez (PR de prompt; P1 e T1) ──────────────────────────────
// expect.seriesOnce = { models: ['E82650', …] }. Reprova:
//  - o mesmo número (part number ou SP) repetido para todos os modelos da série (P1 do #96: os 3 números do fusor
//    repetidos para E82650, E82660 e E82670): aparece ≥ nº de modelos vezes e todos os modelos estão na resposta;
//  - o nome da série ou a lista completa de modelos em mais de uma linha (T1: "(para a série E82650, E82660 e
//    E82670…)" em cada linha "Fuser unit …"; ou "Série E82650:" / "Série E82660:" …).
// Grupos diferentes com cada modelo uma vez (S1: "MP 2555 SP/3055 SP: SP3-030-062", "MP 3555 SP: SP3-030-121") passam.
export function checkSeriesOnce(answer, { models = [] } = {}) {
  const out = [];
  if (models.length < 2) return out;
  const a = String(answer), ls = lines(a);
  const hasModel = (t, m) => new RegExp(`(^|[^0-9A-Za-z])${rxEsc(m)}(?=$|[^0-9])`, 'i').test(t);
  const VAL_RX = new RegExp('\\bSP\\d-\\d{3}-\\d{3}\\b|' + PN_PATTERN, 'g');
  if (models.every(m => hasModel(a, m))) {
    const count = new Map();
    for (const m of a.matchAll(VAL_RX)) count.set(m[0], (count.get(m[0]) || 0) + 1);
    for (const [v, n] of count) if (n >= models.length) out.push({ check: 'série', detail: `${v} repetido para todos os modelos da série (${n}×): valor igual se diz uma vez só`, line: ls.find(l => l.includes(v)) });
  }
  const seriesLines = ls.filter(l => models.every(m => hasModel(l, m)) || (/s[ée]rie/i.test(l) && models.some(m => hasModel(l, m))));
  if (seriesLines.length > 1) out.push({ check: 'série', detail: `série repetida em ${seriesLines.length} linhas: diga uma vez só`, line: seriesLines[1] });
  return out;
}

// ── (Complemento) em conteúdo dos trechos ────────────────────────────────────
// "(Complemento)" é só para o que não está nos trechos. Reprova a linha marcada que traz um número dos
// trechos ou ≥ COMPLEMENT_MIN palavras seguidas iguais às dos trechos (palavras de 1 letra não contam:
// o manual lista menus como "a. … b. …").
export const COMPLEMENT_MIN = 7;
const COMPLEMENT_RX = /\(?\s*complemento\s*[):]/i;
export function checkComplement(answer, sentText, { min = COMPLEMENT_MIN } = {}) {
  const { chunks } = splitSent(sentText), src = norm(chunks), out = [];
  const tk = t => tokens(t).filter(w => w.length > 1);
  const chk = ngrams(tk(chunks), min);
  for (const line of lines(answer)) {
    if (!COMPLEMENT_RX.test(line)) continue;
    const body = line.slice(line.search(COMPLEMENT_RX)).replace(COMPLEMENT_RX, ' '); // só o que vem depois da marca
    let hit = null;
    for (const [kind, rx] of PATTERNS) for (const m of body.matchAll(rx)) if (!hit && src.includes(norm(m[0]))) hit = `${kind} ${m[0]} está nos trechos`;
    const t = tk(body);
    for (let i = 0; !hit && i + min <= t.length; i++) { const g = t.slice(i, i + min).join(' '); if (chk.has(g)) hit = `texto dos trechos ("${g}…")`; }
    if (hit) out.push({ check: 'complemento', detail: `conteúdo do manual marcado como (Complemento): ${hit}`, line });
  }
  return out;
}

// ── Procedimento: cita os passos do trecho, sem passo de fora ────────────────
// expect.procedure = { must: [[alternativas], …], forbid: [padrões] } (regex sem acento, minúsculas). Cada grupo de
// `must` é um passo do trecho (em português ou com o nome do manual): ao menos uma alternativa precisa aparecer.
// `forbid` são passos que o trecho não tem (ex.: outra porta, outro número de parafusos); só contam fora das linhas
// "(Complemento)". Caminho de menu inventado e texto de fora sem a marca já reprovam em checkMenuPaths/checkComplement.
export function checkProcedure(answer, procedure = {}) {
  const out = [];
  const all = plain(answer);
  for (const alts of procedure.must || []) {
    if (!alts.some(a => new RegExp(a, 'i').test(all))) out.push({ check: 'procedimento', detail: `falta o passo do trecho: ${alts[0]}` });
  }
  const outside = lines(answer).filter(l => !COMPLEMENT_RX.test(l)).map(plain).join('\n');
  // ordem (PR de prompt): passos de depois do serviço (ligar, página de teste…) vêm depois do último passo principal,
  // fora do (Complemento)
  if (procedure.after) {
    const firstAt = alts => Math.min(...alts.map(a => { const m = outside.search(new RegExp(a, 'i')); return m < 0 ? Infinity : m; }));
    const main = (procedure.must || []).map(firstAt).filter(Number.isFinite);
    const last = main.length ? Math.max(...main) : -1;
    for (const alts of procedure.after) {
      const ok = alts.some(a => { const rx = new RegExp(a, 'gi'); let m; while ((m = rx.exec(outside))) { if (m.index > last) return true; if (!m[0]) rx.lastIndex++; } return false; });
      if (!ok) out.push({ check: 'procedimento', detail: `passo de depois do serviço fora da ordem ou só no (Complemento): ${alts[0]}` });
    }
  }
  // antes do serviço (PR "procedimento + µ"): desligar, tirar o cabo (e, no fusor do E52645, esperar esfriar) vêm antes
  // do passo 1 do manual — o 1º grupo do "must" (ex.: "porta direita") —, fora do (Complemento). Não é o 1º "must" que
  // aparece: o título ("Troca do rolo pegador") pode citar a peça antes de tudo. Cada grupo de "before" é uma exigência.
  if (procedure.before) {
    const firstAt = alts => Math.min(...alts.map(a => { const m = outside.search(new RegExp(a, 'i')); return m < 0 ? Infinity : m; }));
    const first = (procedure.must || []).length ? firstAt(procedure.must[0]) : Infinity;
    for (const alts of procedure.before) {
      const at = firstAt(alts);
      if (!(at < first)) out.push({ check: 'procedimento', detail: `passo de antes do serviço ausente, fora da ordem ou só no (Complemento): ${alts[0]}` });
    }
  }
  // forbidLine (PR "troca na limpeza", 3º commit): linha proibida em QUALQUER linha, inclusive a do (Complemento)
  // (ex.: a linha do ADF que manda ao PDF). Regex sem acento, minúsculas, por linha.
  for (const f of procedure.forbidLine || []) {
    const l = lines(answer).map(plain).find(x => new RegExp(f, 'i').test(x));
    if (l) out.push({ check: 'procedimento', detail: `linha proibida: "${l.slice(0, 120)}"` });
  }
  for (const f of procedure.forbid || []) {
    const m = outside.match(new RegExp(f, 'i'));
    if (m) out.push({ check: 'procedimento', detail: `passo que não está no trecho: "${m[0]}"` });
  }
  return out;
}

// Todas as conferências de um caso.
// Resposta que cita peça de outro modelo só com números e nomes do manual (despejo cru, I1b do PR #92)
// não diz ao técnico qual pedir: precisa de ao menos 1 frase em português (≥ 4 palavras, com palavra só do
// português) fora de parênteses e colchetes. Resposta curta só com a peça do equipamento (ex.: I1 "Fuser
// assembly 110V-127V (M507/…/E52645): RM2-2585-000CN") não precisa: não há o que escolher.
export const PT_SENTENCE_MIN = 4;
export function citesOtherModel(answer, sentText, forbidden = [], models = PART_MODELS) {
  const a = String(answer);
  if (/não\s+é\s+d[oa]\s+\S*\d|\[part\s+number\s+do\s/i.test(a)) return true;
  if (forbidden.some(pn => norm(a).includes(norm(pn)))) return true;
  const eq = sentText ? partEquipment(sentText, null, models) : null;
  return !!eq && [...a.matchAll(new RegExp(models.pnPattern, 'g'))].some(m => eq.other[pnBase(m[0])]);
}
export function checkHasPortuguese(answer) {
  const ok = lines(answer).some(l => {
    const w = words(outsideParens(stripAnnotation(l)).replace(/\[[^\]]*\]/g, ' '));
    return w.length >= PT_SENTENCE_MIN && w.some(x => PT_FUNCTION.has(x));
  });
  return ok || !String(answer).trim() ? [] : [{ check: 'português', detail: 'nenhuma frase em português (só números e nomes do manual)' }];
}

// requiredParts (T5, PR de ajustes, item 7): part numbers que têm de aparecer na resposta (peça em mais de um lugar:
// cada lugar com o seu número). [{ value, place }]
export function checkRequiredParts(answer, parts) {
  const a = String(answer);
  return parts.filter(p => !a.includes(p.value)).map(p => ({ check: 'peça em mais de um lugar', detail: `falta o part number ${p.value}${p.place ? ` (${p.place})` : ''}` }));
}

export function evaluateAnswer({ answer, sentText, query, expect = {}, mode = 'tech', truncated = false, selo, expectSelo }) {
  const fails = [
    ...checkPortuguese(answer, sentText),
    ...(citesOtherModel(answer, sentText, expect.forbiddenParts || []) ? checkHasPortuguese(answer) : []),
    ...checkFormat(answer, query, expect),
    ...checkFidelity(answer, sentText, query),
    ...checkLength(answer, { mode, expect, truncated }),
    ...checkPromptEcho(answer, sentText),
    ...checkMenuPaths(answer, sentText),
    ...checkComplement(answer, sentText),
    ...(expect.model ? checkOtherModelPart(answer, sentText, expect.model) : []),
    ...(expect.forbiddenParts ? checkForbiddenParts(answer, expect.forbiddenParts, expect.ownParts || null) : []),
    ...(expect.perModel ? checkSeriesValues(answer, expect.perModel) : []),
    ...(expect.seriesOnce ? checkSeriesOnce(answer, expect.seriesOnce) : []),
    ...(expect.partName ? checkPartNameLine(answer, sentText) : []),
    ...(expect.partRequest ? checkPartRequest(answer, expect.partRequest) : []),
    ...checkMapParts(answer, sentText),
    ...(expect.notFound ? checkNotFound(answer, query) : []),
    ...(expect.noSpOnHp ? checkNoSpOnHp(answer) : []),
    ...(expect.procedure ? checkProcedure(answer, expect.procedure) : []),
    ...(expect.requiredParts ? checkRequiredParts(answer, expect.requiredParts) : []),
  ];
  if (expectSelo && expectSelo !== 'qualquer' && selo !== expectSelo) fails.push({ check: 'selo', detail: `selo ${selo}, esperado ${expectSelo}` });
  return fails;
}
