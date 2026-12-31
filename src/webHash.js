// Hash do e-mail para chaves do armazenamento do SITE (usado só por arquivos .web.js).
// SHA-256 do e-mail normalizado (minúsculas, sem espaços nas pontas), 32 primeiros hex.
export async function emailHash(email) {
  const bytes = new TextEncoder().encode(String(email || '').trim().toLowerCase());
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
