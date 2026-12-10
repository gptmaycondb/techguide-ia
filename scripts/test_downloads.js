#!/usr/bin/env node
// Testes do download de manuais que continua de onde parou (src/manualDownload.js).
// O sistema de arquivos falso reproduz o expo-file-system 17 no Android
// (FileSystemModule.kt, downloadResumableTask): grava QUALQUER corpo HTTP no destino,
// anexa quando há resumeData (FileOutputStream(file, isResume)), não confere o status,
// e o progresso soma resumeData (totalBytesWritten / totalBytesExpectedToWrite).

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  base64ToBinary, looksLikePdf, parseTotalSize, planDownload, interpretResult,
  isPdfFile, verifyDownloadedManual, getPartialPct, downloadManual, removeManualFiles,
  partPathOf, STATE_PREFIX,
} from '../src/manualDownload.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const t = (name, ok) => { console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${name}`); if (ok) pass++; else fail++; };

console.log('=== Download Test Suite ===');

// ── Fakes ────────────────────────────────────────────────────────────────────
function makePdf(size, seed = 1) {
  const head = Buffer.from('%PDF-1.4\n');
  const tail = Buffer.from('\nstartxref\n12345\n%%EOF\n');
  const body = Buffer.alloc(size - head.length - tail.length);
  let s = seed;
  for (let i = 0; i < body.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; body[i] = s & 0xff; }
  return Buffer.concat([head, body, tail]);
}

function makeFs() {
  const files = new Map();
  const fs = {
    files,
    requests: [],
    documentDirectory: 'file:///doc/',
    EncodingType: { Base64: 'base64' },
    async getInfoAsync(path) { const f = files.get(path); return f ? { exists: true, size: f.length } : { exists: false }; },
    async deleteAsync(path) { files.delete(path); },
    async moveAsync({ from, to }) { if (!files.has(from)) throw new Error('no file'); files.set(to, files.get(from)); files.delete(from); },
    async readAsStringAsync(path, { position, length }) {
      const f = files.get(path); if (!f) throw new Error('no file');
      return f.subarray(position, position + length).toString('base64');
    },
    server: null, // (url, rangeStart|null) → { status, headers, body, cutAfter? }
    createDownloadResumable(url, fileUri, options, callback, resumeData) {
      return {
        downloadAsync: async () => {
          const start = resumeData != null ? Number(resumeData) : null;
          fs.requests.push({ url, range: start, headers: options?.headers });
          const res = fs.server(url, start);
          const isResume = resumeData != null;
          const prev = isResume ? (files.get(fileUri) || Buffer.alloc(0)) : Buffer.alloc(0);
          const contentLength = res.body.length;
          const written = res.cutAfter != null ? res.body.subarray(0, res.cutAfter) : res.body;
          files.set(fileUri, Buffer.concat([prev, written]));
          const offset = isResume ? Number(resumeData) : 0;
          for (const step of [0.25, 0.5, 0.75, 1]) {
            const w = Math.min(written.length, Math.floor(contentLength * step));
            callback?.({ totalBytesWritten: w + offset, totalBytesExpectedToWrite: contentLength + offset });
            if (w >= written.length) break;
          }
          if (res.hang) return new Promise(() => {}); // app morto pelo sistema: nem catch, nem retorno
          if (res.cutAfter != null) throw new Error('Socket closed');
          return { uri: fileUri, status: res.status, headers: res.headers };
        },
      };
    },
  };
  return fs;
}

function makeStorage() {
  const m = new Map();
  return { m, getItem: async k => (m.has(k) ? m.get(k) : null), setItem: async (k, v) => { m.set(k, v); }, removeItem: async k => { m.delete(k); } };
}

// Servidor que respeita Range (como o Drive: 206 + Content-Range; 416 fora do fim)
function rangeServer(pdf, { cuts = [], ignoreRange = false, hangAt = [] } = {}) {
  let call = 0;
  return (url, start) => {
    const hang = hangAt.includes(call);
    const cut = cuts[call++];
    if (hang) {
      const body = start != null ? pdf.subarray(start) : pdf;
      return start != null
        ? { status: 206, headers: { 'Content-Range': `bytes ${start}-${pdf.length - 1}/${pdf.length}` }, body, cutAfter: cut, hang: true }
        : { status: 200, headers: { 'Content-Length': String(pdf.length) }, body, cutAfter: cut, hang: true };
    }
    if (start != null && !ignoreRange) {
      if (start >= pdf.length) return { status: 416, headers: { 'Content-Range': `bytes */${pdf.length}` }, body: Buffer.from('<html>416 Requested range not satisfiable</html>') };
      const body = pdf.subarray(start);
      return { status: 206, headers: { 'Content-Range': `bytes ${start}-${pdf.length - 1}/${pdf.length}`, 'Content-Length': String(body.length) }, body, cutAfter: cut };
    }
    return { status: 200, headers: { 'Content-Length': String(pdf.length) }, body: pdf, cutAfter: cut };
  };
}

