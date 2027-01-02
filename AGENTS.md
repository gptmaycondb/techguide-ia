# TechGuide IA — Guia de Processo para Agentes

Este arquivo é o ponto de entrada para qualquer executor (Codex, Jules, Claude Code, em qualquer conta). Leia-o antes de fazer qualquer alteração no projeto.

**Arquitetura técnica** (contrato legado, parsers, busca semântica, deploy, provedores de IA): ver `CLAUDE.md`.

---

## Protocolo de auditoria (obrigatório)

Maycon não é programador. Toda ação importante passa por um revisor externo (Claude no chat) antes de ser aplicada. O Claude Code executa; o revisor audita; o Maycon aprova e faz o merge.

### O que é ação importante
- Commit, push, abertura ou atualização de PR.
- Instalar, remover ou atualizar dependência (package.json, lockfile).
- Mudança no backend, autenticação, limite de consultas, prompt da IA, índices (`search_index.json`, `error_codes_index.json`), dados (`data.js`) ou workflows de CI.
- Apagar ou mover arquivos.
- Qualquer coisa que afete produção (Render, Firebase) ou que peça variável de ambiente/segredo.

**Não precisa de relatório:** ler arquivos, grep, rodar testes, dry-runs e diagnósticos só de leitura. Esses podem ser feitos livremente.

### Regra
Antes de qualquer ação importante: **PARE** e entregue o relatório abaixo. Só prossiga depois de o Maycon escrever "aprovado" (ou "aprovado com ajustes" + os ajustes). Sem resposta = não prosseguir.

### Formato do relatório
Um único bloco Markdown, pronto para o Maycon copiar e colar no chat do revisor:

```
# Relatório de auditoria — <título curto>
Branch: <nome> | Base: <commit da main>

## 1. Pedido e escopo
O que foi pedido, em 1–3 linhas. O que está fora do escopo.

## 2. O que foi feito
Arquivos alterados (+/− linhas por arquivo) e o motivo de cada um.

## 3. Trechos críticos do diff
Trechos REAIS (copiados do diff, não resumidos) das partes de maior risco.

## 4. Provas executadas
Cada comando rodado + saída real (ou o trecho relevante). Nunca "deve funcionar".
Suítes: findability, providers, backend, biometria, auditoria, export Android.
Hash de índices/dados que não deveriam mudar.

## 5. Antes / depois
Comportamento antes e depois da mudança, com exemplo concreto.

## 6. Não feito / fora do escopo
O que ficou de fora e por quê.

## 7. Riscos e rollback
O que pode quebrar e como desfazer.

## 8. Decisões pendentes
Perguntas que só o Maycon pode responder, em linguagem simples.
```

### Princípios
- Prova executada, nunca deduzida.
- Se algo falhar ou sair diferente do plano, relatar, não esconder nem contornar.
- Nunca fazer merge. PR sempre ready-for-review, só após aprovação.

---

## Regras de Processo

### 1. Prova executada, nunca deduzida

Todo ANTES/DEPOIS apresentado em checkpoint ou revisão de PR deve derivar de `git show <hash> -- <arquivo>` ou leitura direta do arquivo com o hash confirmado — **nunca da documentação**.

O `CLAUDE.md` é mapa, não território. Se o mapa divergir do código, o código é a verdade. Nunca deduza o estado do código a partir do que o CLAUDE.md diz sobre ele.

```bash
# Prova correta:
git show HEAD~1:src/search.js | grep searchErrorCode
git diff HEAD~1 -- src/search.js
```

### 2. Funções puras testáveis + sync guard

Toda lógica crítica sai em função pura coberta por teste. Cópias verbatim em arquivos de teste têm um **sync guard** que compara a cópia com a fonte e falha se divergirem.

Exemplos existentes:
- `resolveProviders()` em `App.js` → testada em `scripts/test_providers.js` (sync guard na linha 46)
- `buildGeminiMessages()` em `backend/server.js` → testada em `scripts/test_backend.js` (sync guard na linha 57)
- `searchErrorCode()` em `src/search.js` → testada em `scripts/test_findability.js` (sync guard)

Quando alterar uma dessas funções, **atualizar a cópia verbatim no arquivo de teste** imediatamente — o sync guard vai falhar na CI de qualquer forma.

### 3. Node verde ≠ comportamento no device

Testes em Node provam a lógica; **não substituem o smoke test no APK**. O gate booleano `foundInManual=false` ficou invisível por meses nos testes Node mas foi detectado imediatamente no device.

Todo APK novo passa pela checklist de release do `CLAUDE.md` antes de ser distribuído:
- 5 buscas padrão (todas devem exibir o selo "● Manual")
- 1 busca em modo avião (deve exibir o chunk direto)

### 4. `npm ci` no CI é intencional

O workflow `build.yml` usa `npm ci`. Se o build falhar por desync entre `package.json` e `package-lock.json`, a correção é sincronizar o lock — **nunca rebaixar para `npm install`**. Isso já foi feito uma vez (dc47c1a2) e escondeu uma dívida de lockfile no main por meses.

Ao adicionar ou remover um pacote npm:
```bash
npm install <pacote>   # atualiza package.json + package-lock.json
git add package.json package-lock.json
git commit -m "..."
```

### 5. Modelos de IA são env var, nunca hardcoded

O backend usa três constantes lidas em runtime:
```js
const GEMINI_MODEL    = process.env.GEMINI_MODEL    || 'gemini-2.5-flash';
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6';
const OPENAI_MODEL    = process.env.OPENAI_MODEL    || 'gpt-4o';
```

