# TechGuide IA — Projeto

> **Regras de processo e portabilidade entre executores:** ver `AGENTS.md`.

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

App React Native (Expo) de suporte técnico para impressoras HP e Ricoh.
Backend em `https://manuais-hp.onrender.com` — código em `backend/server.js` **neste repo**,
sincronizado automaticamente para `gptmaycondb/manuais-hp` via GitHub Action no push ao `main`.
O provedor de IA (Claude Sonnet, Claude Opus, OpenAI GPT-4o, Gemini) é selecionável
dentro do app; o backend roteia com base no campo `provider`.

**Modo online:** app faz RAG local (error_codes_index + search_index) → envia systemPrompt
montado ao backend → backend chama a IA com streaming SSE → texto aparece ao vivo no app.
**Modo offline:** app faz RAG keyword local → exibe trechos diretamente, sem IA.

## Arquitetura

```
assets/
  manuals/          ← PDFs HP E52645 (guia_e52645, cpmd_2023, service_part1-4) — bundled no app
  search_index.json ← chunks de texto para busca keyword offline (~20 MB, bundled)
  error_codes_index.json ← código → descrição do erro (~3.5 MB, ~1848 entradas)
  embeddings/       ← vetores por índice para busca semântica no backend — 11 arquivos *.json
                       (ex: e52645_guia.json, ricoh_imc3000_service.json)
                       Gerados por build_index.py --embeddings; backend baixa do GitHub no start.
backend/
  server.js         ← servidor Express completo (SSE streaming, RAG semântico/keyword,
                       providers lazy Claude/OpenAI/Gemini, /ping, telemetria)
  package.json      ← dependências + start script --max-old-space-size=460
  part_annotate.js  ← anota os part numbers dos trechos com os modelos (mapa abaixo) e, na série,
                       os grupos de modelos ("[não é deste equipamento]") + 1 linha da série no começo
                       (a ÚNICA regra de série: saiu do FORMAT_INSTRUCTION; ver AGENTS.md → "Série")
  part_models.json  ← mapa "part number → modelos" GERADO por scripts/build_part_models.mjs
                       (ver AGENTS.md → "Mapa part number → modelos"); o sync leva os dois ao Render
.github/
  workflows/
    sync-backend.yml← push ao main com mudança em backend/ → atualiza manuais-hp via GitHub API
                       Requer secret MANUAIS_HP_TOKEN (fine-grained PAT, write em manuais-hp)
    deploy-web.yml  ← publica o site no GitHub Pages DEPOIS do build.yml dar certo, no mesmo
                       commit (só push na main e commit ainda no topo; ver AGENTS.md item 10)
    build.yml       ← build do APK Android (expo prebuild + gradlew assembleRelease: bundle
                       Hermes, libs de release, assinado com o debug.keystore do template —
                       mesma chave dos APKs anteriores). O passo "Verify APK" falha o build se
                       a chave (SHA-256 fac61745…3b9c), o package, o Hermes ou o não-debuggable mudarem.
                       Usa `npm ci` (PR #16) — intencional. Se o build falhar com erro de sync
                       entre package.json e package-lock.json, a correção é sincronizar o lock
                       (npm install local + commitar o lock junto da mudança que o originou).
                       NUNCA rebaixar para `npm install` no CI — isso já foi feito (dc47c1a2) e
                       escondeu uma dívida de lockfile no main por meses.

### Checklist de release — smoke test obrigatório antes de distribuir o APK

Todo APK gerado deve passar este smoke test **no device** antes de ser distribuído.
Testes em Node (test_findability.js) não cobrem a experiência real — esta checklist
pegou um bug de gate booleano (foundInManual=false) que ficou invisível por meses
(fix: claude/fix-found-in-manual-gate).

**5 buscas padrão — todas devem exibir o selo "● Manual":**

| Query | Modelo | Resultado esperado |
|---|---|---|
| `66.80.03` | HP E52645 | Selo "● Manual"; chunk cpmd com "Stapler malfunction" |
| `13.B9.A1` | HP E52645 | Selo "● Manual"; chunk cpmd com "Fuser jam" |
| `13.83.F0` | HP E62655 | Selo "● Manual"; chunk e62655_cpmd/service |
| `SC816-11` | Ricoh (qualquer) | Selo "● Manual"; chunk service com descrição SC816 |
| `SC544-00` | Ricoh (qualquer) | Selo "● Manual"; chunk service com "fusing unit" |

**1 busca em modo avião (offline):**
Buscar `66.80.03` no E52645 com Wi-Fi desligado → deve exibir o chunk do cpmd
diretamente (não "Nenhum resultado encontrado").

Se qualquer item falhar: não distribuir; abrir issue com query, modelo e selo observado.

scripts/
  build_index.py    ← indexador v2; reprocessa todos os PDFs
src/
  data.js           ← manuais, AI_PROVIDERS (lista de provedores), API_URL, DEFAULT_PROVIDER
  search.js         ← searchManual(), searchManualForChat() (busca do chat, com peças; no procedimento junta o bloco
                       "Before performing service" do trecho anterior — ver AGENTS.md → "Procedimento completo"; o Detailed devolve
                       a evidência do selo — ver AGENTS.md → "Selo"), searchErrorCode(),
                       hasRelevantContent(), MANUAL_INDEX_MAP
  partTerms.js      ← dicionário de peças POR MARCA (fonte única: app, site, avaliador; HP com o levantamento
                       completo do E52645, grupos "proposto"); ver AGENTS.md → "Busca de peças e dicionário"
  partPattern.js    ← padrão de part number GERADO por scripts/build_part_models.mjs (não editar)
  semanticCache.js  ← SEMANTIC_ENABLED = false (semântica no aparelho desligada) + apagar o modelo baixado
  ChatScreen.js     ← fluxo de chat; monta contexto e chama API (usa ScrollView, não FlatList)
  onboarding.js     ← textos e passos do tutorial (1ª vez por usuário; "Ver tutorial" no menu)
  tutorialPlatform(.web).js← passo 4 e chave do visto por plataforma (site: hash do e-mail)
  TutorialAssistant.js← assistente do tutorial (só aparece com o tutorial aberto; sem dicas)
  userData(.web).js← conversa e favoritos por usuário (site: só na aba sem "Manter conectado")
  tutorialLayout.js ← posição do balão/assistente pela janela ATUAL (função pura, testada)
  DrawerContent.js  ← drawer lateral; inclui seletor de modelo de IA (modal)
.claude/
  settings.json     ← hooks (SessionStart, PreToolUse, PostToolUse)
  hooks/
    session-start.sh← instala npm deps em sessões remotas (Claude Code on the web)
  skills/           ← 11 skills /auditoria /novo-modelo /reindexar /contexto
                       /buscar-erro /status-indices /checar-modelo /ver-diff
                       /debug-busca /atualizar-docs /criar-pr
```