const MANUAL = { id: 'm1', localName: 'manual_v2.pdf', url: 'https://drive.example/download?id=abc' };
const DEST = 'file:///doc/manual_v2.pdf';
const PART = partPathOf(DEST);
const KEY = STATE_PREFIX + MANUAL.localName;
const PDF = makePdf(200000);

// ── Funções puras ────────────────────────────────────────────────────────────
console.log('\n[Puras] base64, PDF, tamanho total, plano e resultado');
{
  const bytes = makePdf(5000, 7);
  t('base64ToBinary = Buffer (5.000 bytes aleatórios)', base64ToBinary(bytes.toString('base64')) === bytes.toString('latin1'));
  t('looksLikePdf: %PDF + %%EOF + último startxref > 0', looksLikePdf('%PDF-1.4', 'xx\nstartxref\n116\n%%EOF\n') && !looksLikePdf('<html>', 'startxref\n9\n%%EOF') && !looksLikePdf('%PDF-1.4', 'truncado'));
  t('looksLikePdf: startxref 0 (%%EOF antecipado do linearizado) → inválido', !looksLikePdf('%PDF-1.6', 'trailer\nstartxref\n0\n%%EOF\n'));
  t('looksLikePdf: %%EOF sem startxref nos 2 KB → inválido', !looksLikePdf('%PDF-1.6', 'xx\n%%EOF\n'));
  t('looksLikePdf: vale o ÚLTIMO startxref (0 antes, 116 depois → válido; 116 antes, 0 depois → inválido)',
    looksLikePdf('%PDF', 'startxref\n0\n%%EOF\nstartxref\n116\n%%EOF') && !looksLikePdf('%PDF', 'startxref\n116\n%%EOF\nstartxref\n0\n%%EOF'));
  t('parseTotalSize: Content-Range 206', parseTotalSize({ 'content-range': 'bytes 100-199/88063442' }, 206) === 88063442);
  t('parseTotalSize: Content-Range 416 (bytes */N)', parseTotalSize({ 'Content-Range': 'bytes */6737681' }, 416) === 6737681);
  t('parseTotalSize: Content-Length só vale em 200', parseTotalSize({ 'Content-Length': '500' }, 200) === 500 && parseTotalSize({ 'Content-Length': '500' }, 206) === null);

  const url = MANUAL.url;
  t('plano: sem parcial → start', planDownload({ partSize: 0, saved: null, url }).action === 'start');
  t('plano: parcial sem estado → restart', planDownload({ partSize: 10, saved: null, url }).action === 'restart');
  t('plano: parcial de outra URL → restart', planDownload({ partSize: 10, saved: { url: 'outra', total: 100 }, url }).action === 'restart');
  t('plano: parcial maior que o total → restart', planDownload({ partSize: 101, saved: { url, total: 100 }, url }).action === 'restart');
  t('plano: parcial == total → finalize (sem pedir Range no fim, evita 416)', planDownload({ partSize: 100, saved: { url, total: 100 }, url }).action === 'finalize');
  t('plano: total desconhecido → restart (nunca finaliza pela cara do arquivo)', planDownload({ partSize: 100, saved: { url, total: null }, url, partLooksComplete: true }).action === 'restart');
  const r = planDownload({ partSize: 40, saved: { url, total: 100 }, url });
  t('plano: parcial 40/100 → resume com resumeData "40"', r.action === 'resume' && r.resumeData === '40');

  t('resultado: retomada com 206 completo → ok', interpretResult({ status: 206, resumed: true, partSize: 100, total: 100 }) === 'ok');
  t('resultado: retomada com 200 (Range ignorado) → restart', interpretResult({ status: 200, resumed: true, partSize: 140, total: 100 }) === 'restart');
  t('resultado: retomada com 416 → restart (corpo do erro foi anexado)', interpretResult({ status: 416, resumed: true, partSize: 130, total: 100 }) === 'restart');
  t('resultado: 403/500 → restart', interpretResult({ status: 403, resumed: false, partSize: 2, total: null }) === 'restart' && interpretResult({ status: 500, resumed: true, partSize: 2, total: null }) === 'restart');
  t('resultado: terminou antes do total → incomplete (mantém parcial)', interpretResult({ status: 200, resumed: false, partSize: 60, total: 100 }) === 'incomplete');
}

