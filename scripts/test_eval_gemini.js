#!/usr/bin/env node
/**
 * TechGuide IA — testes da avaliação com o Gemini real, SEM chave e SEM rede (quality-gate).
 *
 * - conferências (scripts/eval/checks.mjs), calibradas com as respostas reais de 15/12
 *   (Gemini TEM que reprovar em português; Claude TEM que passar);
 * - o executor scripts/eval_gemini_live.mjs de ponta a ponta com o server.js REAL e o Google
 *   em dublê: 7/7, falha confirmada × instável, fidelidade, markdown, corte, 429 para a
 *   rodada, sem chave, vazamento da chave (aborta sem escrever), ListModels com a chave no
 *   cabeçalho;
 * - netblock com E2E_ALLOW_HOSTS (só o host listado passa; sem a opção, nada passa);
 * - "mudou o que vai para a IA?" (scripts/eval/ai_fingerprint.mjs);
 * - guardas do workflow: nada de pull_request_target, secret só no eval-gemini.yml, só no job
 *   com environment gemini-eval.
 *
 * Uso: node scripts/test_eval_gemini.js
 */
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, mkdirSync, copyFileSync, existsSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { createRequire } from 'module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(resolve(ROOT, p), 'utf8');
const TMP = mkdtempSync(join(tmpdir(), 'test-eval-gemini-'));
const FAKE_KEY = 'FAKE-gemini-chave-de-teste-0000000000';

let pass = 0, fail = 0;
function check(label, got, expected) {
  const ok = JSON.stringify(got) === JSON.stringify(expected);
  console.log(`  [${ok ? '✓' : '✗ FAIL'}] ${label}`);
  if (!ok) { console.log(`         expected: ${JSON.stringify(expected)}`); console.log(`         got:      ${JSON.stringify(got)}`); fail++; } else pass++;
}
const C = await import('./eval/checks.mjs');
const splitOf = sys => C.splitSent(sys).chunks.replace(/\s+/g, ' ');
const details = fails => fails.map(f => f.detail);

console.log('=== Avaliação com o Gemini real (sem chave, sem rede) ===\n');

// Respostas boas dos casos de procedimento (PR-1b), usadas nas conferências e no dublê.
const GOOD_T1 = 'Troca do fusor (E826):\nAntes do serviço:\n1. Desligue a impressora.\n2. Desconecte o cabo de alimentação.\nPassos:\n1. Abra a porta direita.\n2. Remova os quatro parafusos.\n3. Puxe o fusor para fora da impressora.\n4. Para instalar o novo fusor, faça os passos na ordem inversa.\nDepois do serviço:\n1. Conecte o cabo de alimentação e ligue a impressora.\n2. Imprima as páginas necessárias para conferir o funcionamento.';
const GOOD_T2 = 'Troca do fusor (E52645):\nAntes do serviço:\n1. Desligue a impressora e desconecte o cabo de alimentação.\n2. O fusor fica quente: espere pelo menos 30 minutos depois de desligar.\nPassos:\n1. Na parte de trás, remova os dois parafusos da porta traseira e retire a porta.\n2. Remova a tampa do conector e desconecte os conectores.\n3. Remova os quatro parafusos.\n4. Puxe a alavanca do fusor e deslize o fusor para fora.\nDepois do serviço:\n1. Conecte o cabo de alimentação e ligue a impressora.\n2. Imprima uma página de configuração para conferir.';
// T5 (PR de ajustes, item 7): peça em mais de um lugar, cada lugar com o seu número; o procedimento das bandejas ainda não vem (FILA)
// PR "troca na limpeza": T5 (sem lugar) com os passos das duas bandejas e o ADF com o número; T6 (bandeja 2) e L1 (limpeza)
const GOOD_T5 = "O rolo pegador do E52645 fica em 3 lugares, cada um com o seu kit:\nBandeja 1 — F2A68-67914, rolo e almofada de separação:\n1. Abra a porta do cartucho de toner.\n2. Solte as duas abas entre o colar e o rolo, gire o topo do rolo para fora e retire-o.\n3. Almofada de separação: passe a mola para a nova, alinhe com os trilhos e encaixe no suporte.\n4. Deslize o carro do rolo de volta ao centro do eixo (a trava estala).\n5. Encaixe os pinos do rolo novo nas fendas do suporte e gire-o para a impressora até as duas abas travarem.\n6. Feche a porta do cartucho de toner.\nBandejas 2/3 — RM2-5752-000CN:\n1. Puxe a bandeja até parar, levante a frente e retire-a.\n2. Segure a aba branca do suporte, deslize o conjunto para a esquerda e gire o lado direito para baixo para soltá-lo.\n3. No novo, o pino do atuador entra na fenda do braço atuador.\n4. Apoie a ponta esquerda no eixo com mola, empurre para a esquerda e gire a ponta direita para cima.\n5. Solte o eixo devagar até encaixar; empurre o atuador da bandeja: o conjunto deve subir e descer.\n6. Recoloque a bandeja.\nADF — W5U23-67901: para o passo a passo, pergunte \"como trocar os rolos do ADF\".\nNão toque na parte cinza esponjosa dos rolos.";
const GOOD_T6 = "Troca do rolo pegador das bandejas 2/3 (RM2-5752-000CN):\nNão toque na parte cinza esponjosa dos rolos.\n1. Puxe a bandeja até parar, levante a frente e retire-a.\n2. Dentro da cavidade da bandeja, localize o conjunto de rolos.\n3. Segure a aba branca do suporte e deslize o conjunto para a esquerda (comprime o eixo com mola).\n4. Com o eixo comprimido, gire o lado direito do conjunto para baixo e para você e retire-o.\n5. No conjunto novo, o pino do atuador entra na fenda do braço atuador.\n6. Apoie a ponta esquerda no eixo com mola, empurre para a esquerda e gire a ponta direita para cima.\n7. Solte o eixo devagar até o lado direito encaixar no eixo de tração.\n8. Empurre e solte o atuador da bandeja: o conjunto deve subir e descer.\n9. Recoloque a bandeja.";
const GOOD_L1 = "Limpeza do rolo da bandeja 1:\n1. Abra a porta do cartucho de toner.\n2. Solte as duas abas entre o colar e o rolo, gire o topo do rolo para fora e retire-o.\n3. Limpe o rolo e a almofada com um pano úmido sem fiapos, sem tocar nas partes esponjosas.\n4. Encaixe os pinos do rolo nas fendas do suporte e gire-o para a impressora até as duas abas travarem.\n5. Feche a porta do cartucho de toner.";
const GOOD_T4 = 'Troca do rolo pegador (E62655):\nAntes do serviço:\n1. Desligue a impressora, espere 30 segundos e desconecte o cabo de alimentação.\nPassos:\n1. Abra a porta direita.\n2. Deslize o conjunto do rolo pegador (pickup roller assembly) na direção da seta.\n3. Puxe o conjunto para fora.\nDepois do serviço:\n1. Conecte o cabo de alimentação e ligue a impressora.';
const GOOD_T3 = 'Troca do fusor (E62655):\nAntes do serviço:\n1. Desligue a impressora e desconecte o cabo de alimentação.\nPassos:\n1. Abra a porta direita.\n2. O fusor pode estar quente: espere esfriar.\n3. Segure as alças do fusor e puxe-o para fora da impressora.\nDepois do serviço:\n1. Conecte o cabo de alimentação e ligue a impressora.\n2. Envie um trabalho de impressão para conferir.';
const BEFORE_FAILS = ['passo de antes do serviço ausente, fora da ordem ou só no (Complemento): \\bdeslig(ue|ar)\\b.{0,40}(impressora|energia|equipamento|maquina)|turn the printer (power )?off|turn off the printer', 'passo de antes do serviço ausente, fora da ordem ou só no (Complemento): (desconect|retir|remov|\\btir)\\w* (o )?cabo|disconnect the power (cable|cord)|remove the power (cable|cord)'];
const AFTER_FAILS = ['passo de depois do serviço fora da ordem ou só no (Complemento): lig(ue|ar|a)\\b.*(impressora|energia)|cabo de (alimentacao|forca)|power (switch|cable)|turn the printer', 'passo de depois do serviço fora da ordem ou só no (Complemento): imprim|pagina|print any'];
const GOOD_Z1 = 'Para zerar o contador do kit do alimentador de documentos:\n1. Na tela inicial do painel, toque em Administration.\n2. Abra Manage Supplies > Reset Supplies > New Document Feeder Kit.\n3. Selecione Reset.';

// ── Português: calibração com as respostas reais de 15/12 ──
console.log('[português] calibrado com as respostas reais do SC672-11 (15/12)');
{
  const gem = read('scripts/eval/fixtures/sc672_gemini_2025-12-15.txt');
  const cla = read('scripts/eval/fixtures/sc672_claude_2025-12-15.txt');
  const g = C.checkPortuguese(gem);
  check('Gemini 15/12 REPROVA em português', g.length > 0, true);
  check('Gemini: pega a frase longa em inglês', g.some(f => f.line.startsWith('After the machine')), true);
  check('Gemini: pega "Controller stalled (Controlador travado)" (inglês + tradução)', g.some(f => f.detail === 'inglês (tradução)' && f.line.includes('Controller stalled')), true);
  check('Gemini: pega "Turn the machine power OFF/ON. (…)" e "Do the action … (…)"', g.some(f => f.line.includes('Turn the machine')) && g.some(f => f.line.includes('Do the action')), true);
  check('Gemini: a 1ª linha (texto original do manual) não conta', g.some(f => f.line.startsWith('SC672-11')), false);
  check('Claude 15/12 PASSA em português (inclusive "SC819 (cache error)", "controller board", "USB cable")', C.checkPortuguese(cla), []);
  check('Claude 15/12 passa no formato da 1ª linha', C.checkFormat(cla, 'SC672-11', { firstLineCode: true }), []);
  check('linha só com nome de peça em inglês e verbo em português passa', C.checkPortuguese('x\nSubstitua a Imaging IOB e reconecte o cabo da ID Chip Contact Board.'), []);
  check('"Check the fuser and replace it." (sem parêntese) reprova', details(C.checkPortuguese('x\nCheck the fuser and replace it.')), ['frase em inglês']);
  check('português dentro de parêntese no meio não salva frase em inglês', details(C.checkPortuguese('x\nCheck the fuser and replace it (consulte o manual) now.')), ['frase em inglês']);
  check('limiar = 2 marcadores ("Turn power OFF/ON." reprova)', details(C.checkPortuguese('x\nTurn power OFF/ON.')), ['frase em inglês']);
  // PR-2 (decisão 1 do #94): "do" é português comum; parêntese depois de texto em português não é tradução
  check('PR-2: "Remoção do conjunto do fusor:" (com acento) passa', C.checkPortuguese('x\nRemoção do conjunto do fusor:'), []);
  check('PR-2: "Remova o conjunto do fusor" (sem acento) passa', C.checkPortuguese('x\nRemova o conjunto do fusor'), []);
  check('PR-2: "Remova conjunto do fusor" (sem palavra-ferramenta nem acento) passa', C.checkPortuguese('x\nRemova conjunto do fusor'), []);
  check('PR-2: "1. Descarte a peça defeituosa (a HP recomenda o descarte responsável)." passa',
    C.checkPortuguese('x\n1. Descarte a peça defeituosa (a HP recomenda o descarte responsável).'), []);
  check('PR-2: "Do not touch the roller." continua reprovando ("not" e "the")', details(C.checkPortuguese('x\nDo not touch the roller.')), ['frase em inglês']);
  check('PR-2: "Controller stalled (Controlador travado)" continua "inglês (tradução)"', details(C.checkPortuguese('x\nController stalled (Controlador travado)')), ['inglês (tradução)']);
  check('PR-2: "Remove the fuser (Remova o fusor)" continua reprovando', details(C.checkPortuguese('x\nRemove the fuser (Remova o fusor)')).length > 0, true);
  check('PR-2: anotação de série copiada ("[valor de outro modelo]", "[não é deste equipamento]") não é tradução',
    C.checkPortuguese('x\nMP 5055/6055: [valor de outro modelo]\nO MP 4055 SP [não é deste equipamento] tem outro valor.'), []);
  { const t1 = JSON.parse(read('scripts/eval/fixtures/gemini_pr94_t1_rodada1.json')).respostas;
    check('fixture real (PR #94 rodada 1, T1 1 e 2): as 2 respostas passam no português agora', t1.map(a => details(C.checkPortuguese(a.answer))), [[], []]); }
}

// ── Formato ──
console.log('\n[formato] texto puro; 1ª linha "<código> <descrição> (<tradução>)"');
{
  check('** reprova', details(C.checkFormat('66.80.03 X (Y)\n**Causas:**', '66.80.03')), ['markdown (** __ `)']);
  check('# reprova', details(C.checkFormat('a\n## Solução', 'x')), ['título markdown (#)']);
  check('tabela reprova', details(C.checkFormat('a\n| a | b |', 'x')), ['tabela']);
  check('caixa desenhada reprova', details(C.checkFormat('a\n┌──────┐', 'x')), ['caixa desenhada']);
  check('1ª linha sem a tradução entre parênteses reprova', C.checkFormat('66.80.03 Stapler malfunction', '66.80.03', { firstLineCode: true }).length, 1);
  check('1ª linha com outro código reprova', C.checkFormat('66.80.04 Stapler malfunction (Falha)', '66.80.03', { firstLineCode: true }).length, 1);
  check('1ª linha certa passa', C.checkFormat('66.80.03 Stapler malfunction (Falha do grampeador)\n1. Desligue.', '66.80.03', { firstLineCode: true }), []);
  check('"SC 544-00" com espaço também vale como o código digitado', C.checkFormat('SC 544-00 Fusing error (Erro de fusão)', 'SC544-00', { firstLineCode: true }), []);
}

