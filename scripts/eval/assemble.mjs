// Montagem do prompt igual à do app, compartilhada por scripts/eval_hallucination.mjs (dry-run)
// e scripts/eval_gemini_live.mjs (Gemini real): src/search.js (com os índices bundled),
// src/data.js (prompt do equipamento), src/chatPrompt.js (assembleChatContext) e o
// FORMAT_INSTRUCTION do backend/server.js — sempre os arquivos da raiz avaliada (a branch).
import { readFileSync, writeFileSync, mkdtempSync } from 'fs';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { pathToFileURL } from 'url';

export async function loadEvalContext({ root, assemblerPath } = {}) {
  const ROOT = resolve(root);
  // search.js carregável em Node: copia com import attributes para os JSON
  const tmp = mkdtempSync(join(tmpdir(), 'eval-assemble-'));
  const searchSrc = readFileSync(join(ROOT, 'src/search.js'), 'utf8')
    .replace(/from '\.\.\/assets\/(search_index|error_codes_index)\.json';/g,
      (_, f) => `from ${JSON.stringify(pathToFileURL(join(ROOT, 'assets', f + '.json')).href)} with { type: 'json' };`)
    .replace(/from '\.\/(\w+)\.js';/g, (_, f) => `from ${JSON.stringify(pathToFileURL(join(ROOT, 'src', f + '.js')).href)};`); // partTerms.js, chatPrompt.js…
  writeFileSync(join(tmp, 'search.mjs'), searchSrc);
  const S = await import(pathToFileURL(join(tmp, 'search.mjs')).href);
  const D = await import(pathToFileURL(join(ROOT, 'src/data.js')).href);
  const MANUALS = D.ALL_MANUALS || [...D.MANUALS, ...D.MANUALS_RICOH];
  const assemble = assemblerPath
    ? (await import(pathToFileURL(resolve(assemblerPath)).href)).assemble
    : (await import(pathToFileURL(join(ROOT, 'src/chatPrompt.js')).href)).assembleChatContext;
  // FORMAT_INSTRUCTION exatamente como no backend (aceita literal único ou [..].join)
  const srv = readFileSync(join(ROOT, 'backend/server.js'), 'utf8');
  const FORMAT_INSTRUCTION = eval(srv.match(/const FORMAT_INSTRUCTION = ([\s\S]*?);\n/)[1]);
  const search = { searchErrorCode: S.searchErrorCode, errorCodeExists: S.errorCodeExists, hasRelevantContent: S.hasRelevantContent, computeFoundInManual: S.computeFoundInManual };
  return { ROOT, S, MANUALS, assemble, FORMAT_INSTRUCTION, search };
}

export function manualOf(ctx, c) {
  return ctx.MANUALS.find(m => m.id === c.manual) || null;
}

export function caseKeys(manual) {
  return [...new Set(manual.searchKeys)];
}

// A mesma busca do app (src/search.js → searchManualForChat, com o dicionário de peças da marca).
export function keywordChunks(ctx, c, keys) {
  return keywordSearch(ctx, c, keys).chunks;
}
// Com a evidência do selo (searchManualForChatDetailed), como o app. Raiz antiga: sem evidência.
export function keywordSearch(ctx, c, keys) {
  const manual = manualOf(ctx, c);
  // raiz antiga (sem a função): a busca de antes, 3 por chave
  if (typeof ctx.S.searchManualForChat !== 'function') return { chunks: keys.flatMap(k => ctx.S.searchManual(c.q, k, 3)), evidence: [] };
  if (typeof ctx.S.searchManualForChatDetailed !== 'function') return { chunks: ctx.S.searchManualForChat(c.q, keys, manual && manual.brand), evidence: [] };
  return ctx.S.searchManualForChatDetailed(c.q, keys, manual && manual.brand);
}

// systemPrompt = o que o app manda no campo "system"; system = + FORMAT_INSTRUCTION (o que a IA recebe).
export function buildCase(ctx, c, mode, manualChunks) {
  const manual = manualOf(ctx, c);
  if (!manual) return null;
  const keys = caseKeys(manual);
  const basePrompt = manual.prompts?.[mode] || manual.prompts?.user || '';
  const found = manualChunks ? { chunks: manualChunks, evidence: [] } : keywordSearch(ctx, c, keys);
  const r = ctx.assemble({ query: c.q, searchKeys: keys, basePrompt, manualChunks: found.chunks, manualEvidence: found.evidence, search: ctx.search });
  return { manual, keys, r, systemPrompt: r.systemPrompt, system: r.systemPrompt + ctx.FORMAT_INSTRUCTION };
}