## Como adicionar um novo modelo

### 1. Registrar o manual em `src/data.js`
> **Onde registrar:** modelos **HP** entram em `MANUALS`; modelos de **outras marcas**
> (Ricoh, Canon, etc.) entram em `MANUALS_RICOH`. `ALL_MANUALS` junta os dois e a
> WelcomeScreen deriva o picker por marca automaticamente — não há lista de marcas
> hardcoded para editar.

Cada manual precisa de:
- `id` único (ex: `'canon_ir2630'`)
- `brand` (ex: `'canon'`)
- `indexKey` — chave primária no search_index.json (ex: `'canon_ir2630_guia'`)
- `searchKeys` — array de todos os índices consultados na busca (ex: `['canon_ir2630_guia', 'canon_ir2630_service']`)
- `topics` — perguntas sugeridas por perfil (user/tech); aparecem como "Sugestões de pesquisa"
- `prompts` — instruções de sistema por perfil (user/tech)

Também adicionar uma entrada do modelo em `BRAND_GROUPS` (usado pela ManualsScreen para
download dos PDFs) com os links do Google Drive.

### 2. Adicionar PDFs em `scripts/build_index.py`
No dicionário `PDF_SOURCES`, adicionar:
```python
'canon_ir2630_service': [Path('/tmp/canon_ir2630_service.pdf')],
'canon_ir2630_guia':    [Path('/tmp/canon_ir2630_guia.pdf')],
```
Se a marca usa formato de código de erro diferente (ex: Canon `Exxx`, Kyocera `C-xxxx`),
adicionar um parser dedicado similar a `extract_ricoh_sc_sections()` ou
`extract_hp_errors_from_cpmd()`.

**Codes de erro do service:** adicionar também um bloco em `build_error_codes_index()`
para o service do modelo (espelhe o bloco "Ricoh MP C3004/3504 Service Manual").
Os parsers Ricoh SC são parametrizados por `service_key` — passe a chave do modelo
(ex.: `extract_ricoh_sc_sections(text, 'ricoh_mpc3004_service')`) para que os códigos
SC fiquem atribuídos ao índice correto e não ao IM C3000.

> **Atenção — formato dos códigos SC Ricoh:** diferentes service manuals usam formatos
> distintos. O IM C3000/3500 usa `SC20200` (sem separador), o MP C3004/3504 usa `SC285-00`
> (com hífen). O regex `RICOH_SC_RE` em `build_index.py` já cobre ambos (`-?` opcional).
> Ao adicionar um novo modelo Ricoh, **verifique o formato** antes de assumir que a extração
> funcionou — rode o script e confira se o log exibe contagem de SC codes maior que zero.

### 3. Mapear índices em `src/search.js`
Adicionar as chaves do modelo em `MANUAL_INDEX_MAP` (id do manual → índice primário,
e cada índice apontando para si mesmo). **O `id` do modelo também deve ter entrada**
(ex: `'mfpe52645': 'e52645_guia'`) — sem isso o ChatScreen cai no fallback `indexKey`.
Ex:
```javascript
'canon_ir2630':         'canon_ir2630_guia',
'canon_ir2630_guia':    'canon_ir2630_guia',
'canon_ir2630_service': 'canon_ir2630_service',
```

