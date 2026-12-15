// node-fetch ESM falso: entrega ao fetch global (dublê de doubles.cjs). Ver hooks.mjs.
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
const require = createRequire(new URL('../../backend/server.js', import.meta.url));
const orig = require('node-fetch');
const fake = async (url, init = {}) => {
  const r = await globalThis.fetch(String(url), init);
  const text = await r.text();
  return new orig.Response(Readable.from([Buffer.from(text)]), { status: r.status, headers: Object.fromEntries(r.headers) });
};
export default fake;
export const { Headers, Request, Response, FetchError, AbortError } = orig;