O app exibe o **provider** (Gemini, Claude), nunca o model ID. Para mudar o modelo em produção: setar a env var no Render — sem deploy de código.

### 6. Gate de cobertura — baseline só encolhe, nunca cresce

O `scripts/coverage_report.json` é commitado e contém o hash SHA-256 do `error_codes_index.json` que o gerou. O gate `audit_index.py --fail-missing` valida:

1. **Frescor:** se o índice mudou desde a geração do relatório → exit 1 pedindo regeneração.
2. **Regressão nova:** código encontrado no PDF mas ausente do índice, fora do baseline e fora do `codes_ignore.json` → exit 1.
3. **Baseline:** `coverage_baseline.json` lista os missing conhecidos (dívida técnica em triagem). O arquivo **só pode encolher** — nunca adicionar novos códigos ao baseline para encobrir regressão. Use `--shrink-baseline` para remover entradas resolvidas.

Fluxo após reindexar com PDFs novos:
```bash
python3 scripts/coverage_report.py          # requer PDFs em /tmp
python3 scripts/audit_index.py --fail-short --fail-missing
# se houver novos missing legítimos: adicionar a codes_ignore.json com motivo
# se forem bugs de extração: corrigir o parser em build_index.py e reindexar
git add scripts/coverage_report.json scripts/coverage_baseline.json
```

### 7. Regra de ouro dos códigos de erro

> "A impressora pode exibir este código no painel?"

Esse critério governa toda triagem de indexação. Se a resposta for não (part number, número de página, referência cruzada de tabela), o código vai para `codes_ignore.json` com o motivo. Se a resposta for sim, vai para o índice.

### 8. Trabalho de risco para em checkpoint

Antes de fazer qualquer alteração que possa introduzir regressão (mudar o formato de chave do índice, alterar regex de extração, trocar SDK de IA), pare e apresente um checkpoint com:
- O diagnóstico do estado atual (via git, não via documentação)
- O diff proposto
- A prova de que os testes passam antes e depois
- Qual é o plano de rollback

**Não improvise em território desconhecido.** Apresente o checkpoint e espere confirmação.

### 9. PRs prontos para revisão

PRs são abertos prontos para revisão (NÃO em draft). A revisão acontece via checkpoint na conversa antes do merge; o merge é feito manualmente pelo Maycon pelo painel. Motivo: PRs em draft não podem ser mergeados e já causaram PRs presos sem perceber.

### 10. App e web sempre juntos (mesmo código)

O app (APK) e o site (Expo web) saem do **mesmo código** e são publicados juntos.
- **Diferença por plataforma só em arquivo `.web.js`** (ou `.native.js`), com o par nativo exportando os mesmos nomes. Proibido `Platform.OS === 'web'` no código e desvio por plataforma no `metro.config.js` (o `scripts/test_web_parity.js` barra no quality-gate).
- Toda diferença fica na tabela abaixo (a mesma tabela está no `CLAUDE.md`; o teste confere que as duas são iguais e que todo `src/*.web.js` está nela).
- **Timers:** passe o objeto `timers` de `src/timers.js`, nunca `{ setTimeout, clearTimeout }` (no navegador vira "Illegal invocation").
- **Relatório de PR que mexe no app** mostra os dois lados: suítes + export Android + smoke web (a partir do W1b) e diz explicitamente se algo ficou diferente entre as plataformas (e, se ficou, a linha nova da tabela).
- O backend é único e compatível com os dois e com APKs antigos; diferença de comportamento só por campo declarado pelo cliente (padrão `features`).
- **Publicação amarrada:** o site é publicado pelo `.github/workflows/deploy-web.yml` (GitHub Pages, `https://gptmaycondb.github.io/techguide-ia/`) **depois** do `build.yml` (APK) terminar com sucesso, no **mesmo commit** (`workflow_run` + `head_sha`). Só publica build de `push` na `main` cujo commit ainda é o topo da `main` (`scripts/deploy_web_topo.sh`); build por `workflow_dispatch`, de branch ou antigo nunca publica. Antes de publicar, `scripts/deploy_web_check.sh` confere noindex, baseUrl, robots, backend de produção e o commit no bundle. APK falhou → site não sai; deploy falhou → Actions vermelho.
- **Mesma versão à vista:** o menu mostra "Versão <versão> · <commit curto>" (`src/appVersion.js`; `EXPO_PUBLIC_COMMIT` = commit do build no `build.yml` e no `deploy-web.yml`). O Verify APK e a conferência do site falham se o commit não estiver no bundle. Build local e quality-gate mostram "local". A `APP_VERSION` repete o `version` do `app.json` (o teste confere).

**O que é diferente na web e por quê**

