// Busca semântica no aparelho: DESLIGADA (plano da busca de peças, decisão 1 do revisor). Perdeu para a busca
// por palavra + dicionário + peça em todos os HP, misturar as duas piorou, e com o modelo carregado os
// equipamentos sem embeddings (E826, MP 2555, SP 3710) ficavam sem trecho nenhum. O app baixava 118 MB
// sozinho (inclusive em dados móveis). O código continua em src/semanticSearch.js, atrás desta chave.
export const SEMANTIC_ENABLED = false;

// Apaga a pasta do modelo já baixado (libera espaço). Sem download. fs = expo-file-system (injetado para
// testar em Node). Sem documentDirectory (site) não faz nada. Devolve true se apagou.
export async function purgeSemanticCache(fs, dir) {
  if (!fs || !fs.documentDirectory || !dir || !String(dir).startsWith(fs.documentDirectory)) return false;
  try {
    const info = await fs.getInfoAsync(dir);
    if (!info || !info.exists) return false;
    await fs.deleteAsync(dir, { idempotent: true });
    return true;
  } catch {
    return false;
  }
}
