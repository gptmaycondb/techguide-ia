// Web: biometria SEMPRE indisponível, de propósito (ajuste A do W1b).
// No app, src/biometrics.js guarda e-mail + senha no Keystore protegido pela digital/rosto.
// No navegador isso não pode existir: nenhuma credencial vai para armazenamento do navegador,
// mesmo que um dia o expo-secure-store ou o expo-local-authentication ganhem suporte web.
// Por isso este arquivo NÃO importa nenhum dos dois: nunca grava, nunca lê, nunca pede biometria.
// As funções puras (chave da preferência, estados) são as mesmas do app, para o App.js e o
// LoginScreen se comportarem igual com "biometria indisponível".

export function biometricStorageKey(email) {
  return `tg_biometric_${String(email || '').trim().toLowerCase()}`;
}

export function normalizeBiometricPreference(value) {
  return value === 'on' || value === 'off' ? value : undefined;
}

export function getBiometricBootState() {
  return 'unlocked'; // nunca trava a entrada esperando biometria
}

export function shouldOfferBiometric() {
  return false; // nunca oferece ativar
}

export function classifyBiometricVaultError() {
  return 'invalidated';
}

export function isStaleBiometricCredentialError(error) {
  return error?.code === 'invalid_credentials';
}

export async function isBiometricAvailable() { return false; }
export async function getBiometricPreference() { return undefined; }
export async function setBiometricPreference() { return false; }
export async function authenticateBiometric() { return false; }
export async function hasBiometricCredentials() { return false; }
export async function saveBiometricCredentials() { return false; } // nunca grava
export async function clearBiometricCredentials() {}               // nada para apagar
export async function readBiometricCredentials() { return { status: 'empty' }; } // nunca lê
