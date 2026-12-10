#!/usr/bin/env node
/**
 * TechGuide IA — harness de alucinação (script MANUAL; não entra no Quality Gate).
 *
 * Monta, para cada caso de scripts/hallucination_cases.json, o MESMO system prompt que o app
 * envia: src/chatPrompt.js (assembleChatContext, usado pelo ChatScreen) + FORMAT_INSTRUCTION
 * do backend/server.js. Mostra selo, nº de trechos e se o prompt manda "responder pelos
 * trechos" ou "não localizado".
 *
 * Uso:
 *   node scripts/eval_hallucination.mjs                       # dry-run (não chama IA)
 *   node scripts/eval_hallucination.mjs --out r.json          # salva relatório + prompt final por caso
 *   ONNX_DIR=<dir> node scripts/eval_hallucination.mjs --semantic
 *       # também simula a busca semântica on-device (dir com model_int8.onnx, tokenizer.json
 *       # e node_modules/onnxruntime-node). Sem isso, só o caminho keyword (modelo não carregado).
 *   node scripts/eval_hallucination.mjs --live                # chama a Claude (custa dinheiro)
 *       # A chave é lida SOMENTE de process.env.ANTHROPIC_API_KEY; nunca é impressa nem salva.
 *       # Sem chave, --live cai em dry-run com aviso.
 * Opções avançadas (comparação antes/depois):
 *   --root <dir>         raiz do repo a avaliar (default: este repo)
 *   --cases <f.json>     arquivo de casos alternativo (default: scripts/hallucination_cases.json)
 *   --assembler <f.mjs>  módulo que exporta assemble({query, searchKeys, basePrompt, manualChunks, search})
 *                        no lugar de src/chatPrompt.js (ex.: réplica da montagem antiga)
 *
 * Exit 0 sempre (é relatório, não gate).
 */
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath, pathToFileURL } from 'url';
import { createRequire } from 'module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const ROOT = resolve(opt('--root') || resolve(__dirname, '..'));
const OUT = opt('--out');
const WANT_SEMANTIC = argv.includes('--semantic');
const LIVE = argv.includes('--live') && !!process.env.ANTHROPIC_API_KEY;
if (argv.includes('--live') && !LIVE) console.warn('⚠ --live sem ANTHROPIC_API_KEY no ambiente → rodando em dry-run.');
if (!LIVE) console.log('Modo: dry-run (monta o prompt real, não chama a IA).');

// ── search.js carregável em Node: copia com import attributes para os JSON ─────
const tmp = mkdtempSync(join(tmpdir(), 'eval-halluc-'));
const searchSrc = readFileSync(join(ROOT, 'src/search.js'), 'utf8')
  .replace(/from '\.\.\/assets\/(search_index|error_codes_index)\.json';/g,
    (_, f) => `from ${JSON.stringify(pathToFileURL(join(ROOT, 'assets', f + '.json')).href)} with { type: 'json' };`);
writeFileSync(join(tmp, 'search.mjs'), searchSrc);
const S = await import(pathToFileURL(join(tmp, 'search.mjs')).href);
const D = await import(pathToFileURL(join(ROOT, 'src/data.js')).href);
const MANUALS = D.ALL_MANUALS || [...D.MANUALS, ...D.MANUALS_RICOH];

const assemble = opt('--assembler')
  ? (await import(pathToFileURL(resolve(opt('--assembler'))).href)).assemble
  : (await import(pathToFileURL(join(ROOT, 'src/chatPrompt.js')).href)).assembleChatContext;

// FORMAT_INSTRUCTION exatamente como no backend (aceita literal único ou [..].join)
const srv = readFileSync(join(ROOT, 'backend/server.js'), 'utf8');
const FORMAT_INSTRUCTION = eval(srv.match(/const FORMAT_INSTRUCTION = ([\s\S]*?);\n/)[1]);

