// "Versão <versão do app.json> · <commit curto>" — a mesma identificação no app e no site (W2).
// Função pura (testada em Node). Commit inválido ou ausente (build local, quality-gate) → "local".
export function versionLabel(version, commit) {
  const c = String(commit || '').trim().slice(0, 7);
  return `Versão ${version} · ${/^[0-9a-f]{7}$/i.test(c) ? c.toLowerCase() : 'local'}`;
}