<!-- tabela-web:inicio -->
| Arquivo web | Par nativo | O que muda na web | Por quê |
|---|---|---|---|
| `src/appAlert.web.js` | `src/appAlert.js` (Alert do React Native) | Aviso vira `window.alert`; confirmação (cancelar + ação) vira `window.confirm` | O `Alert.alert` do react-native-web é uma função vazia: avisos e confirmações (apagar mensagem, limpar conversa) sumiriam |
| `src/batch.web.js` | `src/batch.js` (`unstable_batchedUpdates` do React Native) | Usa o `unstable_batchedUpdates` do `react-dom` | O react-native-web não tem essa função: sem este arquivo o site quebra no streaming. A raiz da web é concorrente (react-native-web 0.19), então o React 18 já agrupa; o arquivo garante o mesmo se isso mudar |
| `src/secureStore.web.js` | `src/secureStore.js` (repasse do `expo-secure-store`) | Sessão no `sessionStorage` ("Manter conectado" desmarcado: some ao fechar a aba) ou no `localStorage` (marcado); **senha nunca é guardada** | O `expo-secure-store` não funciona no navegador (o módulo web dele é vazio) |
| `src/loginPolicy.web.js` | `src/loginPolicy.js` ("Lembrar senha", marcado, guarda a senha no Keystore) | "Manter conectado", **desmarcado**; nunca guarda senha; sem marcar, não guarda e-mails recentes | Navegador pode ser compartilhado; senha não vai para armazenamento do navegador |
| `src/manualAccess.web.js` | `src/manualAccess.js` (baixa o PDF e abre no leitor do aparelho) | "↗ Abrir no Drive": abre a página do arquivo no Google Drive numa aba nova; sem download nem offline | O navegador não tem o `expo-file-system` (decisão 4 do plano web) |
| `src/biometrics.web.js` | `src/biometrics.js` (e-mail + senha no Keystore, liberados pela digital/rosto) | Biometria **sempre indisponível**: nunca grava, nunca lê, nunca oferece ativar; não importa o `expo-secure-store` nem o `expo-local-authentication` | Nenhuma credencial vai para o navegador, mesmo que essas bibliotecas ganhem suporte web um dia |
| `src/appFrame.web.js` | `src/appFrame.js` (sem moldura) | Cabeçalho, conteúdo e barra de abas com largura máxima de ~820 px, centralizados | Leitura confortável no computador (decisão 6). A moldura não fica na raiz porque o tutorial e o menu se posicionam pela janela inteira |
| `src/tutorialPlatform.web.js` | `src/tutorialPlatform.js` (passo 4: "Dá para baixar e consultar sem internet"; visto em `tg_onboarding_done_<email>`) | Passo 4 do tutorial: "Eles abrem no Google Drive"; o visto do tutorial usa um **hash** do e-mail na chave (`tg_onboarding_done_h_<hash>`) e migra a chave antiga | No site não há download; o navegador pode ser de um cliente e a chave não pode deixar o e-mail gravado (nem sem "Manter conectado") |
| `src/userData.web.js` | `src/userData.js` (conversa e favoritos no AsyncStorage, `tg_<tipo>_<email>`) | Sem "Manter conectado": conversa e favoritos no `sessionStorage` (somem ao fechar a aba); com: `localStorage`. Chaves com **hash** do e-mail (`tg_<tipo>_h_<hash>`); migra e apaga as chaves antigas com e-mail. Limite: "reabrir aba fechada" do navegador devolve o `sessionStorage`; em computador dos outros, a garantia é "Sair" | Navegador pode ser de um cliente: sem "Manter conectado", nada pessoal sobrevive ao fechar a aba, e nenhuma chave guarda o e-mail |
| `src/textWrap.web.js` | `src/textWrap.js` (nada: o Text nativo já quebra) | Texto do balão do chat com `overflowWrap: 'anywhere'` (link longo e linha sem espaço quebram no meio) | Sem isso o navegador não quebra "https://…/aaaa…" e o balão passa da tela (a lista ganhava rolagem lateral a 390 px) |
| `app.config.js` (`TG_WEB_BASE_URL`) | — (o APK não define a variável) | `baseUrl` `/techguide-ia` só no export web | O GitHub Pages serve o site em `/techguide-ia/`; no APK o `baseUrl` mudaria o endereço das imagens embutidas |
<!-- tabela-web:fim -->

### 11. Avaliação com o Gemini real (aviso automático de qualidade)

`.github/workflows/eval-gemini.yml` avalia a QUALIDADE das respostas reais do Gemini (modelo padrão do código, `gemini-2.5-flash`) com o prompt montado pelo código da branch. É aviso: comenta no PR, não bloqueia o merge.
- **Quando roda:** PR que mexe no que vai para a IA (FORMAT_INSTRUCTION e config do Gemini no `server.js`, prompts do `data.js`, `chatPrompt.js`, o próprio avaliador) e pelo botão (Actions → "Avaliação Gemini real" → Run workflow: `roteiro` = 20 perguntas, `todos` = 35). O 1º job, sem chave, compara a impressão digital (`scripts/eval/ai_fingerprint.mjs`) com a base. Se nada mudou, não roda e não gasta cota.
- **Como:** `scripts/eval_gemini_live.mjs` sobe o `server.js` REAL com bloqueio de rede que só libera `generativelanguage.googleapis.com` (`E2E_ALLOW_HOSTS`) e com o Firebase em memória (`scripts/e2e/doubles-eval.cjs`), e faz `POST /chat` como o app. As conferências ficam em `scripts/eval/checks.mjs` (português, formato, fidelidade aos trechos, tamanho, não localizado, SP em HP, instrução do prompt repetida, menu fora dos trechos, selo), sem juiz de IA. SP em HP aceita "não se aplica" ou "não usa/usam/utiliza/utilizam/possui/possuem/tem/têm SP". Instrução repetida = 8+ palavras seguidas do prompt (prompt do equipamento, avisos, FORMAT_INSTRUCTION) que não estão nos trechos; as frases que o prompt manda dizer ao usuário (`ALLOWED_PHRASES`) não contam. Menu = todo caminho "A > B > C" tem que estar nos trechos (igual, ou os mesmos itens na mesma ordem). Calibração: `scripts/eval/fixtures/` (respostas reais). A pergunta que falhou é repetida 1 vez: "falha" (2/2) × "instável" (1/2). Os pedidos saem espaçados (1 a cada 6,5 s, para caber no limite grátis por minuto); 429 **por minuto** espera 65 s e continua (até 3 esperas seguidas); só o 429 **do dia** para a rodada.
- **Limitação conhecida da regra de menu:** como ela aceita "os mesmos itens na mesma ordem" (o manual da HP lista o caminho em linhas), um caminho que **pula um nível** também passa (ex.: "Configurações > Qualidade de impressão > Densidade do toner", sem "Copiar/Imprimir ou Imprimir"). Decisão do revisor: manter assim.
- **Defeito leve conhecido, não conferido ainda:** nome de peça em inglês com tradução entre parênteses no meio da linha (ex.: "JetLink cable (cabo de alimentação e comunicação)", E1 da 1ª rodada). Esperar mais respostas reais antes de virar regra.
- **Cota:** é a MESMA cota grátis do app. Roteiro = 18 pedidos (até 36 com repetições); todos = 33 (até 66). O comentário mostra "pedidos usados".
- **Chave:** só no environment `gemini-eval` (secret `GEMINI_EVAL_KEY`); só o job `avaliar` a recebe. Nunca em código, argumento, arquivo, log, artefato ou comentário. O executor varre toda saída atrás da chave e aborta sem escrever nada se ela aparecer. Nunca `pull_request_target`; PR de fork e do Dependabot não recebem a chave. O `test_eval_gemini.js` (quality-gate) guarda essas regras.
- **Troca da chave se vazar** (nessa ordem, sem derrubar o app):
  1. AI Studio → criar chave nova no mesmo projeto.
  2. Render → `GEMINI_API_KEY` = nova → salvar → testar uma pergunta no app com o Gemini.
  3. GitHub → Settings → Environments → `gemini-eval` → `GEMINI_EVAL_KEY` = nova.
  4. AI Studio → apagar a chave antiga.
  5. Rodar o workflow pelo botão e conferir.

