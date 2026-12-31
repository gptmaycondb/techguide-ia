// Web: "Manter conectado" começa DESMARCADO; a senha nunca é guardada; sem marcar, não guarda
// e-mails recentes (computador pode ser compartilhado).
export const loginPolicy = {
  rememberLabel: 'Manter conectado',
  rememberDefault: false,
  initialRemember: () => false,
  savePassword: () => false,
  keepRecentEmail: remember => remember,
};
