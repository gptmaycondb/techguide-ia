#!/usr/bin/env node
// Busca de peças (PR da busca de peças). Sem rede e sem chave.
// 1) Dicionário por marca (src/partTerms.js), com as regras conferidas pelo Maycon.
// 2) Linha de tabela: pegador, alimentação e separador não se misturam; subpeça não conta.
// 3) Bateria (scripts/part_battery.json) pela busca do chat (src/search.js → searchManualForChat, a mesma
//    do app, do site e do avaliador), antes × depois: trecho com o número entre os enviados à IA.
// 4) Procedimento ("como trocar o X") não piora. 5) Semântica desligada, sem download. 6) Fonte única.
//   node scripts/test_part_search.js [--verbose]
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = f => readFileSync(resolve(ROOT, f), 'utf8');
const VERBOSE = process.argv.includes('--verbose');
let pass = 0, fail = 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function check(name, got, expected) {
  if (same(got, expected)) { pass++; console.log(`  [✓] ${name}`); }
  else { fail++; console.log(`  [✗ FAIL] ${name}\n         expected: ${JSON.stringify(expected)}\n         got:      ${JSON.stringify(got)}`); }
}

const T = await import(pathToFileURL(resolve(ROOT, 'src/partTerms.js')).href);
const ids = (q, brand) => T.partGroupsIn(q, brand).map(g => g.id);

console.log('\n[dicionário] por marca (respostas 1B–5B do Maycon)');
check('HP: "gaveta 1" = 1ª gaveta = Tray 2', ids('qual o código do rolo da gaveta 1?', 'hp').includes('tray_2') && !ids('gaveta 1', 'hp').includes('bandeja_manual'), true);
check('HP: "bandeja 1", "tray 1", "bypass", "bandeja manual" = bandeja manual', ['bandeja 1', 'tray 1', 'bypass', 'bandeja manual', 'multipurpose tray'].map(q => ids(q, 'hp')), Array(5).fill(['bandeja_manual']));
check('HP: "gaveta 02" = "bandeja 2" = "tray 2" = "cassette 2" = Tray 2', ['gaveta 02', 'bandeja 2', 'tray 2', 'cassette 2', 'gaveta 2'].map(q => ids(q, 'hp')), Array(5).fill(['tray_2']));
check('HP: "gaveta 3" = Tray 3', ids('gaveta 3', 'hp'), ['tray_3']);
check('Ricoh: "gaveta 1" = "bandeja 1" = "tray 1" = Tray 1', ['gaveta 1', 'bandeja 1', 'tray 1', 'gaveta 01'].map(q => ids(q, 'ricoh')), Array(4).fill(['tray_1']));
check('Ricoh: "bandeja manual" = bypass, nunca a Tray 1', ['bandeja manual', 'bypass', 'bypass tray'].map(q => ids(q, 'ricoh')), Array(3).fill(['bandeja_manual']));
check('HP: pegador, alimentação e separador são grupos separados (2B)', ['rolo pegador', 'rolo de alimentação', 'rolo separador', 'forward roller', 'reverse roller', 'separation pad', 'kit de rolos'].map(q => ids(q, 'hp')),
  [['rolo_pegador', 'kit_rolos'], ['rolo_alimentacao', 'kit_rolos'], ['rolo_separador', 'kit_rolos'], ['rolo_alimentacao', 'kit_rolos'], ['rolo_separador', 'kit_rolos'], ['rolo_separador', 'kit_rolos'], ['kit_rolos']]);
// Mudou de propósito (PR "selo geral falso", decisão 1): na HP o rolo pegador, o de alimentação e o separador se trocam
// dentro do kit de rolos ("Tray 1 roller kit (pickup/forward/reverse)"): os 3 procuram também o kit (also), depois da peça.
check('HP: sem o "also", os 3 rolos continuam separados', ['rolo pegador', 'rolo de alimentação', 'rolo separador'].map(q => T.partGroupsIn(q, 'hp', { also: false }).map(g => g.id)),
  [['rolo_pegador'], ['rolo_alimentacao'], ['rolo_separador']]);
// Mudou de propósito (pedido do Maycon no levantamento do E52645): "roletes" vale para gavetas, ADF e bandeja manual.
check('HP: "rolete"/"roletes" procura os 3 rolos, o kit de rolos, o kit do ADF e a bandeja manual', [ids('rolete', 'hp'), ids('roletes', 'hp')],
  Array(2).fill(['rolete', 'rolo_pegador', 'rolo_alimentacao', 'rolo_separador', 'kit_rolos', 'kit_rolos_adf', 'bandeja_manual']));
check('HP: rolo e correia de transferência separados (3B); ITB/PTB = correia', ['rolo de transferência', 'correia de transferência', 'ITB', 'PTB'].map(q => ids(q, 'hp')),
  [['rolo_transferencia'], ['correia_transferencia'], ['correia_transferencia'], ['correia_transferencia']]);
// Mudou de propósito (levantamento do E52645): correia do fusor e rolo de pressão procuram também o fusor (also), onde o número está.
// Na vaga da peça, a peça pedida vem antes da do also (ver o teste do tópico do E826 em "regras na busca").
check('HP: correia do fusor e rolo de pressão em grupos próprios (e procuram também o fusor); "fusor" é só o fusor', ['correia do fusor', 'fuser belt', 'rolo de pressão', 'fuser pressure roller', 'fusor'].map(q => ids(q, 'hp')),
  [['correia_fusor', 'fusor'], ['correia_fusor', 'fusor'], ['rolo_pressao', 'fusor'], ['rolo_pressao', 'fusor'], ['fusor']]);
check('Ricoh: PCDU, drum unit e development unit separados (4B); revelador procura também a unidade de revelação', ['PCDU', 'drum unit', 'development unit', 'OPC', 'revelador'].map(q => ids(q, 'ricoh')),
  [['pcdu'], ['unidade_cilindro'], ['unidade_revelacao'], ['cilindro'], ['revelador', 'unidade_revelacao']]);
check('Ricoh: rolo aquecedor e rolo de pressão separados da unidade de fusão (5B)', ['rolo aquecedor', 'hot roller', 'rolo de pressão', 'unidade de fusão'].map(q => ids(q, 'ricoh')),
  [['rolo_aquecedor'], ['rolo_aquecedor'], ['rolo_pressao'], ['unidade_fusao']]);
check('o termo mais longo ganha: "fonte de alta tensão" é só a HVPS; "kit de rolos do ADF" é só o kit do ADF', [ids('fonte de alta tensão', 'hp'), ids('kit de rolos do ADF', 'hp'), ids('frasco de toner residual', 'ricoh')],
  [['fonte_alta'], ['kit_rolos_adf'], ['frasco_residual']]);
