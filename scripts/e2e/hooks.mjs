// Hook de carregamento ESM: todo `import 'node-fetch'` (ex.: SDK do Anthropic) vai para o dublê.
const FAKE = new URL('./fake-node-fetch.mjs', import.meta.url).href;
export async function resolve(spec, ctx, next) {
  if (spec === 'node-fetch' && ctx.parentURL !== FAKE) return { url: FAKE, shortCircuit: true };
  return next(spec, ctx);
}