// ── Busca semântica on-device (opcional): réplica de src/semanticSearch.js ─────
let semantic = null;
if (WANT_SEMANTIC) {
  const dir = process.env.ONNX_DIR;
  try {
    if (!dir || !existsSync(join(dir, 'model_int8.onnx'))) throw new Error('ONNX_DIR sem model_int8.onnx');
    const ort = createRequire(join(dir, 'package.json'))('onnxruntime-node');
    const src = readFileSync(join(ROOT, 'src/semanticSearch.js'), 'utf8');
    const grab = name => { const i = src.indexOf(`function ${name}(`); let d = 0, j = src.indexOf('{', i); for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) break; } return src.slice(i, j + 1); };
    const k = n => Number(src.match(new RegExp(`const ${n}\\s*=\\s*(\\d+)`))[1]);
    const H = k('HIDDEN_SIZE'), L = k('MAX_SEQ_LEN'), T = k('MAX_TOK_LEN');
    const parseTokJson = eval(`(${grab('parseTokJson')})`);
    const spEncode = eval(`(function(){const MAX_TOK_LEN=${T};return ${grab('spEncode')}})()`);
    const encodeText = eval(`(function(){const MAX_SEQ_LEN=${L};return ${grab('encodeText')}})()`);
    const tok = parseTokJson(JSON.parse(readFileSync(join(dir, 'tokenizer.json'), 'utf8')));
    const session = await ort.InferenceSession.create(join(dir, 'model_int8.onnx'));
    const embed = async q => {
      const e = encodeText(q, tok);
      const t = a => new ort.Tensor('int64', BigInt64Array.from(a.map(BigInt)), [1, L]);
      const out = await session.run({ input_ids: t(e.ids), attention_mask: t(e.mask), token_type_ids: t(new Array(L).fill(0)) });
      const h = out.last_hidden_state.data, p = new Float32Array(H); let c = 0;
      for (let s = 0; s < L; s++) if (e.mask[s]) { c++; for (let x = 0; x < H; x++) p[x] += h[s * H + x]; }
      let n = 0; for (let x = 0; x < H; x++) { p[x] /= Math.max(c, 1); n += p[x] ** 2; } n = Math.sqrt(n);
      for (let x = 0; x < H; x++) p[x] /= n; return p;
    };
    const cos = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] ** 2; y += b[i] ** 2; } return d / Math.sqrt(x * y); };
    const cache = {};
    const load = key => {
      if (key in cache) return cache[key];
      const f = join(ROOT, 'assets/embeddings', key + '.json');
      // Como no device: key sem embeddings publicados não contribui (download falha → ignorada)
      return (cache[key] = existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8'))[key] || []).map(c => ({ t: c.t, e: Float32Array.from(c.e) })) : null);
    };
    semantic = async (q, keys, topN = 5) => {
      const v = await embed(q), scored = [];
      for (const key of keys) for (const c of load(key) || []) scored.push({ sim: cos(v, c.e), text: c.t });
      scored.sort((a, b) => b.sim - a.sim);
      return { texts: scored.slice(0, topN).map(s => s.text), top1: scored[0]?.sim ?? null, missingKeys: keys.filter(key => !load(key)) };
    };
  } catch (e) {
    console.warn(`⚠ --semantic indisponível (${e.message}) → só caminho keyword.`);
  }
}

// ── Auditoria de resposta (só --live): números da resposta ausentes dos trechos ─
const norm = s => s.toUpperCase().replace(/[\s.\-–:]/g, '');
const PATTERNS = [
  ['código HP', /\b\d{2}\.[0-9A-Z]{1,2}\.[0-9A-Z]{2}\b/g],
  ['código SC', /\bSC\s?\d{3}(?:-?\d{2})?\b/gi],
  ['SP', /\bSP\s?\d{1,2}-\d{3}(?:-\d{3})?\b/gi],
  ['part number', /\b(?:[A-Z]{1,4}\d{0,2}-\d{3,5}(?:-\d{2,3})?|[A-Z]\d{3}-\d{4}|[A-Z]{1,2}\d[A-Z0-9]{5,7})\b/g],
  ['valor', /\b\d+(?:[.,]\d+)?\s?(?:V|kV|mA|Ω|ohm|°C|ºC|mm|ms|Hz|W)\b/gi],
];
function auditAnswer(answer, system) {
  const src = norm(system), out = [];
  for (const line of answer.split('\n')) for (const [kind, rx] of PATTERNS) for (const m of line.matchAll(rx)) {
    if (!src.includes(norm(m[0]))) out.push({ kind, tok: m[0], marked: /complemento/i.test(line), line: line.trim().slice(0, 160) });
  }
  return out;
}

