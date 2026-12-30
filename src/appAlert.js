// Caixa de aviso/confirmação. Nativo: o Alert do React Native, sem mudança.
// Na web o Alert do react-native-web não faz nada: ver src/appAlert.web.js.
import { Alert } from 'react-native';

export function appAlert(title, message, buttons, options) {
  return Alert.alert(title, message, buttons, options);
}
