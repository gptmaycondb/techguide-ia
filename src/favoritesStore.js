// Favoritos gravados por usuário (separado de favorites.js, que é puro e testado em Node).
// O armazenamento vem do userData: app = AsyncStorage; site = userData.web.js.
import { getUserData, setUserData } from './userData';

export async function listFavorites(email) {
  if (!email) return [];
  try {
    const raw = await getUserData('favorites', email);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export async function saveFavorites(email, items) {
  if (!email) return;
  try { await setUserData('favorites', email, JSON.stringify(items)); } catch {}
}
