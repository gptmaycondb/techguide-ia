// Web: o expo-secure-store não funciona no navegador (o módulo web dele é vazio).
// - "Manter conectado" DESMARCADO → sessionStorage: some ao fechar a aba (recarregar mantém);
// - "Manter conectado" MARCADO → localStorage: continua depois de fechar e reabrir;
// - senha NUNCA é guardada (qualquer chave com "password" é ignorada).
// O modo vem da própria gravação de "auth_remember" pelo auth.js (true/false).
const PREFIX = 'tg_secure:';
const MODE_KEY = 'auth_remember';
// "Manter conectado" marcado? (também usado pelo userData.web.js para conversa e favoritos)
export const KEEP_SIGNED_IN_KEY = PREFIX + MODE_KEY;
export const isKeepSignedIn = win => win.localStorage.getItem(KEEP_SIGNED_IN_KEY) === 'true';
const isPasswordKey = key => /password/i.test(key);

export function createWebSecureStore(getWin) {
  const stores = () => { const w = getWin(); return { local: w.localStorage, session: w.sessionStorage }; };
  const k = key => PREFIX + key;
  const ours = s => {
    const names = [];
    for (let i = 0; i < s.length; i++) { const n = s.key(i); if (n && n.startsWith(PREFIX)) names.push(n); }
    return names;
  };
  const moveAll = (from, to) => { for (const n of ours(from)) { to.setItem(n, from.getItem(n)); from.removeItem(n); } };
  const keepSignedIn = () => isKeepSignedIn(getWin());

  return {
    async setItemAsync(key, value) {
      const { local, session } = stores();
      if (isPasswordKey(key)) { local.removeItem(k(key)); session.removeItem(k(key)); return; }
      if (key === MODE_KEY) {
        const keep = value === 'true';
        if (keep) moveAll(session, local); else moveAll(local, session);
        (keep ? local : session).setItem(k(key), String(value));
        return;
      }
      const [to, other] = keepSignedIn() ? [local, session] : [session, local];
      other.removeItem(k(key));
      to.setItem(k(key), String(value));
    },
    async getItemAsync(key) {
      const { local, session } = stores();
      if (isPasswordKey(key)) return null;
      const inSession = session.getItem(k(key));
      // Login só desta aba: vale até fechar a aba (o sessionStorage cuida disso). Para o
      // restoreSession, é uma sessão lembrada enquanto a aba existir (recarregar não desloga).
      if (key === MODE_KEY && inSession !== null) return 'true';
      return inSession !== null ? inSession : local.getItem(k(key));
    },
    async deleteItemAsync(key) {
      const { local, session } = stores();
      local.removeItem(k(key));
      session.removeItem(k(key));
    },
  };
}

const store = createWebSecureStore(() => window);
export const getItemAsync = key => store.getItemAsync(key);
export const setItemAsync = (key, value) => store.setItemAsync(key, value);
export const deleteItemAsync = key => store.deleteItemAsync(key);