### 4. Reindexar
```bash
# Colocar os PDFs nas paths configuradas, depois:
python3 scripts/build_index.py
```

### 5. Roteamento de busca (já data-driven)
O `ChatScreen.js` usa `manual.searchKeys` diretamente — **não precisa editar o ChatScreen**.
Basta declarar `searchKeys` no `data.js`.
```javascript
// ChatScreen.js — roteamento data-driven
const searchKeys = (manual.searchKeys && manual.searchKeys.length
  ? manual.searchKeys
  : [primaryKey]).filter((v, i, a) => a.indexOf(v) === i);
```

A busca de erro passa **todas as keys do modelo** para `searchErrorCode`:
```javascript
// searchErrorCode recebe todas as keys do modelo — cobre cpmd + service + guia.
// Isolamento cross-model preservado: filtro pelas keys do modelo, não por uma key única.
const errorChunks = searchErrorCode(q, searchKeys);
```
`searchErrorCode` aceita `indexKey` como `string` (key única) **ou** `string[]` (array de keys).
Isso garante que códigos HP indexados sob `cpmd` sejam encontráveis para o E52645 e que
consultas Ricoh não retornem resultados de outro modelo. **Não é necessário editar o ChatScreen**
para novos modelos — basta declarar `searchKeys` correto no `data.js`.

> **⚠ Não "simplificar" de volta para uma key única.** O código do ChatScreen sempre
> percorreu todas as keys via `flatMap`; a documentação anterior descrevia uma derivação
> `searchKeys.find(...)` que nunca foi o comportamento real. O fix (PR-2) moveu a semântica
> multi-key para dentro de `searchErrorCode` (parâmetro `string | string[]`) e a cobriu com
> testes no `test_findability.js` — agora é a única fonte de verdade. O isolamento
> cross-model é garantido pelo filtro com as keys **do modelo**, não por key única.

> **Dicas por equipamento não existem mais** (removidas: o assistente aparece só no tutorial).
> Adicionar um modelo não exige texto de dica.

---

## Manuais somente-consulta (download, sem busca no chat)

A aba **Manuais** (`BRAND_GROUPS` em `src/data.js`) e a **busca do chat** (`MANUALS` /
`MANUALS_RICOH` + `searchKeys` + `search_index.json`) são **estruturas desacopladas**.
Para disponibilizar um PDF **apenas para download/consulta** (sem influenciar as respostas
do chat), adicione-o **somente** em `BRAND_GROUPS` — nunca em `MANUALS`/`searchKeys` nem
no índice. Não é preciso reindexar nem tocar em `search.js`/`build_index.py`.

Cada manual em `BRAND_GROUPS` precisa de: `id`, `title`, `subtitle`, `desc`, `color`,
`icon`, `tags`, `url`, `localName`, `size`. A `url` é o link direto do Drive no formato
`https://drive.usercontent.google.com/download?id=<FILE_ID>&export=download&confirm=t`.
Sem `url`, o card aparece como "⏳ Em breve".

> **Convenção:** todo manual Ricoh nomeado **"Parts Catalog"** é **somente consulta** —
> entra apenas em `BRAND_GROUPS` (grupo Ricoh), nunca em `searchKeys`/índice.

> **Verificação de URL:** ao trocar ou corrigir um Drive ID em `BRAND_GROUPS`, confirme
> que o ID correto abre o arquivo esperado antes de commitar. Exemplo rápido:
> `curl -sI "https://drive.usercontent.google.com/download?id=<FILE_ID>&export=download&confirm=t" | grep -i content-disposition`
> O `filename=` retornado deve bater com o título do card.
> Ao corrigir um ID errado, **bumpar o `localName`** (ex: `_v2`) para invalidar o cache
> de usuários que já baixaram o arquivo incorreto.

---

## App e web (mesmo código)

> Regras completas em `AGENTS.md` → "10. App e web sempre juntos". Resumo: diferença por
> plataforma só em `.web.js`; nada de `Platform.OS === 'web'`; timers sempre por `src/timers.js`;
> relatório de PR que mexe no app mostra os dois lados (suítes + export Android + smoke web) e diz
> o que ficou diferente.
>
> **Publicação:** o site (`https://gptmaycondb.github.io/techguide-ia/`) sai pelo `deploy-web.yml`
> depois do APK, no mesmo commit. O menu dos dois mostra "Versão 1.x · <commit>" (`src/appVersion.js`).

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

---

## Avaliação com o Gemini real e bloqueio de rede

> Regras completas em `AGENTS.md` → itens 11 e 12. Resumo: `eval-gemini.yml` avalia as respostas
> reais do Gemini (roteiro de 18 perguntas; 33 pelo botão) e comenta no PR, sem bloquear o merge.
> Só roda quando muda o que vai para a IA. A chave fica só no environment `gemini-eval`. Todo teste
> que roda o `server.js` real carrega antes o `scripts/e2e/netblock.cjs`; só a avaliação libera
> `generativelanguage.googleapis.com`.