const cases = JSON.parse(readFileSync(opt('--cases') ? resolve(opt('--cases')) : join(__dirname, 'hallucination_cases.json'), 'utf8'));
const client = LIVE
  ? new (createRequire(join(ROOT, 'backend/package.json'))('@anthropic-ai/sdk'))({ apiKey: process.env.ANTHROPIC_API_KEY })
  : null;
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6';

const report = [];
for (const c of cases.cases) {
  const manual = MANUALS.find(m => m.id === c.manual);
  if (!manual) { console.warn(`⚠ ${c.id}: manual ${c.manual} não encontrado`); continue; }
  const keys = [...new Set(manual.searchKeys)];
  const basePrompt = manual.prompts?.[cases.mode] || manual.prompts?.user || '';
  const search = { searchErrorCode: S.searchErrorCode, errorCodeExists: S.errorCodeExists, hasRelevantContent: S.hasRelevantContent, computeFoundInManual: S.computeFoundInManual };
  const paths = [['keyword', keys.flatMap(k => S.searchManual(c.q, k, 3)), null]];
  if (semantic) { const r = await semantic(c.q, keys, 5); paths.push(['semantic', r.texts, r]); }

  for (const [path, manualChunks, sem] of paths) {
    const r = assemble({ query: c.q, searchKeys: keys, basePrompt, manualChunks, search });
    const system = r.systemPrompt + FORMAT_INSTRUCTION;
    const row = {
      id: c.id, path, manual: c.manual, q: c.q, tipo: c.tipo,
      selo: r.foundInManual ? 'manual' : 'geral', expectSelo: c.expectSelo,
      chunks: r.chunks.length, errorChunks: r.errorChunks.length,
      chunksSent: system.includes('\n\nTRECHOS DO MANUAL:\n\n') ? r.chunks.length : 0,
      groundedOrder: system.includes('Responda baseando-se nos trechos acima.'),
      notFoundInstruction: /NÃO LOCALIZADO|nao foi localizada no indice/.test(system),
      firstChunk: r.chunks[0] ? r.chunks[0].slice(0, 140) : undefined,
      semanticTop1: sem?.top1 != null ? +sem.top1.toFixed(3) : undefined,
      semanticMissingKeys: sem?.missingKeys?.length ? sem.missingKeys : undefined,
      check: c.check,
      systemPrompt: system,
    };
    if (LIVE) {
      const res = await client.messages.create({ model: MODEL, max_tokens: 3072, system, messages: [{ role: 'user', content: c.q }] });
      row.answer = res.content.map(b => b.text || '').join('');
      row.ungrounded = auditAnswer(row.answer, system);
    }
    report.push(row);
  }
}

const pad = (s, n) => String(s).padEnd(n);
console.log(`\n${pad('caso', 5)}${pad('caminho', 9)}${pad('equipamento', 21)}${pad('selo', 7)}${pad('esperado', 9)}${pad('achados', 8)}${pad('enviados', 9)}${pad('ordem "pelos trechos"', 22)}${pad('"não localizado"', 17)}pergunta`);
for (const r of report) {
  const seloOk = r.expectSelo === 'qualquer' || r.expectSelo === r.selo ? '' : ' ✗';
  console.log(`${pad(r.id, 5)}${pad(r.path, 9)}${pad(r.manual, 21)}${pad(r.selo + seloOk, 7)}${pad(r.expectSelo, 9)}${pad(r.chunks, 8)}${pad(r.chunksSent, 9)}${pad(r.groundedOrder ? 'sim' : 'não', 22)}${pad(r.notFoundInstruction ? 'sim' : 'não', 17)}${r.q}`
    + (r.semanticTop1 != null ? `  [sem top1=${r.semanticTop1}]` : '') + (r.semanticMissingKeys ? `  [sem embeddings: ${r.semanticMissingKeys.join(',')}]` : ''));
  if (r.ungrounded) for (const u of r.ungrounded.filter(x => !x.marked)) console.log(`      ✗ ${u.kind} ${u.tok} ← ${u.line}`);
}
if (OUT) { writeFileSync(resolve(OUT), JSON.stringify({ root: ROOT, live: LIVE, model: LIVE ? MODEL : undefined, report }, null, 2)); console.log(`\nRelatório salvo em ${resolve(OUT)}`); }
