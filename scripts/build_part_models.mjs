#!/usr/bin/env node
/**
 * Gera backend/part_models.json: mapa "part number → modelos" tirado das tabelas de peças do
 * assets/search_index.json, por equipamento, para o servidor anotar os números nos trechos
 * ("RM2-5679-000CN [peça do M501/…; não é do E52645]") e o avaliador conferir as respostas.
 *
 *   node scripts/build_part_models.mjs            → grava o arquivo
 *   node scripts/build_part_models.mjs --check    → sai 1 se o arquivo versionado estiver diferente
 *   node scripts/build_part_models.mjs --report   → lista "de outro modelo" e contraditórios
 *
 * Regras (plano aprovado):
 *  - Padrão de part number único (PN_PATTERN), gravado no JSON: o servidor e o avaliador leem
 *    dali (o Render só tem o que o sync-backend copia).
 *  - Grupo de modelos "(M501/M506/…)" só conta se TODOS os nomes estiverem na lista fechada da
 *    família (descarta conectores e motores: P501, J151, M907…).
 *  - Direção pelo cabeçalho da tabela: "Part name/description … Part number" = número no fim da
 *    linha (o grupo vale para o número seguinte); "Part number … Description" = número no começo
 *    (o grupo vale para o número anterior). Sem cabeçalho, só os formatos sem ambiguidade:
 *    "Part Number (modelos): número" e "número (110 V) [número (220 V)] (modelos)". Ambíguo → nada.
 *  - Veredito conservador por equipamento: "deste" se ALGUMA ocorrência lista um modelo dele;
 *    "de outro" se há ocorrência e NENHUMA lista; senão, sem modelo (não anota).
 */
import { readFileSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'backend', 'part_models.json');
// O app/site (src/partTerms.js) lê o padrão deste módulo gerado: o bundle não carrega o JSON do backend.
const OUT_JS = join(ROOT, 'src', 'partPattern.js');

// Formatos HP do índice (1 exemplo por formato em scripts/test_part_models.js):
// RM2-2585-000CN · RM2-5679-000 · RC4-4137 · 3GY14-67901 · B5L46-60102 · CC456-60002 · L4224-60001 ·
// 5851-60001 · 123A4-60001 · 12A34-60001 · 5851-6587. Faixa de anos (2018-2023) não é part number.
export const PN_PATTERN = '\\b(?!(?:19|20)\\d\\d-(?:19|20)\\d\\d\\b)(?:[A-Z]{2,3}\\d-\\d{4}(?:-\\d{3}[A-Z]{0,2})?|[A-Z0-9]{3,5}-\\d{5}|\\d{4}-\\d{4,5})\\b';
const PN = () => new RegExp(PN_PATTERN, 'g');
export const pnBase = p => (p.split('-').length === 3 ? p.replace(/-\d{3}[A-Z]{0,2}$/, '') : p);

// Equipamentos com tabela de peças por modelo. match = como o 1º parágrafo do prompt nomeia o
// equipamento; own = modelos que são "deste" (série: todos os da série); family = lista fechada.
export const EQUIPMENTS = {
  mfpe52645: {
    label: 'E52645', match: ['E52645'], own: ['E52645'], keys: ['cpmd', 'service'],
    family: ['M501', 'M506', 'E50045', 'M527', 'E52545', 'M507', 'E50145', 'M528', 'E52645'],
  },
  mfpe62655: {
    label: 'E62655', match: ['E62655'], own: ['E62655'], keys: ['e62655_cpmd', 'e62655_service'],
    // Só a família do MFP. O service também traz tabelas com M607–M612/E600x5 no título (mesmo motor):
    // não dá para dizer que essas peças "não são do E62655", então esses grupos são descartados.
    family: ['M631', 'M632', 'M633', 'M634', 'M635', 'M636', 'M637', 'E62555', 'E62565', 'E62575', 'E62655', 'E62665', 'E62675'],
  },
  hp_e826: {
    label: 'E82650/E82660/E82670', match: ['E82650/E82660/E82670'], own: ['E82650', 'E82660', 'E82670'], keys: ['hp_e826_service'],
    family: ['E82650', 'E82660', 'E82670'],
  },
};

const TOKEN = '[A-Z]{1,3}\\d{3,5}[A-Za-z]{0,3}';
const GROUP = new RegExp(`\\(\\s*(${TOKEN}(?:\\s*[/,]+\\s*${TOKEN})*)(?:\\s+only)?\\s*\\)`, 'g');
const GROUP1 = new RegExp(GROUP.source);
// Título de capítulo/seção/tabela no meio: o grupo é de outro bloco (ex.: "Control panel E50145 … Chapter 6
// Parts and diagrams: Covers (M527/…/E52645)" não diz que o K0Q15-60106 é do E52645).
const SECTION = /Chapter\s+\d|Parts\s+and\s+diagrams|Table\s+\d|Part\s+number/i;
const VOLT = '\\(\\s*\\d{3}\\s*V?(?:\\s*-\\s*\\d{3})?\\s*V(?:AC)?\\s*\\)';
const HEAD_LAST = /Part\s+(?:name|description)\s+Part\s+number/gi;
const HEAD_FIRST = /Part\s+number\s+(?:Part\s+)?description/gi;