---

## Decisões arquiteturais

### ChatScreen usa ScrollView (não FlatList)
O `FlatList` foi substituído por `ScrollView` + `map()` para habilitar seleção de texto
nativa (`<Text selectable>`). O `FlatList` tem um responder interno que intercepta o
long-press antes de ele chegar ao `Text`, impedindo a seleção. A `ScrollView` não tem
esse conflito. Auto-scroll funciona via `onContentSizeChange → scrollToEnd()`.

### Assistente só no tutorial
O assistente (`src/TutorialAssistant.js`) aparece **só** com o tutorial aberto: na 1ª vez de
cada usuário (flag `tg_onboarding_done_<email>` no app; no site, `tg_onboarding_done_h_<hash do e-mail>`) e quando o usuário toca em **"Ver tutorial"**
no menu. Fechar (✕ ou "Pular") ou concluir grava o visto; não reabre sozinho (nem ao recarregar
o site, nem em novo login). Não há dicas nem bolha arrastável.
As posições usam `useWindowDimensions()` a cada renderização (`src/tutorialLayout.js`). **Nunca**
guardar `Dimensions.get('window')` no carregamento do módulo: no site a janela muda depois
(redimensionar, barra do navegador, teclado) e as medidas antigas erravam o alvo — foi a causa
do "não fecha" da bolha antiga no site.

### MANUAL_INDEX_MAP — todo id de modelo deve ter entrada
`src/search.js` → `MANUAL_INDEX_MAP`: além das chaves de índice (`e52645_guia` etc.),
o `id` de cada modelo também precisa de entrada (`'mfpe52645': 'e52645_guia'`).
Sem isso, `ChatScreen` usa `manual.indexKey` como fallback — funciona, mas é frágil.

### Seletor de provedor de IA
`src/data.js` exporta `AI_PROVIDERS` (lista fixa) e `DEFAULT_PROVIDER = 'claude'`.
O `App.js` mantém o estado `provider`, carregado do AsyncStorage (`tg_provider`) no mount.
O `DrawerContent` exibe um botão "Modelo de IA" no rodapé que abre um modal com a lista.
Ao escolher, a seleção é salva no AsyncStorage e passa como campo `provider` no corpo do
`POST /chat`. O backend roteia para o SDK correspondente e normaliza a resposta para
`{ content: [{ text }] }` — o único formato que o app aceita.

Provedores disponíveis:

| id | Modelo | Chave no Render |
|----|--------|----------------|
| `claude` (padrão) | claude-sonnet-4-6 | `ANTHROPIC_API_KEY` |
| `claude-opus` | claude-opus-4-8 | `ANTHROPIC_API_KEY` |
| `openai` | gpt-4o | `OPENAI_API_KEY` |
| `gemini` | gemini-1.5-pro | `GEMINI_API_KEY` |

Para adicionar um novo provedor: adicionar entrada em `AI_PROVIDERS` (`src/data.js`) e
adicionar o handler `callXxx()` + caso no `if/else` do `app.post('/chat')` em `backend/server.js`
(o sync automático cuida de enviar para `manuais-hp`).

### Histórico de conversa persistente
`App.js` salva `allMessages` com chave `tg_messages_${authEmail}` (app; no site, `tg_messages_h_<hash>`):
- Carregado no init (após `restoreSession`)
- Salvo com debounce de 800 ms a cada mudança de `allMessages`
- Cap de 30 mensagens por manual (prune automático antes de salvar)
- Limpo no logout (`removeUserData`)
- Isolado por usuário (chave inclui o e-mail; no site, hash do e-mail)
- Leitura e gravação por `src/userData.js` (app: AsyncStorage) / `src/userData.web.js` (site: sem
  "Manter conectado", só no `sessionStorage` — some ao fechar a aba; com, `localStorage`)

### Mensagens de erro amigáveis
`src/ChatScreen.js` → função `friendlyError(err)` (antes do componente):
- `AbortError` → "Tempo limite excedido. Servidor iniciando — tente novamente em 30s."
- `*_API_KEY` no message → instrução específica por provedor
- `Failed to fetch` / `Network request failed` → "Sem conexão com o servidor."
- `Resposta vazia` / `Resposta invalida` → mensagens descritivas
- Erros entram como bolha com `isError: true` (fundo vermelho escuro)

### Keepalive e detecção de online
`App.js` — `wakeUpServer()` e `checkOnline()` usam `GET https://manuais-hp.onrender.com/ping`:
- `checkOnline` considera online qualquer `status < 500` (404 de server antigo sem `/ping`
  não derruba o app — só timeout ou erro de rede setam offline)
- Timer de 10 s com `AbortController`; timer é cancelado (`clearTimeout`) se fetch responder
- Keepalive externo: cron-job.org → `GET /ping` a cada 10 min (previne hibernação Render free)
- Botão "OFF/ON" no header chama `wakeUpServer()` + `checkOnline()` manualmente