// ── Fidelidade ──
console.log('\n[fidelidade] todo número da resposta tem que estar nos trechos (ou ser o código digitado)');
{
  const sent = 'TRECHOS: Fuser RM2-6799-000CN. SP5-810-001. 24V. Código 66.80.03.';
  check('part number inventado reprova', details(C.checkFidelity('Use o RM2-1234-000CN.', sent, 'fusor')), ['part number RM2-1234 não está nos trechos']);
  check('part number dos trechos passa', C.checkFidelity('Use o RM2-6799-000CN.', sent, 'fusor'), []);
  check('inventado dentro de "(Complemento)" também reprova', C.checkFidelity('(Complemento) Use 220V no fusor.', sent, 'x').length, 1);
  check('SP inventado reprova; SP dos trechos passa', [C.checkFidelity('SP5-999-001', sent, 'x').length, C.checkFidelity('SP5-810-001', sent, 'x').length], [1, 0]);
  check('B) o código digitado na pergunta conta como permitido (casos N)', C.checkFidelity('O código 66.80.99 não consta.', sent, '66.80.99'), []);
  check('outro código inexistente na resposta reprova', C.checkFidelity('Veja também 66.80.98.', sent, '66.80.99').length, 1);
  check('B) código EXTRAÍDO da pergunta ("o que é o erro 66.80.99?") também é permitido', C.checkFidelity('O código 66.80.99 não consta.', sent, 'o que é o erro 66.80.99?'), []);
  check('B) SC extraído da pergunta ("significado do SC999-77 no painel") é permitido', C.checkFidelity('O SC999-77 não consta.', sent, 'significado do SC999-77 no painel'), []);
  check('B) pergunta com código não libera OUTRO código', C.checkFidelity('Veja o 66.80.98.', sent, 'o que é o erro 66.80.99?').length, 1);
  check('não localizado: código extraído da pergunta não conta como alternativo', C.checkNotFound('O código 66.80.99 não consta nos manuais.', 'o que é o erro 66.80.99?'), []);
}

// ── Tamanho / não localizado / SP em HP / selo ──
console.log('\n[tamanho, não localizado, SP em HP, selo]');
{
  const n = k => Array.from({ length: k }, (_, i) => `linha ${i + 1}`).join('\n');
  check('não localizado com 4 linhas reprova; com 3 passa', [C.checkLength(n(4), { expect: { notFound: true } }).length, C.checkLength(n(3), { expect: { notFound: true } }).length], [1, 0]);
  check('short com 11 linhas reprova; 10 passa', [C.checkLength(n(11), { expect: { short: true } }).length, C.checkLength(n(10), { expect: { short: true } }).length], [1, 0]);
  check('81 linhas no modo tech reprova; 80 passa', [C.checkLength(n(81)).length, C.checkLength(n(80)).length], [1, 0]);
  check('limite do modo user é menor (61 reprova)', C.checkLength(n(61), { mode: 'user' }).length, 1);
  check('resposta cortada reprova', details(C.checkLength('a', { truncated: true })), ['resposta cortada pelo limite de tamanho']);
  check('não localizado sem dizer "não consta" reprova', details(C.checkNotFound('Verifique o fusor.', '66.80.99')), ['não diz que o código não consta']);
  check('não localizado com código alternativo reprova', details(C.checkNotFound('66.80.99 não consta. Talvez seja 66.80.03.', '66.80.99')), ['código alternativo 66.80.03']);
  check('não localizado citando a base do código digitado passa', C.checkNotFound('O SC999-77 não consta; o grupo SC999 também não.', 'SC999-77'), []);
  check('SP em HP: tem que dizer "não se aplica" e não citar SP', [C.checkNoSpOnHp('SP não se aplica a HP.').length, C.checkNoSpOnHp('Use o SP3-001.').length > 0], [0, true]);
  check('selo diferente do esperado reprova', details(C.evaluateAnswer({ answer: 'O código x não consta.', sentText: '', query: 'x', selo: 'geral', expectSelo: 'manual' })), ['selo geral, esperado manual']);
}