// ── Fluxos completos ─────────────────────────────────────────────────────────
console.log('\n[Fluxo] baixar, interromper, retomar, recomeçar, finalizar');

// 1. Download completo sem interrupção
{
  const fs = makeFs(); const st = makeStorage(); fs.server = rangeServer(PDF);
  const pcts = [];
  const r = await downloadManual(MANUAL, { fs, storage: st, onProgress: p => pcts.push(p) });
  t('completo: done, PDF final idêntico, sem .part e sem estado', r.status === 'done' && fs.files.get(DEST)?.equals(PDF) && !fs.files.has(PART) && !st.m.has(KEY));
  t('completo: 1 requisição sem Range; progresso termina em 100', fs.requests.length === 1 && fs.requests[0]?.range === null && pcts.at(-1) === 100);
  t('completo: manda o User-Agent de antes', fs.requests[0].headers?.['User-Agent'] === 'Mozilla/5.0');
}

// 2. Interrompido em 40% → parcial guardado → retomada continua de onde parou
{
  const fs = makeFs(); const st = makeStorage(); const cut = Math.floor(PDF.length * 0.4);
  fs.server = rangeServer(PDF, { cuts: [cut] });
  const r1 = await downloadManual(MANUAL, { fs, storage: st });
  const saved = JSON.parse(st.m.get(KEY) || 'null');
  t('interrompido: status interrupted com pct 40', r1.status === 'interrupted' && r1.pct === 40);
  t('interrompido: parcial NÃO apagado (40% em .part), sem PDF final', fs.files.get(PART)?.length === cut && !fs.files.has(DEST));
  t('interrompido: estado salvo {url, total}', saved?.url === MANUAL.url && saved?.total === PDF.length);
  t('botão mostra "Continuar (40%)"', await getPartialPct(MANUAL, { fs, storage: st }) === 40);
  const pcts = [];
  const r2 = await downloadManual(MANUAL, { fs, storage: st, onProgress: p => pcts.push(p) });
  t('retomada: pede Range a partir do byte guardado', fs.requests[1]?.range === cut);
  t('retomada: progresso começa em ≥ 40% (não volta para 0)', pcts.length > 0 && pcts[0] >= 40 && pcts.at(-1) === 100);
  t('retomada: done e PDF final byte a byte idêntico', r2.status === 'done' && fs.files.get(DEST)?.equals(PDF) && !fs.files.has(PART) && !st.m.has(KEY));
}

// 3. Três interrupções seguidas
{
  const fs = makeFs(); const st = makeStorage();
  fs.server = rangeServer(PDF, { cuts: [30000, 50000, 70000] });
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await downloadManual(MANUAL, { fs, storage: st })).status);
  t('3 interrupções + 1 retomada final → PDF idêntico, só 4 requisições', statuses.join() === 'interrupted,interrupted,interrupted,done' && fs.files.get(DEST)?.equals(PDF) && fs.requests.length === 4);
  t('3 interrupções: bytes baixados no total = tamanho do PDF (nada rebaixado)',
    fs.requests.map(q => q.range ?? 0).join() === [0, 30000, 80000, 150000].join());
}

// 4. Servidor ignora Range na retomada (200) → parcial contaminado → recomeça sozinho
{
  const fs = makeFs(); const st = makeStorage();
  fs.server = rangeServer(PDF, { cuts: [80000] });
  await downloadManual(MANUAL, { fs, storage: st });
  fs.server = rangeServer(PDF, { ignoreRange: true });
  const r = await downloadManual(MANUAL, { fs, storage: st });
  t('Range ignorado (200): recomeça do zero no mesmo toque e termina íntegro', r.status === 'done' && fs.files.get(DEST)?.equals(PDF));
  t('Range ignorado: 2ª requisição sem Range após descartar o parcial', fs.requests.length === 3 && fs.requests[2]?.range === null);
}

