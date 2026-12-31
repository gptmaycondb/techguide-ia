// Nativo: o expo-secure-store (Keystore do Android), sem mudança de comportamento.
// Na web, src/secureStore.web.js (sessionStorage/localStorage, nunca senha).
export { getItemAsync, setItemAsync, deleteItemAsync } from 'expo-secure-store';