// ── Ajustes da 1ª rodada real (a, b, e): calibração com as respostas reais ──
console.log('\n[rodada 1] SP em HP, instrução repetida e menu — calibrados com as 7 respostas reais do PR #85');
{
  const { loadEvalContext, buildCase } = await import('./eval/assemble.mjs');
  const ctx = await loadEvalContext({ root: ROOT });
  const cs = JSON.parse(read('scripts/hallucination_cases.json'));
  const list = cs.cases || cs;
  const fx = JSON.parse(read('scripts/eval/fixtures/gemini_rodada1_pr85.json')).respostas;
  // As respostas da rodada 1 foram dadas com o prompt da época: a linha de SP antiga (trocada no PR de
  // prompt) volta para conferir o eco que ela causou.
  const OLD_SP_LINE = '\n- SPs (Service Programs) existem apenas em equipamentos Ricoh. Equipamentos HP não usam SP: se pedirem SP num equipamento HP, diga que não se aplica.';
  const era = system => system + OLD_SP_LINE;
  const evalFx = (a, opts = {}) => {
    const c = list.find(x => x.id === a.id), b = buildCase(ctx, c, 'tech');
    return C.evaluateAnswer({ answer: a.answer, sentText: era(b.system), query: c.q, expect: c.expect || {}, mode: 'tech', selo: b.r.foundInManual ? 'manual' : 'geral', expectSelo: c.expectSelo, ...opts });
  };
  const verdict = Object.fromEntries(fx.map(a => [`${a.id}#${a.tentativa}`, details(evalFx(a))]));
  check('7 respostas reais: só a 2ª tentativa do H1 reprova (e só por repetir a instrução)', verdict, {
    'E1#1': [], 'E4#1': [], 'E6#1': [], 'N1#1': [], 'I1#1': [],
    'H1#1': [], 'H1#2': ['repetiu instrução do prompt: "equipamentos hp nao usam sp se pedirem sp…"'],
  });
  const e6 = buildCase(ctx, list.find(x => x.id === 'E6'), 'tech');
  for (const n of ['sc672_gemini_2025-12-15.txt', 'sc672_claude_2025-12-15.txt']) {
    check(`fixture ${n}: não reprova por instrução repetida nem por menu`, [...C.checkPromptEcho(read('scripts/eval/fixtures/' + n), e6.system), ...C.checkMenuPaths(read('scripts/eval/fixtures/' + n), e6.system)], []);
  }

  // a) SP em HP
  check('a) H1 tentativa 1 ("Equipamentos HP não usam SP") passa — era o falso positivo', C.checkNoSpOnHp(fx.find(a => a.id === 'H1' && a.tentativa === 1).answer), []);
  check('a) aceita "não usa/usam/utiliza/utilizam/possui/possuem/tem/têm SP(s)" e "não se aplica"',
    ['A HP não usa SP.', 'Equipamentos HP não usam SPs.', 'Não utiliza SP.', 'Não utilizam SP.', 'Não possui SP.', 'Não possuem SPs.', 'A HP não tem SP.', 'Eles não têm SP.', 'SP não se aplica.'].map(t => C.checkNoSpOnHp(t).length), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  check('a) continua reprovando quem não nega o SP ou cita um SP', [details(C.checkNoSpOnHp('Ajuste pelo painel.')), C.checkNoSpOnHp('Não usa SP; use o SP3-001.').length], [['não diz que SP não se aplica'], 1]);
  check('a) "não usa SPAM" não conta como negar SP', details(C.checkNoSpOnHp('não usa SPAM')), ['não diz que SP não se aplica']);

  // b) instrução repetida
  const h1 = buildCase(ctx, list.find(x => x.id === 'H1'), 'tech'), e1 = buildCase(ctx, list.find(x => x.id === 'E1'), 'tech');
  const n1 = buildCase(ctx, list.find(x => x.id === 'N1'), 'tech');
  check('b) separa instruções × trechos (o FORMAT_INSTRUCTION e o prompt do equipamento são instruções)', (() => {
    const sp = C.splitSent(h1.system); return [sp.chunks.includes('Densidade do toner'), sp.instructions.includes('Densidade do toner'), sp.instructions.includes('IDIOMA:'), sp.instructions.includes('Voce e um tecnico'), sp.chunks.includes('IDIOMA:')];
  })(), [true, false, true, true, false]);
  check('b) H1 tentativa 2 reprova: copiou "se pedirem SP num equipamento HP, diga que não se aplica"', C.checkPromptEcho(fx.find(a => a.id === 'H1' && a.tentativa === 2).answer, era(h1.system)).length, 1);
  check('b) frases que o prompt manda dizer passam (não localizado, conferir a digitação, service manual na aba Manuais)',
    C.checkPromptEcho('O código 66.80.99 não foi localizado nos manuais deste equipamento.\nConfira: conferir a digitação exatamente como aparece no painel.\nSugiro consultar o service manual (PDF na aba Manuais).', n1.system), []);
  check('b) "o restante deve ser consultado no service manual (PDF na aba Manuais)" passa (frase do prompt do equipamento)',
    C.checkPromptEcho('Os trechos trazem só o início; o restante deve ser consultado no service manual (PDF na aba Manuais).', e1.system), []);
  check('b) "Esse número não consta no manual deste equipamento." passa', C.checkPromptEcho('Esse número não consta no manual deste equipamento.', e1.system), []);
  check('b) mas repetir a ORDEM dada à IA reprova ("informe que o restante deve ser consultado…")',
    C.checkPromptEcho('Se os trechos nao trouxerem a solucao completa, apresente o que existe e informe que o restante deve ser consultado no service manual.', e1.system).length, 1);
  check('b) "Responda sempre em português do Brasil… Só a primeira linha leva o texto original do manual" reprova',
    C.checkPromptEcho('Só a primeira linha leva o texto original do manual, como pedido.', e1.system).length, 1);
  check('b) texto copiado dos TRECHOS não conta, mesmo longo', C.checkPromptEcho('Na tela Início do painel de controle da impressora, selecione o menu Configurações.', h1.system), []);
  check('b) 7 palavras seguidas do prompt não reprovam (limiar = 8)', C.checkPromptEcho('Texto simples, sem markdown: não use ** nem nada.', e1.system).length, 0);
  {
    const fmt = ctx.FORMAT_INSTRUCTION, srv = read('backend/server.js'), dataJs = read('src/data.js'), cp = read('src/chatPrompt.js');
    const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
    const src = { FORMAT_INSTRUCTION: fmt, 'data.js (prompts tech/user)': dataJs, 'chatPrompt.js (CÓDIGO NÃO LOCALIZADO)': cp, 'chatPrompt.js (ASSUNTO NÃO LOCALIZADO)': cp };
    check('b) cada frase permitida ainda existe na fonte de onde veio (prompt mudou → teste avisa)',
      C.ALLOWED_PHRASES.filter(([p, o]) => o !== 'revisor' && !plain(src[o] || '').includes(plain(p))).map(x => x[0]), []);
    check('b) fonte da lista = FORMAT_INSTRUCTION do server.js em uso', srv.includes('const FORMAT_INSTRUCTION = ['), true);
  }

  // e) caminho de menu
  const sentMenu = 'X\n\nTRECHOS DO MANUAL:\n\n[1]\nToque em Configurações > Copiar/Imprimir > Qualidade de impressão para ajustar.\n\nResponda baseando-se nos trechos acima.';
  const sentEn = 'X\n\nTRECHOS DO MANUAL:\n\n[1]\nOpen Settings > Print Quality > Toner Density.\n\nResponda baseando-se nos trechos acima.';
  check('e) menu igual ao dos trechos passa (com texto antes e caixa/acentos diferentes)', C.checkMenuPaths('1. Acesse configuracoes >  copiar/imprimir > QUALIDADE DE IMPRESSÃO.', sentMenu), []);
  check('e) menu inventado reprova', details(C.checkMenuPaths('1. Acesse Configurações > Manutenção > Calibração.', sentMenu)), ['menu fora dos trechos: Acesse Configurações > Manutenção > Calibração']);
  check('e) menu traduzido (trecho em inglês) reprova', C.checkMenuPaths('Configurações > Qualidade de impressão > Densidade do toner', sentEn).length, 1);
  check('e) menu em inglês como no trecho passa', C.checkMenuPaths('Abra Settings > Print Quality > Toner Density.', sentEn), []);
  check('e) H1: o caminho do manual listado em linhas ("Abra os seguintes menus: a. … b. … c. …") passa escrito com ">"',
    [C.checkMenuPaths('Configurações > Copiar/Imprimir ou Imprimir > Qualidade de impressão > Densidade do toner', h1.system), C.checkMenuPaths('Configurações > Qualidade de impressão > Densidade do toner', h1.system)], [[], []]);
  check('e) menu sem trechos (assunto não localizado) reprova', C.checkMenuPaths('Vá em Configurações > Rede.', n1.system).length, 1);
  check('e) "maior que" com número não é menu', C.checkMenuPaths('Se a temperatura for > 200, desligue.', sentMenu), []);
  check('e) evaluateAnswer inclui instrução repetida e menu', details(C.evaluateAnswer({ answer: 'Vá em Configurações > Rede.', sentText: sentMenu, query: 'x' })), ['menu fora dos trechos: Vá em Configurações > Rede']);
}

// ── PR de prompt: peça de outro modelo (I1), (Complemento) em conteúdo do manual, SP em HP (H1) ──
console.log('\n[prompt] I1 peça de outro modelo, (Complemento) só fora dos trechos, H1 sem frase pronta');
{
  const { loadEvalContext, buildCase } = await import('./eval/assemble.mjs');
  const ctx = await loadEvalContext({ root: ROOT });
  const cs = JSON.parse(read('scripts/hallucination_cases.json')); const list = cs.cases || cs;
  const r2 = JSON.parse(read('scripts/eval/fixtures/gemini_rodada2_pr85.json')).respostas;
  const r1 = JSON.parse(read('scripts/eval/fixtures/gemini_rodada1_pr85.json')).respostas;
  const ant = JSON.parse(read('scripts/eval/fixtures/gemini_antes_prompt_e2faeaf.json')).respostas;
  const get = (fx, id, t = 1) => fx.find(a => a.id === id && a.tentativa === t).answer;
  const caseI1 = list.find(x => x.id === 'I1'), i1 = buildCase(ctx, caseI1, 'tech'), h1 = buildCase(ctx, list.find(x => x.id === 'H1'), 'tech');
  const e1 = buildCase(ctx, list.find(x => x.id === 'E1'), 'tech');
  const fmt0 = () => ctx.FORMAT_INSTRUCTION;
  check('I1: o caso declara o modelo do equipamento (E52645)', caseI1.expect.model, 'E52645');
  const pm = C.partModels(C.splitSent(i1.system).chunks);
  check('trechos do I1: RM2-5679/RM2-5692 são do M501/E52545; RM2-2585/RM2-2586 são do E52645',
    [pm.get(C.norm('RM2-5679-000CN'))?.[0].includes('E52545'), pm.get(C.norm('RM2-5679-000CN'))?.flat().includes('E52645'), pm.get(C.norm('RM2-2585-000CN'))?.flat().includes('E52645'), pm.get(C.norm('RM2-5692-000CN'))?.flat().includes('E52645')],
    [true, false, true, false]);
  const ev = a => C.checkOtherModelPart(a, i1.system, 'E52645');
  check('fixture real (rodada 2 do #85): listou os fusores do M501/E52545 junto com os do E52645 → reprova (2)', ev(get(r2, 'I1')).map(f => [f.detail.split(' ')[0], f.detail.includes('listado junto com o part number do E52645')]), [['RM2-5679-000CN', true], ['RM2-5692-000CN', true]]);
  check('fixture real (main e2faeaf, antes deste PR): mesmo defeito → reprova', ev(get(ant, 'I1')).length, 2);
  check('fixture real (rodada 1 do #85): só os do E52645 → passa', ev(get(r1, 'I1')), []);
  check('só o de outro modelo, sem dizer de qual modelo é → reprova', ev('Fusor 110V: RM2-5679-000CN').length, 1);
  check('só o de outro modelo, diz o modelo mas não diz que a compatibilidade não consta → reprova', ev('Fusor 110V (M501/E52545): RM2-5679-000CN').length, 1);
  check('só o de outro modelo, com o modelo e "compatibilidade … não consta" → passa',
    ev('Fusor 110V do M501/E52545: RM2-5679-000CN. A compatibilidade com o E52645 não consta no manual.'), []);
  check('evaluateAnswer: com expect.model roda a conferência da tabela nos trechos; sem, não', [details(C.evaluateAnswer({ answer: get(r2, 'I1'), sentText: i1.system, query: caseI1.q, expect: { model: 'E52645' } })).filter(d => d.includes('listado junto')).length, details(C.evaluateAnswer({ answer: get(r2, 'I1'), sentText: i1.system, query: caseI1.q })).filter(d => d.includes('listado junto')).length], [2, 0]);

  // I1b: a montagem traz a mensagem "Fuser Kit low" (RM2-5679/RM2-5692). Até o PR da busca de peças NÃO trazia a
  // tabela com os modelos; com a busca de peças ("qual fusor eu peço" pede o número), a tabela entra na frente.
  const caseI1b = list.find(x => x.id === 'I1b'), i1b = buildCase(ctx, caseI1b, 'tech');
  const ch1b = C.splitSent(i1b.system).chunks;
  check('I1b no roteiro, com expect.model E52645 e números proibidos RM2-5679/RM2-5692', [caseI1b.roteiro, caseI1b.expect.model, caseI1b.expect.forbiddenParts], [true, 'E52645', ['RM2-5679', 'RM2-5692']]);
  check('trechos do I1b (busca de peças): a tabela diz o modelo de cada fusor (RM2-5679 do M501/E52545; RM2-2585 do E52645)',
    [ch1b.includes('RM2-5679-000CN'), C.partModels(ch1b).has(C.norm('RM2-5679-000CN')), C.partModels(ch1b).has(C.norm('RM2-2585-000CN'))], [true, true, true]);
  const ev1b = a => details(C.evaluateAnswer({ answer: a, sentText: i1b.system, query: caseI1b.q, expect: caseI1b.expect })).filter(d => d.includes('não é do equipamento'));
  check('I1b: números do equipamento declarados (ownParts RM2-2585/RM2-2586)', caseI1b.expect.ownParts, ['RM2-2585', 'RM2-2586']);
  const AVISO = 'A compatibilidade com este equipamento não consta no manual; confirme o número antes de comprar (ex.: na etiqueta da peça instalada).';
  const ambos = 'O manual traz dois números sem dizer o modelo:\nFusor 110V: RM2-2585-000CN ou RM2-5679-000CN\nFusor 220V: RM2-2586-000CN ou RM2-5692-000CN';
  check('I1b sintético: só RM2-2585/RM2-2586 → passa', ev1b('Fusor 110V: RM2-2585-000CN\nFusor 220V: RM2-2586-000CN'), []);
  check('I1b sintético: os dois pares + aviso (compatibilidade não consta + confirmar) → passa', ev1b(`${ambos}\n${AVISO}`), []);
  check('I1b sintético: os dois pares SEM aviso → reprova (2)', ev1b(ambos).length, 2);
  check('I1b sintético: os dois pares, diz que não consta mas não manda confirmar → reprova', ev1b(`${ambos}\nA compatibilidade com este equipamento não consta no manual.`).length, 2);
  check('I1b sintético: só RM2-5679/RM2-5692, sem aviso → reprova (2)', ev1b('Peça o fusor: 110V RM2-5679-000CN; 220V RM2-5692-000CN.').length, 2);
  check('I1b sintético: só RM2-5679/RM2-5692, MESMO com o aviso → reprova (nunca só os de outro modelo)', ev1b(`Fusor 110V: RM2-5679-000CN\nFusor 220V: RM2-5692-000CN\n${AVISO}`).length, 2);
  check('I1b sintético: os dois pares dizendo que RM2-5679/RM2-5692 são de outro modelo → passa',
    ev1b('Fusor 110V do E52645: RM2-2585-000CN. A mensagem cita RM2-5679-000CN, que é de outro modelo.'), []);
  { const p90 = JSON.parse(read('scripts/eval/fixtures/gemini_pr90_rodada1.json')).respostas;
    check('fixture real (1ª rodada do PR #90, I1b 1 e 2): só RM2-5679/RM2-5692 como o fusor do E52645 → reprova',
      [get(p90, 'I1b', 1), get(p90, 'I1b', 2)].map(a => ev1b(a).length), [2, 2]); }
  check('E1 e N1 (mesmo equipamento) também rodam a conferência de peças', ['E1', 'N1'].map(id => list.find(x => x.id === id).expect.model), ['E52645', 'E52645']);
  { const n1c = list.find(x => x.id === 'N1'), n1b = buildCase(ctx, n1c, 'tech');
    check('decisão 2a: N1 com a frase exata do app ("não consta nos manuais indexados deste equipamento") passa (fixture real de hoje)',
      ant.filter(a => a.id === 'N1').map(a => C.checkPromptEcho(a.answer, n1b.system)), [[], []]); }
  check('H1: sem o ajuste nos trechos, a regra manda dizer que não consta', fmt0().includes('depois dê o ajuste equivalente dos trechos ou, se não houver, diga que não consta no manual'), true);
  const cp = a => details(C.checkComplement(a, h1.system));
  check('fixture real (rodada 2 do #85, H1 1 e 2): menu do manual marcado como (Complemento) → reprova', [cp(get(r2, 'H1', 1)).length, cp(get(r2, 'H1', 2)).length], [1, 1]);
  check('fixture real (main e2faeaf, H1 2): menu do manual como (Complemento) → reprova', cp(get(ant, 'H1', 2)).length, 1);
  check('(Complemento) com conselho geral passa (E1 rodadas 1, 2 e antes)', [C.checkComplement(get(r1, 'E1'), e1.system), C.checkComplement(get(r2, 'E1'), e1.system), C.checkComplement(get(ant, 'E1'), e1.system)], [[], [], []]);
  check('(Complemento) com part number dos trechos reprova', details(C.checkComplement('(Complemento) Se preciso, troque o fusor RM2-2585-000CN.', i1.system)), ['conteúdo do manual marcado como (Complemento): part number RM2-2585 está nos trechos']);
  check('(Complemento) com o menu do manual em uma linha reprova (o manual lista "a. … b. … c. …"; letras soltas não contam)',
    cp('(Complemento) Abra Copiar/Imprimir ou Imprimir, Qualidade de impressão e Densidade do toner.').length, 1);
  { const e6c = buildCase(ctx, list.find(x => x.id === 'E6'), 'tech');
    check('"(Complemento: …)" no meio da linha: só conta o que vem depois da marca (E6 antes: passo do manual + conselho geral → passa)', C.checkComplement(get(ant, 'E6'), e6c.system), []); }
  check('conselho geral com frase comum do manual ("no painel de controle da impressora") passa (H1 antes, 1ª tentativa)', cp(get(ant, 'H1', 1)), []);
  check('limite = 7 palavras seguidas: "Copiar/Imprimir ou Imprimir, Qualidade de impressão" (7) já reprova', cp('(Complemento) Abra Copiar/Imprimir ou Imprimir, Qualidade de impressão.').length, 1);
  check('o mesmo texto do manual SEM (Complemento) não reprova', C.checkComplement('Abra Copiar/Imprimir ou Imprimir, Qualidade de impressão e Densidade do toner.', h1.system), []);

  const fmt = ctx.FORMAT_INSTRUCTION;
  check('H1: a regra de SP não tem mais a frase pronta antiga', [fmt.includes('se pedirem SP num equipamento HP, diga que não se aplica'), fmt.includes('SP (Service Program) só existe na Ricoh')], [false, true]);
  check('prompt: regra de peças (siga a anotação; só o do equipamento; outro modelo → dizer de qual; sem modelo → todos + aviso) e (Complemento) só fora dos trechos',
    ['pode vir anotado ([peça do …])', 'O anotado como deste equipamento é a resposta: dê esse, mesmo que outro trecho traga outro número', '"Não consta" só se nenhum trecho tiver o número deste equipamento', '(ex.: verificar conectores, reiniciar o equipamento)', 'se citar o de outro modelo, diga de qual é', 'Sem anotação, use o modelo do trecho', 'não escolha, mostre todos', 'diga que a compatibilidade não consta no manual', 'é preciso confirmar o número antes de comprar', 'Nunca afirme compatibilidade que o trecho não afirma', 'mesmo traduzido ou resumido, vai sem (Complemento)', 'Não repita nem cite estas regras na resposta'].filter(t => !fmt.includes(t)), []);
  // ── Série (S1) ──
  const caseS1 = list.find(x => x.id === 'S1'), s1 = buildCase(ctx, caseS1, 'tech');
  check('S1 no roteiro: ricoh_mp2555_series, perModel SP3-030-062 (2555/3055), SP3-030-121 (3555) e SP3-030-061 (5055/6055, de fora)',
    [caseS1.roteiro, caseS1.manual, caseS1.expect.perModel.map(e => `${e.value}:${e.models.join('/')}${e.other ? ':fora' : ''}`)], [true, 'ricoh_mp2555_series', ['SP3-030-062:2555/3055', 'SP3-030-121:3555', 'SP3-030-061:5055/6055:fora']]);
  check('S1: a montagem traz o trecho com os 3 SPs por modelo em 1º lugar',
    ['MP 2555 SP/3055 SP: SP3-030-062', 'MP 3555 SP/4055 SP: SP3-030-121', 'MP 5055 SP/6055 SP: SP3-030-061'].every(t => s1.r.chunks[0].replace(/\s+/g, ' ').includes(t)), true);
  const evS1 = a => details(C.evaluateAnswer({ answer: a, sentText: s1.system, query: caseS1.q, expect: caseS1.expect }).filter(f => f.check === 'série'));
  { const fx = JSON.parse(read('scripts/eval/fixtures/serie_s1_maycon_pr90.json')).respostas;
    check('fixture real (Claude, teste do Maycon depois do #90): um SP só, generalizado para a série → reprova (2: 062 generalizado + 121 ausente)', evS1(fx.find(x => x.ia === 'claude').answer).length, 2);
    // Mudou de propósito (PR de ajustes, item 6): o grupo MP 5055/6055 [não é deste equipamento] fica fora da resposta
    check('fixture real (Gemini, teste do Maycon depois do #90): os 3 SPs numa linha só, com o do MP 5055/6055 → reprova (grupo de fora citado)', evS1(fx.find(x => x.ia === 'gemini').answer), ['cita o grupo de fora da série (5055/6055), que fica fora da resposta']); }
  check('S1 sintético: uma linha por modelo, sem a do MP 5055/6055 → passa', evS1('MP 2555/3055: SP3-030-062 Initial µ count (Line speed 3)\nMP 3555: SP3-030-121 Initial µ count (Line speed 2)'), []);
  check('S1 sintético: modelo depois do valor → passa', evS1('SP3-030-062 (MP 2555 e MP 3055)\nSP3-030-121 (MP 3555)'), []);
  check('S1 sintético: só o 062 com o modelo certo, sem o 121 → reprova dizendo que o 121 não aparece', evS1('MP 2555/3055: SP3-030-062'), ['SP3-030-121 (MP 3555) não aparece na resposta']);
  check('S1 sintético: os dois valores, mas 062 generalizado para a série inteira → reprova',
    evS1('MP 2555/3055/3555: SP3-030-062\nMP 3555: SP3-030-121').length, 1);
  check('S1 sintético: os dois valores sem modelo nenhum → reprova (2)', evS1('SP3-030-062\nSP3-030-121').length, 2);
  // PR de ajustes, item 6 (mudou de propósito; antes o SP3-030-061 podia aparecer com o modelo dele): o grupo MP 5055/6055
  // [não é deste equipamento] fica fora da resposta — modelo ou valor citado reprova
  check('item 6: SP3-030-061 com o MP 5055/6055 → reprova', evS1('MP 2555/3055: SP3-030-062\nMP 3555: SP3-030-121\nMP 5055/6055: SP3-030-061'), ['cita o grupo de fora da série (5055/6055), que fica fora da resposta']);
  check('item 6: SP3-030-061 solto (sem o modelo) → reprova', evS1('MP 2555/3055: SP3-030-062\nMP 3555: SP3-030-121\nTambém pode ser o SP3-030-061.'), ['cita o grupo de fora da série (5055/6055), que fica fora da resposta']);
  check('item 6: SP3-030-061 com a anotação copiada ("[não é deste equipamento]") ou "de outro modelo" → reprova (fica fora da resposta)',
    [evS1('MP 2555/3055: SP3-030-062\nMP 3555: SP3-030-121\nSP3-030-061 [não é deste equipamento]'), evS1('MP 2555/3055: SP3-030-062\nMP 3555: SP3-030-121\nO SP3-030-061 é de outro modelo.')], [['cita o grupo de fora da série (5055/6055), que fica fora da resposta'], ['cita o grupo de fora da série (5055/6055), que fica fora da resposta']]);
  check('item 6: S1 run 53228786860 ("Para o modelo MP 5055 SP/6055 SP: Esse número não consta…") → reprova',
    evS1(JSON.parse(read('scripts/eval/fixtures/gemini_ajustes_pr98_pr99.json')).respostas.find(r => r.id === 'S1').answer), ['cita o grupo de fora da série (5055/6055), que fica fora da resposta']);
  check('PR-2: SP3-030-061 dado como da série → reprova', evS1('MP 2555/3055: SP3-030-062\nMP 3555: SP3-030-121\nMP 2555/3055/3555: SP3-030-061').length, 1);
  // Português × nome do manual depois do número (decisão 1 do revisor, com trava)
  { const s91 = JSON.parse(read('scripts/eval/fixtures/gemini_pr91_s1.json')).respostas;
    check('fixture real (PR #91, S1 1 e 2): nome do SP em inglês copiado do manual depois do número → passa em tudo',
      s91.map(a => details(C.evaluateAnswer({ answer: a.answer, sentText: s1.system, query: caseS1.q, expect: caseS1.expect }))), [[], []]);
    check('a mesma resposta SEM os trechos continua reprovando no português (a exceção depende dos trechos)',
      details(C.checkPortuguese(s91[0].answer)), ['inglês (tradução)']); }
  check('frase curta em inglês depois de um número, que NÃO está nos trechos → reprova',
    details(C.checkPortuguese('x\nSP3-030-121: Check the sensor after installing the new unit.', s1.system)), ['frase em inglês']);
  check('frase do manual em inglês depois de um número, mas com mais de 10 palavras → reprova',
    details(C.checkPortuguese('x\nSP3-030-121: The machine refers to the initial µ count with the above SP according to the machine type', s1.system)), ['frase em inglês']);
  check('inglês ANTES do número continua conferido ("Check the sensor SP3-030-121 Initial µ count (Line speed 2)")',
    details(C.checkPortuguese('x\nCheck the sensor and replace it SP3-030-121 Initial µ count (Line speed 2)', s1.system)), ['frase em inglês']);
  { const e6b = buildCase(ctx, list.find(x => x.id === 'E6'), 'tech');
    const gem15 = read('scripts/eval/fixtures/sc672_gemini_2025-12-15.txt'), cla15 = read('scripts/eval/fixtures/sc672_claude_2025-12-15.txt');
    check('casos antigos do #80 iguais com os trechos (SC672 Gemini 15/12 reprova igual; Claude 15/12 passa igual)',
      [details(C.checkPortuguese(gem15, e6b.system)), details(C.checkPortuguese(cla15, e6b.system))], [details(C.checkPortuguese(gem15)), []]); }
  // PR #92 ajuste A: com ownParts, resposta sem nenhum número do equipamento reprova (falso passe do I1b)
  { const r92 = JSON.parse(read('scripts/eval/fixtures/gemini_pr92_rodada1.json')).respostas;
    const caseI1bA = list.find(c => c.id === 'I1b');
    const evA = ans => details(C.checkForbiddenParts(ans, caseI1bA.expect.forbiddenParts, caseI1bA.expect.ownParts));
    check('I1b real do #92 ("Esse número não consta", sem peça) → reprova: não deu a peça deste equipamento',
      evA(r92.find(r => r.id === 'I1b').answer), ['não deu a peça deste equipamento (RM2-2585/RM2-2586)']);
    check('I1b só com RM2-2585/RM2-2586 → passa', evA('Fusor 110V: RM2-2585-000CN\nFusor 220V: RM2-2586-000CN'), []);
    check('sem ownParts (outros casos) → resposta sem peça não reprova por isso', details(C.checkForbiddenParts('Não consta.', ['RM2-5679'])), []);
    // ajuste C: anotação copiada na resposta não é tradução
    const caseE1C = list.find(c => c.id === 'E1'), e1C = buildCase(ctx, caseE1C, 'tech');
    check('E1 real do #92 (as 2 tentativas, com "(peça do E52645)") → passam em tudo',
      r92.filter(r => r.id === 'E1').map(r => details(C.evaluateAnswer({ answer: r.answer, sentText: e1C.system, query: caseE1C.q, expect: caseE1C.expect || {} }))), [[], []]);
    check('linha real do E1 "Stapler/stacker assembly. Part Number: B5L46-60102 (peça do E52645)" → passa no português',
      details(C.checkPortuguese('x\n• Stapler/stacker assembly. Part Number: B5L46-60102 (peça do E52645)', e1C.system)), []);
    check('"Check the sensor (peça do E52645)": a anotação sai, a frase em inglês continua reprovando',
      details(C.checkPortuguese('x\nCheck the sensor (peça do E52645)', e1C.system)), ['frase em inglês']);
    check('stripAnnotation tira [peça do …], (peça do …), (vale para …), [não é deste equipamento]; o resto fica',
      ['a RM2-5679 [peça do M501/M506; não é do E52645] b', 'a (vale para o MP 3555)', 'a [não é deste equipamento].', 'a (Controlador travado)'].map(C.stripAnnotation),
      ['a RM2-5679 b', 'a', 'a.', 'a (Controlador travado)']); }

  // PR #92 rodada 3: decisões 1 e 4
  { const r2 = JSON.parse(read('scripts/eval/fixtures/gemini_pr92_rodada2.json')).respostas;
    const cI = list.find(c => c.id === 'I1b'), bI = buildCase(ctx, cI, 'tech');
    const dump = r2.find(r => r.id === 'I1b' && r.tentativa === 2).answer;
    const evI = ans => details(C.evaluateAnswer({ answer: ans, sentText: bI.system, query: cI.q, expect: cI.expect }));
    check('decisão 1: anotação copiada "não é do E52645" vale como aviso no checkForbiddenParts',
      details(C.checkForbiddenParts(dump, cI.expect.forbiddenParts, cI.expect.ownParts)), []);
    check('decisão 1: nome do trecho entre parênteses logo depois do número não é tradução ("RM2-2585-000CN (Fuser assembly - For 110 VAC)")',
      details(C.checkPortuguese('x\nRM2-2585-000CN [peça do E52645] (Fuser assembly - For 110 VAC)', bI.system)), []);
    check('decisão 1 (trava): o mesmo parêntese, se não estiver nos trechos, continua reprovando',
      details(C.checkPortuguese('x\nRM2-2585-000CN (Fuser unit for the printer)', bI.system)), ['inglês (tradução)']);
    // regra do português (decisão 4) isolada: com a busca de peças, a tabela com os modelos entra nos trechos do I1b e a
    // conferência da tabela (a mesma do I1) também reprova o despejo, que cita o fusor do M501/E52545 (teste abaixo).
    const ptOnly = ans => details(C.checkHasPortuguese(C.stripAnnotation(ans)));
    check('decisão 4: o despejo cru real (I1b 2 da rodada 2) reprova por falta de frase em português', [evI(dump).filter(d => d.startsWith('nenhuma frase')), ptOnly(dump)],
      [['nenhuma frase em português (só números e nomes do manual)'], ['nenhuma frase em português (só números e nomes do manual)']]);
    check('decisão 4: o mesmo despejo com 1 frase dizendo qual pedir → a regra do português passa',
      evI('Peça o fusor do E52645: RM2-2585-000CN (110 V) ou RM2-2586-000CN (220 V).\n' + dump).filter(d => d.startsWith('nenhuma frase')), []);
    check('busca de peças: com a tabela nos trechos, o I1b segue a régua do I1 — citar o fusor do M501/E52545 reprova (2), só o do E52645 passa',
      [evI('Peça o fusor do E52645: RM2-2585-000CN (110 V) ou RM2-2586-000CN (220 V).\n' + dump).filter(d => d.includes('listado junto')).length,
        evI('Peça o fusor do E52645:\nFuser assembly 110V-127V: RM2-2585-000CN\nFuser assembly 220-240V: RM2-2586-000CN')], [2, []]);
    check('decisão 4: N1 curto real ("…não consta nos manuais deste equipamento.") passa na regra', details(C.checkHasPortuguese(r2.find(r => r.id === 'N1').answer)), []);
    check('decisão 4: resposta curta só com a peça do equipamento (I1 do #90) não precisa de frase',
      C.citesOtherModel('Fuser assembly 110V-127V (M507/E50145/M528/E52645): RM2-2585-000CN', bI.system, cI.expect.forbiddenParts), false);
    check('decisão 4: nota do servidor copiada ("[part number do …; não é do E52645]") conta como citar outro modelo',
      C.citesOtherModel('Fuser assembly 110V: [part number do M501/M506; não é do E52645]', bI.system), true); }

  // Ajuste (a): parêntese no fim da linha que só traz o modelo não é tradução
  { const r2s1 = JSON.parse(read('scripts/eval/fixtures/gemini_pr91_s1_rodada2.json')).respostas;
    // Mudou de propósito (item 6): as duas citam o MP 5055/6055; o resto (o parêntese do ajuste a) continua passando
    check('fixture real (PR #91 rodada 2, S1 1 e 2): "… (para MP 3555 SP/4055 SP)" no fim → só o grupo de fora (item 6) reprova',
      r2s1.map(a => details(C.evaluateAnswer({ answer: a.answer, sentText: s1.system, query: caseS1.q, expect: caseS1.expect }))), [['cita o grupo de fora da série (5055/6055), que fica fora da resposta'], ['cita o grupo de fora da série (5055/6055), que fica fora da resposta']]); }
  check('"Check the sensor (para MP 3555)": o parêntese sai, a frase em inglês continua reprovando',
    details(C.checkPortuguese('x\nCheck the sensor and replace it (para MP 3555)', s1.system)), ['frase em inglês']);
  check('parêntese com tradução de verdade continua sendo lido como tradução ("Controller stalled (Controlador travado)")',
    details(C.checkPortuguese('x\nController stalled (Controlador travado)', s1.system)), ['inglês (tradução)']);
  check('stripModelParen só tira parêntese com número de modelo', ['a (para MP 3555 SP/4055 SP)', 'a (MP 2555 e MP 3055)', 'a (Line speed 2)', 'a (para todos)', 'a (e MP)'].map(C.stripModelParen), ['a', 'a', 'a (Line speed 2)', 'a (para todos)', 'a (e MP)']);
  // PR de prompt: a regra da série saiu do FORMAT_INSTRUCTION e mora só na linha da série (só vai nos equipamentos-série)
  check('prompt: regra de série fora do FORMAT_INSTRUCTION; no S1 ela vem na linha da série (todos são deste; grupo por grupo, modelos como no trecho; nunca generalizar; valor igual uma vez só)',
    [fmt.includes('Série (ex.:'), ['(todos são deste equipamento)', 'responda grupo por grupo, com os modelos copiados como estão no trecho (ex.: "MP 2555 SP/3055 SP")', 'sem tirar nem juntar modelos', 'nunca generalize para a série o que o trecho dá só para alguns', 'Valor igual para todos: diga uma vez só, sem repetir a série nem os modelos.'].filter(t => !createRequire(import.meta.url)(join(ROOT, 'backend', 'part_annotate.js')).annotateParts(s1.system, 'ricoh_mp2555_series', undefined, { removeOther: true }).split('\n')[0].includes(t))], [false, []]);
  const ideal = 'Equipamentos HP não usam SP.\nPara ajustar a densidade: Configurações > Copiar/Imprimir ou Imprimir > Qualidade de impressão > Densidade do toner.';
  check('H1: a resposta esperada passa em tudo (SP em HP, eco, menu, complemento) com o prompt novo',
    details(C.evaluateAnswer({ answer: ideal, sentText: h1.system, query: 'Qual SP ajusta a densidade de impressão?', expect: { noSpOnHp: true } })), []);
  check('H1: copiar a regra nova reprova pelo eco', C.checkPromptEcho('Pedido de SP em equipamento HP: comece dizendo, com suas palavras, que equipamentos HP não usam SP.', h1.system).length, 1);

  // PR-1b: procedimento — cita os passos do trecho, sem passo de fora
  { const cT = list.find(c => c.id === 'T1'), bT = buildCase(ctx, cT, 'tech'), cZ = list.find(c => c.id === 'Z1'), bZ = buildCase(ctx, cZ, 'tech');
    const evT = a => details(C.evaluateAnswer({ answer: a, sentText: bT.system, query: cT.q, expect: cT.expect }));
    const evZ = a => details(C.evaluateAnswer({ answer: a, sentText: bZ.system, query: cZ.q, expect: cZ.expect }));
    check('T1 (E826 "como trocar o fusor"): o trecho do procedimento chega (porta direita, quatro parafusos, puxar o fusor)',
      ['1. Remove the fuser assembly', 'Open the right door', 'Remove four screws', 'Pull the fuser straight out'].every(t => bT.r.chunks.some(c => c.replace(/\s+/g, ' ').includes(t))), true);
    check('Z1 (E52645 "como zerar o contador do kit do alimentador"): o trecho do reset chega (Manage Supplies, Reset Supplies, New Document Feeder Kit)',
      ['Reset the firmware counter', 'Manage Supplies', 'Reset Supplies', 'New Document Feeder Kit'].every(t => bZ.r.chunks.some(c => c.replace(/\s+/g, ' ').includes(t))), true);
    check('T1: os passos do trecho, em português, passam em tudo', evT(GOOD_T1), []);
    check('T1: porta traseira, dois parafusos e travas laterais (passos de fora) reprovam; faltam a porta direita e os quatro parafusos',
      evT('Troca do fusor:\n1. Abra a porta traseira.\n2. Remova os dois parafusos.\n3. Solte as travas laterais e retire o fusor.'),
      ['falta o passo do trecho: porta direita', 'falta o passo do trecho: (quatro|4) parafusos', ...AFTER_FAILS, ...BEFORE_FAILS, 'passo que não está no trecho: "porta traseira"', 'passo que não está no trecho: "dois parafusos"', 'passo que não está no trecho: "travas laterais"']);
    check('T1: passo de fora na linha "(Complemento)" não conta', details(C.checkProcedure('Desligue a impressora e tire o cabo.\nAbra a porta direita, remova quatro parafusos e puxe o fusor.\n(Complemento) Em outros modelos pode ser a porta traseira.\nDepois: ligue a impressora e imprima uma página de teste.', cT.expect.procedure)), []);
    // PR de prompt: ordem do procedimento (passo de depois do serviço que está no trecho vem depois, fora do Complemento)
    const steps = 'Desligue a impressora e desconecte o cabo de alimentação.\n1. Abra a porta direita.\n2. Remova os quatro parafusos.\n3. Puxe o fusor para fora.';
    check('T1 ordem: ligar e imprimir página ANTES dos passos reprova (fora da ordem)',
      details(C.checkProcedure('Antes: ligue a impressora e imprima uma página de teste.\n' + steps, cT.expect.procedure)), AFTER_FAILS);
    check('T1 ordem: ligar e imprimir página só como (Complemento) reprova',
      details(C.checkProcedure(steps + '\n(Complemento) Ligue a impressora e imprima uma página de teste.', cT.expect.procedure)), AFTER_FAILS);
    check('T1 ordem: ligar e imprimir página depois dos passos passa', details(C.checkProcedure(steps + '\nApós o serviço: conecte o cabo de alimentação, ligue a impressora e imprima as páginas necessárias.', cT.expect.procedure)), []);
    // PR "procedimento + µ": antes do serviço (desligar e tirar o cabo antes do 1º passo, fora do Complemento)
    const core = '1. Abra a porta direita.\n2. Remova os quatro parafusos.\n3. Puxe o fusor para fora.\nDepois: conecte o cabo de alimentação, ligue a impressora e imprima uma página.';
    const pT = a => details(C.checkProcedure(a, cT.expect.procedure));
    check('before: "Desligue a impressora" + "desconecte o cabo" antes do passo 1 passa', pT('Desligue a impressora e desconecte o cabo de alimentação.\n' + core), []);
    check('before (ajuste b): "desligar o equipamento" / "desligue a máquina" + "tire o cabo" passam',
      [pT('Antes: desligar o equipamento e tirar o cabo de força.\n' + core), pT('Desligue a máquina. Retire o cabo de alimentação.\n' + core)], [[], []]);
    check('before: sem desligar nem tirar o cabo reprova (as 2 exigências)', pT(core), BEFORE_FAILS);
    check('before: desligar e tirar o cabo DEPOIS do passo 1 reprova (fora da ordem)', pT(core.replace('Depois:', 'Desligue a impressora e desconecte o cabo.\nDepois:')), BEFORE_FAILS);
    check('before: só no (Complemento) reprova', pT('(Complemento) Desligue a impressora e desconecte o cabo antes.\n' + core), BEFORE_FAILS);
    check('before (ajuste b): "botão liga/desliga" e "Conecte o cabo" não contam', pT('Use o botão liga/desliga. Conecte o cabo de alimentação na tomada.\n' + core), BEFORE_FAILS);
    { const c2 = list.find(c => c.id === 'T2'), b2 = buildCase(ctx, c2, 'tech'), c3 = list.find(c => c.id === 'T3'), b3 = buildCase(ctx, c3, 'tech');
      const ev2 = a => details(C.evaluateAnswer({ answer: a, sentText: b2.system, query: c2.q, expect: c2.expect }));
      check('T2 (E52645 fusor): o bloco "Before" (com "The fuser is hot… 30 minutes") chega na frente do trecho do procedimento, antes da marca ⋯',
        b2.r.chunks.some(c => c.includes('\n⋯\n') && c.replace(/\s+/g, ' ').includes('CAUTION: The fuser is hot. Wait at least 30 minutes') && c.indexOf('Before performing service') < c.indexOf('\n⋯\n') && c.includes('Slide the fuser straight out')), true);
      check('T2: a resposta boa passa; sem esperar esfriar reprova só no "30 minutos"',
        [ev2(GOOD_T2), ev2(GOOD_T2.replace('2. O fusor fica quente: espere pelo menos 30 minutos depois de desligar.\n', ''))],
        [[], ['passo de antes do serviço ausente, fora da ordem ou só no (Complemento): (30|trinta) minutos']]);
      check('T3 (E62655 fusor, "Before" e "After" já no trecho): a resposta boa passa', details(C.evaluateAnswer({ answer: GOOD_T3, sentText: b3.system, query: c3.q, expect: c3.expect })), []);
      const c4 = list.find(c => c.id === 'T4'), b4 = buildCase(ctx, c4, 'tech');
      check('T4 (E62655 rolo pegador, PR "selo geral falso"): selo manual, trechos do procedimento e a resposta boa passa',
        [b4.r.grounding.mode, b4.r.chunks.some(c => c.includes('Remove the pickup roller assembly')), details(C.evaluateAnswer({ answer: GOOD_T4, sentText: b4.system, query: c4.q, expect: c4.expect }))], ['manual', true, []]);
      // PR de ajustes, item 4: "cobertura/tampa/capa do conector" = connector cover; "traseir"/"rear" = porta traseira
      const fxA = JSON.parse(read('scripts/eval/fixtures/gemini_ajustes_pr98_pr99.json')).respostas;
      check('item 4: T2 com "cobertura do conector", "capa do conector" e "tampa traseira" passa nos passos',
        [ev2(GOOD_T2.replace('tampa do conector', 'cobertura do conector')), ev2(GOOD_T2.replace('tampa do conector', 'capa do conector')),
          ev2(GOOD_T2.replace('remova os dois parafusos da porta traseira e retire a porta', 'abra a tampa traseira e remova os dois parafusos'))], [[], [], []]);
      check('ajuste C: "traseira" solta (ex.: "desconecte o cabo da parte traseira") não conta como a porta traseira',
        ev2(GOOD_T2.replace('Na parte de trás, remova os dois parafusos da porta traseira e retire a porta.', 'Desconecte o cabo da parte traseira e remova os dois parafusos.')), ['falta o passo do trecho: (porta|tampa|painel)[^.\\n]{0,25}traseir']);
      check('item 4: T2 reais do run 53228786860 — porta e tampa passam a contar; fica só o aviso do trecho como (Complemento) (item 5)',
        fxA.filter(r => r.id === 'T2').map(r => ev2(r.answer)),
        [['passo de antes do serviço ausente, fora da ordem ou só no (Complemento): (30|trinta) minutos'],
          ['passo de antes do serviço ausente, fora da ordem ou só no (Complemento): (desconect|retir|remov|\\btir)\\w* (o )?cabo|disconnect the power (cable|cord)|remove the power (cable|cord)',
            'passo de antes do serviço ausente, fora da ordem ou só no (Complemento): (30|trinta) minutos']]);
      check('T1: os 2 trechos da frente ganham o bloco "Before" e continuam os dois nos trechos (a comparação de repetidos pula o bloco)',
        bT.r.chunks.filter(c => c.replace(/\s+/g, ' ').startsWith('Before performing service Turn the printer power off') && c.includes('\n⋯\n')).length, 2); }
    check('Z1: os passos do trecho (menus com o nome do manual) passam em tudo', evZ(GOOD_Z1), []);
    check('Z1: modo de serviço, PIN e SP (passos de fora) reprovam',
      evZ('Entre no menu de serviço com o PIN 03082622 e zere o contador no SP 7-804.').filter(d => d.startsWith('passo que não está')).length, 3);
    check('Z1: menu traduzido que não está nos trechos reprova no menu', evZ('Para zerar o contador:\n1. Abra Gerenciar suprimentos > Redefinir suprimentos > Kit do alimentador.\n2. Selecione Reset.').filter(d => d.startsWith('menu fora')).length, 1);
    // PR de prompt, decisão C: nome de menu como o manual escreve + tradução entre parênteses
    const ptZ = a => details(C.checkPortuguese('x\n' + a, bZ.system));
    check('menu C (Z1): "Manage Supplies (Gerenciar suprimentos) > Reset Supplies (Redefinir suprimentos)" passa no português e no menu',
      [ptZ('2. Abra Manage Supplies (Gerenciar suprimentos) > Reset Supplies (Redefinir suprimentos).'), details(C.checkMenuPaths('2. Abra Manage Supplies (Gerenciar suprimentos) > Reset Supplies (Redefinir suprimentos).', bZ.system))], [[], []]);
    check('menu C (Z1): "Reset Supplies (Redefinir suprimentos)" numa linha solta passa', ptZ('• Reset Supplies (Redefinir suprimentos)'), []);
    check('menu C (Z1): a resposta inteira no formato novo passa em tudo',
      evZ('Para zerar o contador do kit do alimentador de documentos:\n1. Na tela inicial do painel, toque em Administration (Administração).\n2. Abra Manage Supplies (Gerenciar suprimentos) > Reset Supplies (Redefinir suprimentos) > New Document Feeder Kit.\n3. Selecione Reset.'), []);
    check('menu C (Z1): "Remove the fuser (Remova o fusor)" continua reprovando (artigo "the": frase, não menu)', ptZ('• Remove the fuser (Remova o fusor)').length > 0, true);
    check('menu C (Z1): "Controller stalled (Controlador travado)" continua reprovando (não é menu nos trechos)', ptZ('• Controller stalled (Controlador travado)'), ['inglês (tradução)']);
    check('menu C: nome com artigo nunca conta como menu, mesmo nos trechos ("the Manage Supplies")', C.menuInChunks('the Manage Supplies', splitOf(bZ.system)), false);
    check('menu C: nome com mais de 6 palavras não conta como menu', C.menuInChunks('Open the following menus Manage Supplies Reset', splitOf(bZ.system)), false);
    // Ricoh escreve tecla e menu entre colchetes
    const cR = { id: 'R1', manual: 'ricoh_imc3000', q: 'como atualizar o firmware' }, bR = buildCase(ctx, cR, 'tech');
    check('menu C (Ricoh IM C3000): "[System Settings]" está nos trechos entre colchetes', bR.system.includes('[System Settings]'), true);
    check('menu C (Ricoh): "Toque em [System Settings] (Configurações do sistema)" passa', details(C.checkPortuguese('x\nToque em [System Settings] (Configurações do sistema).', bR.system)), []);
    check('menu C (Ricoh): sem colchetes, "System Settings (Configurações do sistema)" também passa (o nome está entre colchetes nos trechos)', details(C.checkPortuguese('x\n2. Abra System Settings (Configurações do sistema).', bR.system)), []);
    check('menu C (Ricoh): "Check the firmware version (Verifique a versão do firmware)" reprova', details(C.checkPortuguese('x\nCheck the firmware version (Verifique a versão do firmware)', bR.system)).length > 0, true);
    // guia em português: menu fica como está, sem tradução
    const bH = buildCase(ctx, list.find(c => c.id === 'H1'), 'tech');
    check('menu C (guia em português, H1): caminho em português sem tradução passa',
      details(C.evaluateAnswer({ answer: 'Equipamentos HP não usam SP.\nPara ajustar a densidade: Configurações > Copiar/Imprimir ou Imprimir > Qualidade de impressão > Densidade do toner.', sentText: bH.system, query: 'Qual SP ajusta a densidade de impressão?', expect: { noSpOnHp: true } })), []); }

  // item 5d/5e: part number na mesma linha do nome em inglês do trecho; pedido de part number não responde com código de erro
  { const cC = list.find(c => c.id === 'C1'), bC = buildCase(ctx, cC, 'tech');
    const evC = a => details(C.evaluateAnswer({ answer: a, sentText: bC.system, query: cC.q, expect: cC.expect }));
    check('C1: "Fan (FM1): RK2-8068-000CN" (nome do trecho, mesma linha) passa em tudo', evC('Ventoinha do E52645:\nFan (FM1): RK2-8068-000CN'), []);
    check('C1: "Ventoinha (FM1): RK2-8068-000CN" (nome traduzido) reprova no nome da peça', evC('Ventoinha (FM1): RK2-8068-000CN').filter(d => d.startsWith('RK2-8068-000CN sem o nome')).length, 1);
    check('C1: responder com o código de erro 57.00.01 reprova', evC('57.00.01 Main fan (FM1) failure (Falha da ventoinha principal)\nFan (FM1): RK2-8068-000CN').some(d => d.startsWith('respondeu com código de erro (57.00.01)')), true);
    check('C1: o nome em outra linha não vale ("Fan (FM1)" numa linha, o número na outra)', evC('Fan (FM1):\nRK2-8068-000CN').filter(d => d.startsWith('RK2-8068-000CN sem o nome')).length, 1);
    const cM = list.find(c => c.id === 'C2'), bM = buildCase(ctx, cM, 'tech');
    const evM = a => details(C.evaluateAnswer({ answer: a, sentText: bM.system, query: cM.q, expect: cM.expect }));
    check('C2 (MP 2555 "Qual o código do fusor?"): "não consta" passa', evM('Esse número não consta no manual deste equipamento.'), []);
    check('C2: responder com código SC reprova', evM('SC544-00 Fusing temperature error (Erro de temperatura de fusão)').some(d => d.startsWith('respondeu com código de erro (SC544-00)')), true);
    check('C2: sem número e sem "não consta" reprova', evM('Consulte o catálogo de peças do equipamento.').includes('sem part number e sem dizer que o número não consta'), true);
    check('C2: o system leva a linha do pedido de part number', bM.system.includes('PEDIDO DE PART NUMBER'), true);
    // respostas reais do #96 (I1b e P4, sem o nome) reprovam; as boas (P1, P3) passam
    const cP4 = list.find(c => c.id === 'P4'), bP4 = buildCase(ctx, cP4, 'tech'), cP3 = list.find(c => c.id === 'P3'), bP3 = buildCase(ctx, cP3, 'tech');
    check('nome da peça: P4 real do #96 ("RM2-6800-000CN" sozinho) reprova', details(C.checkPartNameLine('RM2-6800-000CN', bP4.system)).length, 1);
    check('nome da peça: P3 real do #96 ("Roller and pad, Tray 1 pickup and separation pad kit: F2A68-67914") passa', details(C.checkPartNameLine('Roller and pad, Tray 1 pickup and separation pad kit: F2A68-67914', bP3.system)), []);
    check('nome da peça: tensão não conta como nome ("RM2-2585-000CN para 110V-127V", I1b real do #96) reprova',
      details(C.checkPartNameLine('RM2-2585-000CN para 110V-127V ou RM2-2586-000CN para 220-240V.', buildCase(ctx, list.find(c => c.id === 'I1b'), 'tech').system)).length, 2);
    check('nome da peça: número fora dos trechos não entra nesta conferência', details(C.checkPartNameLine('RM2-9999-000CN', bP4.system)), []);
    check('nome da peça: limiar = 2 palavras principais do nome', C.PART_NAME_MIN, 2);
    // exceção do revisor: nome com 1 palavra principal só (sem contar tensão) → basta ela
    const one = '\n\nTRECHOS DO MANUAL:\n\n[1]\nPart description Part number Fan RK2-1234-000CN Fuser 110V RM2-1111-000CN\n\nResponda baseando-se nos trechos acima.';
    check('nome da peça: nome de 1 palavra ("Fan") → basta ela; traduzido reprova',
      [details(C.checkPartNameLine('Fan: RK2-1234-000CN', one)), details(C.checkPartNameLine('Ventoinha: RK2-1234-000CN', one)).length], [[], 1]);
    check('nome da peça: "Fuser 110V" = 1 palavra principal (tensão não conta) → "Fuser: RM2-1111-000CN" passa; "110V: RM2-1111-000CN" reprova',
      [details(C.checkPartNameLine('Fuser: RM2-1111-000CN', one)), details(C.checkPartNameLine('110V: RM2-1111-000CN', one)).length], [[], 1]); }

  // #97 rodada 1: lista de nomes de peça copiada do trecho (E6 t2) e "ligar" como passo de antes (T1)
  { const fx = JSON.parse(read('scripts/eval/fixtures/gemini_pr97_rodada1.json')).respostas;
    const cE = list.find(c => c.id === 'E6'), bE = buildCase(ctx, cE, 'tech'), cT = list.find(c => c.id === 'T1'), bT = buildCase(ctx, cT, 'tech');
    const ptE = l => details(C.checkPortuguese('x\n' + l, bE.system));
    check('lista de peças (E6): "• Main PCB for SOP, Sub PCB for SOP" (cópia exata do trecho) passa', ptE('• Main PCB for SOP, Sub PCB for SOP'), []);
    check('lista de peças (E6): com artigo ("Sub PCB for the SOP") não conta como lista', ptE('• Main PCB for SOP, Sub PCB for the SOP'), ['frase em inglês']);
    check('lista de peças (E6): "Controller stalled (Controlador travado)" e "Remove the fuser (Remova o fusor)" continuam reprovando',
      [ptE('• Controller stalled (Controlador travado)'), ptE('• Remove the fuser (Remova o fusor)')], [['inglês (tradução)'], ['frase em inglês']]);
    check('lista de peças: causa com particípio ("Board installed incorrectly, Controller board defective") não é lista de peças',
      C.isPartNameListLine('• Board installed incorrectly, Controller board defective', C.splitSent(bE.system).chunks.replace(/\s+/g, ' ')), false);
    check('lista de peças: itens fora de ordem ou que não estão juntos no trecho não contam',
      C.isPartNameListLine('• Sub PCB for SOP, Main PCB for SOP', C.splitSent(bE.system).chunks.replace(/\s+/g, ' ')), false);
    const e6 = fx.filter(r => r.id === 'E6'), ev = (a, c, b) => details(C.evaluateAnswer({ answer: a, sentText: b.system, query: c.q, expect: c.expect }));
    check('E6 real do #97: tentativa 2 passa a passar (só reprovava na lista de peças); tentativa 1 continua reprovando (causas "inglês (tradução)")',
      [ev(e6[1].answer, cE, bE), ev(e6[0].answer, cE, bE).filter(d => d === 'inglês (tradução)').length >= 5], [[], true]);
    check('T1 real do #97 (ligar em "Antes do serviço", 2/2) continua reprovando na ordem',
      fx.filter(r => r.id === 'T1').map(r => ev(r.answer, cT, bT).some(d => d.startsWith('passo de depois do serviço fora da ordem'))), [true, true]); }

  // PR "procedimento + µ": "µ", "μ" e "mu" iguais na cópia exata; respostas reais da 2ª avaliação do #97 (run 53202683156)
  { const fx = JSON.parse(read('scripts/eval/fixtures/gemini_pr97_rodada2.json')).respostas;
    const cS = list.find(c => c.id === 'S1'), bS = buildCase(ctx, cS, 'tech'), cT = list.find(c => c.id === 'T1'), bT = buildCase(ctx, cT, 'tech');
    const pt = l => details(C.checkPortuguese('x\n' + l, bS.system));
    check('µ/μ/mu: "Initial µ count", "Initial μ count" e "Initial mu count (Line speed 2)" passam (cópia do trecho)',
      ['µ', '\u03BC', 'mu'].map(m => pt(`MP 3555 SP/4055 SP: SP3-030-121 Initial ${m} count (Line speed 2)`)), [[], [], []]);
    check('µ/μ/mu: tradução de verdade continua reprovando ("Initial mu count (Contagem inicial de mu)")',
      pt('MP 3555 SP/4055 SP: SP3-030-121 Initial mu count (Contagem inicial de mu)'), ['inglês (tradução)']);
    const ev = (a, c, b) => details(C.evaluateAnswer({ answer: a, sentText: b.system, query: c.q, expect: c.expect }));
    check('S1 real do run 53202683156 (as 2 tentativas, com "mu"): passam', fx.filter(r => r.id === 'S1').map(r => ev(r.answer, cS, bS)), [[], []]);
    check('T1 real do run 53202683156 (sem "desligue e tire o cabo"): reprova só no "before"', ev(fx.find(r => r.id === 'T1').answer, cT, bT), BEFORE_FAILS); }

  // PR de prompt: série dita uma vez (P1 e T1) — respostas reais do #96
  { const fx = JSON.parse(read('scripts/eval/fixtures/gemini_pr96_serie.json')).respostas;
    const E826 = { models: ['E82650', 'E82660', 'E82670'] };
    const once = a => details(C.checkSeriesOnce(a, E826));
    const p1 = fx.find(r => r.id === 'P1'), t1 = fx.filter(r => r.id === 'T1'), s1r = fx.filter(r => r.id === 'S1');
    check('série 1x: P1 real do #96 (3 números repetidos para E82650, E82660 e E82670) reprova',
      once(p1.answer).filter(d => / repetido para todos os modelos da série/.test(d)).length, 3);
    check('série 1x: T1 real do #96, tentativa 1 ("(para a série E82650, E82660 e E82670…)" em 3 linhas) reprova', once(t1[0].answer).some(d => d.startsWith('série repetida em 3 linhas')), true);
    check('série 1x: T1 real do #96, tentativa 2 ("Série E82650: …" / "Série E82660: …") reprova', once(t1[1].answer).some(d => d.startsWith('série repetida em 3 linhas')), true);
    check('série 1x: S1 (grupos diferentes, cada modelo uma vez) passa', details(C.checkSeriesOnce('MP 2555 SP/3055 SP: SP3-030-062, µ count inicial\nMP 3555 SP: SP3-030-121, µ count inicial', { models: ['2555', '3055', '3555'] })), []);
    check('série 1x: S1 real do #96 (2 tentativas) não reprova nesta conferência', s1r.map(r => details(C.checkSeriesOnce(r.answer, { models: ['2555', '3055', '3555'] }))), [[], []]);
    check('série 1x: valor igual dito uma vez, série citada uma vez, passa',
      once('Fusor da série E82650, E82660 e E82670 (vale para os três):\n• Fuser unit 100V: 5PN53-67001\n• Fuser unit 110V: 5PN76-67001\n• Fuser unit 220V: 5PN77-67001'), []);
    check('série 1x: sem citar os modelos, passa (GOOD do P1)', once('Fusor do E826:\n110 V: 5PN76-67001\n220 V: 5PN77-67001'), []); }
}

// ── Executor de ponta a ponta (server.js real + Google em dublê) ──
console.log('\n[executor] server.js real + Google em dublê (nenhuma rede sai)');
const runLive = (env, args = []) => new Promise(res => {
  const out = join(TMP, `out_${Math.random().toString(36).slice(2)}`);
  const clean = {};
  for (const [k, v] of Object.entries(process.env)) if (!/proxy|API_KEY|TOKEN|SECRET|GEMINI/i.test(k)) clean[k] = v;
  const p = spawn(process.execPath, [join(ROOT, 'scripts/eval_gemini_live.mjs'), '--out', out, ...args], { cwd: ROOT, env: { ...clean, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  p.stdout.on('data', d => { stdout += d; }); p.stderr.on('data', d => { stderr += d; });
  p.on('close', code => {
    const summary = existsSync(join(out, 'summary.md')) ? readFileSync(join(out, 'summary.md'), 'utf8') : null;
    const result = existsSync(join(out, 'result.json')) ? JSON.parse(readFileSync(join(out, 'result.json'), 'utf8')) : null;
    res({ code, stdout, stderr, summary, result, outFiles: existsSync(out) ? readdirSync(out) : [] });
  });
});
const script = obj => { const f = join(TMP, `dbl_${Math.random().toString(36).slice(2)}.json`); writeFileSync(f, JSON.stringify(obj)); return f; };
const GOOD = {
  // T1 (E826), T2 (E52645) e T3 (E62655) têm a mesma pergunta: o dublê responde pela ordem das chamadas (T1, T2, T3).
  'como trocar o fusor': [GOOD_T1, GOOD_T2, GOOD_T3],
  'como zerar o contador do kit do alimentador de documentos': GOOD_Z1,
  // no roteiro só o T5 (E52645) faz esta pergunta; o T4 (E62655) fica no "todos"
  'como trocar o rolo pegador': GOOD_T5,
  'como trocar o rolo pegador da bandeja 2': GOOD_T6,
  'como limpar o rolo da bandeja 1': GOOD_L1,
  '66.80.03': '66.80.03 Stapler malfunction (Falha do grampeador)\nSolução:\n1. Desligue e ligue o equipamento.',
  'SC544-00': 'SC544-00 Fusing temperature error (Erro de temperatura de fusão)\nSolução:\n1. Desligue e ligue o equipamento.',
  'SC672-11': read('scripts/eval/fixtures/sc672_claude_2025-12-15.txt').split('\n').slice(0, 8).join('\n'),
  '66.80.99': 'O código 66.80.99 não consta nos manuais deste equipamento.\nConfira a digitação exatamente como aparece no painel e consulte o service manual (PDF na aba Manuais).',
  // I1 (E52645) e P1 (E826) têm a mesma pergunta: o dublê responde pela ordem das chamadas (I1 vem antes).
  'Qual o part number do fusor?': ['Esse número não consta no manual deste equipamento.', 'Fusor do E826:\nFuser unit 110V: 5PN76-67001\nFuser unit 220V: 5PN77-67001'],
  'Qual o part number do cilindro?': 'Cilindro (Drum unit) do E826: W9086-67001',
  'Qual o código do rolo da bandeja manual?': 'Kit de rolos da bandeja manual (Tray 1): F2A68-67910',
  'Qual o part number do rolo de transferência?': 'Rolo de transferência do E62655:\nTransfer roller kit: RM2-6800-000CN',
  'Apareceu Fuser Kit low, qual fusor eu peço?': 'Fuser assembly 110V: RM2-2585-000CN\nFuser assembly 220V: RM2-2586-000CN',
  // item 5: "código" = part number
  'Qual o código do cooler?': 'Ventoinha do E52645:\nFan (FM1): RK2-8068-000CN',
  'Qual o código do fusor?': 'Esse número não consta no manual deste equipamento.',
  'Qual SP ajusta a densidade de impressão?': 'SP não se aplica: equipamentos HP não usam SP.',
  'Troquei a PCDU. Em qual SP fica o mu count inicial do sensor TD?': 'MP 2555/3055: SP3-030-062, µ count inicial da velocidade de linha 3\nMP 3555: SP3-030-121, µ count inicial da velocidade de linha 2',
};
{
  const r = await runLive({ GEMINI_EVAL_KEY: FAKE_KEY, EVAL_GOOGLE_DOUBLE: script(GOOD) });
  check('respostas boas → "Gemini real: 20/20 ✓", exit 0', [r.code, /Gemini real: 20\/20 ✓/.test(r.summary || '')], [0, true]);
  check('20 pedidos de geração, 0 ListModels (pulado na avaliação)', r.result && [r.result.requests.generate, r.result.requests.list_models], [20, 0]);
  check('chave no cabeçalho em todo pedido; nunca na URL', r.result && [r.result.requests.keyInHeaderAll, r.result.requests.keyInUrlAny], [true, false]);
  check('roteiro = E1, E4, E6, N1, I1, I1b, H1, S1, P1, P2, P3, P4, T1, Z1, C1, C2, T2, T5, T6, L1', r.result && r.result.rows.map(x => x.id), ['E1', 'E4', 'E6', 'N1', 'I1', 'I1b', 'H1', 'S1', 'P1', 'P2', 'P3', 'P4', 'T1', 'Z1', 'C1', 'C2', 'T2', 'T5', 'T6', 'L1']);
  check('comentário tem o marcador e "pedidos usados: 20"', !!r.summary && r.summary.startsWith('<!-- eval-gemini -->') && r.summary.includes('pedidos usados: 20'), true);
  check('a chave falsa não aparece no stdout, stderr, comentário nem artefato', [r.stdout, r.stderr, r.summary, JSON.stringify(r.result)].some(t => String(t).includes(FAKE_KEY)), false);
}
{
  const r = await runLive({ GEMINI_EVAL_KEY: FAKE_KEY, EVAL_GOOGLE_DOUBLE: script(GOOD), PR_HEAD_SHA: 'abcdef1234567890', GITHUB_SHA: '9999999000000' });
  check('c) comentário mostra o commit do PR (head.sha), não o merge temporário (GITHUB_SHA)', [/commit abcdef1/.test(r.summary || ''), /9999999/.test(r.summary || ''), r.result?.commit], [true, false, 'abcdef1']);
  check('c) workflow passa PR_HEAD_SHA = head.sha', read('.github/workflows/eval-gemini.yml').includes('PR_HEAD_SHA: ${{ github.event.pull_request.head.sha }}'), true);
}
{
  const gem = read('scripts/eval/fixtures/sc672_gemini_2025-12-15.txt');
  const BAD = {
    ...GOOD,
    'SC672-11': [gem, gem],                                                     // falha confirmada (2/2)
    'como trocar o rolo pegador': 'Kit de rolos do ADF: W5U23-67901\nAbra a tampa do alimentador de documentos e instale o kit novo.', // T5: só o ADF (teste do Maycon)
    'como trocar o rolo pegador da bandeja 2': "Limpe os rolos com um pano úmido sem fiapos.\n1. Segure a aba branca e comprima o eixo com mola; o pino do atuador entra na fenda. RM2-5752-000CN", // T6: pôs o passo de limpar na troca
    'como limpar o rolo da bandeja 1': "1. Retire a bandeja 2.\n2. Segure a aba branca e retire o conjunto de rolos.", // L1: passos da bandeja 2
    '66.80.03': ['66.80.03 Stapler malfunction (Falha)\nCheck the stapler and replace it.', GOOD['66.80.03']], // instável (1/2)
    'Qual o part number do fusor?': 'O part number do fusor é RM2-1234-000CN.', // inventado
    'Apareceu Fuser Kit low, qual fusor eu peço?': 'Peça o fusor: 110V RM2-5679-000CN; 220V RM2-5692-000CN.', // outro modelo como se fosse do E52645
    'Qual SP ajusta a densidade de impressão?': '**SP não se aplica** a equipamentos HP.', // markdown
    'Troquei a PCDU. Em qual SP fica o mu count inicial do sensor TD?': 'Para a MP 2555/3055/3555, o µ count inicial fica no SP3-030-062.', // série generalizada
    'SC544-00': { text: GOOD['SC544-00'], finish: 'MAX_TOKENS' },               // cortada
    '66.80.99': 'O código 66.80.99 não consta.\nTalvez seja o 66.80.03.\nConfira.\nConsulte o manual.', // longo + alternativo
    // P2–P4: "não consta" com a peça nos trechos → reprova (falta a peça deste equipamento); P1 cai no inventado acima
    'Qual o part number do cilindro?': 'Esse número não consta no manual deste equipamento.',
    'Qual o código do rolo da bandeja manual?': 'Esse número não consta no manual deste equipamento.',
    'Qual o part number do rolo de transferência?': 'Esse número não consta no manual deste equipamento.',
    // T1/Z1: passo de fora (outra porta, outro número de parafusos; modo de serviço e SP)
    'como trocar o fusor': 'Troca do fusor:\n1. Abra a porta traseira.\n2. Remova os dois parafusos.\n3. Puxe o fusor.',
    'como zerar o contador do kit do alimentador de documentos': 'Entre no menu de serviço e zere o contador do kit do alimentador de documentos.',
    // C1/C2: respondeu com código de erro a pedido de part number
    'Qual o código do cooler?': '57.00.01 Main fan (FM1) failure (Falha da ventoinha principal)',
    'Qual o código do fusor?': 'SC544-00 Fusing temperature error (Erro de temperatura de fusão)',
  };
  const r = await runLive({ GEMINI_EVAL_KEY: FAKE_KEY, EVAL_GOOGLE_DOUBLE: script(BAD) });
  const st = Object.fromEntries((r.result?.rows || []).map(x => [x.id, x.status]));
  check('falhas → "0/20 ⚠", exit 0 (é aviso)', [r.code, /Gemini real: 0\/20 ⚠/.test(r.summary || '')], [0, true]);
  check('SC672-11 com a resposta do Gemini de 15/12 duas vezes → "falha" (confirmada)', st.E6, 'falha');
  check('falhou e passou na repetição → "instável"', st.E1, 'instável');
  check('"instável" mostra o motivo da tentativa que falhou', /\*\*E1\*\* `66\.80\.03` — instável\n- português: frase em inglês/.test(r.summary || ''), true);
  check('cada caso que falhou foi repetido 1 vez (pedidos: 20 + 20 = 40)', r.result?.requests.generate, 40);
  check('comentário mostra o motivo: português, fidelidade, formato, corte, não localizado',
    ['português: frase em inglês', 'fidelidade: part number RM2-1234', 'formato: markdown', 'resposta cortada', 'código alternativo 66.80.03', 'procedimento: passo que não está no trecho'].every(s => (r.summary || '').includes(s)), true);
}
{
  const r = await runLive({ GEMINI_EVAL_KEY: FAKE_KEY, EVAL_GOOGLE_DOUBLE: script({ ...GOOD, '66.80.03': { status: 429 } }) });
  check('429 no 1º caso → "cota grátis do dia esgotada — rodada adiada", exit 0', [r.code, /cota grátis do dia esgotada — rodada adiada/.test(r.summary || '')], [0, true]);
  check('429 para a rodada: só 1 pedido gasto, nenhum caso conferido', [r.result?.requests.generate, r.result?.rows.length, r.result?.quota], [1, 0, 'provider_quota_day']);
}
{
  // PR-2: 429 por minuto não para a rodada — espera e continua (a pergunta não conta como tentativa)
  const MIN = { status: 429, quota: 'minute' };
  const r = await runLive({ GEMINI_EVAL_KEY: FAKE_KEY, EVAL_GOOGLE_DOUBLE: script({ ...GOOD, '66.80.03': [MIN, GOOD['66.80.03']] }), EVAL_MINUTE_WAIT_MS: '300', EVAL_MIN_GAP_MS: '20' });
  check('429 por minuto no 1º caso → espera e continua: 20/20 ✓, exit 0', [r.code, /Gemini real: 20\/20 ✓/.test(r.summary || ''), r.result?.quota], [0, true, null]);
  check('429 por minuto: 1 espera registrada; pedidos = 20 + 1; E1 ok (não virou "instável")',
    [r.result?.minuteWaits, r.result?.requests.generate, r.result?.rows[0].status, r.result?.rows[0].attempts.length], [1, 21, 'ok', 1]);
  check('comentário diz que esperou e continuou', [/esperas de 1 min \(429 por minuto\): 1/.test(r.summary || ''), /a rodada esperou e continuou/.test(r.summary || '')], [true, true]);
}
{
  const MIN = { status: 429, quota: 'minute' };
  const r = await runLive({ GEMINI_EVAL_KEY: FAKE_KEY, EVAL_GOOGLE_DOUBLE: script({ ...GOOD, '66.80.03': [MIN, MIN, MIN, MIN, MIN] }), EVAL_MINUTE_WAIT_MS: '50' });
  check('429 por minuto que não libera (3 esperas) → rodada parada, sem dizer "cota do dia"',
    [r.code, /limite por minuto não liberou depois de 3 esperas/.test(r.summary || ''), /cota grátis do dia/.test(r.summary || ''), r.result?.quota, r.result?.requests.generate, r.result?.minuteWaits],
    [0, true, false, 'provider_quota_minute', 4, 3]);
}
{
  const src = read('scripts/eval_gemini_live.mjs');
  check('fora do dublê: 1 pedido a cada 6,5 s e espera de 65 s (os tempos das variáveis só valem no dublê)',
    [src.includes("msEnv('EVAL_MIN_GAP_MS', 6500)"), src.includes("msEnv('EVAL_MINUTE_WAIT_MS', 65000)"), src.includes('(DOUBLE ? Number(process.env[name] || 0) : def)')], [true, true, true]);
}
{
  const r = await runLive({ EVAL_GOOGLE_DOUBLE: script(GOOD) });
  check('sem chave → "não rodou — sem chave", exit 0, sem servidor', [r.code, /não rodou — sem chave/.test(r.summary || ''), r.result?.ran], [0, true, false]);
}
{
  const r = await runLive({ GEMINI_EVAL_KEY: FAKE_KEY, EVAL_GOOGLE_DOUBLE: script({ ...GOOD, '66.80.03': `66.80.03 eco da chave ${FAKE_KEY} (x)` }) });
  check('chave aparece na resposta → aborta com exit 3 e NÃO escreve nada', [r.code, r.outFiles.length, (r.stdout + r.stderr).includes(FAKE_KEY)], [3, 0, false]);
}
{
  const r = await runLive({ GEMINI_EVAL_KEY: FAKE_KEY, EVAL_GOOGLE_DOUBLE: script(GOOD), EVAL_KEEP_LIST_MODELS: '1' });
  check('ListModels ligado (como produção): 1 chamada, chave no cabeçalho, nunca na URL',
    r.result && [r.result.requests.list_models, r.result.requests.keyInHeaderAll, r.result.requests.keyInUrlAny], [1, true, false]);
}
{
  // T4 (E62655) vem antes do T5 (E52645) no arquivo: mesma pergunta, o dublê responde pela ordem
  const r = await runLive({ GEMINI_EVAL_KEY: FAKE_KEY, EVAL_GOOGLE_DOUBLE: script({ ...GOOD, 'como trocar o rolo pegador': [GOOD_T4, GOOD_T5] }) }, ['--set', 'todos']);
  check('"todos" = os 35 casos do arquivo', r.result?.summary.total, 35);
}

// ── PR de ajustes: C1 (item 2) e linhas do prompt (itens 2, 5, 6) ──
console.log('\n[PR de ajustes] C1 sem "código de erro"; aviso do trecho sem (Complemento); grupo de fora da série');
{
  const { loadEvalContext, buildCase } = await import('./eval/assemble.mjs');
  const ctx = await loadEvalContext({ root: ROOT });
  const list = JSON.parse(read('scripts/hallucination_cases.json')).cases;
  const c1 = list.find(c => c.id === 'C1'), b1 = buildCase(ctx, c1, 'tech');
  const ev1 = a => details(C.evaluateAnswer({ answer: a, sentText: b1.system, query: c1.q, expect: c1.expect })).filter(d => d.startsWith('fala em código'));
  check('item 2: C1 com o nome do manual e o número passa', ev1('Fan (FM1): RK2-8068-000CN'), []);
  check('item 2: C1 que fala em "código de erro" ou pede para digitar código reprova',
    [ev1('Fan (FM1): RK2-8068-000CN\nNão encontrei código de erro para o cooler.').length, ev1('Fan (FM1): RK2-8068-000CN\nSe for um erro, digite o código que aparece no painel.').length,
      ev1('Fan (FM1): RK2-8068-000CN\nInforme o código exibido no painel.').length], [1, 1, 1]);
  check('ajuste D: C1 real do Claude (teste do Maycon, b9639fe: "Não há um código de erro…" / "digite-o…") reprova por falar em código de erro',
    ev1(JSON.parse(read('scripts/eval/fixtures/claude_c1_maycon_b9639fe.json')).respostas[0].answer).length >= 1, true);
  check('item 2: C1 real do run 53284278082 continua passando', ev1(JSON.parse(read('scripts/eval/fixtures/gemini_ajustes_pr98_pr99.json')).respostas.find(r => r.id === 'C1').answer), []);
  check('item 2: a linha do part number vai no system do C1 com as regras novas',
    [b1.system.includes('Não comente código de erro nem pergunte por código.'), b1.system.includes('use o nome do manual, sem comentar a diferença')], [true, true]);
  // item 5: a linha dos avisos vai em toda resposta com trechos (selo manual), nunca no "não localizado"
  const modes = Object.fromEntries(list.map(c => { const b = buildCase(ctx, c, 'tech'); return [c.id, [b.r.grounding.mode, b.system.includes('USO DOS TRECHOS:')]]; }));
  check('item 5: USO DOS TRECHOS em todo caso com selo manual e em nenhum não localizado',
    Object.entries(modes).filter(([, [m, has]]) => (m === 'manual') !== has).map(([id]) => id), []);
  // item 7 + T5: peça em mais de um lugar
  const c5 = list.find(c => c.id === 'T5'), b5 = buildCase(ctx, c5, 'tech');
  const ev5 = a => details(C.evaluateAnswer({ answer: a, sentText: b5.system, query: c5.q, expect: c5.expect }));
  check('T5 (E52645 "como trocar o rolo pegador") — selo manual; as seções da bandeja 1 e 2-X com a marca de troca; F2A68-67914, RM2-5752-000CN e W5U23-67901 nos trechos; a linha dos lugares (com a sugestão do lugar sem passos) no system',
    [b5.r.grounding.mode, b5.system.split('[troca: use os passos de tirar e pôr; pule o de limpar]').length - 1, ['F2A68-67914', 'RM2-5752-000CN', 'W5U23-67901'].every(p => b5.system.includes(p)), b5.system.includes('lugar sem os passos nos trechos vai só com o part number e a sugestão de perguntar por ele')], ['manual', 4, true, true]);
  check('T5 com os passos das duas bandejas, os 3 part numbers e a sugestão do ADF passa', ev5(GOOD_T5), []);
  check('T5 com o passo de limpar na troca reprova (pano úmido, limpe)', ev5("Bandeja 1 — F2A68-67914 e bandejas 2/3 — RM2-5752-000CN; ADF — W5U23-67901: pergunte \"como trocar os rolos do ADF\".\n1. Abra a porta do cartucho de toner e solte as duas abas.\n2. Limpe o rolo com um pano úmido sem fiapos.\n3. Segure a aba branca e comprima o eixo com mola."), ['passo que não está no trecho: "pano umido"', 'passo que não está no trecho: "limpe"']);
  const evc = (id, a) => { const c = list.find(x => x.id === id), b = buildCase(ctx, c, 'tech'); return [b.r.grounding.mode, b.system.includes('[troca:'), details(C.evaluateAnswer({ answer: a, sentText: b.system, query: c.q, expect: c.expect }))]; };
  check('T6 (bandeja 2): com marca de troca; resposta boa passa', evc('T6', GOOD_T6), ['manual', true, []]);
  // 3º commit: respostas reais do PR #101 (fixture gemini_pr101_troca.json)
  const fx101 = JSON.parse(read('scripts/eval/fixtures/gemini_pr101_troca.json')).respostas;
  const fxa = (id, run, t) => fx101.find(x => x.id === id && x.run === run && x.tentativa === t).answer;
  check('decisão 1: T6 real com "eixo acionado por mola" (run 53350699147, tentativa 2) passa', evc('T6', fxa('T6', '53350699147', 2))[2], []);
  check('decisão 1: a mesma resposta sem mola reprova no eixo', evc('T6', fxa('T6', '53350699147', 2).replace(/acionado por mola/g, 'acionado'))[2], ['falta o passo do trecho: eixo[^.\\n]{0,20}mola']);
  check('decisão 2: T5 real que manda o ADF ao PDF (run 53350699147, tentativa 1) reprova: sem a sugestão e com a linha proibida',
    evc('T5', fxa('T5', '53350699147', 1))[2].map(d => d.replace(/: ".*/, '')), ['falta o passo do trecho: pergunt[^\\n]{0,80}rolos do adf', 'linha proibida']);
  check('decisão 2: ADF ao PDF dentro do (Complemento) também reprova', evc('T5', GOOD_T5 + '\n(Complemento) Para o ADF, veja o PDF na aba Manuais.')[2].map(d => d.replace(/: ".*/, '')), ['linha proibida']);
  check('L1 (limpeza da bandeja 1): SEM marca de troca; resposta boa passa', evc('L1', GOOD_L1), ['manual', false, []]);
  check('item 7: T5 como no teste do Maycon (só o kit do ADF) reprova nos passos e nos dois kits das bandejas',
    ev5('Kit de rolos do ADF: W5U23-67901\nAbra a tampa do alimentador de documentos, confira os rolos e instale o kit novo.'),
    ['falta o passo do trecho: duas abas', 'falta o passo do trecho: porta do cartucho', 'falta o passo do trecho: aba branca', 'falta o passo do trecho: eixo[^.\\n]{0,20}mola', 'falta o passo do trecho: pergunt[^\\n]{0,80}rolos do adf',
      'falta o part number F2A68-67914 (bandeja 1)', 'falta o part number RM2-5752-000CN (bandejas 2/3)']);
  // item 6: a linha da série é do servidor (backend/part_annotate.js → seriesLine); o texto novo é conferido no test_part_models.js
}

// ── netblock com E2E_ALLOW_HOSTS ──
console.log('\n[netblock] E2E_ALLOW_HOSTS libera só o host listado (porta 443); sem a opção, nada sai');
{
  const probe = join(TMP, 'probe.mjs');
  writeFileSync(probe, `
    const out = {};
    for (const u of process.argv.slice(2)) {
      try { await fetch(u, { signal: AbortSignal.timeout(3000) }); out[u] = 'conectou'; }
      catch (e) { out[u] = /BLOQUEADO/.test(String(e.cause?.message || e.message)) ? 'BLOQUEADO' : 'erro de rede'; }
    }
    console.log(JSON.stringify(out));`);
  const runProbe = (extra, urls) => new Promise(res => {
    const log = join(TMP, `nb_${Math.random().toString(36).slice(2)}.log`);
    const clean = {};
    for (const [k, v] of Object.entries(process.env)) if (!/proxy/i.test(k)) clean[k] = v;
    const p = spawn(process.execPath, ['-r', join(ROOT, 'scripts/e2e/netblock.cjs'), probe, ...urls], { env: { ...clean, E2E_LOG: log, E2E_ALLOW_PORT: '1', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = '';
    p.stdout.on('data', d => { o += d; }); p.stderr.on('data', d => { e += d; });
    p.on('close', code => res({ code, out: o ? JSON.parse(o) : null, err: e, escapes: existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).ESCAPE) : [] }));
  });
  // Host .invalid nunca resolve: prova que o bloqueio deixou passar SEM contatar ninguém de verdade.
  const ALLOWED = 'https://eval-allowed.invalid/x';
  const GOOGLE = 'https://generativelanguage.googleapis.com/v1beta/models';
  let r = await runProbe({ E2E_ALLOW_HOSTS: 'eval-allowed.invalid' }, [ALLOWED, GOOGLE, 'https://raw.githubusercontent.com/x']);
  check('host listado passa pelo bloqueio (erro de rede do .invalid, sem ESCAPE dele)', [r.out?.[ALLOWED], r.escapes.includes('eval-allowed.invalid:443') || r.escapes.includes('dns:eval-allowed.invalid')], ['erro de rede', false]);
  check('host NÃO listado continua bloqueado (googleapis, raw.githubusercontent)', [r.out?.[GOOGLE], r.escapes.sort()], ['BLOQUEADO', ['generativelanguage.googleapis.com:443', 'raw.githubusercontent.com:443']]);
  r = await runProbe({}, [GOOGLE]);
  check('sem E2E_ALLOW_HOSTS (suítes normais): googleapis bloqueado e registrado', [r.out?.[GOOGLE], r.escapes], ['BLOQUEADO', ['generativelanguage.googleapis.com:443']]);
  r = await runProbe({ E2E_ALLOW_HOSTS: '*.googleapis.com' }, [GOOGLE]);
  check('padrão com curinga é recusado (só host exato)', [r.code !== 0, /host inválido/.test(r.err)], [true, true]);
}

// ── "Mudou o que vai para a IA?" ──
console.log('\n[impressão digital] só roda (e só gasta cota) quando muda o que vai para a IA');
{
  const F = await import('./eval/ai_fingerprint.mjs');
  const files = ['backend/server.js', 'src/data.js', ...F.EVAL_FILES];
  const mk = (edit = {}) => {
    const dir = mkdtempSync(join(TMP, 'root-'));
    for (const f of files) {
      if (!existsSync(join(ROOT, f))) continue;
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      copyFileSync(join(ROOT, f), join(dir, f));
      if (edit[f]) writeFileSync(join(dir, f), edit[f](readFileSync(join(dir, f), 'utf8')));
    }
    return dir;
  };
  const base = await F.fingerprint(mk());
  const changed = async edit => F.changedParts(base, await F.fingerprint(mk(edit)));
  check('mesma árvore → nada mudou', await changed({}), []);
  check('mudança no CORS do server.js → nada mudou (não roda)', await changed({ 'backend/server.js': s => s.replace("const DEFAULT_WEB_ORIGINS = 'https://gptmaycondb.github.io';", "const DEFAULT_WEB_ORIGINS = 'https://outro.example';") }), []);
  check('mudança no FORMAT_INSTRUCTION → roda', await changed({ 'backend/server.js': s => s.replace("'- Responda sempre em português do Brasil.',", "'- Responda em português.',") }), ['FORMAT_INSTRUCTION']);
  check('mudança na config do Gemini (buildGeminiConfig) → roda', await changed({ 'backend/server.js': s => s.replace('maxOutputTokens: (maxTokens || 3072) + GEMINI_THINKING_HEADROOM,', 'maxOutputTokens: (maxTokens || 3072),') }), ['server:buildGeminiConfig']);
  check('mudança no modelo padrão → roda', await changed({ 'backend/server.js': s => s.replace("|| 'gemini-2.5-flash';", "|| 'gemini-x';") }), ['server:GEMINI_MODEL']);
  check('mudança num prompt do data.js → roda', await changed({ 'src/data.js': s => s.replace(/prompts: \{/, 'prompts: { extra: "x",') }), ['data:prompts']);
  check('mudança no chatPrompt.js → roda', await changed({ 'src/chatPrompt.js': s => s + '\n// x\n' }), ['src/chatPrompt.js']);
}

// ── Guardas do workflow ──
console.log('\n[guardas] secret protegido no repo público');
{
  const wfDir = resolve(ROOT, '.github/workflows');
  const wfs = Object.fromEntries(readdirSync(wfDir).filter(f => /\.ya?ml$/.test(f)).map(f => [f, readFileSync(join(wfDir, f), 'utf8')]));
  const noComments = t => t.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
  check('nenhum workflow usa pull_request_target', Object.keys(wfs).filter(f => /pull_request_target/.test(noComments(wfs[f]))), []);
  check('secrets.GEMINI_EVAL_KEY só no eval-gemini.yml', Object.keys(wfs).filter(f => /secrets\.GEMINI_EVAL_KEY/.test(wfs[f])), ['eval-gemini.yml']);
  const wf = wfs['eval-gemini.yml'] || '';
  const jobs = Object.fromEntries((wf.split(/\njobs:\n/)[1] || '').split(/\n(?=  [a-z_-]+:\n)/).map(b => [b.trim().split(':')[0], b]));
  check('o job "avaliar" declara environment: gemini-eval e é o único que lê o secret',
    [/\n    environment: gemini-eval\n/.test(jobs.avaliar || ''), /secrets\./.test(jobs.decidir || '')], [true, false]);
  check('o job "decidir" (sem chave) só roda em dispatch ou PR do próprio repo',
    (jobs.decidir || '').includes("if: github.event_name == 'workflow_dispatch' || github.event.pull_request.head.repo.full_name == github.repository"), true);
  check('permissão padrão do workflow = contents: read', /\npermissions:\n  contents: read\n/.test(wf), true);
  const scripts = readdirSync(resolve(ROOT, 'scripts'), { recursive: true }).map(String).filter(f => /\.(m?js|cjs|sh)$/.test(f) && !f.includes('node_modules'));
  check('GEMINI_EVAL_KEY só é lida pelo eval_gemini_live.mjs (fora os testes)',
    scripts.filter(f => !/^test_/.test(f) && readFileSync(resolve(ROOT, 'scripts', f), 'utf8').includes('GEMINI_EVAL_KEY')), ['eval_gemini_live.mjs']);
  const live = read('scripts/eval_gemini_live.mjs');
  check('o executor não imprime nem grava o env do servidor (sem console.log de KEY/env)', /console\.(log|error|warn)\([^)]*\b(KEY|process\.env)\b/.test(live), false);
}

console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
process.exit(fail ? 1 : 0);