### 12. Bloqueio de rede em todo teste que roda o backend real

Todo teste ou script que roda o `server.js` real carrega **antes** dele o `scripts/e2e/netblock.cjs` (`node -r`). O bloqueio recusa toda saída (fetch/undici, node-fetch, http/https, net, DNS; ESM e CJS) fora de `127.0.0.1` na porta do teste, e o teste FALHA se algo tentar sair (ESCAPE). Nenhuma chamada real para Google ou Anthropic em teste ou diagnóstico: nenhuma chamada a host real, nem sem chave, nem para provar liberação de rede — use host `.invalid` ou dublê. A única exceção é a avaliação com o Gemini real (item 11), que libera só `generativelanguage.googleapis.com` por lista explícita (`E2E_ALLOW_HOSTS`, host exato, porta 443).

---

## Comandos Canônicos

### Testes (rodar antes de qualquer commit)

```bash
node scripts/test_findability.js   # 52 testes: searchErrorCode multi-key + isolamento cross-model
node scripts/test_providers.js     # 18 testes: resolveProviders + migração de preferências
node scripts/test_backend.js       # 18 testes: buildGeminiMessages + sync guard
node scripts/test_part_search.js   # busca de peças: dicionário por marca, bateria antes × depois (~8 min)
```

O gate de CI (`.github/workflows/quality-gate.yml`) roda os três + `audit_index.py` em todo PR para a `main`.

### Auditoria de qualidade + cobertura

```bash
python3 scripts/audit_index.py --fail-short --fail-missing
# Saída esperada:
#   "X pendente(s) de triagem (baseline) | 0 novos — gate OK."
# Exit 1 se houver novos missing (regressão) ou fixable > 0 (regressão de build).
```

### Reindexar do zero (requer PDFs em /tmp)

```bash
# 1. Baixar PDFs que não estão bundled (Ricoh e HP E62655)
#    IDs do Google Drive estão em src/data.js → BRAND_GROUPS
#    Exemplo:
#      pip install gdown
#      gdown "https://drive.google.com/uc?id=<FILE_ID>" -O /tmp/<nome>.pdf

# 2. Gerar índices
python3 scripts/build_index.py

# 3. Gerar relatório de cobertura
python3 scripts/coverage_report.py

# 4. Verificar gate
python3 scripts/audit_index.py --fail-short --fail-missing

# 5. Commitar
git add assets/search_index.json assets/error_codes_index.json \
        scripts/coverage_report.json
git commit -m "chore: reindexar manuais"
```

### Deploy

O deploy é automático via GitHub Actions no push para `main`:
- **Alterações em `backend/`** → `sync-backend.yml` atualiza `gptmaycondb/manuais-hp` via GitHub API → Render faz redeploy automático (~2 min). O sync copia `server.js`, `package*.json`, `part_annotate.js` e `part_models.json`. **Arquivo novo que o `server.js` carregar do disco entra no `cp`, no `git add` e nos `paths` do sync** — o `test_part_models.js` falha se faltar, e sobe o servidor numa pasta só com o que o sync copia.

### Mapa "part number → modelos" (peças da família)

`backend/part_models.json` é **gerado** por `node scripts/build_part_models.mjs` a partir das tabelas de peças do `search_index.json` (não editar à mão; `--check` no teste falha se estiver desatualizado, `--report` lista os números "de outro modelo" e os contraditórios para conferir a olho). O servidor (`backend/part_annotate.js`) anota cada part number dos TRECHOS: `[peça do E52645]` ou `[peça do M501/…; não é do E52645]`; número sem modelo fica como está. O equipamento sai do `manualId` (quando o app mandar) ou do 1º parágrafo do prompt. Regras: lista **fechada** de modelos por família (conectores como P501 não contam); direção pelo cabeçalho da tabela (ambíguo → sem modelo); veredito conservador ("deste" se alguma ocorrência lista o equipamento). No E62655, as tabelas do M607–M612 (mesmo motor) ficam fora. Reindexou? Rode o gerador e confira o `--report`. O `manualId` vem do cliente: só vale string `[a-z0-9_]` (até 64) que seja chave própria do mapa; o resto cai no prompt.