### Streaming SSE no modo online
`src/ChatScreen.js` usa `XMLHttpRequest` (não `fetch`) para suportar streaming em React Native:
- Header `Accept: text/event-stream` sinaliza ao backend que o app aceita SSE
- `xhr.onprogress` parseia linhas `data: {...}` incrementalmente via `responseText.slice(lastIndex)`
- Primeiro `delta` recebido → `setLoading(false)` (spinner some, texto começa a aparecer)
- `streaming: true` na mensagem → cursor `▌` visível até o evento `done`
- `xhr.onload` com `!doneReceived` → fallback JSON puro (backward compat)
- `max_tokens: 3072` — cabe procedimentos completos (passo a passo longo). Era 1024,
  que truncava respostas detalhadas no meio.

### Retry automático no ChatScreen (`startRequest`)
Toda a lógica XHR está encapsulada em `startRequest(attempt)` (chamada com `startRequest(1)`):
- `xhr.onerror` com `attempt < 2` → aguarda 1200 ms e chama `startRequest(attempt + 1)`
- Retry é seguro porque `onerror` significa que o request **nunca chegou ao servidor**
  (sem risco de processar a mesma query duas vezes)
- Na segunda tentativa, se `onerror` novamente → exibe "Sem conexão com o servidor."
- Resolve o erro de conexão falsa ao retornar de background (Android stale network)

### Reconexão ao voltar do background (AppState)
`App.js` registra `AppState.addEventListener('change', handler)` no mount:
- Quando estado muda para `'active'` (app volta ao foreground) → chama `wakeUpServer()` + `checkOnline()`
- Combinado com o retry de `startRequest`, elimina o "Sem conexão" falso após minimizar o app
- `sub.remove()` no cleanup do `useEffect` evita listener duplicado

### Timeout de inatividade (não timeout total)
`src/ChatScreen.js` → `armTimeout()`: o limite de 60 s é de **inatividade**, não de
duração total. `armTimeout()` faz `clearTimeout` + novo `setTimeout(60s)` e é chamado:
- uma vez antes do `xhr.send` (cold-start: 60 s para o 1º token)
- no início de cada `xhr.onprogress` (reinicia a contagem a cada chunk recebido)

Assim respostas longas completam por mais que demorem, desde que os tokens continuem
fluindo (gap < 60 s). Se o servidor travar de verdade (60 s sem chunk), `xhr.abort()`
dispara e vira bolha de erro "Tempo limite excedido…". `onload`/`onerror`/`done`
cancelam o timer com `clearTimeout`.

> **Por que não timeout total fixo?** Com `max_tokens` alto, uma resposta legítima pode
> levar mais de 60 s de geração. Um timeout total a abortaria no meio; o de inatividade não.

### key={chatKey} no ChatScreen
`App.js` passa `key={chatKey}` para `<ChatScreen>`. Isso força o React a remontar
o componente quando o manual muda, resetando todo o estado local (`loading`, scroll, etc.).
Sem o `key`, trocar de manual com uma requisição em andamento deixava o input bloqueado.

### searchErrorCode — contrato multi-key
`src/search.js` → `searchErrorCode(query, indexKey: string | string[])`: filtra por todas
as keys do modelo ativo; sem resultado cross-model (um usuário Ricoh não recebe HP e
vice-versa). O ChatScreen sempre percorreu todas as keys do modelo; o PR-2 consolidou a
semântica dentro da função (Set-filter por array) e adicionou dedup interno, tornando o
comportamento testável via `test_findability.js`.

### Regra de processo: ANTES/DEPOIS em checkpoint vem do git, não da documentação

Todo ANTES/DEPOIS apresentado em checkpoint ou revisão de PR deve derivar de
`git show <hash> -- <arquivo>` ou leitura direta do arquivo com o hash confirmado —
**nunca da documentação**. O CLAUDE.md é mapa, não território; discrepâncias entre
o mapa e o código real levam a análises falsas e fixes para problemas inexistentes.
Esta regra emergiu de um episódio desta sessão em que o CLAUDE.md descrevia uma
derivação `searchKeys.find(...)` que nunca existiu no código.

### Skills e Hooks
`.claude/skills/` — 11 skills invocadas manualmente com `/nome` na sessão do Claude Code.
`.claude/settings.json` — 3 hooks automáticos:
- `SessionStart`: instala npm deps + exibe lista de skills
- `PreToolUse(Bash, git push*)`: lembra de rodar `/auditoria`
- `PostToolUse(Bash, build_index.py)`: exibe contagem de chunks após reindexar

---

## Modo online vs offline (RAG)

O `ChatScreen.js` bifurca o fluxo com base em `isOnline` (prop do `App.js`):

### Modo online (padrão quando servidor disponível)
O app sempre faz o RAG **localmente** antes de chamar o backend:
1. `searchErrorCode(q, serviceKey)` → `error_codes_index.json` (bundled, 1848 entradas)
2. `searchManual(q, k, 3)` para cada `k` em `manual.searchKeys` → `search_index.json`
3. Monta `systemPrompt = manual.prompts[mode] + contextBlock` com os trechos