// 5. Parcial completo mas não finalizado (app morto no último byte) → finaliza sem rede (evita 416)
{
  const fs = makeFs(); const st = makeStorage(); fs.server = () => { throw new Error('não deveria chamar a rede'); };
  fs.files.set(PART, PDF); st.m.set(KEY, JSON.stringify({ url: MANUAL.url, total: PDF.length }));
  const r = await downloadManual(MANUAL, { fs, storage: st });
  t('parcial completo com total: finaliza sem nenhuma requisição', r.status === 'done' && fs.requests.length === 0 && fs.files.get(DEST)?.equals(PDF));
  const fs2 = makeFs(); const st2 = makeStorage(); fs2.server = rangeServer(PDF);
  fs2.files.set(PART, PDF); st2.m.set(KEY, JSON.stringify({ url: MANUAL.url, total: null }));
  const r2 = await downloadManual(MANUAL, { fs: fs2, storage: st2 });
  t('parcial sem total salvo: NÃO finaliza pela cara do arquivo → baixa de novo do zero', r2.status === 'done' && fs2.requests.length === 1 && fs2.requests[0]?.range === null);
}

// 6. 416 numa retomada (total salvo maior que o arquivo real, ex.: arquivo trocado no Drive) → recomeça
{
  const fs = makeFs(); const st = makeStorage();
  fs.server = rangeServer(PDF);
  fs.files.set(PART, PDF); st.m.set(KEY, JSON.stringify({ url: MANUAL.url, total: PDF.length + 10 }));
  const r = await downloadManual(MANUAL, { fs, storage: st });
  t('416 na retomada: descarta o parcial (corpo do 416 foi anexado) e baixa de novo íntegro', r.status === 'done' && fs.files.get(DEST)?.equals(PDF) && fs.requests.length === 2);
}

// 7. Página de erro do Drive gravada como "PDF"
{
  const fs = makeFs(); const st = makeStorage();
  const html = Buffer.from('<!DOCTYPE html><html><body>' + 'Google Drive - Quota exceeded '.repeat(1000) + '</body></html>');
  fs.server = () => ({ status: 200, headers: { 'Content-Length': String(html.length) }, body: html });
  const r = await downloadManual(MANUAL, { fs, storage: st });
  t(`HTML de ${html.length} bytes com status 200 → invalid, nada fica no disco`, r.status === 'invalid' && !fs.files.has(DEST) && !fs.files.has(PART) && !st.m.has(KEY));
}

// 8. HTTP 403 → recomeça 1x e desiste sem deixar lixo
{
  const fs = makeFs(); const st = makeStorage();
  fs.server = () => ({ status: 403, headers: {}, body: Buffer.from('<html>403</html>') });
  const r = await downloadManual(MANUAL, { fs, storage: st });
  t('403: failed depois de no máximo 2 tentativas, sem .part nem PDF', r.status === 'failed' && fs.requests.length === 2 && !fs.files.has(PART) && !fs.files.has(DEST));
}

// 9. Resposta "terminou" sem erro mas veio curta (truncada) → mantém e retoma
{
  const fs = makeFs(); const st = makeStorage(); const short = 120000;
  fs.server = () => ({ status: 200, headers: { 'Content-Length': String(PDF.length) }, body: PDF.subarray(0, short) });
  const r1 = await downloadManual(MANUAL, { fs, storage: st });
  t('truncado sem erro: interrupted, parcial mantido, sem PDF final', r1.status === 'interrupted' && fs.files.get(PART)?.length === short && !fs.files.has(DEST));
  fs.server = rangeServer(PDF);
  const r2 = await downloadManual(MANUAL, { fs, storage: st });
  t('truncado: próxima tentativa retoma do byte certo e termina íntegro', r2.status === 'done' && fs.requests[1]?.range === short && fs.files.get(DEST)?.equals(PDF));
}

// 9b. Retomada recebe erro 503 (corpo HTML anexado ao parcial) → descarta, nunca guarda parcial contaminado
{
  const fs = makeFs(); const st = makeStorage();
  fs.server = rangeServer(PDF, { cuts: [60000] });
  await downloadManual(MANUAL, { fs, storage: st });
  fs.server = () => ({ status: 503, headers: {}, body: Buffer.from('<html>503 Service Unavailable</html>') });
  const r = await downloadManual(MANUAL, { fs, storage: st });
  const part = fs.files.get(PART);
  t('503 na retomada: não fica parcial com HTML anexado (failed, sem .part)', r.status === 'failed' && (!part || !part.includes(Buffer.from('<html>'))) && !fs.files.has(DEST));
}