**Série (PR-2):** equipamento que é uma série (MP 2555/3055/3555, IM C3000/3500, MP C3004/3504, SP 3710DN/SF, E82650/E82660/E82670) fica em `SERIES` no `build_part_models.mjs` (vai para `part_models.json` → `series`): como o 1º modelo e os seguintes são escritos (`first`/`next`), a lista **fechada** da família do manual (`family`), os modelos deste equipamento (`own`) e o nome de cada um na anotação (`names`). O `part_annotate.js`, nos TRECHOS, anota cada grupo de modelos (2+ modelos, ou 1 modelo seguido de ":"): só modelos de fora → `[não é deste equipamento]`; parte da série + de fora → `[vale para o MP 3555]`; só modelos da série, ou a série inteira → nada. No servidor, o SP ou part number logo depois de "<grupo só de fora>:" sai e fica `[valor de outro modelo]` (mesma ideia da 2a). 1 linha no começo do prompt (`seriesLine`), que é **a única regra de série** (saiu do `FORMAT_INSTRUCTION` no PR de prompt; sem o `part_models.json`, não há regra de série nenhuma): "Equipamento: série … (todos são deste equipamento). Valor diferente por modelo (ex.: part number, SP): responda grupo por grupo, com os modelos copiados como estão no trecho (ex.: \"MP 2555 SP/3055 SP\"), sem tirar nem juntar modelos; nunca generalize… Grupo marcado [não é deste equipamento] fica fora da resposta: não o cite. Valor igual para todos: diga uma vez só, sem repetir a série nem os modelos." (A frase do grupo de fora entrou no PR de ajustes, item 6; o S1 reprova resposta que cite o MP 5055/6055 ou o valor dele.) O exemplo sai dos 2 primeiros modelos; série de 1 nome (SP 3710) fica sem exemplo. Grupo com modelo fora da lista para ali (o resto não é anotado). **Equipamento novo que é série:** cadastrar em `SERIES` (com os formatos reais do manual), rodar o gerador e pôr 1 exemplo de cada formato no `test_part_models.js`.

### Busca de peças e dicionário (app, site, offline e avaliador)

A busca do chat é `searchManualForChat(pergunta, searchKeys, brand)` em `src/search.js` (a mesma no app, no site, no modo offline e no avaliador). Sem peça do dicionário na pergunta, é a busca por palavra de sempre (3 trechos por chave). Com peça: se a pergunta **pede o número** ("part number", "código", "qual fusor eu peço"), vão na frente até 3 trechos em que o nome da peça está na **linha** de um part number (tabela; a linha é a do número mais próximo; subpeça como "Holder, transfer roller", "Control panel 22pin" ou "Tool, exchange pickup roller" não conta; **o termo mais longo de outro grupo da marca ganha também dentro do trecho**: "fonte" não liga "Fixing (fuser) power supply (FPS)", "teclado" não liga "Keyboard overlay kit", e o nome dentro de parêntese logo depois de outra peça também não conta — "White backing (document feeder)" não é o ADF; tensão pedida ganha ponto). Se **pede procedimento** com a peça como objeto do verbo ("como trocar o fusor", "troquei… como zerar o contador"), vão na frente até 2 trechos do procedimento (ver abaixo). Se **só cita a peça**, a 5ª vaga vai para o melhor trecho com o número (a peça pedida vem antes da peça do `also`: "correia do fusor" fica com a linha da correia; sem ela, com a do fusor) (ou, sem tabela, como na Ricoh, para o melhor trecho da pergunta com os sinônimos).

