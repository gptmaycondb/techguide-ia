// node-fetch ESM falso: entrega ao fetch global (dublê de doubles.cjs). Ver hooks.mjs.
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
const require = createRequire(new URL('../../backend/server.js', import.meta.url));
const orig = require('node-fetch');
const fake = async (url, init = {}) => {
  const r = await globalThis.fetch(String(url), init);
  // Entrega o corpo aos poucos (como a rede), para os cenários de falha no meio do stream.
  return new orig.Response(r.body ? Readable.fromWeb(r.body) : Readable.from([]), { status: r.status, headers: Object.fromEntries(r.headers) });
};
export default fake;
export const { Headers, Request, Response, FetchError, AbortError } = orig;
