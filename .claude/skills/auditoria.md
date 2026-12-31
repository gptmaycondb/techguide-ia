# /auditoria — Checklist Pré-Merge

Execute esta auditoria **antes de qualquer merge para main**. Verifica consistência
entre os arquivos do projeto e cobertura dos índices.

## Instruções

Leia os arquivos a seguir e execute cada item do checklist. Gere um relatório final
com ✅ PASSOU / ⚠️ AVISO / ❌ ERRO para cada item. Se houver qualquer ❌, corrija
antes de aprovar o merge.

---

## 1. src/data.js — Consistência dos registros

- [ ] Todos os modelos em `MANUALS` (HP) e `MANUALS_RICOH` têm `searchKeys` definido
- [ ] `indexKey` de cada modelo está incluído em seu próprio `searchKeys`
- [ ] Para modelos Ricoh com service manual: `searchKeys` inclui a chave `*_service`
     (necessário para o `serviceKey` do ChatScreen funcionar corretamente)
- [ ] Todos os modelos têm entrada correspondente em `BRAND_GROUPS`
- [ ] Nenhum `url` em `BRAND_GROUPS` aponta para ID de Drive incorreto ou de outro modelo

---

## 2. src/search.js — MANUAL_INDEX_MAP

- [ ] Todo `id` em `ALL_MANUALS` tem entrada em `MANUAL_INDEX_MAP`
- [ ] Todo valor em `searchKeys` de qualquer modelo tem entrada em `MANUAL_INDEX_MAP`
- [ ] Cada chave de índice aponta para si mesma (ex.: `'e62655_service': 'e62655_service'`)

Verificação rápida: listar todos os `searchKeys` de `data.js` e confirmar que cada um
está em `MANUAL_INDEX_MAP`.

---

## 3. src/ChatScreen.js — Roteamento data-driven

- [ ] `searchErrorCode` recebe `searchKeys` (array completo) como segundo argumento — **não** `serviceKey`
- [ ] Não há chamada `.flatMap(k => searchErrorCode(q, k))` (padrão antigo pre-PR-2)
- [ ] `noChunksMsg` usa `manual.label` (não string hardcoded de modelo específico)
- [ ] Não há roteamento hardcoded por marca (ex.: `if brand === 'ricoh'`)

---

## 4. Findability test — scripts/test_findability.js

Execute o script de findability e confirme que todos os casos passam:

```bash
node scripts/test_findability.js
```

- [ ] 16 testes: 16 passaram, 0 falharam
- [ ] Se houver ❌: não merge até o índice ou search.js estar correto

---

## 5. CLAUDE.md — Documentação atualizada

- [ ] Tabela "Manuais atuais indexados" lista todos os modelos presentes em `data.js`
- [ ] Seção "Como adicionar um novo modelo" reflete o fluxo atual
- [ ] Seção "Parsers de erro por marca" está atualizada

---

## Relatório Final

Ao terminar, imprimir:

```
=== AUDITORIA PRÉ-MERGE ===
[data/hora]

data.js
  ✅/⚠️/❌  item...

search.js
  ✅/⚠️/❌  item...

ChatScreen.js
  ✅/⚠️/❌  item...

CLAUDE.md
  ✅/⚠️/❌  item...

RESULTADO: ✅ APROVADO PARA MERGE / ❌ BLOQUEADO — X problema(s) encontrado(s)
```

Se bloqueado, listar os problemas com arquivo e linha para correção imediata.