// ── Levantamento do E52645 (revisor): grupos novos e termos novos ──
{
  const NEW_IDS = ['pelicula_fusor', 'bucha', 'resistencia_fusor', 'termistor', 'termostato', 'fonte_fusor', 'placa_dc', 'motor_principal', 'acionamento_alimentacao',
    'alimentacao_intermediaria', 'ventoinha', 'solenoide', 'embreagem', 'engrenagem', 'microchave', 'chave_liga', 'sensor', 'registro', 'bandeja_saida', 'alimentador_opcional',
    'placa_alimentador', 'gabinete', 'tampa_direita', 'tampa_esquerda', 'tampa_superior', 'tampa_formatadora', 'caixa_formatadora', 'tampa_hip', 'porta_traseira', 'porta_cartucho',
    'dobradica', 'haste', 'eixo', 'mola', 'suporte_rolo_transferencia', 'film_bias', 'cabo_flat', 'cabo_painel', 'cabo_grampeador', 'cabo_wifi', 'cabo_tag', 'cabo_scanner', 'scanner',
    'placa_scanner', 'fundo_branco', 'grampos', 'tampa_grampeador', 'plaqueta', 'hdd', 'emmc', 'memoria', 'wireless', 'nfc', 'fax', 'tpm', 'usb_interno', 'fih', 'leitor_cartao',
    'kit_acessibilidade', 'teclado', 'sobreposicao_teclado', 'tampa_teclado', 'moldura_painel'];
  const hp = T.PART_GROUPS.hp;
  check(`levantamento E52645: os ${NEW_IDS.length} grupos novos existem, todos "proposto"`, NEW_IDS.filter(id => { const g = hp.find(x => x.id === id); return !g || g.status !== 'proposto'; }), []);
  // cada termo (português, dia a dia e inglês) e cada alias do grupo novo cai nele mesmo (1º grupo da lista)
  const wrong = [];
  for (const id of NEW_IDS) { const g = hp.find(x => x.id === id); for (const t of [...g.terms, ...(g.aliases || [])]) if (ids(t, 'hp')[0] !== id) wrong.push(`${t} → ${ids(t, 'hp').join('+')}`); }
  check('grupos novos: todo termo e alias cai no próprio grupo', wrong, []);
  const NEW_TERMS = { fusor: ['fuser kit', 'kit de fusor', 'kit do fusor'], rolo_pressao: ['rolo pressor'],
    rolo_pegador: ['rolete pickup', 'rolo pickup', 'puxador de papel', 'rolete de captação', 'rolo de captação', 'rolo de tração', 'roletes de tração'],
    rolo_separador: ['roller, separation', 'almofada de separação', 'separador', 'separador de papel'],
    kit_rolos: ['roller and pad', 'roller, tray', 'kit de roletes', 'rolo da bandeja manual', 'rolo da bandeja 1', 'rolo do bypass', 'rolo da gaveta'],
    rolo_transferencia: ['roller, transfer'], formatadora: ['formatador', 'placa do formatador', 'placa principal'], fonte: ['placa fonte', 'placa da fonte'],
    fonte_alta: ['power supply, high-voltage'], laser: ['laser scan'], painel: ['tela do painel', 'tela sensível ao toque'],
    adf: ['alimentador automático de documentos', 'adf whole unit'],
    kit_rolos_adf: ['document feeder maintenance kit', 'adf roller replacement kit', 'adf maintenance replacement roller kit', 'kit de substituição do cilindro do alimentador automático de documentos', 'cilindro do adf', 'roletes do adf'],
    duplex: ['duplex paper delivery assembly', 'duplex paper delivery', 'saída do duplex'], grampeador: ['stapler unit', 'stapler/stacker'] };
  const wrong2 = [];
  for (const [id, ts] of Object.entries(NEW_TERMS)) for (const t of ts) if (ids(t, 'hp')[0] !== id) wrong2.push(`${t} → ${ids(t, 'hp').join('+')}`);
  check('termos novos dos grupos antigos caem no grupo certo', wrong2, []);
  check('"staple cartridge"/"cartucho de grampos" saíram do grampeador e foram para grampos', [ids('staple cartridge', 'hp'), ids('cartucho de grampos', 'hp'), hp.find(g => g.id === 'grampeador').terms.includes('staple cartridge')], [['grampos'], ['grampos'], false]);
  check('"cassete 02" = "cassette 2" = Tray 2; "cassete 3" = Tray 3', [T.normalizeText('cassete 02'), ids('cassete 02', 'hp'), ids('cassete 3', 'hp')], ['cassete 2', ['tray_2'], ['tray_3']]);
  check('correia, rolo de pressão, película, resistência, termistor e termostato procuram também o fusor (also)',
    ['correia do fusor', 'rolo pressor', 'película do fusor', 'resistência do fusor', 'termistor', 'termostato'].map(q => ids(q, 'hp')),
    [['correia_fusor', 'fusor'], ['rolo_pressao', 'fusor'], ['pelicula_fusor', 'fusor'], ['resistencia_fusor', 'fusor'], ['termistor', 'fusor'], ['termostato', 'fusor']]);
  check('partGroupsIn(…, { also: false }) = só os grupos da pergunta', T.partGroupsIn('correia do fusor', 'hp', { also: false }).map(g => g.id), ['correia_fusor']);
  check('o termo mais longo ganha na pergunta: "fonte do fusor", "moldura do painel", "cilindro do ADF", "roletes do ADF", "rolo da bandeja manual", "tampa do cartucho de grampos"',
    ['fonte do fusor', 'moldura do painel', 'cilindro do ADF', 'roletes do ADF', 'rolo da bandeja manual', 'tampa do cartucho de grampos'].map(q => ids(q, 'hp')),
    [['fonte_fusor'], ['moldura_painel'], ['kit_rolos_adf'], ['kit_rolos_adf'], ['kit_rolos'], ['grampos']]);
  check('"bucha do rolo pressor" → bucha + rolo de pressão (+ fusor pelo also)', ids('bucha do rolo pressor', 'hp').sort(), ['bucha', 'fusor', 'rolo_pressao']);
}
check('"gaveta 1" da HP procura "tray 2" nos trechos, não "gaveta 1"', T.searchTermsOf(T.partGroupsIn('gaveta 1', 'hp')).includes('tray 2') && !T.searchTermsOf(T.partGroupsIn('gaveta 1', 'hp')).includes('gaveta 1'), true);
check('marca desconhecida → nenhum grupo', ids('fusor', 'canon'), []);
const proposed = Object.entries(T.PART_GROUPS).flatMap(([b, gs]) => gs.filter(g => g.status === 'proposto').map(g => `${b}:${g.id}`));
console.log(`     grupos "proposto" (para o Maycon conferir): ${proposed.join(', ')}`);
check('pede número × procedimento', ['Qual o part number do fusor?', 'qual fusor eu peço?', 'como trocar o fusor', 'fusor'].map(q => [T.asksPartNumber(q), T.asksProcedure(q)]),
  [[true, false], [true, false], [false, true], [false, false]]);
check('PR-1b: formas do verbo (trocar/troca/trocando/troquei/troco, substitui/substituindo, remonto, coloco, replacing…) → troca',
  ['como trocar o fusor', 'troca do fusor', 'trocando o fusor', 'troquei o fusor e agora?', 'como eu troco o fusor', 'substitui o fusor', 'substituindo o fusor', 'como remonto o fusor', 'coloco o fusor novo como?', 'replacing the fuser', 'reinstall the fuser', 'desmontagem do fusor'].map(q => T.procedureKind(q, 'hp')),
  Array(12).fill('replace'));
check('PR-1b: verbo só no passado ("Troquei a PCDU. Em qual SP…", "já troquei o fusor") = troca já feita, sem busca de troca; "troquei o fusor, como trocar o rolo?" e "troquei o fusor, como zerar" seguem',
  ['Troquei a PCDU. Em qual SP fica o mu count inicial do sensor TD?', 'já troquei o fusor e continua o erro', 'troquei o fusor, como trocar o rolo pegador?', 'como trocar o fusor'].map(T.procedureDone).concat(T.procedureKind('troquei o fusor, como zerar o contador?', 'hp')),
  [true, true, false, false, 'reset']);
check('PR-1b: zerar = zero/zerei/resetar/resetei/redefinir/reset só com contador, kit, suprimento ou peça; "resetar a impressora" não é zerar contador',
  ['como zerar o contador do fusor', 'zerei o kit e continua a mensagem', 'resetar contador do kit de manutenção', 'redefinir suprimentos', 'how to reset the counter', 'como resetar a impressora', 'reset da impressora'].map(q => T.procedureKind(q, 'hp')),
  ['reset', 'reset', 'reset', 'reset', 'reset', null, null]);
check('PR-1b: limpar/limpeza → limpeza; ajustar/ajuste → ajuste', ['como limpar o rolo pegador', 'limpeza do fusor', 'como ajustar o laser', 'ajuste do registro'].map(q => T.procedureKind(q, 'hp')), ['clean', 'clean', 'adjust', 'adjust']);
check('PR-1b: o verbo pega a peça ("trocar o rolo pegador da bandeja 2", "o fusor, como eu troco?"); "trocar o idioma do painel" e "tirar o papel preso do fusor" não',
  [['como trocar o rolo pegador da bandeja 2', 'hp'], ['o fusor, como eu troco?', 'hp'], ['como faço para tirar a unidade de fusão', 'ricoh'], ['como trocar o idioma do painel', 'hp'], ['tirar o papel preso do fusor', 'hp']].map(([q, b]) => T.procedureOnPart(q, b)),
  [true, true, true, false, false]);
check('PR-1b (ajuste do revisor): verbo SEM objeto + peça em outra parte vale ("o fusor está fazendo barulho, como trocar?", "deu defeito no cilindro, como faço pra trocar?", "fusor com defeito, como troca?"); sem peça ("como troca?") não',
  ['o fusor está fazendo barulho, como trocar?', 'deu defeito no cilindro, como faço pra trocar?', 'fusor com defeito, como troca?', 'como troca?'].map(q => T.procedureOnPart(q, 'hp')),
  [true, true, true, false]);
{
  const f = T.foldText;
  check('PR-1b: pontos do procedimento — título "Removal and replacement:" > passo "3. Remove the fuser"; subpeça ("fuser out sensor"), sumário ("....") e negação ("do not replace") não contam',
    [T.procedureScore(f('Removal and replacement: Fuser Required tools'), 'replace', ['fuser']), T.procedureScore(f('2. Remove the fuser. 3. Close the door.'), 'replace', ['fuser']),
      T.procedureScore(f('2. Remove the fuser out sensor. 3. Close.'), 'replace', ['fuser']), T.procedureScore(f('Removal and replacement: Fuser ............ 757'), 'replace', ['fuser']),
      T.procedureScore(f('do not replace the control panel.'), 'replace', ['control panel'])], [5, 4, 0, 0, 0]);
  check('PR-1b: zerar contador — menu Reset Supplies e "reset the firmware counter" valem; "Reset Supplies Level" (alertas MPS) não; "Manual counter reset" de tabela vale pouco',
    [T.procedureScore(f('Open the following menus: Manage Supplies Reset Supplies. Select the Reset item to reset the firmware counter.'), 'reset', []),
      T.procedureScore(f('Reset Supplies Level Use this menu to reset customized settings'), 'reset', []), T.procedureScore(f('Fuser unit 5PN53A 600,000 pages Manual counter reset'), 'reset', ['fuser'])], [9, 0, 4]);
}

console.log('\n[linha de tabela] a peça vale só na linha do número; subpeça não conta');
const rows = 'R2 Tray 1 pickup roller JC93-01721A Picks up paper R1 Tray 1 feed roller JC66-05466A Feeds paper R4 Tray 1 reverse roller JC93-01727A Prevents multiple pages';
const pts = q => T.partScore(rows, T.searchTermsOf(T.partGroupsIn(q, 'hp')), null);
check('"rolo pegador", "rolo de alimentação" e "rolo separador": 1 linha cada (2 pontos), sem somar as vizinhas', ['rolo pegador', 'rolo de alimentação', 'rolo separador'].map(pts), [2, 2, 2]);
check('"Holder, transfer roller" não conta para o rolo de transferência; "Transfer roller" conta',
  [T.partScore('Holder, transfer roller right RC4-3134-000CN Holder, transfer roller left RM1-5421-000CN', ['transfer roller'], null), T.partScore('Transfer roller part number: RM2-2039-000CN', ['transfer roller'], null)], [0, 2]);
