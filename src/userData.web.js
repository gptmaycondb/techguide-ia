// Site: conversa e favoritos (par nativo: userData.js).
// - "Manter conectado" DESMARCADO → sessionStorage: somem ao fechar a aba (como a sessão);
// - MARCADO → localStorage: voltam ao reabrir;
// - a chave nunca tem o e-mail: tg_<tipo>_h_<hash do e-mail>.
// O modo é o mesmo da sessão (isKeepSignedIn do secureStore.web.js, gravado pelo login).
// prepareUserData (no login): leva os dados para o armazenamento do modo atual e apaga as chaves
// antigas com o e-mail (1ª versão do site) — sem "Manter conectado", nada pessoal fica no
// localStorage. Grava no destino ANTES de apagar a origem; erro não impede o login.
// Ordem: o hash é assíncrono, então todas as operações passam por uma fila e o hash de cada e-mail
// é calculado uma vez só — gravações seguidas terminam na ordem em que foram chamadas.
import { emailHash } from './webHash.js';
import { isKeepSignedIn } from './secureStore.web.js';

export const USER_DATA_KINDS = ['messages', 'favorites'];

export function createWebUserData(getWin, hashEmail = emailHash) {
  const stores = () => {
    const w = getWin();
    return isKeepSignedIn(w) ? [w.localStorage, w.sessionStorage] : [w.sessionStorage, w.localStorage];
  };
  const hashes = new Map();
  const hashOf = email => {
    if (!hashes.has(email)) hashes.set(email, Promise.resolve().then(() => hashEmail(email)));
    return hashes.get(email);
  };
  const userDataKey = async (kind, email) => `tg_${kind}_h_${await hashOf(email)}`;
  let queue = Promise.resolve();
  const inOrder = job => {
    const run = queue.then(job);
    queue = run.catch(() => {});
    return run;
  };

  return {
    userDataKey,
    getUserData: (kind, email) => inOrder(async () => {
      const key = await userDataKey(kind, email);
      return stores()[0].getItem(key);
    }),
    setUserData: (kind, email, value) => inOrder(async () => {
      const key = await userDataKey(kind, email);
      const [to, other] = stores();
      to.setItem(key, String(value));
      other.removeItem(key);
    }),
    removeUserData: (kind, email) => inOrder(async () => {
      const key = await userDataKey(kind, email);
      const w = getWin();
      w.localStorage.removeItem(key);
      w.sessionStorage.removeItem(key);
    }),
    prepareUserData: email => inOrder(async () => {
      for (const kind of USER_DATA_KINDS) {
        try {
          const w = getWin();
          const [to, other] = stores();
          const key = await userDataKey(kind, email);
          const legacy = `tg_${kind}_${email}`;
          const value = to.getItem(key) ?? other.getItem(key) ?? w.localStorage.getItem(legacy);
          if (value !== null) to.setItem(key, value); // 1º grava no destino…
          other.removeItem(key);                      // …depois apaga a origem
          w.localStorage.removeItem(legacy);
          w.sessionStorage.removeItem(legacy);
        } catch {} // armazenamento cheio/bloqueado: segue sem histórico, origem intacta
      }
    }),
  };
}

const store = createWebUserData(() => window);
export const userDataKey = (kind, email) => store.userDataKey(kind, email);
export const getUserData = (kind, email) => store.getUserData(kind, email);
export const setUserData = (kind, email, value) => store.setUserData(kind, email, value);
export const removeUserData = (kind, email) => store.removeUserData(kind, email);
export const prepareUserData = email => store.prepareUserData(email);
