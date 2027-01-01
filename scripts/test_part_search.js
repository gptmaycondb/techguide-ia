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
  [['rolo_pegador'], ['rolo_alimentacao'], ['rolo_separador'], ['rolo_alimentacao'], ['rolo_separador'], ['rolo_separador'], ['kit_rolos']]);
check('HP: "rolete" procura os 3 rolos e o kit de rolos', ids('rolete', 'hp'), ['rolete', 'rolo_pegador', 'rolo_alimentacao', 'rolo_separador', 'kit_rolos']);
check('HP: rolo e correia de transferência separados (3B); ITB/PTB = correia', ['rolo de transferência', 'correia de transferência', 'ITB', 'PTB'].map(q => ids(q, 'hp')),
  [['rolo_transferencia'], ['correia_transferencia'], ['correia_transferencia'], ['correia_transferencia']]);
check('HP: correia do fusor e rolo de pressão em grupos próprios, fora do fusor', ['correia do fusor', 'fuser belt', 'rolo de pressão', 'fuser pressure roller', 'fusor'].map(q => ids(q, 'hp')),
  [['correia_fusor'], ['correia_fusor'], ['rolo_pressao'], ['rolo_pressao'], ['fusor']]);
check('Ricoh: PCDU, drum unit e development unit separados (4B); revelador procura também a unidade de revelação', ['PCDU', 'drum unit', 'development unit', 'OPC', 'revelador'].map(q => ids(q, 'ricoh')),
  [['pcdu'], ['unidade_cilindro'], ['unidade_revelacao'], ['cilindro'], ['revelador', 'unidade_revelacao']]);
check('Ricoh: rolo aquecedor e rolo de pressão separados da unidade de fusão (5B)', ['rolo aquecedor', 'hot roller', 'rolo de pressão', 'unidade de fusão'].map(q => ids(q, 'ricoh')),
  [['rolo_aquecedor'], ['rolo_aquecedor'], ['rolo_pressao'], ['unidade_fusao']]);
check('o termo mais longo ganha: "fonte de alta tensão" é só a HVPS; "kit de rolos do ADF" é só o kit do ADF', [ids('fonte de alta tensão', 'hp'), ids('kit de rolos do ADF', 'hp'), ids('frasco de toner residual', 'ricoh')],
  [['fonte_alta'], ['kit_rolos_adf'], ['frasco_residual']]);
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

console.log('\n[regras na busca] a pergunta cai na peça certa');
{
  const q1 = newChunks('mfpe52645', 'qual o código da gaveta 1?');
  check('E52645 "qual o código da gaveta 1?" → trecho com número da Tray 2 (cassette RM2-5690/5701/5691 ou kit F2A68-67914)', hasTarget(q1, B.alvos.mfpe52645.tray_2), true);
  const bp = newChunks('ricoh_imc3000', 'bandeja manual atolando');
  check('IM C3000 "bandeja manual atolando" → trecho do bypass', bp.some(t => /bypass/i.test(t)), true);
  const ric = ctx.MANUALS.find(m => m.id === 'ricoh_mp2555_series'), rk = [...new Set(ric.searchKeys)], qs1 = 'Troquei a PCDU. Em qual SP fica o mu count inicial do sensor TD?';
  check('PR-1b: S1 ("Troquei a PCDU…", troca já feita) — o 1º trecho é o mesmo da busca de antes (o dos SPs por modelo)', ctx.S.searchManualForChat(qs1, rk, 'ricoh')[0] === rk.flatMap(k => ctx.S.searchManual(qs1, k, 3))[0], true);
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
  const re = new RegExp(rx, 'i');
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
    'como resetar a impressora', 'como trocar o idioma do painel', 'tirar o papel preso do fusor', 'como limpar o vidro do scanner', 'como troca?'];
  const diff = [];
  for (const m of ctx.MANUALS) for (const q of qs) {
    const keys = [...new Set(m.searchKeys)];
    if (!same(S.searchManualForChat(q, keys, m.brand), keys.flatMap(k => S.searchManual(q, k, 3)))) diff.push(`${m.id}: ${q}`);
  }
  check(`${qs.length} perguntas × ${ctx.MANUALS.length} equipamentos sem mudança`, diff, []);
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
    chat.includes('SEMANTIC_ENABLED && isModelReady()') && chat.includes('searchManualForChat(searchQuery, searchKeys, manual.brand)'), true);
  const sem = read('src/semanticSearch.js');
  check('semanticSearch.js: purgeModelCache apaga o CACHE_DIR pelo semanticCache', sem.includes('return purgeSemanticCache(FileSystem, CACHE_DIR);'), true);
}

console.log('\n[fonte única] app, site e avaliador usam o mesmo dicionário e a mesma busca');
{
  check('search.js importa o dicionário de partTerms.js', read('src/search.js').includes("from './partTerms.js';"), true);
  check('avaliador (assemble.mjs) usa searchManualForChat com a marca do equipamento', read('scripts/eval/assemble.mjs').includes('ctx.S.searchManualForChat(c.q, keys, manual && manual.brand)'), true);
  check('todo equipamento tem marca com dicionário', ctx.MANUALS.filter(m => !T.PART_GROUPS[m.brand]).map(m => m.id), []);
  check('padrão de part number do app = o do mapa (backend/part_models.json)', (await import(pathToFileURL(resolve(ROOT, 'src/partPattern.js')).href)).PN_PATTERN, JSON.parse(read('backend/part_models.json')).pnPattern);
  check('nenhum .web.js para a busca (site usa o mesmo search.js)', ['src/search.web.js', 'src/partTerms.web.js'].filter(f => { try { read(f); return true; } catch { return false; } }), []);
}

console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
process.exit(fail ? 1 : 0);