- **Dicionário:** `src/partTerms.js`, **por marca** (HP: "bandeja 1" = manual, "gaveta 1" = Tray 2; Ricoh: "bandeja N" = "gaveta N" = Tray N desde o 1, manual = bypass). Termos conferidos pelo Maycon; grupos com `status: 'proposto'` ainda não (HP: levantamento completo do E52645 — fusor e partes, rolos, placas, tampas, cabos, scanner, grampos, acessórios; "roletes" procura gavetas, ADF e bandeja manual; "cassete 02" = Tray 2). Termos que derrubavam casos da bateria ficaram de fora (ex.: "touch screen", "fixing unit"): ver o comentário em `scripts/test_part_search.js`. Mudar termo: editar só esse arquivo e rodar `node scripts/test_part_search.js` (bateria antes × depois; não pode perder pergunta nem piorar procedimento). A mudança dispara a avaliação do Gemini (está na impressão digital).
- **Procedimento (PR-1b):** `procedureKind` reconhece o tipo pelas **formas do verbo** (PT e EN): troca (trocar/troca/troquei/troco, substituir, remover, retirar, tirar, instalar, colocar, montar/remontar, desmontar, replace, remove, install, reassemble…), limpeza (limpar/limpeza/clean), ajuste (ajustar/ajuste/adjust) e **zerar contador** (zerar/resetar/redefinir/reset — só com contador, kit, suprimento ou peça na pergunta; "resetar a impressora" continua busca de antes). `procedureOnPart`: o verbo precisa pegar a peça (entre os dois só artigo/preposição, ou a peça antes: "o fusor, como eu troco?"; ou verbo sem objeto — fim da frase, "?", "isso", "ele/ela" — com a peça em outra parte: "o fusor está fazendo barulho, como trocar?"); "como troca?" sem peça, "trocar o idioma do painel" e "tirar o papel preso do fusor" ficam na busca de antes. `procedureScore` pontua o trecho: título "Removal and replacement: X" ou "steps to remove the X" (5), passo "3. Remove the X" (3), título Ricoh "4.13.1 fusing unit" / "Fusing Unit 1. …" (5), +1 por ocorrência extra (até 2), +1 por passos numerados; subpeça logo depois ("fuser out sensor"), sumário (".....") e negação ("do not replace") não contam. Zerar: menu "Reset Supplies", botão Reset, "reset the … counter" (frases fortes), +3 se cita a peça; "Reset Supplies Level" (alertas MPS) não conta. O `SYNONYMS` do `search.js` (reset → reiniciar) não mudou: a busca de antes continua igual; o zerar contador acha o trecho pelas frases de reset.
- **Equipamento novo:** se é série, cadastrar em `SERIES` (ver "Série" acima). Se a marca é nova, criar o bloco dela em `PART_GROUPS` (o teste falha se algum equipamento tiver marca sem dicionário) e acrescentar os alvos dele em `scripts/part_battery.json` (part numbers conferidos a olho nas tabelas; em `procedimento_pecas` e `zerar_contador`, a frase do título/passo do procedimento, sem acento e em minúsculas).
- **Padrão de part number:** `src/partPattern.js` é **gerado** junto com `backend/part_models.json` por `node scripts/build_part_models.mjs` (o `--check` confere os dois) + o formato Samsung do E826 (`JC93-01850A`).
- **Preparo das tabelas:** `preparePartIndex(chave)` roda em segundo plano quando o chat abre (ChatScreen, pelo `src/timers.js`: 1,5 s e depois uma chave a cada 300 ms), para a 1ª pergunta de peça não esperar. No checklist do APK: abrir o chat e digitar logo, sem travar; cronometrar a 1ª pergunta de peça no E826 e "como trocar o fusor" no E826. Perguntas: E826 "como trocar o fusor" (porta direita, 4 parafusos, puxar o fusor); E826 "como zerar o contador do fusor" (Reset supplies); E52645 "como zerar o contador do kit do alimentador de documentos" (Manage Supplies → Reset Supplies → New Document Feeder Kit); "o fusor está fazendo barulho, como trocar?" (o mesmo passo a passo); MP 2555 "Troquei a PCDU. Em qual SP…" (igual a antes).
- **Selo "● Manual" (PR "selo geral falso"):** o `hasRelevantContent` compara as palavras da pergunta com as palavras-chave do trecho (`chunk.k`), que no service HP estão em inglês: "como trocar o rolo pegador" não batia com nada e saía "não localizado", mesmo com o procedimento do manual entre os enviados. Agora `searchManualForChatDetailed` devolve também a **evidência** (trechos achados pela peça), e o selo também vale quando um deles está entre os enviados (`assembleChatContext(..., manualEvidence)` → `computeFoundInManual(..., evidence)`; o app, o site, o offline e o avaliador usam o mesmo). Evidência: (a) os trechos da frente do procedimento da peça; (b) trecho com a peça ligada a um part number (pedido de número: os da frente; só cita a peça: a vaga da peça ou os da base que já têm a linha). Procedimento sem procedimento achado: vão na frente até 2 trechos de tabela com o part number da peça (ou do `also`) e são a evidência (E52645 "como trocar o rolo pegador": os kits F2A68-67914, RM2-5752-000CN, J8H60-67903). Só palavra do dicionário na pergunta não vale. Código de erro continua antes de tudo (`decideGrounding`). HP: rolo pegador, de alimentação e separador têm `also: ['kit_rolos']` (na HP se trocam dentro do kit: "Tray 1 roller kit (pickup/forward/reverse)"); o procedimento só do `also` conta só pelo **título** ("Removal and replacement: … roller kit"; a frase solta "Install a new roller kit" não), e a peça pedida vem antes da do `also` também no procedimento e no desempate das linhas de tabela. Regra (b) apertada: nome da peça dentro de "(included in …)"/"(part of …)" não liga ao número ("Spring, compression (included in the multipurpose tray roller … kit)" é a mola). Bateria: `procedimento.alvo_por_equipamento` em `scripts/part_battery.json` troca o alvo do grupo num equipamento (E62655 rolo de alimentação = a troca do kit das bandejas, "Removal and replacement: Trays 2-x rollers"; o alvo antigo contava a limpeza do ADF).
- **Busca semântica no aparelho: desligada** (`SEMANTIC_ENABLED = false` em `src/semanticCache.js`). O app não baixa o modelo (118 MB) e apaga o que já tinha baixado. O código continua em `src/semanticSearch.js`.

**Orçamento do prompt:** o `FORMAT_INSTRUCTION` tem teto de 5000 caracteres (`test_backend.js`). Regra nova só entra tirando outra, ou com decisão explícita do revisor.