check('"Fuser motor" não conta para o fusor; tensão certa ganha 1 ponto',
  [T.partScore('M14 Fuser motor JC31-00144G', ['fuser'], null), T.partScore('U32-3 Fuser unit 220V 5PN77-67001', ['fuser unit'], '220')], [0, 3]);
// Levantamento do E52645, item 2: o termo mais longo ganha também DENTRO do trecho (termo de outro grupo da marca)
{
  const sc = (line, q) => T.partScore(line, T.searchTermsOf(T.partGroupsIn(q, 'hp')), null, 'hp');
  const L = [
    ['Fixing (fuser) power supply (FPS) 110V-127V RM2-7948-000CN', 'fonte', 'fonte do fusor'],
    ['Power supply, high-voltage (HVPS) (M507/E50145/M528/E52645) RM3-7424-000CN', 'fonte', 'fonte de alta tensão'],
    ['Fixing (fuser) power supply (FPS) 220V-240V RM2-7949-000CN', 'fusor', 'fonte do fusor'],
    ['Keyboard overlay kit 5851-6019', 'teclado', 'sobreposição do teclado'],
    ['Document feeder maintenance kit; estimated life: 150,000 pages – B5L52-67903', 'adf', 'kit de rolos do ADF'],
    ['White backing (document feeder) 5851-6570', 'adf', 'fundo branco'],
    ['1x550-sheet paper feeder controller PC board RM2-7944-000CN', 'alimentador de papel opcional', 'placa do alimentador'],
  ];
  check('linha de tabela: 0 ponto no grupo errado, ponto no grupo certo (FPS, HVPS, Keyboard overlay, Document feeder maintenance kit, White backing, placa do 550)',
    L.map(([l, bad, good]) => [sc(l, bad), sc(l, good) > 0]), L.map(() => [0, true]));
  check('"For duplex models" (placa DC) não conta para o duplex; "Sticker, stapler cartridge replacement" não conta para o grampeador',
    [sc('DC controller PC board (PCA) For duplex models RM3-7475-010CN', 'duplex'), sc('DC controller PC board (PCA) For duplex models RM3-7475-010CN', 'placa dc') > 0,
      sc('Sticker, stapler cartridge replacement B5L24-00035', 'grampeador')], [0, true, 0]);
  check('parêntese aberto depois de termo de outro grupo não conta: "Image scanner assembly (includes white backing …)" não é o fundo branco; "White backing kit" é',
    [sc('Image scanner assembly (includes white backing and retention clips) F2A76-67914', 'fundo branco'), sc('5851-6570 White backing kit (with instruction guide)', 'fundo branco') > 0], [0, true]);
  check('termo mais longo de outro grupo que começa dentro do acerto: "1x550-sheet paper feeder controller PC board" é a placa; "Transfer Roller Kit" continua o rolo de transferência (P4)',
    [sc('1x550-sheet paper feeder controller PC board RM2-7944-000CN', 'alimentador de papel opcional'), sc('1x550-sheet paper feeder controller PC board RM2-7944-000CN', 'placa do alimentador'),
      sc('A 5851-7207 Transfer Roller Kit Transfer roller A RM2-6800-000CN', 'rolo de transferência')], [0, 2, 4]);
  check('"Tool, exchange pickup roller" (ferramenta) não conta para o rolo pegador', sc('RC5-3827-000CN Tool, exchange pickup roller 1 Not applicable', 'rolo pegador'), 0);
  // retirados por derrubar casos (Decisões pendentes do relatório): "touch screen"/"touchscreen" (painel), "stand and cabinet" (gabinete)
  // e "rolete separador" tiravam da IA o número que a main trazia; "fixing (fuser) assembly"/"fixing assembly"/"fixing unit" tiravam do
  // I1/I1b a tabela do fusor do E52645 ("Fuser assembly - For 110 VAC … RM2-2585 / RM2-2586").
  check('retirados por derrubar casos: "touch screen", "touchscreen", "stand and cabinet", "fixing assembly", "fixing unit" sem grupo; "rolete separador" = rolete + separador',
    ['touch screen', 'touchscreen', 'stand and cabinet', 'fixing assembly', 'fixing unit', 'rolete separador'].map(q => ids(q, 'hp').sort()),
    [[], [], [], [], [], ['bandeja_manual', 'kit_rolos', 'kit_rolos_adf', 'rolete', 'rolo_alimentacao', 'rolo_pegador', 'rolo_separador']]);
  check('conflito "rolo da gaveta" (kit de rolos) × "gaveta 1" (Tray 2): "rolo da gaveta 1" → os dois; "rolo da gaveta" → só o kit; "rolo da bandeja 1" → só o kit',
    ['qual o código do rolo da gaveta 1?', 'rolo da gaveta', 'rolo da bandeja 1'].map(q => ids(q, 'hp')), [['kit_rolos', 'tray_2'], ['kit_rolos'], ['kit_rolos']]);
  check('sem a marca (chamada antiga) o ponto é o de antes', T.partScore('Fixing (fuser) power supply (FPS) 110V-127V RM2-7948-000CN', ['fuser'], null) > 0, true);
}
check('formato Samsung (JC93-01850A, JC44-00235C) é reconhecido como part number', ['JC93-01850A', 'JC44-00235C'].every(p => new RegExp(T.PART_NUMBER_SOURCE).test(p)), true);

const A = await import(pathToFileURL(resolve(ROOT, 'scripts/eval/assemble.mjs')).href);
const ctx = await A.loadEvalContext({ root: ROOT });
const B = JSON.parse(read('scripts/part_battery.json'));
const sent = (eq, q, manualChunks) => (A.buildCase(ctx, { id: 'b', manual: eq, q }, 'tech', manualChunks).r.chunks || []);
const oldChunks = (eq, q) => { const m = ctx.MANUALS.find(x => x.id === eq); return sent(eq, q, [...new Set(m.searchKeys)].flatMap(k => ctx.S.searchManual(q, k, 3))); };
const newChunks = (eq, q) => sent(eq, q);
const hasTarget = (chunks, targets) => chunks.some(t => targets.some(p => t.includes(p)));
const count = (rs, k) => rs.filter(r => r[k]).length;
const groupOf = (brand, id) => T.PART_GROUPS[brand].find(g => g.id === id);

console.log('\n[item 5] "código" de peça = part number, não código de erro');
{
  const S = ctx.S, CP = await import(pathToFileURL(resolve(ROOT, 'src/chatPrompt.js')).href);
  const cool = newChunks('mfpe52645', 'Qual o código do cooler?');
  const firstRk = cool.findIndex(t => t.includes('RK2-8068'));
  check('5c: "Qual o código do cooler?" (E52645) → o 1º trecho com RK2-8068 não é o do erro 57.00.01 (é tabela de peças)',
    [firstRk >= 0, firstRk >= 0 && !/57\.00\.01/.test(cool[firstRk]), firstRk >= 0 && S.isErrorCodeChunk(cool[firstRk])], [true, true, false]);
  check('5b: o trecho do 57.00.01 continua entre os enviados (reserva, depois das tabelas)',
    [cool.some(t => t.includes('57.00.01')), cool.findIndex(t => t.includes('57.00.01')) > firstRk], [true, true]);
  const err = A.buildCase(ctx, { id: 'b', manual: 'mfpe52645', q: 'qual o part number da peça do erro 57.00.01?' }, 'tech').r;
  check('5c: "qual o part number da peça do erro 57.00.01?" continua trazendo o trecho do erro (1º trecho, com o RK2-8068)',
    [/^\s*57\.00\.01/.test(err.chunks[0] || ''), (err.chunks[0] || '').includes('RK2-8068')], [true, true]);
  const noCode = S.searchManualForChat('qual o part number da ventoinha?', ctx.MANUALS.find(m => m.id === 'mfpe52645').searchKeys, 'hp');
  const QS = ['qual o part number da peça do erro 57.00.01?', 'peça do 13.B9.A1', 'part number do SC544-00', 'peça do SC 544', 'qual o part number da peça do J001?', 'Qual o código do cooler?', 'qual o código da gaveta 2?'];
  check('5b: só reordena sem código de erro na pergunta (HP 57.00.01 / 13.B9.A1, Ricoh SC544-00 / SC 544, J001)',
    QS.map(S.hasErrorCodeInQuery), [true, true, true, true, true, false, false]);
  check('5b: uma regra só — a vaga da peça e a linha do part number decidem igual (extractErrorCodes), inclusive no J001',
    QS.map(q => S.hasErrorCodeInQuery(q) === (CP.extractErrorCodes(q).length > 0)), QS.map(() => true));
  check('5b: J001 (só o extractErrorCodes pegava) — sem a linha do part number e sem reordenar',
    [CP.partNumberInstruction('qual o part number da peça do J001?'), S.hasErrorCodeInQuery('qual o part number da peça do J001?')], ['', true]);
  check('5b: o search.js não tem regra própria de código na pergunta', /ERROR_CODE_IN_QUERY/.test(read('src/search.js')), false);
  check('5b: sem código de erro ("qual o part number da ventoinha?"), o 1º trecho é tabela de peças', S.isErrorCodeChunk(noCode[0] || ''), false);
  check('5b: trecho de código de erro reconhecido (começa pelo código / "Recommended action for …")',
    ['57.00.01 to.continue Main fan (FM1) failure.', 'SC544-00 Fusing temperature', 'x Recommended action for customers Follow', 'Fan (FM1) RK2-8068-000CN Internal assemblies'].map(S.isErrorCodeChunk), [true, true, true, false]);
  // 5a: a linha do pedido de part number
  const L = CP.PART_NUMBER_INSTRUCTION;
  check('5a: linha do pedido de part number (texto)', L, '\nPEDIDO DE PART NUMBER: aqui "código" é o part number da peça, não código de erro. Responda com o part number e o nome da peça em inglês como estão no trecho, na mesma linha, sem tradução entre parênteses, no formato "<nome da peça em inglês, como no trecho>: <part number>". Se o número estiver num trecho de código de erro, use só o part number, sem responder com o código de erro. Não comente código de erro nem pergunte por código. Se o nome usado na pergunta não estiver no manual (ex.: "cooler" = "Fan"), use o nome do manual, sem comentar a diferença.');
  check('5a: a linha não tem nada que case com o padrão de part number (vai para todos os equipamentos)', [new RegExp(T.PART_NUMBER_SOURCE).test(L), /RK2-8068/.test(L)], [false, false]);
  // PR de ajustes, item 2: +2 frases (C1: não falar em código de erro; nome do manual) → 587 caracteres; teto 400 → 600
  check('5a: linha do pedido de part number: até 600 caracteres (fora do FORMAT_INSTRUCTION)', L.length <= 600, true);
  check('5a: vai quando pede número sem código de erro; não vai com código de erro nem sem pedido de número',
    ['Qual o código do cooler?', 'Qual o part number do fusor?', 'qual fusor eu peço?', 'qual o part number da peça do erro 57.00.01?', 'qual o código SC544-00', 'como trocar o fusor', '66.80.03'].map(q => CP.partNumberInstruction(q) === L),
    [true, true, true, false, false, false, false]);
  const sysCool = A.buildCase(ctx, { id: 'b', manual: 'mfpe52645', q: 'Qual o código do cooler?' }, 'tech').system;
  check('5a: no system do "Qual o código do cooler?" a linha vem depois dos trechos (instrução, fora do bloco)',
    [sysCool.includes(L), sysCool.indexOf(L) > sysCool.indexOf('Responda baseando-se nos trechos acima.')], [true, true]);
  check('5a: system do "66.80.03" sem a linha', A.buildCase(ctx, { id: 'b', manual: 'mfpe52645', q: '66.80.03' }, 'tech').system.includes('PEDIDO DE PART NUMBER'), false);
}

