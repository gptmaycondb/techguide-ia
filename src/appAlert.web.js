// Web: o Alert.alert do react-native-web é uma função vazia (os avisos e as
// confirmações sumiriam). Aqui vira window.alert / window.confirm.
// - 0 ou 1 botão → alert(); depois roda o onPress do botão, se houver;
// - 2 botões (cancelar + ação) → confirm(); OK roda a ação, Cancelar roda o cancelar.
// O app só usa até 2 botões (conferido em scripts/test_web_parity.js).

export function runWebAlert({ title, message, buttons }, win) {
  const text = [title, message].filter(Boolean).join('\n\n');
  const list = Array.isArray(buttons) ? buttons : [];
  if (list.length <= 1) {
    win.alert(text);
    list[0]?.onPress?.();
    return;
  }
  const cancel = list.find(b => b.style === 'cancel');
  const action = list.find(b => b !== cancel);
  if (win.confirm(text)) action?.onPress?.();
  else cancel?.onPress?.();
}

export function appAlert(title, message, buttons) {
  runWebAlert({ title, message, buttons }, window);
}
