// Download de manuais que continua de onde parou (sem dependência nova).
// Módulo puro: o sistema de arquivos (expo-file-system) e o armazenamento (AsyncStorage)
// entram por parâmetro, então todo o fluxo é testável em Node (scripts/test_downloads.js).
//
// Regras:
// - baixa em "<localName>.part"; o PDF final só existe depois de validado;
// - erro de rede NÃO apaga o parcial; o próximo toque retoma com Range (resumeData);
// - retomada exige HTTP 206; 200/416/erro numa retomada = parcial contaminado → recomeça;
// - "terminou" só pelo TAMANHO (parcial == total conhecido), nunca pela cara do arquivo:
//   PDF linearizado tem %%EOF no começo e PDF com atualização incremental tem %%EOF no meio;
// - um manual só conta como baixado se começa com %PDF, tem %%EOF nos últimos 2 KB e o
//   último startxref ali vale > 0 (o %%EOF antecipado do linearizado vem com startxref 0).

export const PDF_TAIL_BYTES = 2048;
export const STATE_PREFIX = 'tg_dl_';
const DOWNLOAD_HEADERS = { 'User-Agent': 'Mozilla/5.0' };

export function partPathOf(dest) {
  return dest + '.part';
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
// Base64 → string binária (1 char por byte). Puro, sem atob/Buffer.
export function base64ToBinary(b64) {
  const clean = String(b64 || '').replace(/[^A-Za-z0-9+/]/g, '');
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    buffer = (buffer << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return out;
}

export function looksLikePdf(head, tail) {
  const t = String(tail);
  if (!String(head).startsWith('%PDF') || !t.includes('%%EOF')) return false;
  const xrefs = [...t.matchAll(/startxref\s+(\d+)/g)];
  return xrefs.length > 0 && Number(xrefs[xrefs.length - 1][1]) > 0;
}

// Tamanho total do arquivo a partir da resposta: Content-Range (206/416) ou Content-Length (200).
export function parseTotalSize(headers, status) {
  const h = {};
  for (const [k, v] of Object.entries(headers || {})) h[k.toLowerCase()] = String(v);
  const range = /\/(\d+)\s*$/.exec(h['content-range'] || '');
  if (range) return Number(range[1]);
  if (status === 200 && /^\d+$/.test(h['content-length'] || '')) return Number(h['content-length']);
  return null;
}

// Antes de baixar: o que fazer com o parcial que está no disco. Só o tamanho decide;
// sem total conhecido não há como saber onde parou com segurança → recomeça.
export function planDownload({ partSize, saved, url }) {
  if (!partSize) return { action: 'start' };
  if (!saved || saved.url !== url || !saved.total) return { action: 'restart' };
  if (partSize > saved.total) return { action: 'restart' };
  if (partSize === saved.total) return { action: 'finalize' };
  return { action: 'resume', resumeData: String(partSize) };
}

// Depois que o download terminou sem exceção: o arquivo .part pode ser finalizado?
// 'ok' | 'incomplete' (manter e retomar depois) | 'restart' (parcial contaminado).
export function interpretResult({ status, resumed, partSize, total }) {
  if (resumed && status !== 206) return 'restart';
  if (!resumed && status !== 200 && status !== 206) return 'restart';
  if (total && partSize > total) return 'restart';
  if (total && partSize < total) return 'incomplete';
  return 'ok';
}

async function fileSize(fs, path) {
  const info = await fs.getInfoAsync(path);
  return info.exists ? (info.size || 0) : 0;
}

export async function isPdfFile(fs, path, knownSize) {
  const size = knownSize ?? await fileSize(fs, path);
  if (size < 8) return false;
  const read = (position, length) => fs.readAsStringAsync(path, {
    encoding: fs.EncodingType.Base64, position, length,
  });
  try {
    const head = base64ToBinary(await read(0, 8));
    const tailLen = Math.min(PDF_TAIL_BYTES, size);
    const tail = base64ToBinary(await read(size - tailLen, tailLen));
    return looksLikePdf(head, tail);
  } catch {
    return false;
  }
}

async function readState(storage, key) {
  try { return JSON.parse(await storage.getItem(key)) || null; } catch { return null; }
}

async function writeState(storage, key, value) {
  try { await storage.setItem(key, JSON.stringify(value)); } catch {}
}

async function clearState(storage, key) {
  try { await storage.removeItem(key); } catch {}
}

// Manual baixado = arquivo final que é PDF válido. Inválido (página de erro, truncado,
// baixado por versões antigas) → apagado quando removeInvalid=true.
export async function verifyDownloadedManual(manual, { fs, removeInvalid = true }) {
  const dest = fs.documentDirectory + manual.localName;
  const size = await fileSize(fs, dest);
  if (!size) return false;
  if (await isPdfFile(fs, dest, size)) return true;
  if (removeInvalid) await fs.deleteAsync(dest, { idempotent: true });
  return false;
}

// Percentual do parcial guardado (para o botão "Continuar"), ou null se não houver.
export async function getPartialPct(manual, { fs, storage }) {
  const part = partPathOf(fs.documentDirectory + manual.localName);
  const size = await fileSize(fs, part);
  if (!size) return null;
  const saved = await readState(storage, STATE_PREFIX + manual.localName);
  if (!saved || saved.url !== manual.url) return null;
  return saved.total ? Math.min(99, Math.floor(size * 100 / saved.total)) : 0;
}

// Um download por arquivo: toque duplo ou "Continuar" durante um download em andamento
// recebe a mesma promessa, em vez de abrir uma 2ª gravação no mesmo .part.
const inFlight = new Map();

// Fluxo completo. Resultado: { status: 'done' } | { status: 'interrupted', pct } |
// { status: 'invalid' } | { status: 'failed' }.
export function downloadManual(manual, deps) {
  const running = inFlight.get(manual.localName);
  if (running) return running;
  const job = runDownload(manual, deps).finally(() => inFlight.delete(manual.localName));
  inFlight.set(manual.localName, job);
  return job;
}

async function runDownload(manual, { fs, storage, onProgress = () => {} }) {
  const dest = fs.documentDirectory + manual.localName;
  const part = partPathOf(dest);
  const key = STATE_PREFIX + manual.localName;

  // No máximo 1 recomeço automático por toque (evita laço com servidor quebrado)
  for (let round = 0; round < 2; round++) {
    const partSize = await fileSize(fs, part);
    const saved = await readState(storage, key);
    const plan = planDownload({ partSize, saved, url: manual.url });

    if (plan.action === 'restart') {
      await fs.deleteAsync(part, { idempotent: true });
      await clearState(storage, key);
    }

    if (plan.action !== 'finalize') {
      const resumed = plan.action === 'resume';
      let total = resumed ? (saved.total || null) : null;
      await writeState(storage, key, { url: manual.url, total });

      const dl = fs.createDownloadResumable(manual.url, part, { headers: DOWNLOAD_HEADERS }, (dp) => {
        if (dp.totalBytesExpectedToWrite > 0) {
          if (!total) {
            total = dp.totalBytesExpectedToWrite;
            writeState(storage, key, { url: manual.url, total });
          }
          onProgress(Math.min(100, Math.round(dp.totalBytesWritten * 100 / dp.totalBytesExpectedToWrite)));
        }
      }, resumed ? plan.resumeData : undefined);

      let result;
      try {
        result = await dl.downloadAsync();
      } catch {
        result = null;
      }
      const after = await fileSize(fs, part);
      if (!result) {
        // Rede caiu / app pausado: o parcial fica para retomar no próximo toque
        await writeState(storage, key, { url: manual.url, total });
        return { status: 'interrupted', pct: total ? Math.min(99, Math.floor(after * 100 / total)) : null };
      }

      const responseTotal = parseTotalSize(result.headers, result.status) || total;
      const outcome = interpretResult({ status: result.status, resumed, partSize: after, total: responseTotal });
      if (outcome === 'restart') {
        await fs.deleteAsync(part, { idempotent: true });
        await clearState(storage, key);
        continue;
      }
      if (outcome === 'incomplete') {
        await writeState(storage, key, { url: manual.url, total: responseTotal });
        return { status: 'interrupted', pct: Math.min(99, Math.floor(after * 100 / responseTotal)) };
      }
    }

    if (!(await isPdfFile(fs, part))) {
      await fs.deleteAsync(part, { idempotent: true });
      await clearState(storage, key);
      return { status: 'invalid' };
    }
    await fs.deleteAsync(dest, { idempotent: true });
    await fs.moveAsync({ from: part, to: dest });
    await clearState(storage, key);
    return { status: 'done' };
  }
  return { status: 'failed' };
}

export async function removeManualFiles(manual, { fs, storage }) {
  const dest = fs.documentDirectory + manual.localName;
  await fs.deleteAsync(dest, { idempotent: true });
  await fs.deleteAsync(partPathOf(dest), { idempotent: true });
  await clearState(storage, STATE_PREFIX + manual.localName);
}