console.log('\n[regras na busca] a pergunta cai na peça certa');
{
  const q1 = newChunks('mfpe52645', 'qual o código da gaveta 1?');
  check('E52645 "qual o código da gaveta 1?" → trecho com número da Tray 2 (cassette RM2-5690, RM2-5758, kit de rolos RM2-5752/J8H60-67903 ou separador RM2-5745)', hasTarget(q1, B.alvos.mfpe52645.tray_2), true);
  // vaga da peça: a peça pedida antes da do also — E826 "correia do fusor"/"rolo de pressão" seguem com o trecho que cita a peça (como na main);
  // no E52645, sem número da correia/rolo, o fusor (RM2-2585/RM2-2586) entra
  check('vaga da peça: E826 "correia do fusor" e "rolo de pressão" → trecho que cita fuser belt / pressure roller; E52645 → número do fusor',
    [newChunks('hp_e826', 'correia do fusor').some(t => /fuser belt/i.test(t)), newChunks('hp_e826', 'rolo de pressão').some(t => /pressure roller/i.test(t)),
      hasTarget(newChunks('mfpe52645', 'correia do fusor'), ['RM2-2585', 'RM2-2586']), hasTarget(newChunks('mfpe52645', 'rolo de pressão'), ['RM2-2585', 'RM2-2586'])], [true, true, true, true]);
  check('E52645 "roletes da gaveta 2" → trecho com RM2-5752 ou J8H60-67903', hasTarget(newChunks('mfpe52645', 'roletes da gaveta 2'), ['RM2-5752', 'J8H60-67903']), true);
  check('E52645 "roletes do ADF" → trecho com W5U23-67901 ou B5L52-67903', hasTarget(newChunks('mfpe52645', 'roletes do ADF'), ['W5U23-67901', 'B5L52-67903']), true);
  check('E52645 "roletes da bandeja manual" e "Qual o código do rolo da bandeja manual?" (o P3) → trecho com F2A68-67914',
    ['roletes da bandeja manual', 'Qual o código do rolo da bandeja manual?'].map(q => hasTarget(newChunks('mfpe52645', q), ['F2A68-67914'])), [true, true]);
  const bp = newChunks('ricoh_imc3000', 'bandeja manual atolando');
  check('IM C3000 "bandeja manual atolando" → trecho do bypass', bp.some(t => /bypass/i.test(t)), true);
  const ric = ctx.MANUALS.find(m => m.id === 'ricoh_mp2555_series'), rk = [...new Set(ric.searchKeys)], qs1 = 'Troquei a PCDU. Em qual SP fica o mu count inicial do sensor TD?';
  check('PR-1b: S1 ("Troquei a PCDU…", troca já feita) — o 1º trecho é o mesmo da busca de antes (o dos SPs por modelo)', ctx.S.searchManualForChat(qs1, rk, 'ricoh')[0] === rk.flatMap(k => ctx.S.searchManual(qs1, k, 3))[0], true);
}

console.log('\n[procedimento completo] bloco "Before performing service" do trecho anterior entra na frente do trecho do procedimento');
{
  const S = ctx.S, CP = await import(pathToFileURL(resolve(ROOT, 'src/chatPrompt.js')).href);
  const IDX = JSON.parse(read('assets/search_index.json')), J = CP.SERVICE_JOIN, flat = t => t.replace(/\s+/g, ' ').trim();
  const keysOf = id => ctx.MANUALS.find(m => m.id === id).searchKeys, brandOf = id => ctx.MANUALS.find(m => m.id === id).brand;
  const fronts = (id, q) => S.searchManualForChat(q, keysOf(id), brandOf(id)).slice(0, 2);
  check('a marca "⋯" (U+22EF) não aparece em nenhum texto do índice (não é ambígua)', Object.values(IDX).some(a => a.some(c => c.t.includes('\u22EF'))), false);
  const e826 = IDX.hp_e826_service, b489 = S.serviceBeforeBlock(e826[488].t, e826[489].t);
  check('T1 (hp_e826_service#489): o bloco vem do #488 — do "Before" até antes de "Use the table below"',
    flat(b489), 'Before performing service Turn the printer power off ○ Disconnect the power cable. WARNING! To avoid damage to the printer, turn the printer off, wait 30 seconds, and then remove the power cord before attempting to service the printer.');
  const t1 = fronts('hp_e826', 'como trocar o fusor');
  check('T1: os 2 trechos da frente (#489 fusor e #403 exit unit) ganham o bloco, e o texto depois da marca é o trecho do índice sem mudança',
    t1.map(t => [t.includes(J), t.slice(t.indexOf(J) + J.length)]), [[true, e826[489].t], [true, e826[403].t]]);
  const e52 = IDX.service, t2 = fronts('mfpe52645', 'como trocar o fusor');
  check('T2 (E52645 service#401): "Removal and replacement: Fuser 757" é cabeçalho de página (não barra); o bloco traz "The fuser is hot… 30 minutes"',
    [t2[1].slice(t2[1].indexOf(J) + J.length) === e52[401].t, flat(t2[1].slice(0, t2[1].indexOf(J))).endsWith('CAUTION: The fuser is hot. Wait at least 30 minutes after turning the printer power off before removing the fuser.'), t2[0].includes(J)], [true, true, false]);
  const t3 = fronts('mfpe62655', 'como trocar o rolo pegador');
  check('E62655 "como trocar o rolo pegador" (#511): só volta o título "Before performing service ○" (o conteúdo já está no trecho); a frente 1 (#483, com Before e After) não muda',
    [flat(t3[1].slice(0, t3[1].indexOf(J))), t3[0] === IDX.e62655_service[483].t], ['Before performing service ○', true]);
  // travas (sintéticas)
  const P = 'Removal and replacement: Fuser Learn how to remove and replace the fuser. Before performing service Turn the printer power off. Disconnect the power cable. ';
  const C = 'Part description X Required tools ● none After performing service Turn the printer power on. 1. Open the right door.';
  check('trava (ajuste a): "Removal and replacement: … Learn" entre o "Before" e o fim do trecho anterior (outro procedimento começa) → não junta',
    [S.serviceBeforeBlock(P + 'Removal and replacement: Tray 2 Learn how to remove the tray. Part number ', C), flat(S.serviceBeforeBlock(P, C) || '')], [null, 'Before performing service Turn the printer power off. Disconnect the power cable.']);
  check('trava: título "… Learn" entre o começo do trecho e o "After" → não junta; cabeçalho de página ("Removal and replacement: Fuser 757") junta',
    [S.serviceBeforeBlock(P, 'Removal and replacement: Exit unit Learn about it. ' + C), !!S.serviceBeforeBlock(P, 'Removal and replacement: Fuser 757 ' + C)], [null, true]);
  check('trava: trecho que já tem "Before" antes do "After", ou sem "After", ou anterior sem "Before" → não junta',
    [S.serviceBeforeBlock(P, 'Before performing service x ' + C), S.serviceBeforeBlock(P, '1. Open the right door.'), S.serviceBeforeBlock('sem bloco', C)], [null, null, null]);
  check('corte: para no "Use the table below" e no começo da sobreposição (sem repetir o texto que já está no trecho)',
    [flat(S.serviceBeforeBlock(P + 'Use the table below to identify. Table 1 ', C)), flat(S.serviceBeforeBlock(P + C.slice(0, 80), C))] /* sobreposição: o trecho começa com o fim do anterior (no índice, centenas de caracteres) */,
    ['Before performing service Turn the printer power off. Disconnect the power cable.', 'Before performing service Turn the printer power off. Disconnect the power cable.']);
  // escopo (decisão 3): só os 2 trechos da frente do procedimento
  check('escopo: pergunta de part number (E826 "Qual o part number do fusor?") e de código de erro não ganham o bloco',
    [S.searchManualForChat('Qual o part number do fusor?', keysOf('hp_e826'), 'hp').some(t => t.includes(J)), S.searchManualForChat('13.B2.A1', keysOf('hp_e826'), 'hp').some(t => t.includes(J))], [false, false]);
  check('escopo: só os trechos da frente (no máximo 2) têm a marca; Ricoh ("como trocar a unidade de fusão") não muda',
    [S.searchManualForChat('como trocar o fusor', keysOf('hp_e826'), 'hp').slice(2).some(t => t.includes(J)), S.searchManualForChat('como trocar a unidade de fusão', keysOf('ricoh_imc3000'), 'ricoh').some(t => t.includes(J))], [false, false]);
  // chatPrompt: o bloco não conta no corte de 2400 nem na comparação de repetidos
  const body = 'x'.repeat(2500);
  check('capChunk: o bloco fica fora dos 2400 (o corpo é cortado como antes, o bloco inteiro fica)',
    [CP.capChunk('BLOCO' + J + body) === 'BLOCO' + J + 'x'.repeat(CP.CHUNK_CAP) + '…', CP.capChunk(body) === 'x'.repeat(CP.CHUNK_CAP) + '…'], [true, true]);
  check('mergeChunks: dois trechos com o mesmo bloco e corpos diferentes ficam os dois; repetido de verdade continua saindo',
    [CP.mergeChunks([], ['B' + J + 'corpo um', 'B' + J + 'corpo dois']).length, CP.mergeChunks([], ['B' + J + 'corpo um', 'corpo um']).length], [2, 1]);
}

