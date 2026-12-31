// Timers do ambiente embrulhados em funções próprias.
// No navegador, setTimeout/clearTimeout chamados como método de outro objeto
// (ex.: env.setTimeout(...)) dão "TypeError: Illegal invocation". No Hermes (APK)
// funcionava por acaso. Passe SEMPRE este objeto, nunca { setTimeout, clearTimeout }.
export const timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id),
};