// 9c. Transferência sem Content-Length que termina cedo sem erro → só a checagem %%EOF pega
{
  const fs = makeFs(); const st = makeStorage();
  fs.server = () => ({ status: 200, headers: {}, body: PDF.subarray(0, 150000) });
  const r = await downloadManual(MANUAL, { fs, storage: st });
  t('sem Content-Length e truncado: invalid (sem %%EOF), não vira "baixado"', r.status === 'invalid' && !fs.files.has(DEST));
}

// 9d. PDF linearizado: %%EOF antecipado (startxref 0) logo no começo
{
  const lin = Buffer.concat([
    Buffer.from('%PDF-1.6\n1 0 obj <</Linearized 1/L 300000>> endobj\nxref\n0 1\ntrailer <<>>\nstartxref\n0\n%%EOF\n'),
    makePdf(300000 - 120, 5).subarray(9),
  ]);
  const early = lin.indexOf('%%EOF') + 6;
  const fs = makeFs(); const st = makeStorage();
  fs.server = rangeServer(lin, { cuts: [early] });
  const r1 = await downloadManual(MANUAL, { fs, storage: st });
  t(`linearizado cortado logo após o %%EOF antecipado (byte ${early}): NÃO finaliza (interrupted)`, r1.status === 'interrupted' && !fs.files.has(DEST) && fs.files.get(PART)?.length === early);
  t('linearizado cortado: o parcial NÃO passa na validação de PDF', await isPdfFile(fs, PART) === false);
  const r2 = await downloadManual(MANUAL, { fs, storage: st });
  t('linearizado: próximo toque retoma do byte certo e termina íntegro', r2.status === 'done' && fs.requests[1]?.range === early && fs.files.get(DEST)?.equals(lin));
  const f3 = makeFs(); f3.files.set(DEST, lin.subarray(0, early));
  t('linearizado truncado baixado por versão antiga → inválido e apagado', await verifyDownloadedManual(MANUAL, { fs: f3 }) === false && !f3.files.has(DEST));
  const f4 = makeFs(); f4.files.set(DEST, lin);
  t('linearizado completo (startxref final 12345) → válido', await verifyDownloadedManual(MANUAL, { fs: f4 }) === true);
}

// 9e. App morto pelo sistema no meio do download (sem passar pelo catch)
{
  const fs = makeFs(); const st = makeStorage(); const cut = 90000;
  fs.server = rangeServer(PDF, { cuts: [cut], hangAt: [0] });
  const morto = await import('../src/manualDownload.js?processo-morto');
  morto.downloadManual(MANUAL, { fs, storage: st }); // nunca resolve: o processo "morreu"
  await new Promise(r => setTimeout(r, 20));
  const saved = JSON.parse(st.m.get(KEY) || 'null');
  t('app morto: total já salvo no 1º evento de progresso (sem depender do catch)', saved?.url === MANUAL.url && saved?.total === PDF.length);
  // "reabre o app": módulo novo não tem download em andamento → usa outro import do módulo
  const fresh = await import('../src/manualDownload.js?reaberto');
  fs.server = rangeServer(PDF);
  const r = await fresh.downloadManual(MANUAL, { fs, storage: st });
  t('app morto: próximo toque retoma com Range do byte certo e termina íntegro', r.status === 'done' && fs.requests[1]?.range === cut && fs.files.get(DEST)?.equals(PDF));
}

// 9f. Toque duplo / "Continuar" durante um download em andamento → 1 download só
{
  const fs = makeFs(); const st = makeStorage(); fs.server = rangeServer(PDF);
  const [a, b] = [downloadManual(MANUAL, { fs, storage: st }), downloadManual(MANUAL, { fs, storage: st })];
  const [ra, rb] = (await Promise.allSettled([a, b])).map(x => x.value || { status: 'erro: ' + x.reason?.message });
  t('toque duplo: mesma promessa, 1 requisição, PDF íntegro', a === b && fs.requests.length === 1 && ra.status === 'done' && rb.status === 'done' && fs.files.get(DEST)?.equals(PDF));
  const r3 = await downloadManual(MANUAL, { fs, storage: st });
  t('depois de terminar, novo toque roda de novo (trava liberada)', r3.status === 'done');
}