console.log('\n[bateria de peças] trecho com o número entre os enviados à IA (antes → depois)');
const bat = [];
for (const [eq, parts] of Object.entries(B.alvos)) for (const [id, targets] of Object.entries(parts)) {
  const g = groupOf('hp', id);
  for (const term of [...g.terms, ...(g.aliases || [])]) for (const tpl of B.modelos) {
    const q = tpl.replace('{t}', term);
    bat.push({ eq, id, q, before: hasTarget(oldChunks(eq, q), targets), after: hasTarget(newChunks(eq, q), targets) });
  }
}
const summary = {};
for (const eq of Object.keys(B.alvos)) {
  const r = bat.filter(x => x.eq === eq);
  summary[eq] = { total: r.length, antes: count(r, 'before'), depois: count(r, 'after'), perdeu: r.filter(x => x.before && !x.after).map(x => x.q) };
  console.log(`  ${eq}: ${summary[eq].antes}/${r.length} → ${summary[eq].depois}/${r.length}`);
  for (const id of Object.keys(B.alvos[eq])) {
    const rp = r.filter(x => x.id === id);
    console.log(`     ${id.padEnd(22)} ${String(count(rp, 'before')).padStart(2)} → ${String(count(rp, 'after')).padStart(2)} / ${rp.length}${VERBOSE && rp.some(x => !x.after) ? '   falha: ' + rp.filter(x => !x.after).map(x => x.q).join(' | ') : ''}`);
  }
  if (summary[eq].perdeu.length) console.log(`     perdeu: ${summary[eq].perdeu.join(' | ')}`);
}
const total = k => bat.filter(x => x[k]).length;
console.log(`  TOTAL: ${total('before')}/${bat.length} → ${total('after')}/${bat.length}`);
check('bateria: nenhuma pergunta que trazia o número deixou de trazer', bat.filter(x => x.before && !x.after).map(x => `${x.eq}: ${x.q}`), []);

console.log('\n[tópico] grupo sem número próprio (e Ricoh, indexada quase sem part number): o trecho que chega cita a peça');
const top = [];
for (const [brand, cfg] of Object.entries(B.topico)) for (const [id, en] of Object.entries(cfg.grupos)) {
  const g = groupOf(brand, id);
  const re = new RegExp(en, 'i');
  for (const term of g.terms.slice(0, 2)) {
    const q = term;
    top.push({ brand, id, q, before: oldChunks(cfg.manual, q).some(t => re.test(t)), after: newChunks(cfg.manual, q).some(t => re.test(t)) });
  }
}
for (const brand of Object.keys(B.topico)) {
  const r = top.filter(x => x.brand === brand);
  console.log(`  ${brand} (${B.topico[brand].manual}): ${count(r, 'before')}/${r.length} → ${count(r, 'after')}/${r.length}${VERBOSE ? '   falha: ' + r.filter(x => !x.after).map(x => x.q).join(' | ') : ''}`);
}
check('tópico: nenhuma pergunta que trazia a peça deixou de trazer', top.filter(x => x.before && !x.after).map(x => `${x.brand}: ${x.q}`), []);
const every = Object.entries(T.PART_GROUPS).flatMap(([b, gs]) => gs.filter(g => g.terms.length && !/^tray_[3-5]$/.test(g.id)).map(g => `${b}:${g.id}`));
const covered = new Set([...bat.map(x => `hp:${x.id}`), ...top.map(x => `${x.brand}:${x.id}`)]);
check('todo grupo do dicionário (menos Tray 3–5, geradas) tem pergunta na bateria', every.filter(x => !covered.has(x)), []);

console.log('\n[procedimento] "como trocar o X": o trecho do procedimento continua entrando');
const proc = [];
for (const [eq, parts] of Object.entries(B.alvos)) for (const [id, rx] of Object.entries(B.procedimento.alvo)) {
  if (!parts[id]) continue;
  const re = new RegExp((B.procedimento.alvo_por_equipamento?.[eq] || {})[id] || rx, 'i');
  for (const term of groupOf('hp', id).terms) {
    const q = B.procedimento.modelo.replace('{t}', term);
    proc.push({ eq, q, before: oldChunks(eq, q).some(t => re.test(t)), after: newChunks(eq, q).some(t => re.test(t)) });
  }
}
for (const eq of Object.keys(B.alvos)) { const r = proc.filter(x => x.eq === eq); console.log(`  ${eq}: ${count(r, 'before')}/${r.length} → ${count(r, 'after')}/${r.length}`); }
check('procedimento: nenhuma pergunta que achava o procedimento deixou de achar', proc.filter(x => x.before && !x.after).map(x => `${x.eq}: ${x.q}`), []);

console.log('\n[procedimento PR-1b] formas do verbo × peças: a frase do procedimento (título/passo de remoção) chega à IA');
const foldSent = (eq, q, mc) => sent(eq, q, mc).map(T.foldText);
const foldOld = (eq, q) => { const m = ctx.MANUALS.find(x => x.id === eq); return foldSent(eq, q, [...new Set(m.searchKeys)].flatMap(k => ctx.S.searchManual(q, k, 3))); };
const hasSnip = (chunks, snips) => chunks.some(c => snips.some(x => c.includes(x)));
const pp = [];
for (const [eq, parts] of Object.entries(B.procedimento_pecas.alvos)) for (const [id, snips] of Object.entries(parts)) for (const term of B.procedimento_pecas.termos[id]) for (const v of B.procedimento_pecas.verbos) {
  const q = v.replace('{t}', term);
  pp.push({ eq, q, before: hasSnip(foldOld(eq, q), snips), after: hasSnip(foldSent(eq, q), snips) });
}
for (const eq of Object.keys(B.procedimento_pecas.alvos)) { const r = pp.filter(x => x.eq === eq); console.log(`  ${eq}: ${count(r, 'before')}/${r.length} → ${count(r, 'after')}/${r.length}${VERBOSE ? '   falha: ' + r.filter(x => !x.after).map(x => x.q).join(' | ') : ''}`); }
console.log(`  TOTAL: ${count(pp, 'before')}/${pp.length} → ${count(pp, 'after')}/${pp.length}`);
{
  const semObj = [['hp_e826', 'o fusor está fazendo barulho, como trocar?', B.procedimento_pecas.alvos.hp_e826.fusor], ['hp_e826', 'deu defeito no cilindro, como faço pra trocar?', B.procedimento_pecas.alvos.hp_e826.cilindro],
    ['mfpe62655', 'fusor com defeito, como troca?', B.procedimento_pecas.alvos.mfpe62655.fusor]];
  check('verbo sem objeto: os 3 exemplos do revisor recebem o procedimento da peça', semObj.map(([eq, q, sn]) => hasSnip(foldSent(eq, q), sn)), [true, true, true]);
}
check('procedimento PR-1b: nenhuma perda e todas as perguntas recebem o procedimento', [pp.filter(x => x.before && !x.after).length, pp.filter(x => !x.after).map(x => `${x.eq}: ${x.q}`)], [0, []]);