**"Código" de peça = part number (item 5 do PR de prompt):** com pedido de número (`asksPartNumber`) e sem código de erro na pergunta, (1) o `chatPrompt.js` acrescenta ao system a linha `PART_NUMBER_INSTRUCTION` (558 caracteres, teto 600 no test_part_search; fora do FORMAT_INSTRUCTION; sem part number real no texto, porque vai para todos os equipamentos): responder com o part number e o nome da peça em inglês como estão no trecho, na mesma linha, sem tradução, no formato "<nome da peça em inglês, como no trecho>: <part number>", e nunca com o código de erro; sem comentar código de erro nem perguntar por código, e com o nome do manual quando o técnico usa outro ("cooler" = "Fan"), sem comentar a diferença (PR de ajustes, item 2; o C1 reprova resposta que fale em "código de erro" ou peça para digitar código); (2) na vaga da peça do `search.js`, trecho de tabela/lista vem antes de trecho de código de erro (`isErrorCodeChunk`: começa pelo código ou traz "Recommended action for …"); o trecho de erro fica como reserva. Com código de erro na pergunta ("part number da peça do erro 57.00.01") nada muda; "código de erro na pergunta" é uma regra só, o `extractErrorCodes` do `chatPrompt.js`, nos dois lugares (o `search.js` importa; inclui J001 e SC541-01). Avaliador: `partName` (o part number na mesma linha de ≥ 2 palavras principais do nome em inglês que está junto dele no trecho; se o nome tem 1 palavra principal só, basta ela; tensão não conta) e `partRequest` (sem código de erro; `numberOrNotFound`: sem número, diz que não consta).

**Avisos dos trechos, peça em mais de um lugar e offline (PR de ajustes, itens 3, 5 e 7):** em toda resposta com trechos do manual (selo manual), o `chatPrompt.js` acrescenta `TRECHO_WARNINGS_INSTRUCTION` (rótulo "USO DOS TRECHOS:", 531 caracteres, fora do FORMAT_INSTRUCTION): aviso, cuidado, espera ou conferência que a resposta trouxer dos trechos (desligar, esperar 30 segundos, esperar o fusor esfriar, conferir a voltagem, ESD) vai sem (Complemento), sem obrigar a pôr os avisos; e, se os trechos trazem a peça pedida para mais de um lugar (bandeja 1, bandejas 2/3, ADF), a resposta dá cada lugar com o seu part number, sem escolher um só (item 7; caso T5 do roteiro: E52645 "como trocar o rolo pegador" exige F2A68-67914 e RM2-5752-000CN, conferência `requiredParts`); lugar sem os passos nos trechos vai só com o part number e a sugestão de perguntar por ele (ex.: "como trocar os rolos do ADF"). No "não localizado" e no código não localizado ela não vai. No modo offline, o limite de 1000 caracteres por trecho (`offlineChunkText`) vale só para o corpo depois da marca "⋯"; o bloco "antes do serviço" aparece inteiro.

