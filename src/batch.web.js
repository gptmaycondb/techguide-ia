import { unstable_batchedUpdates } from 'react-dom';

// Web: o react-native-web não tem unstable_batchedUpdates; o do react-dom faz o mesmo papel
// (várias atualizações de estado de um pedaço do streaming viram 1 renderização).
export const batchedUpdates = unstable_batchedUpdates;