Depois envia para `POST /chat` usando **contrato legado**:
```json
{ "system": "<systemPrompt completo com trechos>", "messages": [...histórico + query],
  "max_tokens": 3072, "provider": "claude" }
```
O backend apenas chama a IA com o prompt recebido — **não refaz RAG**.
O `foundInManual` é calculado localmente e usado no selo "● Manual" vs "⚠ Resposta geral".

> **Por que contrato legado (não `{systemBase, query, manualId}`)?**
> O backend não tem `error_codes_index.json` — só os embeddings do `search_index.json`.
> Se o app delegasse a busca ao backend, consultas de código SC/49.xx retornariam
> alucinações (o backend achava chunks irrelevantes e a IA inventava a resposta).
> Enviar o `systemPrompt` já montado garante que o `error_codes_index.json` bundled
> seja sempre consultado, independente do que o backend tenha disponível.

A resposta chega em **SSE streaming** (`text/event-stream`):
- Cada chunk: `data: {"type":"delta","text":"..."}` → texto aparece ao vivo no app
- Fim: `data: {"type":"done","foundInManual":true}`
- Fallback automático: se o backend não suportar SSE, o app aceita JSON puro

### Modo offline (`!isOnline`)
O app exibe os trechos do RAG local diretamente, sem chamar a IA:
- `searchErrorCode(q, serviceKey)` → `error_codes_index.json` bundled
- `searchManual(q, k, 3)` para cada chave em `manual.searchKeys`
- Mensagem: "Modo offline — Trechos encontrados: ..." ou "Nenhum resultado encontrado"

### Contrato legado vs novo no backend
O backend aceita dois formatos:
- **Legado** (`system + messages`) — usado pelo app atual; backend usa o prompt como recebido
- **Novo** (`query + systemBase + manualId + history`) — backend faz RAG semântico próprio
  (útil quando `SEMANTIC_SEARCH=1` e `error_codes_index.json` não é necessário)
O discriminador é `isNew = !!req.body.query`.

---

## Busca semântica (embeddings)

> **No app/site: desligada** (`src/semanticCache.js` → `SEMANTIC_ENABLED = false`). O chat usa a busca por
> palavra + dicionário de peças (`searchManualForChat`); o app não baixa o modelo e apaga o que já baixou.
> O texto abaixo descreve o caminho do servidor (não usado pelo app: contrato legado) e a geração dos arquivos.

**Modelo:** `paraphrase-multilingual-MiniLM-L12-v2` — 384 dimensões, suporta português,
sem API key. Usado tanto para gerar (Python) quanto para embedar queries (Node.js).

### Geração dos embeddings (uma vez, localmente)
```bash
pip install sentence-transformers
python3 scripts/build_index.py --embeddings
# Gera embeddings_index.json (~62 MB, em .gitignore)
```
Depois fatiar por índice e commitar em `assets/embeddings/`:
```bash
# (feito automaticamente via script Python no setup)
# Arquivos: assets/embeddings/{key}.json — um por índice, ~1-18 MB cada
git add assets/embeddings/
git commit -m "feat: embeddings semanticos"
```

### Como o backend carrega
1. Ao iniciar, baixa cada `assets/embeddings/{key}.json` do raw.githubusercontent
   (sequencial para evitar pico de memória)
2. Vetores armazenados como `Float32Array` (fora do heap V8)
3. Na query: embeda com `@xenova/transformers` (modelo int8 quantized, ~30 MB)
4. Ranqueia chunks por similaridade de cosseno e retorna os top-5

### Limites de memória no Render free (512 MB)
- `package.json` do backend usa `--max-old-space-size=460 --expose-gc`
- Carga sequencial dos índices para evitar pico paralelo
- Se ainda houver OOM: setar `SEMANTIC_SEARCH=0` nas env vars do Render →
  servidor usa keyword search nos mesmos embeddings (só campo `t`, sem vetores)
  e sobe sem carregar o modelo pesado

### Variável de ambiente do backend
| Var | Padrão | Efeito |
|-----|--------|--------|
| `SEMANTIC_SEARCH` | `1` | `0` = desliga modelo, usa keyword search |
| `ANTHROPIC_API_KEY` | — | Obrigatória para Claude funcionar |
| `OPENAI_API_KEY` | — | Opcional (provedor OpenAI) |
| `GEMINI_API_KEY` | — | Opcional (provedor Gemini) |
| `GEMINI_LIST_MODELS` | `1` | `0` = pula o ListModels do início (a avaliação automática usa; produção não precisa definir). A chave vai no cabeçalho `x-goog-api-key`, nunca na URL |

**Todos os providers são instanciados lazy** (dentro de `callXxx()`), não no topo do
arquivo — evita crash no start quando `OPENAI_API_KEY`/`GEMINI_API_KEY` não estão
configuradas. Apenas `ANTHROPIC_API_KEY` é necessária para o app funcionar normalmente.

---

