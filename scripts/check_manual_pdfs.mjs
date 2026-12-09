#!/usr/bin/env node
// Confere se cada manual para download (BRAND_GROUPS em src/data.js) passa na MESMA regra que o
// app usa para considerar um PDF baixado (isPdfFile de src/manualDownload.js): começa com %PDF,
// tem %%EOF nos últimos 2 KB e o último startxref ali vale > 0.
// Um manual que não passe seria baixado e apagado em seguida, para sempre.
//
// Baixa só o início (8 bytes) e os últimos 2 KB de cada arquivo, via HTTP Range.
// Uso:  node scripts/check_manual_pdfs.mjs            (URLs do Drive + PDFs em assets/manuals)
//       node scripts/check_manual_pdfs.mjs --local    (só os PDFs em assets/manuals, sem rede)
// Sai com código 1 se algum falhar.

import { readFileSync, readdirSync, statSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { BRAND_GROUPS } from '../src/data.js';
import { isPdfFile } from '../src/manualDownload.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const localOnly = process.argv.includes('--local');
const HEADERS = { 'User-Agent': 'Mozilla/5.0' };

// Adaptador com a mesma interface que o app passa a isPdfFile (readAsStringAsync com position/length)
function httpFs(url) {
  return {
    EncodingType: { Base64: 'base64' },
    async readAsStringAsync(_path, { position, length }) {
      const res = await fetch(url, { headers: { ...HEADERS, Range: `bytes=${position}-${position + length - 1}` } });
      if (res.status !== 206) throw new Error(`HTTP ${res.status} (esperado 206)`);
      return Buffer.from(await res.arrayBuffer()).toString('base64');
    },
  };
}

function localFs(path) {
  const data = readFileSync(path);
  return {
    EncodingType: { Base64: 'base64' },
    async readAsStringAsync(_p, { position, length }) { return data.subarray(position, position + length).toString('base64'); },
  };
}

async function remoteSize(url) {
  const res = await fetch(url, { headers: { ...HEADERS, Range: 'bytes=0-0' } });
  await res.arrayBuffer();
  const m = /\/(\d+)\s*$/.exec(res.headers.get('content-range') || '');
  if (res.status !== 206 || !m) throw new Error(`sem retomada (HTTP ${res.status}, Content-Range "${res.headers.get('content-range') || ''}")`);
  return Number(m[1]);
}

let ok = 0, bad = 0;
const report = (label, valid, detail) => {
  console.log(`  [${valid ? '✓' : '✗ FAIL'}] ${label}${detail ? ` — ${detail}` : ''}`);
  if (valid) ok++; else bad++;
};

if (!localOnly) {
  console.log('[Drive] manuais de BRAND_GROUPS com url');
  for (const brand of BRAND_GROUPS) {
    for (const model of brand.models) {
      for (const manual of model.manuals) {
        if (!manual.url) continue;
        const label = `${model.label} · ${manual.title} (${manual.localName})`;
        try {
          const size = await remoteSize(manual.url);
          const valid = await isPdfFile(httpFs(manual.url), manual.localName, size);
          report(label, valid, `${(size / 1048576).toFixed(1)} MB, Range OK`);
        } catch (e) {
          report(label, false, e.message);
        }
      }
    }
  }
}

console.log('[Bundled] assets/manuals/*.pdf');
const dir = resolve(ROOT, 'assets/manuals');
for (const name of readdirSync(dir).filter(f => f.toLowerCase().endsWith('.pdf')).sort()) {
  const path = resolve(dir, name);
  const size = statSync(path).size;
  report(name, await isPdfFile(localFs(path), path, size), `${(size / 1048576).toFixed(1)} MB`);
}

console.log(`\n=== ${ok + bad} PDFs: ${ok} válidos, ${bad} inválidos ===`);
if (bad > 0) process.exit(1);
