// Versão mostrada no menu: "Versão <APP_VERSION> · <commit curto>", igual no app e no site (W2).
// APP_VERSION repete o "version" do app.json (o test_web_parity confere que são iguais); importar o
// app.json inteiro levaria owner e id do projeto EAS para o bundle do site sem necessidade.
// O commit vem de EXPO_PUBLIC_COMMIT, que o Expo troca pelo valor no momento do build:
// build.yml (APK, github.sha) e deploy-web.yml (site, head_sha do mesmo build). Precisa ficar
// escrito exatamente "process.env.EXPO_PUBLIC_COMMIT" para o Expo fazer a troca.
import { versionLabel } from './versionLabel';

export const APP_VERSION = '1.0.0';
export const APP_VERSION_LABEL = versionLabel(APP_VERSION, process.env.EXPO_PUBLIC_COMMIT);
