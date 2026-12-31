// Nativo: "Lembrar senha" (começa marcado e segue a última escolha); guarda a senha no Keystore
// para reentrar sozinho; sempre guarda os e-mails recentes. Igual ao comportamento de antes.
// Na web, src/loginPolicy.web.js ("Manter conectado", nunca senha).
export const loginPolicy = {
  rememberLabel: 'Lembrar senha',
  rememberDefault: true,
  initialRemember: pref => pref.remember,
  savePassword: remember => remember,
  keepRecentEmail: () => true,
};