console.log('\n[zerar contador] zerar = resetar = reset: o trecho do reset do contador chega à IA');
const zc = [];
for (const [eq, snips] of Object.entries(B.zerar_contador.alvos)) for (const q of B.zerar_contador.perguntas) zc.push({ eq, q, before: hasSnip(foldOld(eq, q), snips), after: hasSnip(foldSent(eq, q), snips) });
for (const eq of Object.keys(B.zerar_contador.alvos)) { const r = zc.filter(x => x.eq === eq); console.log(`  ${eq}: ${count(r, 'before')}/${r.length} → ${count(r, 'after')}/${r.length}`); }
check('zerar contador: nenhuma perda e todas as perguntas recebem o trecho do reset', [zc.filter(x => x.before && !x.after).length, zc.filter(x => !x.after).map(x => `${x.eq}: ${x.q}`)], [0, []]);

console.log('\n[sem peça] perguntas sem peça do dicionário (ou com verbo que não pega a peça): busca igual à de antes');
{
  const S = ctx.S, qs = ['como configurar o e-mail', 'erro 49.38.07', 'SC541-01', 'papel amassando na saída', 'atualizar firmware',
    'como resetar a impressora', 'como trocar o idioma do painel', 'tirar o papel preso do fusor', 'como troca?'];
  const diff = [];
  for (const m of ctx.MANUALS) for (const q of qs) {
    const keys = [...new Set(m.searchKeys)];
    if (!same(S.searchManualForChat(q, keys, m.brand), keys.flatMap(k => S.searchManual(q, k, 3)))) diff.push(`${m.id}: ${q}`);
  }
  check(`${qs.length} perguntas × ${ctx.MANUALS.length} equipamentos sem mudança`, diff, []);
  // saiu da lista acima de propósito: "vidro do scanner" agora é peça (grupo scanner) e o procedimento certo entra
  check('E52645 "como limpar o vidro do scanner" → trecho "Check the scanner glass for dirt and smudges" (procedimento de limpeza)',
    newChunks('mfpe52645', 'como limpar o vidro do scanner').some(t => /Check the scanner glass for dirt and smudges/.test(t)), true);
}

console.log('\n[guardas] nada de null/undefined; sem marca → busca de antes; preparo em segundo plano');
{
  const S = ctx.S;
  const ric = ctx.MANUALS.find(m => m.id === 'ricoh_imc3000'), e826 = ctx.MANUALS.find(m => m.id === 'hp_e826');
  const rk = [...new Set(ric.searchKeys)];
  const r1 = S.searchManualForChat('part number do rolo aquecedor', rk, 'ricoh');
  check('Ricoh "part number do rolo aquecedor" (sem linha de tabela): só textos, nenhum null/undefined', r1.length > 0 && r1.every(t => typeof t === 'string' && t.length > 0), true);
  const r2 = S.searchManualForChat('qual o part number do xyzzy', rk, 'ricoh');
  check('pergunta de número sem peça do dicionário → busca de antes', same(r2, rk.flatMap(k => S.searchManual('qual o part number do xyzzy', k, 3))), true);
  const r3 = S.searchManualForChat('part number do rolo aquecedor', ['chave_que_nao_existe'], 'ricoh');
  check('chave inexistente (nenhum trecho, nenhuma tabela) → lista vazia, sem erro', r3, []);
  const bad = [];
  for (const m of ctx.MANUALS) for (const [brand, gs] of Object.entries(T.PART_GROUPS)) for (const g of gs) for (const term of [...g.terms, ...(g.aliases || [])].slice(0, 1)) {
    if (brand !== m.brand) continue;
    for (const q of [term, `part number do ${term}`]) {
      let r; try { r = S.searchManualForChat(q, [...new Set(m.searchKeys)], m.brand); } catch (e) { bad.push(`${m.id}: ${q} → ${e.message}`); continue; }
      if (!Array.isArray(r) || !r.every(t => typeof t === 'string' && t.length > 0) || new Set(r).size !== r.length) bad.push(`${m.id}: ${q}`);
    }
  }
  check('todos os grupos × equipamentos da marca (com e sem pedir número): lista de textos sem repetição, sem erro', bad, []);
  const keys = [...new Set(e826.searchKeys)];
  const q = 'Qual o part number do fusor?';
  check('manual sem brand (undefined/null/"") → busca de antes, sem erro', [undefined, null, ''].map(b => same(S.searchManualForChat(q, keys, b), keys.flatMap(k => S.searchManual(q, k, 3)))), [true, true, true]);
  check('preparePartIndex: chave inexistente → false; já preparada → false', [S.preparePartIndex('chave_que_nao_existe'), S.preparePartIndex(keys[1])], [false, false]);
  const chat = read('src/ChatScreen.js');
  check('ChatScreen: prepara as tabelas em segundo plano pelo timers.js (1,5 s, depois 1 chave a cada 300 ms) e cancela ao sair',
    chat.includes('try { preparePartIndex(k); }') && chat.includes('id = timers.setTimeout(step, 1500);') && chat.includes('id = timers.setTimeout(step, 300);') &&
    chat.includes('return () => { if (id !== null) timers.clearTimeout(id); };'), true);
}

