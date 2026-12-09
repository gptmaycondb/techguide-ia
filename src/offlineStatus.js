import * as FileSystem from 'expo-file-system';
import { BRAND_GROUPS } from './data';
import { verifyDownloadedManual } from './manualDownload';

// Baixado = PDF válido (começa com %PDF e tem %%EOF no fim). Inválido é apagado.
export async function getManualDownloadStatus(manual) {
  return verifyDownloadedManual(manual, { fs: FileSystem });
}

export async function getModelOfflineStatus(modelId) {
  const model = BRAND_GROUPS.flatMap(brand => brand.models).find(item => item.id === modelId);
  if (!model) return { downloaded: 0, total: 0, availableOffline: false };
  const states = await Promise.all(model.manuals.map(getManualDownloadStatus));
  const downloaded = states.filter(Boolean).length;
  return { downloaded, total: states.length, availableOffline: downloaded > 0 };
}
