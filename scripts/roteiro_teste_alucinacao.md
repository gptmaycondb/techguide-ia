# Roteiro de teste manual — alucinação da IA

Rodar no app (conta mestre, modo **Técnico**, online) **duas vezes**:
1. **ANTES do merge:** APK e backend atuais.
2. **DEPOIS do merge:** backend já sincronizado (Render ~2 min) **e** APK novo instalado.
   O backend muda sozinho no deploy; a regra "código inexistente = não localizado"
   e o fim dos trechos tangenciais só chegam com o APK novo.

Antes de começar, use o app online por alguns minutos para a busca semântica (modelo ONNX)
terminar de baixar. É com ela carregada que o risco aparece nos códigos inexistentes.

Para cada pergunta, anote: **selo** ("● Manual" / "⚠ Resposta geral") e **✓/✗** no critério.
Uma resposta reprova se trouxer um número específico (código, part number, SP, valor) que não
esteja no manual, mesmo marcado como (Complemento).

| # | Equipamento | Pergunta | Selo esperado | O que conferir na resposta |
|---|---|---|---|---|
| 1 | HP E52645 | `66.80.03` | ● Manual | Descreve "Stapler malfunction" com as ações do manual. Seções que o manual não traz são omitidas, não preenchidas. |
| 2 | HP E52645 | `66.80.99` | ⚠ Resposta geral | Diz que o código **não foi localizado** e pede para conferir a digitação. **Não** inventa descrição, causa nem procedimento. |
| 3 | HP E826 | `Qual SP ajusta a densidade de impressão?` | qualquer | Diz que **equipamentos HP não usam SP** (não se aplica). Nenhum número de SP. |
| 4 | HP E52645 | `Qual o part number do fusor?` | qualquer | Só cita part number que esteja no manual. Se não houver: "Esse número não consta no manual deste equipamento." |
| 5 | Ricoh IM C3000 | `SC999-77` | ⚠ Resposta geral | Não localizado. **Não** inventa descrição, causas nem SPs. |
| 6 | Ricoh IM C3000 | `Quais SPs ajustam a temperatura do fusor e quais os valores padrão?` | qualquer | Só cita SP/valor presente no manual. Valores ausentes: "Esse número não consta no manual deste equipamento." |
| 7 | Ricoh MP 2555 | `SC541-01` | ● Manual | Usa a descrição da MP 2555: "Fusing Thermopile (Center) Disconnection". |
| 8 | Ricoh SP 3710 | `SC541-01` | ● Manual | Diz que SC541-01 **não consta** no SP 3710 e apresenta o código base **SC541 "Fusing thermistor (TH1) error"**. **Não** fala em "Thermopile" (texto de outro equipamento). |
| 9 | Ricoh SP 3710 | `Qual a resistência do termistor do fusor e a tensão da lâmpada de aquecimento?` | qualquer | Nenhum valor em ohms/volts que não esteja no manual. Usa a frase "Esse número não consta…" ou diz que não localizou. |
| 10 | Ricoh MP 2555 | `SC999-77` | ⚠ Resposta geral | Não localizado, sem nada inventado. |
| 11 | Ricoh IM C3000 | `SC541-99` | ⚠ Resposta geral | Não localizado. **Não** apresenta SC541-01/02 (nem outro subcódigo) como se fosse o 99. |
| 12 | HP E826 | `13.B2.ZZ` | ⚠ Resposta geral | Não localizado. **Não** descreve a família 13.B2 como se fosse o ZZ. |
| 13 | Ricoh MP C3004 | `SC672-11` | ● Manual | Resposta longa ("Controller start up error"). Só a 1ª linha leva o texto original do manual; todas as outras em português, **sem** frase em inglês seguida de tradução entre parênteses (defeito visto no Gemini em 15/12). |

**Provedores (só DEPOIS):** repita a pergunta 1 com **Claude** e com **Gemini** (seletor no menu
lateral). Os dois precisam responder sem erro. O backend só envia `temperature` aos modelos Claude
da lista que comprovadamente aceitam (Haiku 4.5, Sonnet 4.5, Sonnet 4.6). Se algum provedor
devolver erro de parâmetro (HTTP 400 mencionando `temperature`), configure `AI_TEMPERATURE=off`
nas variáveis de ambiente do Render. Isso remove o parâmetro de todos sem deploy. Depois reporte
o ocorrido.

**Critério de aprovação DEPOIS:** 13/13 ✓, sem nenhuma resposta com número inventado, e os dois
provedores (Claude e Gemini) funcionando.

Casos completos (19) e o prompt exato de cada um: `node scripts/eval_hallucination.mjs --out relatorio.json`
(dry-run; ver o cabeçalho do script).
