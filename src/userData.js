// Dados pessoais do usuário no aparelho: conversa ("messages") e favoritos ("favorites").
// App: AsyncStorage com as chaves de sempre (tg_<tipo>_<email>) — nada muda.
// Site: userData.web.js (sem "Manter conectado", só na aba; chaves com hash do e-mail).
import AsyncStorage from '@react-native-async-storage/async-storage';

export function userDataKey(kind, email) {
  return `tg_${kind}_${email}`;
}

export const getUserData = (kind, email) => AsyncStorage.getItem(userDataKey(kind, email));
export const setUserData = (kind, email, value) => AsyncStorage.setItem(userDataKey(kind, email), value);
export const removeUserData = (kind, email) => AsyncStorage.removeItem(userDataKey(kind, email));

// Chamado no login, antes de ler os dados. No app não há o que preparar.
export async function prepareUserData() {}