**Menu e ordem (PR de prompt):** menu vem como o manual escreve + tradução entre parênteses ("Manage Supplies (Gerenciar suprimentos)"); o `checkPortuguese` só aceita esse par quando o nome está nos trechos em contexto de menu (perto de "menu", ">", "›", "→" ou entre colchetes, como a Ricoh escreve tecla e menu) e não tem artigo em inglês (the, a, an), até 6 palavras; o `checkMenuPaths` ignora a tradução entre parênteses. Só menu leva tradução entre parênteses (causa, descrição e passo, nunca). Procedimento: passos na ordem e, no fim, os de depois do serviço (ligar, página de teste, zerar contador; o bloco "After performing service" vai no fim mesmo que venha antes nos trechos). No HP (equipamentos com mapa de peças: E52645, E62655, E826), o `part_annotate.js` anota nos trechos "Before performing service [antes do serviço]", "After performing service [depois do serviço: vai no fim da resposta]" e "Post service test [teste depois do serviço]" (`annotateServiceTitles`, idempotente; Ricoh não muda). `procedure.after` no avaliador confere os passos de depois do serviço (depois do último passo, fora do Complemento). Lista de nomes de peça copiada do trecho ("Main PCB for SOP, Sub PCB for SOP": itens juntos e na mesma ordem nos trechos, substantivo de peça, sem artigo nem particípio/gerúndio, sem parêntese) não conta como frase em inglês (`isPartNameListLine`). **Procedimento completo (PR "procedimento + µ"):** os trechos do índice se sobrepõem, e o bloco "Before performing service" (desligar, tirar o cabo; no fusor do E52645, esperar 30 minutos) às vezes fica no fim do trecho ANTERIOR. Na busca do procedimento (`procedureSearch` em `src/search.js`, só os 2 trechos da frente), quando o trecho tem "After performing service" sem "Before" antes dele, `withServiceBefore` junta na frente o bloco do trecho anterior da mesma chave (`serviceBeforeBlock`: do último "Before" até "After performing service", "Use the table below" ou o começo da sobreposição), separado pela marca `SERVICE_JOIN` ("⋯" em linha própria; "⋯" não existe no índice). Só se o "Before" for do mesmo procedimento: nenhum "Removal and replacement: … Learn" (começo de procedimento; "Removal and replacement: Fuser 757" é cabeçalho de página) entre o começo do trecho e o "After", nem entre o "Before" e o fim do trecho anterior. O `chatPrompt.js` não conta o bloco no corte de 2400 (`capChunk`) nem na comparação de repetidos (`mergeChunks`, `chunkBody`). O modo offline mostra o bloco e a marca. **Troca dentro da limpeza (PR "troca na limpeza"):** no service do E52645 os rolos das bandejas não têm "Removal and replacement"; a troca está nas seções de limpeza "Clean the Tray 1 roller and separation pad" (Step 1 Remove the roller … Step 5 Install the roller) e "Clean the Tray 2-X rollers" ("the procedure is correct for replacing the Tray 2 pickup…"). `procedureSections(key)` (`src/search.js`) acha as seções (título "Clean the …" + "Use the following procedure(s)"; passo "Step n: Clean …" e legenda "Figure n-n" não contam; o sumário não tem a frase), junta os trechos seguidos sem a sobreposição e corta no próximo título de seção. Seção de troca = tira e põe a mesma coisa ou diz "correct for replacing"; lugar pelo título (Tray 1, Tray 2-X, document feeder). Na pergunta de troca ou limpeza de ROLO (`ROLLER_GROUP_IDS` em `src/partTerms.js`; bandeja e ADF só dão o lugar, `placeOf`), sem R&R dos rolos fora das seções (E826 e E62655 têm: nada muda): com lugar na pergunta, só a seção desse lugar; sem lugar, bandeja 1 + bandejas 2-X (o ADF vai só com o número da tabela de kits, que vem logo depois). Cada seção em até 2 trechos de 2400 (o 2º com "(continuação)"). Na troca, o título vai com `SWAP_MARK` (" [troca: use os passos de tirar e pôr; pule o de limpar]", `src/chatPrompt.js`); na limpeza, sem. O modo offline tira a marca. A tabela dos kits de rolo (`kitTable`: trecho com "Kit Description" que mais cita os termos do `kit_rolos`; no E52645 o service #555) vai em toda seção de rolo das bandejas. Na troca sem lugar, a tabela começa com a linha `[LUGARES: …]` (`placesLine`, só para a IA, sem part number, montada do que foi enviado: lugares com passos e, se a tabela tem "Document feeder maintenance kit", o ADF só com o número e "não mande ao PDF: sugira perguntar 'como trocar os rolos do ADF'"); o offline a tira. T5 exige a sugestão e reprova a linha do ADF que manda ao PDF ou à aba Manuais (`forbidLine`, confere também o Complemento); T5/T6 aceitam "eixo … mola" a até 20 caracteres. "rolo"/"rolo pegador" + ADF na mesma pergunta = kit de rolos do ADF (`adfRollerGroup`). "rolo"/"rolos"/"rolete" + bandeja ou gaveta, sem outra peça na pergunta, = kit de rolos daquele lugar (`trayRollerGroup`; no HP a gaveta é da bandeja 2 em diante), só quando o manual tem a seção de rolo desse lugar (E826 e E62655 ficam como antes); "rolo de transferência" etc. ficam na peça deles. Casos T5 (sem lugar), T6 (bandeja 2) e L1 (limpeza da bandeja 1); bateria de procedimento do E52645 com alvo do corpo das seções (`alvo_por_equipamento`). `procedure.before` no avaliador: cada grupo tem que aparecer antes do passo 1 do manual (o 1º grupo do `must`), fora do Complemento (desligar a impressora/o equipamento/a máquina e tirar o cabo; "botão liga/desliga" e "Conecte o cabo" não contam). Cópia exata no `checkPortuguese`: "µ", "μ" e "mu" contam como iguais (`foldMu`). `seriesOnce` (P1, T1): mesmo número repetido para todos os modelos da série, ou a série em mais de uma linha, reprova.
- **APK** → `build.yml` gera o APK no runner; baixar em Actions → Artifacts.

Não há deploy manual. Merge na `main` é o gatilho.

### Verificar o backend em produção

```bash
curl https://manuais-hp.onrender.com/ping
curl https://manuais-hp.onrender.com/providers
# /providers retorna {"providers":["gemini","claude"]} se as keys estiverem configuradas no Render
```

---

## Nota de Portabilidade entre Contas

**O estado verdadeiro do projeto vive no GitHub.** O histórico de tarefas dentro de qualquer agente (contexto de sessão, planos locais) é efêmero e não deve ser confiado para continuidade.

### Ao trocar de conta/executor

1. Instalar o novo executor (Codex, Claude Code, Jules) na conta nova.
2. Conectar o GitHub App ao repositório `gptmaycondb/techguide-ia`.
3. Fazer `git clone` do repo.
4. Ler este arquivo (`AGENTS.md`) e o `CLAUDE.md`.
5. Verificar branches em andamento: `git branch -r | grep -v main`.
6. Continuar a partir do último commit na branch ativa — sem perda de contexto técnico.

### Antes de uma conta expirar

**Garantir que toda branch em andamento foi commitada e pushada.** Branch local não-pushada é a única coisa que se perde numa troca de conta.

```bash
git status                   # confirmar que não há alterações não-commitadas
git push -u origin <branch>  # garantir que a branch está no GitHub
```

O plano de execução atual (se houver) deve estar documentado num commit ou num issue aberto no GitHub — não em notas locais do agente.

### O que não se perde na troca

- Todo o histórico de PRs e decisões técnicas no GitHub.
- Os índices gerados (`assets/error_codes_index.json`, `assets/search_index.json`).
- O relatório de cobertura commitado (`scripts/coverage_report.json`).
- As regras de processo (este arquivo).
- Os testes e o gate de CI.

---

## Gate de CI — Resumo Técnico

O workflow `.github/workflows/quality-gate.yml` roda em todo PR para a `main` e falha se:

| Condição | Script | Exit |
|---|---|---|
| Algum teste Node falhar | `test_findability.js`, `test_providers.js`, `test_backend.js` | 1 |
| `fixable > 0` (regressão de build do índice) | `audit_index.py --fail-short` | 1 |
| Código novo no PDF ausente do índice (fora do baseline) | `audit_index.py --fail-missing` | 1 |
| `coverage_report.json` desatualizado em relação ao `error_codes_index.json` do PR | `audit_index.py --fail-missing` | 1 |
| `coverage_baseline.json` cresceu (baseline anti-carpet) | `audit_index.py --fail-missing` | 1 |

**Modo robusto (workflow_dispatch opcional):** baixa os PDFs do Google Drive com `gdown`, roda `build_index.py` + `coverage_report.py` do zero e audita a cobertura real. Mais lento, mas pega divergências que o relatório commitado poderia mascarar. Documentado para uso manual antes de releases importantes — não roda em cada PR por custo.