## Melhorias planejadas (não implementadas)

> **Já implementadas nesta sessão** (não repetir aqui): histórico persistente,
> erros amigáveis, RAG semântico no backend, keepalive `/ping`, telemetria JSON,
> embeddings `paraphrase-multilingual-MiniLM-L12-v2`, `SEMANTIC_SEARCH` flag,
> SSE streaming, `max_tokens: 3072`, `searchErrorCode` contrato multi-key com dedup,
> `key={chatKey}` no ChatScreen, contrato legado (RAG local no app), AppState listener,
> retry automático (`startRequest`), fix URLs E52645 invertidos + `localName` `_v2`,
> normalização `O→0` em extração HP, subcódigos inline `●` (Lote 1 — famílias 66.80,
> 13.B9, 33.05, 80.03, 13.B2; +203 códigos HP E52645/E62655; lookahead para ação
> herdada; sync guard no test_findability.js), gate de cobertura com baseline de
> dívida (`coverage_baseline.json`) e proteção anti-carpet.
> `search_index.json` off-bundle continua **deferido** — necessário para modo offline.

### A) `scripts/sources.json` — configuração de PDFs externalizada
Em vez de hardcodar `PDF_SOURCES` em `build_index.py`, ler de um JSON:
```json
{
  "canon_ir2630_service": {
    "paths": ["/tmp/canon_ir2630_service.pdf"],
    "parser": "generic",
    "error_prefix": "E"
  },
  "kyocera_ta3212": {
    "paths": ["/tmp/kyocera_ta3212.pdf"],
    "parser": "kyocera",
    "error_prefix": "C-"
  }
}
```
O indexador leria esse arquivo e escolheria o parser correto por `"parser"`.

### B) Tips de placeholder do chat filtradas por marca
O array `TIPS[]` exibido como sugestão na barra de input do `ChatScreen.js` ainda é genérico.
Para múltiplas marcas, organizar por brand e filtrar pelo manual ativo:
```javascript
const TIPS_BY_BRAND = {
  hp:     ['💡 "Como resolver erro 50 no E52645?"', ...],
  ricoh:  ['💡 "O que significa SC 543?"', ...],
  generic:['💡 "Digite o código de erro para diagnóstico"', ...],
};
const TIPS = TIPS_BY_BRAND[manual.brand] || TIPS_BY_BRAND.generic;
```

---

## Parsers de erro por marca (referência)

| Marca   | Formato de código                  | Parser atual       |
|---------|------------------------------------|--------------------|
| HP      | `49.XX.YZ` (espaço **ou** `:` colado, ex `53.B0.01:`) | `extract_hp_errors_from_cpmd()` |
| Ricoh   | `SC20200` / `SC285-00` (hífen) / `681**` (curinga, sem `SC`) | `extract_ricoh_sc_sections()` + `extract_ricoh_condition_table()` |
| Canon   | `Exxx`, `Fxxx`                     | ⚠ não implementado |
| Kyocera | `C-xxxx`                           | ⚠ não implementado |
| Xerox   | `xxx-xxx`                          | ⚠ não implementado |

> **Ricoh — dois formatos SC:** o IM C3000/3500 usa `SC20200` (sem separador); o MP C3004/3504
> usa `SC285-00` (com hífen). O `RICOH_SC_RE` atual cobre ambos com hífen opcional (`-?`).
> Ambos os parsers (`extract_ricoh_sc_sections` e `extract_ricoh_sc_groups`) são
> parametrizados por `service_key` — sempre passe a chave do modelo para que os códigos
> fiquem atribuídos ao índice correto no `error_codes_index.json`.

> **Ricoh — tabela "Service Call Conditions" (`extract_ricoh_condition_table`):** alguns SC só
> aparecem nessa tabela **sem o prefixo `SC`** (ex: `681-12`, `912-00`) e usam um bloco de
> solução curinga `681**`. O `RICOH_SC_RE` (que exige `SC`) os perdia inteiros — SC681/SC682
> (toner / TD sensor ID chip, 32 subcódigos cada) e SC912 (External controller error). Esse
> parser captura as linhas `\d{3}-\d{2}` + descrição, anexa o bloco de solução curinga da base,
> e filtra ruído exigindo ao menos uma minúscula na descrição. Roda **depois** das seções
> completas, então só agrega (entries longos vêm primeiro na busca).

> **Ricoh — corte de fim de seção (`SECTION_BOUNDARY_RE`):** quando a próxima seção usa cabeçalho
> curinga (`SC816-**`) ou marcador de capítulo (`6.10 SERVICE CALL 816-899`), o `RICOH_SC_RE`
> não a reconhece como delimitador e a seção anterior "vaza" 3000 chars, engolindo texto de
> navegação que `finalize_error_index` descartaria como índice remissivo (era o caso do
> SC792-00 do MP C3004). O `extract_ricoh_sc_sections` agora trunca nesse limite.