console.log('\n[semântica] desligada: nada é baixado; o modelo já baixado é apagado');
{
  const C = await import(pathToFileURL(resolve(ROOT, 'src/semanticCache.js')).href);
  check('SEMANTIC_ENABLED = false', C.SEMANTIC_ENABLED, false);
  const calls = [];
  const fakeFs = (exists) => ({
    documentDirectory: 'file:///docs/',
    getInfoAsync: async p => { calls.push(['info', p]); return { exists }; },
    deleteAsync: async (p, o) => { calls.push(['delete', p, o]); },
    downloadAsync: async () => { calls.push(['DOWNLOAD']); throw new Error('download proibido'); },
    createDownloadResumable: () => { calls.push(['DOWNLOAD']); throw new Error('download proibido'); },
  });
  check('pasta baixada existe → apaga (e não baixa nada)', [await C.purgeSemanticCache(fakeFs(true), 'file:///docs/onnx-semantic/'), calls], [true, [['info', 'file:///docs/onnx-semantic/'], ['delete', 'file:///docs/onnx-semantic/', { idempotent: true }]]]);
  calls.length = 0;
  check('pasta não existe → não apaga nem baixa', [await C.purgeSemanticCache(fakeFs(false), 'file:///docs/onnx-semantic/'), calls], [false, [['info', 'file:///docs/onnx-semantic/']]]);
  calls.length = 0;
  check('site (sem documentDirectory) e pasta fora dos documentos → nada', [await C.purgeSemanticCache({ documentDirectory: null }, 'x'), await C.purgeSemanticCache(fakeFs(true), 'file:///outro/'), calls], [false, false, []]);
  const chat = read('src/ChatScreen.js');
  check('ChatScreen: loadModel e loadEmbeddings só com SEMANTIC_ENABLED; sem ela, purgeModelCache',
    chat.includes('if (SEMANTIC_ENABLED) loadModel().catch(() => {});') && chat.includes('else purgeModelCache().catch(() => {});') &&
    chat.includes('if (!SEMANTIC_ENABLED) return undefined;') && (chat.match(/loadModel\(/g) || []).length === 1 && (chat.match(/loadEmbeddings\(/g) || []).length === 1, true);
  check('ChatScreen: busca semântica só com SEMANTIC_ENABLED; senão searchManualForChat(…, manual.brand)',
    chat.includes('SEMANTIC_ENABLED && isModelReady()') && chat.includes('searchManualForChatDetailed(searchQuery, searchKeys, manual.brand)'), true);
  const sem = read('src/semanticSearch.js');
  check('semanticSearch.js: purgeModelCache apaga o CACHE_DIR pelo semanticCache', sem.includes('return purgeSemanticCache(FileSystem, CACHE_DIR);'), true);
}

console.log('\n[selo geral falso] o selo também vale quando a busca achou a peça (procedimento ou part number), não só por palavra');
{
  const mode = (eq, q) => A.buildCase(ctx, { id: 'b', manual: eq, q }, 'tech').r.grounding.mode;
  const keysOf = id => [...new Set(ctx.MANUALS.find(m => m.id === id).searchKeys)];
  const det = (id, q) => ctx.S.searchManualForChatDetailed(q, keysOf(id), 'hp');
  const SEVEN = [['hp_e826', 'como trocar o rolo pegador'], ['mfpe52645', 'como trocar o rolo pegador'], ['mfpe52645', 'como trocar o rolo separador'],
    ['mfpe62655', 'como trocar o rolo de transferência'], ['mfpe62655', 'como trocar o rolo pegador'], ['mfpe62655', 'como trocar o rolo separador'], ['mfpe62655', 'como trocar a fonte']];
  check('as 7 trocas que davam "não localizado" (manual em inglês, pergunta em português) → selo manual', SEVEN.map(([e, q]) => mode(e, q)), Array(7).fill('manual'));
  check('searchManualForChat = searchManualForChatDetailed(...).chunks', SEVEN.every(([e, q]) => same(ctx.S.searchManualForChat(q, keysOf(e), 'hp'), det(e, q).chunks)), true);
  const e826 = det('hp_e826', 'como trocar o rolo pegador');
  check('E826 rolo pegador: os 2 da frente são o procedimento do roller kit (Tray 1 e Tray 2, 3) e são a evidência',
    [/Removal and replacement: Tray 1 roller kit|Tray 2, 3 roller kit/.test(e826.chunks[0].replace(/\s+/g, ' ')), e826.evidence.length, e826.evidence.every(t => e826.chunks.slice(0, 2).includes(t))], [true, 2, true]);
  const e52 = det('mfpe52645', 'como trocar o rolo pegador'), e52s = sent('mfpe52645', 'como trocar o rolo pegador');
  check('E52645 rolo pegador (sem título "Removal and replacement" dos rolos): a tabela com os kits vai e é evidência (vale para o título; os passos vêm das seções de limpeza, bloco [troca na limpeza])',
    [['F2A68-67914', 'RM2-5752-000CN', 'J8H60-67903'].filter(p => e52s.some(t => t.includes(p))), e52.evidence.length > 0], [['F2A68-67914', 'RM2-5752-000CN', 'J8H60-67903'], true]);
  check('E52645 rolo pegador: a frase solta do "also" ("Install a new roller kit", ação recomendada) não entra como procedimento',
    e52.evidence.some(t => t.includes('Install a new roller kit')), false);
  const e62 = det('mfpe62655', 'como trocar o rolo pegador');
  check('E62655 rolo pegador: a peça pedida antes da do "also" (procedimento do pickup roller, não o do kit)', e62.chunks.slice(0, 2).every(t => /pickup roller/i.test(t)), true);
  check('só palavra do dicionário na pergunta, sem trecho da peça, não vale: E52645 "gabinete" e "armário" continuam não localizados',
    ['gabinete', 'armário'].map(q => mode('mfpe52645', q)), ['not_found', 'not_found']);
  check('regra (b) apertada: nome da peça dentro de "(included in …)" não liga ao número (a mola não é a bandeja multipropósito)',
    [T.partScore('Spring, compression (included in the multipurpose tray roller and separation pad kit) RU8-2935-000CN', T.searchTermsOf(T.partGroupsIn('bypass', 'hp')), null, 'hp'),
      T.partScore('Multipurpose tray (Tray 1) pickup roller and separation pad F2A68-67914', T.searchTermsOf(T.partGroupsIn('bypass', 'hp')), null, 'hp') > 0], [0, true]);
  const P = await import(pathToFileURL(resolve(ROOT, 'src/chatPrompt.js')).href);
  const asm = (chunks, ev) => P.assembleChatContext({ query: 'como trocar o xyzzy', searchKeys: ['e52645_guia'], basePrompt: '', manualChunks: chunks, manualEvidence: ev, search: ctx.search }).foundInManual;
  check('evidência só conta se estiver entre os trechos enviados', [asm(['trecho A'], ['trecho A']), asm(['trecho A'], ['trecho B']), asm(['trecho A'], []), asm([], ['trecho A'])], [true, false, false, false]);
  check('código de erro: "código não localizado" continua antes de tudo (N1 66.80.99 no E52645)', mode('mfpe52645', '66.80.99'), 'code_not_found');
  check('Ricoh sem "also" novo: rolo pegador da Ricoh não procura kit', T.partGroupsIn('rolo pegador', 'ricoh').map(g => g.id), ['rolo_pegador']);
  // Sem rede: o mesmo caminho (busca → selo → texto do modo offline do ChatScreen) num processo com o bloqueio de rede
  const { spawnSync } = await import('child_process'); const { mkdtempSync, writeFileSync, existsSync } = await import('fs'); const { tmpdir } = await import('os');
  const dir = mkdtempSync(resolve(tmpdir(), 'tg-selo-')), log = resolve(dir, 'net.log'), probe = resolve(dir, 'probe.mjs');
  writeFileSync(probe, `const A = await import(${JSON.stringify(pathToFileURL(resolve(ROOT, 'scripts/eval/assemble.mjs')).href)});
const { offlineChunkText } = await import(${JSON.stringify(pathToFileURL(resolve(ROOT, 'src/chatPrompt.js')).href)});
const ctx = await A.loadEvalContext({ root: ${JSON.stringify(ROOT)} });
const out = {};
for (const [eq, q] of [['hp_e826', 'como trocar o rolo pegador'], ['mfpe52645', 'como trocar o rolo pegador']]) {
  const r = A.buildCase(ctx, { id: 'b', manual: eq, q }, 'tech').r;
  // o mesmo texto do modo offline do ChatScreen (foundInManual → trechos com offlineChunkText; senão "Nenhum resultado encontrado")
  const offline = r.foundInManual ? 'Modo offline — Trechos encontrados:\\n\\n' + r.chunks.map((c, i) => '[' + (i + 1) + '] ' + offlineChunkText(c)).join('\\n\\n') : 'Modo offline — Nenhum resultado encontrado.';
  out[eq] = { mode: r.grounding.mode, selo: r.foundInManual, kit: /roller kit/i.test(r.chunks.slice(0, 2).join(' ')), kits: ['F2A68-67914', 'RM2-5752-000CN', 'J8H60-67903'].filter(p => r.chunks.some(t => t.includes(p))).length, offline: offline.startsWith('Modo offline — Trechos encontrados:\\n\\n[1] ') };
}
process.stdout.write(JSON.stringify(out));`);
  const env = { PATH: process.env.PATH, E2E_LOG: log, E2E_ALLOW_PORT: '1' };
  const p = spawnSync(process.execPath, ['-r', resolve(ROOT, 'scripts/e2e/netblock.cjs'), probe], { env, encoding: 'utf8', maxBuffer: 1 << 24 });
  let got = null; try { got = JSON.parse(p.stdout); } catch { got = { erro: (p.stderr || '').slice(-300) }; }
  check('sem rede (netblock): E826 rolo pegador → procedimento do roller kit, selo manual, offline mostra os trechos',
    got['hp_e826'] && [got['hp_e826'].mode, got['hp_e826'].selo, got['hp_e826'].kit, got['hp_e826'].offline], ['manual', true, true, true]);
  check('sem rede (netblock): E52645 rolo pegador → tabela dos 3 kits, selo manual, offline mostra os trechos',
    got['mfpe52645'] && [got['mfpe52645'].mode, got['mfpe52645'].selo, got['mfpe52645'].kits, got['mfpe52645'].offline], ['manual', true, 3, true]);
  check('sem rede: nenhuma tentativa de sair (log do netblock vazio) e processo terminou bem', [existsSync(log) ? readFileSync(log, 'utf8').trim() : '', p.status], ['', 0]);
}

console.log('\n[troca na limpeza] E52645: troca dos rolos dentro das seções "Clean the …" (frases do corpo, não do sumário)');
{
  const keysOf = id => [...new Set(ctx.MANUALS.find(m => m.id === id).searchKeys)];
  const det = (id, q) => ctx.S.searchManualForChatDetailed(q, keysOf(id), 'hp');
  const n = s => String(s).replace(/\s+/g, ' ');
  const BODY = { t1rem: 'Release two tabs between the roller collar', t1ins: 'Place the pins on the under-side of the pickup roller',
    t2note: 'procedure is correct for replacing the Tray 2 pickup', t2rem: 'Grasp the white tab on the roller holder', t2ins: 'Position the left end of the assembly on the spring loaded shaft',
    adfRR: 'Raise the blue lever', adfClean: 'Remove any visible lint or dust from each of the feed rollers' };
  const has = (chunks, k) => chunks.some(c => n(c).includes(BODY[k]));
  const secs = ctx.S.procedureSections('service');
  check('seções achadas no service do E52645: ADF (limpeza), bandeja 1 e bandejas 2-X (troca); o sumário e "Step 3: Clean …"/legenda não viram seção',
    secs.map(x => [x.title.slice(0, 43), x.place, x.swap]), [['Clean the pickup rollers and separation pad', 'adf', false], ['Clean the Tray 1 roller and separation pad', 'tray1', true], ['Clean the Tray 2-X rollers', 'tray2', true]]);
  check('nenhuma seção nos outros manuais HP e Ricoh (só o E52645 tem troca dentro da limpeza)',
    ['cpmd', 'e52645_guia', 'e62655_service', 'e62655_cpmd', 'hp_e826_service', 'ricoh_imc3000_service', 'ricoh_mpc3004_service', 'ricoh_sp3710_service', 'ricoh_mp2555_service'].flatMap(k => ctx.S.procedureSections(k).filter(x => x.roller)).length, 0);
  const t5 = det('mfpe52645', 'como trocar o rolo pegador');
  check('"como trocar o rolo pegador" (sem lugar): bandeja 1 e bandejas 2-X com tirar e pôr (frases do corpo), a tabela dos kits, tudo evidência',
    [has(t5.chunks.slice(0, 4), 't1rem'), has(t5.chunks.slice(0, 4), 't1ins'), has(t5.chunks.slice(0, 4), 't2rem'), has(t5.chunks.slice(0, 4), 't2ins'),
      ['F2A68-67914', 'RM2-5752-000CN', 'W5U23-67901'].every(p => t5.chunks[4].includes(p)), t5.evidence.length], [true, true, true, true, true, 5]);
  const P = await import(pathToFileURL(resolve(ROOT, 'src/chatPrompt.js')).href);
  check('troca: o título de limpeza vai com a marca [troca: …] nos 4 trechos; o offline mostra sem a marca',
    [t5.chunks.slice(0, 4).every(c => c.includes(P.SWAP_MARK)), t5.chunks.every(c => !P.offlineChunkText(c).includes('[troca:'))], [true, true]);
  const t6 = det('mfpe52645', 'como trocar o rolo pegador da bandeja 2'), b1 = det('mfpe52645', 'como trocar o rolo da bandeja manual');
  check('com lugar, só a seção do lugar: "da bandeja 2" → 2-X sem a bandeja 1; "da bandeja manual" → bandeja 1 sem a 2-X',
    [has(t6.chunks, 't2rem'), has(t6.chunks, 't1rem'), has(b1.chunks, 't1rem'), has(b1.chunks, 't2rem')], [true, false, true, false]);
  const l1 = det('mfpe52645', 'como limpar o rolo da bandeja 1');
  check('limpeza ("como limpar o rolo da bandeja 1"): a seção da bandeja 1 SEM a marca de troca', [has(l1.chunks, 't1rem'), l1.chunks.some(c => c.includes(P.SWAP_MARK))], [true, false]);
  check('ajuste A: "como trocar a bandeja manual" não traz a seção dos rolos; "como trocar a bandeja 2" continua com o R&R Tray 2 na frente',
    [det('mfpe52645', 'como trocar a bandeja manual').chunks.some(c => /Clean the Tray/.test(c)), /Removal and replacement: Tray 2 Learn/.test(n(det('mfpe52645', 'como trocar a bandeja 2').chunks[0]))], [false, true]);
  check('decisão 2: "rolo"/"rolo pegador" + ADF = kit de rolos do ADF (R&R "Document feeder rollers"); "como limpar os rolos do ADF" = a limpeza do ADF',
    ['como trocar o rolo do ADF', 'como trocar o rolo pegador do ADF', 'como trocar o rolo do alimentador de documentos'].map(q => has(det('mfpe52645', q).chunks, 'adfRR')).concat(has(det('mfpe52645', 'como limpar os rolos do ADF').chunks.slice(0, 1), 'adfClean')),
    [true, true, true, true]);
  // acréscimo A: "rolo"/"rolete" + bandeja/gaveta sem outra peça = kit de rolos daquele lugar (gaveta, no HP, é da bandeja 2 em diante)
  const only2X = q => { const c = det('mfpe52645', q).chunks; return [has(c, 't2rem'), has(c, 't1rem')]; };
  check('lugar do técnico: rolo da gaveta / gaveta 1 / gaveta 3 / bandeja 2 / 3 / 4 e "rolete da bandeja 3" → só a seção 2-X',
    ['como trocar o rolo da gaveta', 'como trocar o rolo da gaveta 1', 'como trocar o rolo da gaveta 3', 'como trocar o rolo da bandeja 2', 'como trocar o rolo da bandeja 3', 'como trocar o rolo da bandeja 4', 'como trocar o rolete da bandeja 3'].map(only2X),
    Array(7).fill([true, false]));
  check('"como trocar o rolo da bandeja 1" → só a seção da bandeja 1', only2X('como trocar o rolo da bandeja 1'), [false, true]);
  check('outra peça na pergunta fica na peça dela: "como trocar o rolo de transferência" (E52645) com o R&R "Transfer roller" na frente',
    /Removal and replacement: Transfer roller/i.test(n(det('mfpe52645', 'como trocar o rolo de transferência').chunks[0])), true);
  check('sem seção de rolo no manual (E826, E62655), "rolo da bandeja 2/3" e "rolo da gaveta 3" não passam pela regra nova (nada de "Clean the Tray")',
    [['hp_e826', 'como trocar o rolo da bandeja 2'], ['hp_e826', 'como trocar o rolo da gaveta 3'], ['mfpe62655', 'como trocar o rolo da bandeja 3']].map(([id, q]) => det(id, q).chunks.some(c => /Clean the Tray/.test(c))), [false, false, false]);
  // 2º commit: tabela dos kits de rolo (service #555, com o kit obsoleto indicado) em toda troca de rolo com seção
  const kitT = q => { const c = det('mfpe52645', q).chunks.find(x => x.includes('Kit Description')) || ''; return /Replaces F2A68-67913 that is obsolete/.test(n(c)) && c.includes('RM2-5752-000CN') && c.includes('F2A68-67914'); };
  check('troca com seção: pegador, alimentação, separador e kit de rolos levam a tabela dos kits (#555, "Replaces F2A68-67913 that is obsolete")',
    ['como trocar o rolo pegador', 'como trocar o rolo de alimentação', 'como trocar o rolo separador', 'como trocar o kit de rolos'].map(kitT), [true, true, true, true]);
  const P2 = await import(pathToFileURL(resolve(ROOT, 'src/chatPrompt.js')).href);
  const tab5 = det('mfpe52645', 'como trocar o rolo pegador').chunks.find(x => x.includes('Kit Description'));
  check('troca sem lugar: a linha [LUGARES: …] abre a tabela (bandeja 1 e 2/3 com passos; ADF só o número; sem part number na linha); o offline não a mostra',
    [tab5.startsWith("[LUGARES: bandeja 1 e bandejas 2/3 têm os passos nos trechos; ADF: só o número na tabela ('Document feeder maintenance kit' = kit de rolos do ADF). Responda os três, cada um com o seu part number; para o ADF, não mande ao PDF: sugira perguntar 'como trocar os rolos do ADF' (o app tem esse procedimento).]\n"),
      /\d{4,}/.test(tab5.slice(0, tab5.indexOf(']\n'))), P2.offlineChunkText(tab5, 99999).includes('LUGARES'), P2.offlineChunkText(tab5, 99999).startsWith('Kit Description')], [true, false, false, true]);
  check('com lugar ou na limpeza, sem a linha dos lugares', ['como trocar o rolo pegador da bandeja 2', 'como trocar o rolo da bandeja 3', 'como limpar o rolo da bandeja 1'].map(q => det('mfpe52645', q).chunks.some(c => c.startsWith('[LUGARES'))), [false, false, false]);
  const rr = (id, q) => det(id, q).chunks.slice(0, 2).map(n).join(' ');
  check('E826 e E62655 (têm R&R dos rolos) sem seção de limpeza na frente: roller kit / pickup roller assembly',
    [/Removal and replacement: (Tray 1 roller kit|Tray 2, 3 roller kit)/.test(rr('hp_e826', 'como trocar o rolo pegador')), /pickup roller/i.test(rr('mfpe62655', 'como trocar o rolo pegador')), /Clean the Tray/.test(rr('hp_e826', 'como trocar o rolo pegador') + rr('mfpe62655', 'como trocar o rolo pegador'))],
    [true, true, false]);
  // sem rede: o mesmo caminho num processo com o bloqueio de rede
  const { spawnSync } = await import('child_process'); const { mkdtempSync, writeFileSync, existsSync } = await import('fs'); const { tmpdir } = await import('os');
  const dir = mkdtempSync(resolve(tmpdir(), 'tg-troca-')), log = resolve(dir, 'net.log'), probe = resolve(dir, 'probe.mjs');
  writeFileSync(probe, `const A = await import(${JSON.stringify(pathToFileURL(resolve(ROOT, 'scripts/eval/assemble.mjs')).href)});
const ctx = await A.loadEvalContext({ root: ${JSON.stringify(ROOT)} });
const out = {};
for (const q of ['como trocar o rolo pegador', 'como trocar o rolo pegador da bandeja 2', 'como limpar o rolo da bandeja 1']) {
  const r = A.buildCase(ctx, { id: 'b', manual: 'mfpe52645', q }, 'tech').r, t = r.chunks.join(' ').replace(/\\s+/g, ' ');
  out[q] = [r.grounding.mode, t.includes(${JSON.stringify(BODY.t1rem)}), t.includes(${JSON.stringify(BODY.t2rem)})];
}
process.stdout.write(JSON.stringify(out));`);
  const p = spawnSync(process.execPath, ['-r', resolve(ROOT, 'scripts/e2e/netblock.cjs'), probe], { env: { PATH: process.env.PATH, E2E_LOG: log, E2E_ALLOW_PORT: '1' }, encoding: 'utf8', maxBuffer: 1 << 24 });
  let got = null; try { got = JSON.parse(p.stdout); } catch { got = { erro: (p.stderr || '').slice(-300) }; }
  check('sem rede (netblock): T5, T6 e L1 com selo manual e as seções certas; nenhuma tentativa de sair',
    [got, existsSync(log) ? readFileSync(log, 'utf8').trim() : '', p.status],
    [{ 'como trocar o rolo pegador': ['manual', true, true], 'como trocar o rolo pegador da bandeja 2': ['manual', false, true], 'como limpar o rolo da bandeja 1': ['manual', true, false] }, '', 0]);
}

console.log('\n[fonte única] app, site e avaliador usam o mesmo dicionário e a mesma busca');
{
  check('search.js importa o dicionário de partTerms.js', read('src/search.js').includes("from './partTerms.js';"), true);
  check('avaliador (assemble.mjs) usa searchManualForChat com a marca do equipamento', read('scripts/eval/assemble.mjs').includes('ctx.S.searchManualForChatDetailed(c.q, keys, manual && manual.brand)'), true);
  check('todo equipamento tem marca com dicionário', ctx.MANUALS.filter(m => !T.PART_GROUPS[m.brand]).map(m => m.id), []);
  check('padrão de part number do app = o do mapa (backend/part_models.json)', (await import(pathToFileURL(resolve(ROOT, 'src/partPattern.js')).href)).PN_PATTERN, JSON.parse(read('backend/part_models.json')).pnPattern);
  check('nenhum .web.js para a busca (site usa o mesmo search.js)', ['src/search.web.js', 'src/partTerms.web.js'].filter(f => { try { read(f); return true; } catch { return false; } }), []);
}

console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
process.exit(fail ? 1 : 0);
