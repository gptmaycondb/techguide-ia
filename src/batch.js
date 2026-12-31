// Agrupamento de atualizações de estado (usado pelo streaming do chat, C1).
// Nativo: o do React Native. Na web (W1b) entra src/batch.web.js com o do react-dom.
import { unstable_batchedUpdates } from 'react-native';

export const batchedUpdates = unstable_batchedUpdates;