> **HP — delimitador `:` colado:** o `SECTION_START` aceita espaço **ou** `:` após o código.
> A base 53 (e 42/60/65/80 parciais) usa `53.B0.01:` sem espaço, que o padrão antigo (só `\s+`)
> descartava. Sem isso, toda a família 53.XX.YZ ficava impesquisável no E52645 e E62655.

Para adicionar um parser novo, seguir o padrão de `extract_ricoh_sc_sections()`:
regex que captura o código + seção de texto até o próximo código.

---

## Manuais atuais indexados

| Key                      | Fonte                                        | Chunks |
|--------------------------|----------------------------------------------|--------|
| `e52645_guia`            | `assets/manuals/guia_e52645.pdf` (bundled)   | 166    |
| `cpmd`                   | `assets/manuals/cpmd_2023.pdf` (bundled)     | 300    |
| `service`                | `assets/manuals/service_part1-4` (bundled)   | 615    |
| `ricoh_imc3000_guia`     | `/tmp/ricoh_guia.pdf` (Google Drive)         | 218    |
| `ricoh_imc3000_service`  | `/tmp/ricoh_service.pdf` (84 MB, Drive)      | 1763   |
| `ricoh_imc3000_parts`    | `/tmp/ricoh_parts.pdf` (Google Drive)        | 10     |
| `e62655_guia`            | `/tmp/e62655_guia.pdf` (Google Drive)        | 160    |
| `e62655_cpmd`            | `/tmp/e62655_cpmd.pdf` (Google Drive)        | 316    |
| `e62655_service`         | `/tmp/e62655_service.pdf` (71 MB, Drive)     | 1094   |
| `ricoh_mpc3004_guia`     | `/tmp/ricoh_mpc3004_guia.pdf` (7 MB, Drive)  | 161    |
| `ricoh_mpc3004_service`  | `/tmp/ricoh_mpc3004_service.pdf` (61 MB, Drive) | 1213 |

> Os PDFs Ricoh e E62655 estão no Google Drive (IDs em `src/data.js` → `BRAND_GROUPS`).
> Para reindexar, baixar para `/tmp/` com os nomes acima antes de rodar o script.

## Reindexar do zero

```bash
# 1. Baixar PDFs que não estão bundled (Ricoh e HP E62655) para /tmp/
#    IDs do Google Drive estão em src/data.js → BRAND_GROUPS
#    Exemplo com gdown:
#      gdown "https://drive.google.com/uc?id=<FILE_ID>" -O /tmp/<nome>.pdf

# HP E62655
# gdown "https://drive.google.com/uc?id=1nReLfTlkWvTXU8JEdUNnkqrYZ_kNEdG8" -O /tmp/e62655_guia.pdf
# gdown "https://drive.google.com/uc?id=1PKE-eD_-Ixk5vfC9ANb45nyDlHiJbcDf" -O /tmp/e62655_cpmd.pdf
# gdown "https://drive.google.com/uc?id=1hg-Ji4DNHCQXu2y1w5pO9cOj3oD-NsaJ" -O /tmp/e62655_service.pdf

# Ricoh IM C3000 (ver IDs em src/data.js → ricoh_imc3000_group)

# Ricoh MP C3004/3504 (Parts Catalog = somente consulta, NAO indexar)
# gdown "https://drive.google.com/uc?id=1NbV4S5IIX5e8wX4spY2TciXzfhdYy-rC" -O /tmp/ricoh_mpc3004_guia.pdf
# gdown "https://drive.google.com/uc?id=1ylExuQ9rQJsi25u4VEhnSb1BG05l05QA" -O /tmp/ricoh_mpc3004_service.pdf

# 2. Rodar o indexador
python3 scripts/build_index.py

# 3. (Opcional) Gerar embeddings semânticos — requer sentence-transformers
pip install sentence-transformers
python3 scripts/build_index.py --embeddings
# Gera embeddings_index.json (~62 MB, em .gitignore)
# Depois fatiar por índice:
python3 -c "
import json, os
os.makedirs('assets/embeddings', exist_ok=True)
idx = json.load(open('embeddings_index.json'))
for k, v in idx.items():
    json.dump({k: v}, open(f'assets/embeddings/{k}.json','w'), ensure_ascii=False, separators=(',',':'))
    print(k)
"

# 3b. Regenerar relatório de cobertura (requer PDFs em /tmp)
python3 scripts/coverage_report.py

# 4. Verificar gate de qualidade + cobertura
python3 scripts/audit_index.py --fail-short --fail-missing
# Saída esperada:
#   "X pendente(s) de triagem (baseline) | 0 novos — gate OK."
# Se houver códigos NOVOS (regressão), gate sai 1 — corrigir antes de commitar.
# Para remover um código resolvido do baseline: editar coverage_baseline.json,
# reduzir 'total' em 1 e remover da lista do service_key. O arquivo só pode encolher.

# 5. Commitar os índices gerados
git add assets/search_index.json assets/error_codes_index.json assets/embeddings/ \
        scripts/coverage_report.json scripts/coverage_baseline.json
git commit -m "chore: reindexar manuais"
git push
```