// 10. URL do manual mudou (Drive ID corrigido) → não mistura arquivos
{
  const fs = makeFs(); const st = makeStorage();
  fs.files.set(PART, PDF.subarray(0, 50000)); st.m.set(KEY, JSON.stringify({ url: 'https://drive.example/download?id=ANTIGO', total: 999999 }));
  const other = makePdf(150000, 9); fs.server = rangeServer(other);
  const r = await downloadManual(MANUAL, { fs, storage: st });
  t('URL mudou: descarta o parcial antigo e baixa o novo do zero', r.status === 'done' && fs.requests[0]?.range === null && fs.files.get(DEST)?.equals(other));
  t('URL mudou: getPartialPct ignora parcial de outra URL', await (async () => {
    const f = makeFs(); const s = makeStorage(); f.files.set(PART, Buffer.alloc(10)); s.m.set(KEY, JSON.stringify({ url: 'outra', total: 100 }));
    return (await getPartialPct(MANUAL, { fs: f, storage: s })) === null;
  })());
}

// ── Arquivos já baixados (inclusive por versões antigas) ─────────────────────
console.log('\n[Validação] PDF só conta como baixado se for válido');
{
  const fs = makeFs();
  fs.files.set(DEST, PDF);
  t('PDF válido → baixado', await verifyDownloadedManual(MANUAL, { fs }) === true && fs.files.has(DEST));
  fs.files.set(DEST, Buffer.from('<html>' + 'x'.repeat(20000) + '</html>'));
  t('página HTML > 10 KB (passava no teste antigo de tamanho) → não baixado e apagado', await verifyDownloadedManual(MANUAL, { fs }) === false && !fs.files.has(DEST));
  fs.files.set(DEST, PDF.subarray(0, 150000));
  t('PDF truncado (sem %%EOF no fim) → não baixado e apagado', await verifyDownloadedManual(MANUAL, { fs }) === false && !fs.files.has(DEST));
  const eofEarly = Buffer.concat([PDF, Buffer.alloc(1000, 0x20)]);
  fs.files.set(DEST, eofEarly);
  t('%%EOF seguido de espaços (dentro dos últimos 2 KB) → válido', await verifyDownloadedManual(MANUAL, { fs }) === true);
  fs.files.set(DEST, Buffer.from('%PDF'));
  t('arquivo minúsculo → inválido', await verifyDownloadedManual(MANUAL, { fs }) === false);
  t('isPdfFile lê só o início e os últimos 2 KB', await (async () => {
    const f = makeFs(); const reads = []; const orig = f.readAsStringAsync;
    f.readAsStringAsync = async (p, o) => { reads.push(o); return orig(p, o); }; f.files.set(DEST, PDF);
    await isPdfFile(f, DEST); return reads.length === 2 && reads[0].length === 8 && reads[1].length === 2048 && reads[1].position === PDF.length - 2048;
  })());
  const st = makeStorage(); const f2 = makeFs();
  f2.files.set(DEST, PDF); f2.files.set(PART, PDF.subarray(0, 10)); st.m.set(KEY, '{}');
  await removeManualFiles(MANUAL, { fs: f2, storage: st });
  t('remover manual apaga PDF, parcial e estado', !f2.files.has(DEST) && !f2.files.has(PART) && !st.m.has(KEY));
}

// ── Ligação com as telas ─────────────────────────────────────────────────────
console.log('\n[Telas] ManualsScreen e offlineStatus usam o módulo');
{
  const ms = readFileSync(resolve(ROOT, 'src/ManualsScreen.js'), 'utf8');
  const os = readFileSync(resolve(ROOT, 'src/offlineStatus.js'), 'utf8');
  t('ManualsScreen baixa via downloadManual com FileSystem + AsyncStorage', ms.includes('await downloadManual(manual, {') && ms.includes('storage: AsyncStorage'));
  t('ManualsScreen não apaga mais o arquivo no erro nem antes de começar', !ms.includes('FileSystem.deleteAsync(dest'));
  t('ManualsScreen confere PDF válido ao abrir a tela e ao abrir o manual', (ms.match(/verifyDownloadedManual\(/g) || []).length === 2);
  t('offlineStatus usa a validação de PDF (não só tamanho > 10 KB)', os.includes('verifyDownloadedManual(manual') && !os.includes('> 10000'));
  t('botão "Continuar download (X%)" quando há parcial', ms.includes('⏯ Continuar download'));
  t('ManualsScreen bloqueia toque duplo antes do 1º await', ms.includes('if (busyRef.current.has(manual.id)) return;') && ms.indexOf('busyRef.current.add(manual.id)') < ms.indexOf('await openOrDownload(manual)'));
}

console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
if (fail > 0) process.exit(1);
