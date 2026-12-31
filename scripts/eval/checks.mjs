// Conferências determinísticas da resposta real da IA (sem juiz de IA).
// Cada função devolve uma lista de falhas [{ check, detail, line? }]; lista vazia = passou.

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
// Palavras-ferramenta do inglês + verbos de manual no imperativo.
const EN_MARKERS = new Set(['the', 'and', 'is', 'are', 'was', 'were', 'be', 'been', 'of', 'to', 'if', 'when', 'after', 'before',
  'between', 'with', 'or', 'not', 'this', 'that', 'these', 'those', 'below', 'above', 'from', 'on', 'in', 'into', 'by', 'for', 'it',
  'its', 'then', 'there', 'which', 'while', 'until', 'has', 'have', 'an', 'than', 'any', 'all',
  'turn', 'replace', 'check', 'remove', 'install', 'reinstall', 'reconnect', 'connect', 'disconnect', 'clean', 'adjust', 'do',
  'make', 'set', 'open', 'close', 'verify', 'inspect', 'reset', 'update', 'ensure', 'press', 'select', 'enter', 'determine', 'perform']);

const outsideParens = line => line.replace(/\([^()]*\)/g, ' ');

// Da 2ª linha em diante (a 1ª leva o texto original do manual de propósito).
export function checkPortuguese(answer) {
  const out = [];
  lines(answer).slice(1).forEach(line => {
    const outside = outsideParens(line);
    const w = words(outside);
    const pt = w.filter(x => PT_FUNCTION.has(x)).length;
    const en = w.filter(x => EN_MARKERS.has(x)).length;
    if (en >= 2 && pt === 0) { out.push({ check: 'português', detail: 'frase em inglês', line }); return; }
    // Regra estrutural (#80): "<texto sem português> (<tradução de ≥2 palavras>)" no fim da linha.
    const m = /^(.*)\(([^()]*)\)[\s.:;,]*$/.exec(line);
    if (m && words(m[2]).length >= 2 && words(m[1]).some(x => /[a-z]/.test(x)) && !words(m[1]).some(x => PT_FUNCTION.has(x))) {
      out.push({ check: 'português', detail: 'inglês (tradução)', line });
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
  ['part number', /\b(?:[A-Z]{1,4}\d{0,2}-\d{3,5}(?:-\d{2,3})?|[A-Z]\d{3}-\d{4}|[A-Z]{1,2}\d[A-Z0-9]{5,7})\b/g],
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

export function checkNoSpOnHp(answer) {
  const out = [];
  if (!/não\s+se\s+aplica/i.test(answer)) out.push({ check: 'SP em HP', detail: 'não diz que SP não se aplica' });
  for (const m of String(answer).matchAll(PATTERNS[2][1])) out.push({ check: 'SP em HP', detail: `cita ${m[0]}` });
  return out;
}

// Todas as conferências de um caso.
export function evaluateAnswer({ answer, sentText, query, expect = {}, mode = 'tech', truncated = false, selo, expectSelo }) {
  const fails = [
    ...checkPortuguese(answer),
    ...checkFormat(answer, query, expect),
    ...checkFidelity(answer, sentText, query),
    ...checkLength(answer, { mode, expect, truncated }),
    ...(expect.notFound ? checkNotFound(answer, query) : []),
    ...(expect.noSpOnHp ? checkNoSpOnHp(answer) : []),
  ];
  if (expectSelo && expectSelo !== 'qualquer' && selo !== expectSelo) fails.push({ check: 'selo', detail: `selo ${selo}, esperado ${expectSelo}` });
  return fails;
}
