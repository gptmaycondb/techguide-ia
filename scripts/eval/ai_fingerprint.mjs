#!/usr/bin/env node
// "Mudou o que vai para a IA?" — impressão digital (sha256) só do que muda a resposta do Gemini,
// para o eval-gemini.yml não gastar cota quando o PR mexe em outra coisa (ex.: CORS no server.js).
// Roda SEM chave e sem rede. Uso: node scripts/eval/ai_fingerprint.mjs --root <dir>
// Saída: JSON { hash, parts: { <parte>: <sha256 curto> } }.
import { createHash } from 'crypto';
import { readFileSync, existsSync } from 'fs';
import { resolve, join } from 'path';
import { pathToFileURL } from 'url';

const sha = s => createHash('sha256').update(s).digest('hex');
const ABSENT = '<ausente>';

export function extractFunction(src, name) {
  const start = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
  if (start === -1) return ABSENT;
  let depth = 0, i = src.indexOf('{', start);
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}

// Funções e constantes do server.js que definem o que o Gemini recebe e como a resposta é tratada.
export const SERVER_FUNCTIONS = ['buildGeminiConfig', 'buildGeminiMessages', 'callGemini', 'parseHeadroom', 'parseTemperature', 'isLengthStop', 'shouldRetryProvider'];
export const SERVER_CONSTS = ['GEMINI_MODEL', 'GEMINI_THINKING_HEADROOM', 'AI_TEMPERATURE'];
// Arquivos do próprio avaliador: mudou a régua → roda de novo.
export const EVAL_FILES = ['src/chatPrompt.js', 'scripts/hallucination_cases.json', 'scripts/eval/assemble.mjs', 'scripts/eval/checks.mjs',
  'scripts/eval_gemini_live.mjs', 'scripts/e2e/doubles-eval.cjs', '.github/workflows/eval-gemini.yml',
  // anotação das peças nos trechos (muda o que a IA recebe)
  'backend/part_annotate.js', 'backend/part_models.json',
  // busca do chat e dicionário de peças (escolhem os trechos que a IA recebe)
  'src/search.js', 'src/partTerms.js', 'src/partPattern.js'];

export async function fingerprint(root) {
  const R = resolve(root);
  const parts = {};
  const srv = readFileSync(join(R, 'backend/server.js'), 'utf8');
  const fm = srv.match(/const FORMAT_INSTRUCTION = ([\s\S]*?);\n/);
  parts.FORMAT_INSTRUCTION = fm ? eval(fm[1]) : ABSENT;
  parts.legacyAppendsFormat = String(srv.includes('systemPrompt = annotateParts(systemPrompt, req.body.manualId, undefined, { removeOther: true }) + FORMAT_INSTRUCTION;'));
  for (const f of SERVER_FUNCTIONS) parts[`server:${f}`] = extractFunction(srv, f);
  for (const c of SERVER_CONSTS) parts[`server:${c}`] = (new RegExp(`^const ${c}\\s*=.*$`, 'm').exec(srv) || [ABSENT])[0];
  const D = await import(pathToFileURL(join(R, 'src/data.js')).href);
  const manuals = D.ALL_MANUALS || [...(D.MANUALS || []), ...(D.MANUALS_RICOH || [])];
  parts['data:prompts'] = JSON.stringify(manuals.map(m => [m.id, m.prompts, m.searchKeys]));
  for (const f of EVAL_FILES) parts[f] = existsSync(join(R, f)) ? readFileSync(join(R, f), 'utf8') : ABSENT;
  const short = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, sha(v).slice(0, 12)]));
  return { hash: sha(JSON.stringify(short)), parts: short };
}

// Partes diferentes entre duas impressões.
export function changedParts(a, b) {
  return [...new Set([...Object.keys(a.parts), ...Object.keys(b.parts)])].filter(k => a.parts[k] !== b.parts[k]);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--root');
  console.log(JSON.stringify(await fingerprint(i >= 0 ? argv[i + 1] : '.')));
}