export function familyOf(token, family) {
  const t = token.toUpperCase();
  return family.find(f => t === f || (t.startsWith(f) && /^[A-Z]+$/.test(t.slice(f.length)))) || null;
}
function lastHeader(text, pos) {
  let mode = null, at = -1;
  for (const [rx, m] of [[HEAD_LAST, 'last'], [HEAD_FIRST, 'first']]) {
    rx.lastIndex = 0;
    for (const h of text.matchAll(rx)) if (h.index < pos && h.index > at) { at = h.index; mode = m; }
  }
  return mode;
}
// Números logo antes de pos, separados só por espaço e "(110 V)": "A (110 V) B (220 V) ⟨pos⟩" → [A, B].
function runBefore(text, pos, maxGap = 0) {
  const before = text.slice(Math.max(0, pos - 200), pos);
  const all = [...before.matchAll(PN())];
  if (!all.length) return [];
  const out = [];
  let end = before.length;
  for (let i = all.length - 1; i >= 0; i--) {
    const h = all[i], gap = before.slice(h.index + h[0].length, end);
    const onlyVolt = new RegExp(`^(?:\\s|${VOLT})*$`).test(gap);
    if (!onlyVolt && !(out.length === 0 && maxGap && gap.length <= maxGap && !GROUP1.test(gap) && !new RegExp(PN_PATTERN).test(gap) && !SECTION.test(gap))) break;
    out.unshift(h[0]); end = h.index;
  }
  return out;
}
export function bindings(text) {
  const res = []; // { pns: [...], models: [...tokens] }
  for (const g of text.matchAll(GROUP)) {
    const tokens = g[1].split(/\s*[/,]+\s*/).filter(Boolean);
    const after = /^\s*:?\s*/.exec(text.slice(g.index + g[0].length))[0];
    const nextM = new RegExp('^' + PN_PATTERN).exec(text.slice(g.index + g[0].length + after.length));
    const next = nextM ? nextM[0] : null;
    const prevRun = runBefore(text, g.index);
    const mode = lastHeader(text, g.index);
    let pns = [];
    if (mode === 'last') { if (next && !prevRun.length) pns = [next]; }
    else if (mode === 'first') { pns = prevRun.length ? prevRun : runBefore(text, g.index, 100); }
    else if (next && !prevRun.length && /Part\s+Number\s*$/i.test(text.slice(0, g.index))) pns = [next];
    else if (prevRun.length && !next) pns = prevRun;
    if (pns.length) res.push({ pns, tokens });
  }
  return res;
}

export function build(index) {
  const equipamentos = {};
  const report = {};
  for (const [id, eq] of Object.entries(EQUIPMENTS)) {
    const occ = new Map(); // base → [Set(modelos)]
    for (const key of eq.keys) {
      const seen = new Set();
      for (const c of index[key] || []) {
        if (seen.has(c.t)) continue;
        seen.add(c.t);
        for (const b of bindings(c.t)) {
          const ms = b.tokens.map(t => familyOf(t, eq.family));
          if (ms.includes(null)) continue;
          for (const p of b.pns) {
            const k = pnBase(p);
            if (!occ.has(k)) occ.set(k, []);
            occ.get(k).push([...new Set(ms)].sort());
          }
        }
      }
    }
    const own = [], other = {}, contradict = {};
    for (const [k, groups] of [...occ].sort()) {
      const isOwn = groups.some(g => g.some(m => eq.own.includes(m)));
      if (isOwn) {
        own.push(k);
        if (groups.some(g => !g.some(m => eq.own.includes(m)))) contradict[k] = groups.map(g => g.join('/'));
      } else other[k] = [...new Set(groups.flat())].sort((a, b) => eq.family.indexOf(a) - eq.family.indexOf(b));
    }
    equipamentos[id] = { label: eq.label, match: eq.match, own, other };
    report[id] = { own: own.length, other: Object.keys(other).length, contradict };
  }
  return { equipamentos, report };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const raw = readFileSync(join(ROOT, 'assets', 'search_index.json'));
  const { equipamentos, report } = build(JSON.parse(raw));
  const doc = {
    gerado_por: 'scripts/build_part_models.mjs (não editar à mão)',
    fonte: 'assets/search_index.json sha256:' + createHash('sha256').update(raw).digest('hex').slice(0, 16),
    pnPattern: PN_PATTERN,
    equipamentos,
  };
  const text = JSON.stringify(doc, null, 1) + '\n';
  const js = `// Gerado por scripts/build_part_models.mjs (não editar à mão): o mesmo pnPattern de backend/part_models.json.\nexport const PN_PATTERN = ${JSON.stringify(PN_PATTERN)};\n`;
  if (process.argv.includes('--check')) {
    let cur = '';
    try { cur = readFileSync(OUT, 'utf8'); } catch {}
    let curJs = '';
    try { curJs = readFileSync(OUT_JS, 'utf8'); } catch {}
    if (cur !== text) { console.error('backend/part_models.json desatualizado: rode node scripts/build_part_models.mjs'); process.exit(1); }
    if (curJs !== js) { console.error('src/partPattern.js desatualizado: rode node scripts/build_part_models.mjs'); process.exit(1); }
    console.log('part_models.json em dia');
  } else if (process.argv.includes('--report')) {
    for (const [id, r] of Object.entries(report)) {
      console.log(`${id}: deste=${r.own} de outro=${r.other} contraditórios=${Object.keys(r.contradict).length}`);
      for (const [k, v] of Object.entries(r.contradict)) console.log(`   contraditório ${k}: ${v.join(' | ')}`);
      for (const [k, v] of Object.entries(equipamentos[id].other)) console.log(`   outro ${k}: ${v.join('/')}`);
    }
  } else {
    writeFileSync(OUT, text);
    writeFileSync(OUT_JS, js);
    for (const [id, r] of Object.entries(report)) console.log(`${id}: deste=${r.own} de outro=${r.other} contraditórios=${Object.keys(r.contradict).length}`);
  }
}
