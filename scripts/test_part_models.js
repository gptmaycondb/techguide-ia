#!/usr/bin/env node
// Mapa "part number → modelos" (backend/part_models.json) e anotação dos trechos no servidor.
// Sem chave e sem rede: o servidor real sobe com o bloqueio de rede (netblock.cjs) e os dublês.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const BACKEND = path.join(ROOT, 'backend');
const E2E = path.join(__dirname, 'e2e');
let pass = 0, fail = 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function check(name, got, expected) {
  if (same(got, expected)) { pass++; console.log(`  [✓] ${name}`); }
  else { fail++; console.log(`  [✗ FAIL] ${name}\n         expected: ${JSON.stringify(expected)}\n         got:      ${JSON.stringify(got)}`); }
}

(async () => {
  const G = await import(pathToFileURL(path.join(ROOT, 'scripts/build_part_models.mjs')).href);
  const C = await import(pathToFileURL(path.join(ROOT, 'scripts/eval/checks.mjs')).href);
  const A = require(path.join(BACKEND, 'part_annotate.js'));
  const MAP = JSON.parse(fs.readFileSync(path.join(BACKEND, 'part_models.json'), 'utf8'));
  const E = MAP.equipamentos;

  console.log('\n[arquivo] gerado pelo script, em dia com o índice');
  const chk = spawnSync(process.execPath, [path.join(ROOT, 'scripts/build_part_models.mjs'), '--check'], { encoding: 'utf8' });
  check('build_part_models.mjs --check: part_models.json igual ao que o gerador produz', [chk.status, chk.stdout.trim()], [0, 'part_models.json em dia']);
  check('o arquivo guarda o padrão do gerador (servidor e avaliador leem dali)', MAP.pnPattern, G.PN_PATTERN);
  check('o avaliador usa o mesmo padrão do arquivo', C.PN_PATTERN, MAP.pnPattern);

  console.log('\n[padrão de part number] 1 exemplo por formato do índice');
  const EX = { 'AA9-9999-999AA': 'RM2-2585-000CN', 'AA9-9999-999': 'RM2-5679-000', 'AA9-9999': 'RC4-4137', '9AA99-99999': '3GY14-67901',
    'A9A99-99999': 'B5L46-60102', 'AA999-99999': 'CC456-60002', 'A9999-99999': 'L4224-60001', '9999-99999': '5851-60001',
    '999A9-99999': '123A4-60001', '99A99-99999': '12A34-60001', '9999-9999': '5851-6587' };
  const rx = () => new RegExp(MAP.pnPattern, 'g');
  for (const [f, ex] of Object.entries(EX)) {
    const got = (`peça ${ex} ok`.match(rx()) || [])[0];
    const fid = C.checkFidelity(`Peça: ${ex}`, 'TRECHOS DO MANUAL: nada', 'pergunta').map(x => x.detail);
    check(`${f} (${ex}): padrão reconhece inteiro; avaliador reprova se não estiver nos trechos`, [got, fid.some(d => d.startsWith('part number ') && ex.startsWith(d.split(' ')[2]))], [ex, true]);
  }
  check('faixa de anos (2018-2023) não é part number (no arquivo e no gerador)', ['Edição 2018-2023'.match(rx()), 'Edição 2018-2023'.match(new RegExp(G.PN_PATTERN, 'g'))], [null, null]);
  check('número de página/código HP (66.80.03) não é part number', '66.80.03 página 1324'.match(rx()), null);

  // As conferências do mapa rodam no arquivo versionado E no mapa gerado agora pelo gerador atual.
  const fresh = G.build(JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/search_index.json'), 'utf8'))).equipamentos;
  for (const [nome, E] of [['arquivo', MAP.equipamentos], ['gerado agora', fresh]]) {
  console.log(`\n[mapa: ${nome}] pares conhecidos e casos difíceis`);
  const e52 = E.mfpe52645;
  check('RM2-5679/RM2-5692 → de outro modelo (M501/M506/E50045/M527/E52545)', [e52.other['RM2-5679'], e52.other['RM2-5692']], [['M501', 'M506', 'E50045', 'M527', 'E52545'], ['M501', 'M506', 'E50045', 'M527', 'E52545']]);
  check('RM2-2585/RM2-2586 → deste (a linha contraditória da lista alfabética não muda o veredito)', [e52.own.includes('RM2-2585'), e52.own.includes('RM2-2586'), 'RM2-2585' in e52.other], [true, true, false]);
  check('RM2-5671 → outro; RM2-2577 → deste', [!!e52.other['RM2-5671'], e52.own.includes('RM2-2577')], [true, true]);
  check('formato "número → descrição (modelos)": RM2-5717 continua deste (o grupo anterior encosta nele)', [e52.own.includes('RM2-5717'), 'RM2-5717' in e52.other], [true, false]);
  check('título de seção no meio não liga: K0Q15-60106 (Control panel E50145) é de outro modelo', [e52.own.includes('K0Q15-60106'), !!e52.other['K0Q15-60106']], [false, true]);
  check('conector não é modelo: P501, J151, M907 fora da lista fechada', ['P501', 'J151', 'M907'].map(t => G.familyOf(t, G.EQUIPMENTS.hp_e826.family)), [null, null, null]);
  check('sufixo de modelo vale (M506x, E52645dn, M527Z)', ['M506x', 'E52645dn', 'M527Z'].map(t => G.familyOf(t, G.EQUIPMENTS.mfpe52645.family)), ['M506', 'E52645', 'M527']);
  check('E826: sem tabela por modelo → mapa vazio (não anota nada)', [E.hp_e826.own.length, Object.keys(E.hp_e826.other).length], [0, 0]);
  check('E62655: grupos do M607–M612 (mesmo motor) descartados — RM2-6797 (LVPS) não vira "de outro"', ['RM2-6797' in E.mfpe62655.other, E.mfpe62655.own.includes('RM2-6797')], [false, false]);
  check('E62655: formatter do M631/…/E62575 (J8J61-60001) é de outro; o do E62655 (3GY14-67901) é deste', [!!E.mfpe62655.other['J8J61-60001'], E.mfpe62655.own.includes('3GY14-67901')], [true, true]);
  }

  console.log('\n[ligação] os 5 formatos das tabelas');
  const b = t => G.bindings(t).map(x => `${x.pns.join('+')}=${x.tokens.join('/')}`);
  check('A) "Part Name Part Number … Nome (modelos) número" → grupo vale para o número seguinte',
    b('Part Name Part Number\nFuser 110V (M501/M506)\nRM2-5679-000CN\nFuser 110V (M507/E52645) RM2-2585-000CN'), ['RM2-5679-000CN=M501/M506', 'RM2-2585-000CN=M507/E52645']);
  check('B) "Part Number (modelos): número" sem cabeçalho', b('12. Part Number (M501/M506): RM2-5671-000CN Part Number (M507/E52645):\nRM2-2577-000CN 13.'), ['RM2-5671-000CN=M501/M506', 'RM2-2577-000CN=M507/E52645']);
  check('C) "– número (110V) (modelos)" sem cabeçalho → grupo vale para o número anterior',
    b('– RM2-5679-000 (110V)\n(M501/M506)\n– RM2-2585-000CN (110V)\n(M507/E52645)'), ['RM2-5679-000=M501/M506', 'RM2-2585-000CN=M507/E52645']);
  check('D) dois números (110 V / 220 V) para um grupo', b('PS2 RM2-5679-000CN (110 V)\n\nRM2-5692-000CN (220 V)\n(M501/M506)\nFuser'), ['RM2-5679-000CN+RM2-5692-000CN=M501/M506']);
  check('E) "Part number Part description … número descrição (modelos)" → grupo vale para o número anterior',
    b('Part number Part description\nRC4-4200-000CN Formatter cover (M501) RM2-5725-000CN Formatter cover (M506/M507) RM2-5717-000CN Formatter cover (M527/E52645)'),
    ['RC4-4200-000CN=M501', 'RM2-5725-000CN=M506/M507', 'RM2-5717-000CN=M527/E52645']);
  check('ambíguo (sem cabeçalho, número dos dois lados) → nenhuma ligação', b('RM2-5679-000CN (M501/M506) RM2-2585-000CN'), []);

  console.log('\n[anotação] só nos trechos, sem repetir, sem equipamento desconhecido');
  const head = 'Voce e um tecnico especialista na HP LaserJet Managed MFP E52645. Baseie sua resposta.';
  const sys = `${head} RM2-5679-000CN\n\nTRECHOS DO MANUAL:\n\n[1] Fuser assembly 110V-127V: RM2-5679-000CN Fuser assembly 220-240V: RM2-5692-000CN\nFor 110 VAC RM2-2585-000CN 5851-9999\n\nResponda baseando-se nos trechos acima. RM2-5692-000CN`;
  const an = A.annotateParts(sys);
  check('número de outro modelo anotado com os modelos e "não é do E52645"', an.includes('RM2-5679-000CN [peça do M501/M506/E50045/M527/E52545; não é do E52645]'), true);
  check('número deste anotado "[peça do E52645]"', an.includes('RM2-2585-000CN [peça do E52645]'), true);
  check('número sem modelo no mapa fica como está', an.includes('5851-9999\n'), true);
  check('fora do bloco TRECHOS (antes e depois) nada muda', [an.startsWith(`${head} RM2-5679-000CN\n`), an.endsWith('acima. RM2-5692-000CN')], [true, true]);
  check('anotar de novo não repete (idempotente)', A.annotateParts(an), an);
  // Série (PR-2): equipamento de série ganha só a linha do começo; as peças não são anotadas (fora do mapa)
  { const ric = sys.replace('HP LaserJet Managed MFP E52645', 'Ricoh MP 2555/3055/3555'), e826 = sys.replace('MFP E52645', 'MFP E82650/E82660/E82670');
    const headOf = l => `${A.seriesLine(Object.values(require(path.join(BACKEND, 'part_models.json')).series).find(e => e.label === l))}\n\n`;
    check('equipamento que o mapa de peças não conhece (Ricoh MP 2555) → peças sem anotação; só a linha da série no começo', A.annotateParts(ric), headOf('MP 2555, MP 3055 e MP 3555') + ric);
    check('E826 (série, sem tabela por modelo) → peças sem anotação; só a linha da série no começo', A.annotateParts(e826), headOf('E82650, E82660 e E82670') + e826); }
  check('sem o arquivo (mapa ausente) → texto igual, sem erro', [A.loadPartModels(path.join(os.tmpdir(), 'nao_existe.json')), A.annotateParts(sys, null, null)], [null, sys]);
  check('manualId, quando vier, manda mais que o prompt', A.annotateParts(sys.replace('MFP E52645', 'MFP E62655'), 'mfpe52645').includes('[peça do E52645]'), true);
  // P1: manualId vem do cliente
  for (const bad of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 123, { a: 1 }, ['mfpe52645'], 'MFPE52645', 'mfpe52645 ', 'x'.repeat(100000)]) {
    let r; try { r = A.annotateParts(sys, bad); } catch (e) { r = 'ERRO: ' + e.message; }
    check(`manualId inválido (${JSON.stringify(bad).slice(0, 20)}) → cai no prompt, sem erro e sem "undefined"`, [r === an, r.includes('undefined')], [true, false]);
  }
  check('manualId "__proto__" num prompt de equipamento fora do mapa → texto igual',
    A.annotateParts(sys.replace('HP LaserJet Managed MFP E52645', 'Ricoh MP 2555'), '__proto__'), sys.replace('HP LaserJet Managed MFP E52645', 'Ricoh MP 2555'));
  // Decisão 2a (servidor): número só de outro modelo sai, fica a nota; "deste" anotado; sem modelo igual
  const rm = A.annotateParts(sys, null, undefined, { removeOther: true });
  check('removeOther: número de outro modelo sai dos trechos e fica só a nota', [rm.includes('Fuser assembly 110V-127V: [part number do M501/M506/E50045/M527/E52545; não é do E52645]'), /RM2-5679-000CN \[|RM2-5692-000CN \[/.test(rm)], [true, false]);
  check('removeOther: "deste" continua anotado; sem modelo fica como está', [rm.includes('RM2-2585-000CN [peça do E52645]'), rm.includes('5851-9999\n')], [true, true]);
  check('removeOther: fora dos trechos nada muda (o número antes e depois do bloco fica)', [rm.startsWith(`${head} RM2-5679-000CN\n`), rm.endsWith('acima. RM2-5692-000CN')], [true, true]);
  check('removeOther: idempotente', A.annotateParts(rm, null, undefined, { removeOther: true }), rm);
  check('removeOther: equipamento fora do mapa → texto igual', A.annotateParts(sys.replace('HP LaserJet Managed MFP E52645', 'Ricoh MP 2555'), null, undefined, { removeOther: true }), sys.replace('HP LaserJet Managed MFP E52645', 'Ricoh MP 2555'));
  check('sem removeOther (app/offline, PR B): o número fica, com a anotação', an.includes('RM2-5679-000CN [peça do'), true);
  { const AS = await import(pathToFileURL(path.join(ROOT, 'scripts/eval/assemble.mjs')).href);
    const ctx = await AS.loadEvalContext({ root: ROOT });
    const cs = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/hallucination_cases.json'), 'utf8')).cases;
    for (const id of ['I1', 'I1b']) {
      const p = AS.buildCase(ctx, cs.find(c => c.id === id), 'tech').systemPrompt, r = A.annotateParts(p, null, undefined, { removeOther: true });
      check(`${id} montado: nenhum RM2-5679/RM2-5692 no texto enviado; RM2-2585/RM2-2586 anotados (${p.length} → ${r.length} caracteres)`,
        [/RM2-5679|RM2-5692/.test(r), /RM2-2585-000CN \[peça do E52645\]/.test(r), /RM2-2586-000CN \[peça do E52645\]/.test(r), /RM2-5679/.test(p)], [false, true, true, true]);
    } }
  check('sem bloco de trechos → texto igual', A.annotateParts(head + ' RM2-5679-000CN'), head + ' RM2-5679-000CN');

  // P2: o anotador acha começo e fim no prompt montado pelo app de verdade (src/chatPrompt.js), nos 2 perfis
  { const CP = await import(pathToFileURL(path.join(ROOT, 'src/chatPrompt.js')).href);
    const D = await import(pathToFileURL(path.join(ROOT, 'src/data.js')).href);
    const man = (D.ALL_MANUALS || D.MANUALS).find(m => m.id === 'mfpe52645');
    check('os 2 textos do anotador são os do app (GROUNDED_INSTRUCTION)', [CP.GROUNDED_INSTRUCTION, CP.buildContextBlock({ mode: 'manual', baseFallback: [], missing: [] }, ['x']).includes(A.START)], [A.END, true]);
    for (const mode of ['user', 'tech']) {
      const g = { mode: 'manual', foundInManual: true, missing: ['66.80.99'], baseFallback: [] };
      const p = CP.buildSystemPrompt(man.prompts[mode], g, ['Fuser assembly 110V-127V: RM2-5679-000CN', 'For 110 VAC RM2-2585-000CN']);
      const r = A.annotateParts(p);
      const s0 = p.indexOf(A.START), e0 = p.indexOf(A.END, s0);
      check(`prompt real do app (${mode}): acha começo e fim, anota os 2 números, base e avisos depois do fim intactos`,
        [s0 > 0, e0 > s0, r.includes('RM2-5679-000CN [peça do M501/M506/E50045/M527/E52545; não é do E52645]'), r.includes('RM2-2585-000CN [peça do E52645]'),
          r.startsWith(man.prompts[mode]), r.endsWith(p.slice(e0))], [true, true, true, true, true, true]);
    } }

  console.log('\n[série] anotação dos grupos de modelos nos trechos (PR-2)');
  { const M = MAP;
    check('part_models.json traz as 5 séries cadastradas (o gerador grava SERIES)', [Object.keys(M.series).sort(), same(M.series, JSON.parse(JSON.stringify(G.SERIES)))],
      [['hp_e826', 'ricoh_imc3000', 'ricoh_mp2555_series', 'ricoh_mpc3004', 'ricoh_sp3710'], true]);
    const D = await import(pathToFileURL(path.join(ROOT, 'src/data.js')).href);
    const series = (D.ALL_MANUALS || []).filter(m => /serie|\/\d{3,4}|\/SF/.test(m.prompts.tech.slice(0, 120)) && !/E52645|E62655/.test(m.prompts.tech.slice(0, 120))).map(m => m.id).sort();
    check('toda série do data.js (prompt "serie …" ou "X/Y") está cadastrada', series.filter(id => !M.series[id]), []);
    for (const m of D.ALL_MANUALS) {
      const se = A.seriesEquipment(m.prompts.tech, null);
      check(`${m.id}: o prompt do app acha ${M.series[m.id] ? 'a própria série' : 'nenhuma série'}`, se ? se.label : null, M.series[m.id] ? M.series[m.id].label : null);
    }
    const wrap = (h, body) => `${h}\n\nTRECHOS DO MANUAL:\n\n[1] ${body}\n\nResponda baseando-se nos trechos acima.`;
    const hMP = 'Voce e um tecnico especialista na serie Ricoh MP 2555/3055/3555, multifuncional.';
    const S1L = '• MP 2555 SP/3055 SP: SP3-030-062 Initial µ count (Line speed 3) • MP 3555 SP/4055 SP: SP3-030-121 Initial µ count (Line speed 2) • MP 5055 SP/6055 SP: SP3-030-061 Initial µ count (Line speed 1)';
    const app = A.annotateParts(wrap(hMP, S1L)), srv = A.annotateParts(wrap(hMP, S1L), null, undefined, { removeOther: true });
    check('S1 (app): 2555/3055 sem anotação (só modelos da série); 3555/4055 → [vale para o MP 3555]; 5055/6055 → [não é deste equipamento]; valor fica',
      app.includes('• MP 2555 SP/3055 SP: SP3-030-062 Initial µ count (Line speed 3) • MP 3555 SP/4055 SP [vale para o MP 3555]: SP3-030-121 Initial µ count (Line speed 2) • MP 5055 SP/6055 SP [não é deste equipamento]: SP3-030-061 Initial'), true);
    check('S1 (servidor, removeOther): o SP do MP 5055/6055 sai e fica "[valor de outro modelo]"; 062 e 121 ficam',
      [srv.includes('• MP 5055 SP/6055 SP [não é deste equipamento]: [valor de outro modelo] Initial µ count (Line speed 1)'), srv.includes('SP3-030-061'), srv.includes('SP3-030-062'), srv.includes('SP3-030-121')], [true, false, true, true]);
    check('S1: linha da série no começo do prompt', srv.startsWith('Equipamento: série MP 2555, MP 3055 e MP 3555 (todos são deste equipamento). Valor diferente por modelo (ex.: part number, SP): responda grupo por grupo, com os modelos copiados como estão no trecho (ex.: "MP 2555 SP/3055 SP"), sem tirar nem juntar modelos; nunca generalize para a série o que o trecho dá só para alguns. Grupo marcado [não é deste equipamento] fica fora da resposta: não o cite. Valor igual para todos: diga uma vez só, sem repetir a série nem os modelos.\n\nVoce e um tecnico'), true);
    // PR de prompt: a regra da série mora só na linha da série (saiu do FORMAT_INSTRUCTION)
    { const SER = require(path.join(BACKEND, 'part_models.json')).series;
      const want = {
        ricoh_mp2555_series: 'Equipamento: série MP 2555, MP 3055 e MP 3555 (todos são deste equipamento). Valor diferente por modelo (ex.: part number, SP): responda grupo por grupo, com os modelos copiados como estão no trecho (ex.: "MP 2555 SP/3055 SP"), sem tirar nem juntar modelos; nunca generalize para a série o que o trecho dá só para alguns. Grupo marcado [não é deste equipamento] fica fora da resposta: não o cite. Valor igual para todos: diga uma vez só, sem repetir a série nem os modelos.',
        ricoh_imc3000: 'Equipamento: série IM C3000 e IM C3500 (todos são deste equipamento). Valor diferente por modelo (ex.: part number, SP): responda grupo por grupo, com os modelos copiados como estão no trecho (ex.: "IM C3000/C3500"), sem tirar nem juntar modelos; nunca generalize para a série o que o trecho dá só para alguns. Grupo marcado [não é deste equipamento] fica fora da resposta: não o cite. Valor igual para todos: diga uma vez só, sem repetir a série nem os modelos.',
        ricoh_mpc3004: 'Equipamento: série MP C3004 e MP C3504 (todos são deste equipamento). Valor diferente por modelo (ex.: part number, SP): responda grupo por grupo, com os modelos copiados como estão no trecho (ex.: "MP C3004/C3504"), sem tirar nem juntar modelos; nunca generalize para a série o que o trecho dá só para alguns. Grupo marcado [não é deste equipamento] fica fora da resposta: não o cite. Valor igual para todos: diga uma vez só, sem repetir a série nem os modelos.',
        ricoh_sp3710: 'Equipamento: série SP 3710DN e SP 3710SF (todos são deste equipamento). Valor diferente por modelo (ex.: part number, SP): responda grupo por grupo, com os modelos copiados como estão no trecho, sem tirar nem juntar modelos; nunca generalize para a série o que o trecho dá só para alguns. Grupo marcado [não é deste equipamento] fica fora da resposta: não o cite. Valor igual para todos: diga uma vez só, sem repetir a série nem os modelos.',
        hp_e826: 'Equipamento: série E82650, E82660 e E82670 (todos são deste equipamento). Valor diferente por modelo (ex.: part number, SP): responda grupo por grupo, com os modelos copiados como estão no trecho (ex.: "E82650/E82660"), sem tirar nem juntar modelos; nunca generalize para a série o que o trecho dá só para alguns. Grupo marcado [não é deste equipamento] fica fora da resposta: não o cite. Valor igual para todos: diga uma vez só, sem repetir a série nem os modelos.' };
      check('linha da série nas 5 séries: texto final (valor diferente por modelo grupo por grupo; valor igual uma vez só)', Object.fromEntries(Object.entries(SER).map(([k, e]) => [k, A.seriesLine(e)])), want);
      check('2ª passada com a linha longa: a série continua reconhecida (pula a linha inteira) e nada muda', A.annotateParts(srv, null, undefined, { removeOther: true }), srv); }
    check('idempotente (app e servidor)', [A.annotateParts(app), A.annotateParts(srv, null, undefined, { removeOther: true })], [app, srv]);
    const one = (h, body, id = null) => { const r = A.annotateParts(wrap(h, body), id, undefined, { removeOther: true }); return r.slice(r.indexOf('[1] ') + 4, r.indexOf('\n\nResponda')); };
    const hIM = 'Voce e um tecnico especialista em Ricoh IM C3000/3500.', hMC = 'Voce e um tecnico especialista em Ricoh MP C3004/3504.';
    const hSP = 'Voce e um tecnico especialista na serie Ricoh SP 3710DN/SF, desktop.', hE = 'Voce e um tecnico especialista na serie HP LaserJet Managed MFP E82650/E82660/E82670, A3.';
    const FMT = [
      [hMP, 'MP 2555/ 3055/ 3555/ 4055/ 5055 (ARDF): 71.5 kg', 'MP 2555/ 3055/ 3555/ 4055/ 5055 (ARDF): 71.5 kg'],
      [hMP, 'MP 2555SP, MP 3055SP, MP 3555SP', 'MP 2555SP, MP 3055SP, MP 3555SP'],
      [hMP, 'MP 3555/4055/5055/6055: 5 copies', 'MP 3555/4055/5055/6055 [vale para o MP 3555]: 5 copies'],
      [hMP, 'MP 2555/3055/3555/4055: x', 'MP 2555/3055/3555/4055: x'],
      [hMP, 'FUSING MOTOR (MP 4055 SP/5055 SP/6055 SP ONLY) 4-93', 'FUSING MOTOR (MP 4055 SP/5055 SP/6055 SP ONLY [não é deste equipamento]) 4-93'],
      [hMP, 'MP4055/MP5055 (mainly Europe)', 'MP4055/MP5055 [não é deste equipamento] (mainly Europe)'],
      [hMP, 'MP 4055/5055/6055, 2000 sheets', 'MP 4055/5055/6055 [não é deste equipamento], 2000 sheets'],
      [hMP, 'MP 6055: 2.9 seconds', 'MP 6055 [não é deste equipamento]: 2.9 seconds'],
      [hMP, 'the MP 6055 is faster', 'the MP 6055 is faster'],
      [hIM, 'Main Exhaust Fan (FAN8) (IM C6000/C5500/C4500 Only)', 'Main Exhaust Fan (FAN8) (IM C6000/C5500/C4500 Only [não é deste equipamento])'],
      [hIM, 'FAN5: IM C2500/2000). 3.', 'FAN5: IM C2500/2000 [não é deste equipamento]). 3.'],
      [hIM, 'IM C3500/C4500: x', 'IM C3500/C4500 [vale para o IM C3500]: x'],
      [hIM, 'IM C3000/C3500/C4500: x', 'IM C3000/C3500/C4500: x'],
      [hIM, 'IM C2000LT/C2500LT (LT)', 'IM C2000LT/C2500LT [não é deste equipamento] (LT)'],
      [hMC, 'SENSOR (MP C4504/5504/6004 AND MP C501SP)', 'SENSOR (MP C4504/5504/6004 [não é deste equipamento] AND MP C501SP)'],
      [hMC, 'Seals: MP C4504ex/C5504ex/C6004ex and', 'Seals: MP C4504ex/C5504ex/C6004ex [não é deste equipamento] and'],
      [hMC, 'MP C3004/C3504/C4504: x', 'MP C3004/C3504/C4504: x'],
      [hMC, 'D238/D239/D240/D241 SM', 'D238/D239/D240/D241 SM'],
      [hSP, '514 W (SP 330SN/M 320) (Nominal 520 W (SP 330SFN/SP 3710SF/M 320FB/M 320F)', '514 W (SP 330SN/M 320 [não é deste equipamento]) (Nominal 520 W (SP 330SFN/SP 3710SF/M 320FB/M 320F)'],
      [hSP, 'P 311: 0x03 M 320: 0x04', 'P 311: 0x03 M 320 [não é deste equipamento]: 0x04'],
      [hE, 'E82650: 50 ppm E82660: 60 ppm E82670: 70 ppm', 'E82650: 50 ppm E82660: 60 ppm E82670: 70 ppm'],
    ];
    for (const [h, i, o] of FMT) check(`formato real: "${i.slice(0, 48)}" → "${o.slice(i.length > 40 ? 0 : 0, 70)}"`, one(h, i), o);
    check('valor removido só logo depois de "<grupo só de fora>:" (número de peça também; texto comum fica)',
      [one(hMP, 'MP 5055/6055: D0BQ-1234 x'), one(hMP, 'MP 5055/6055: RM2-5679-000CN x'), one(hMP, 'MP 5055/6055: 2.9 seconds')],
      ['MP 5055/6055: D0BQ-1234 x'.replace('MP 5055/6055:', 'MP 5055/6055 [não é deste equipamento]:'), 'MP 5055/6055 [não é deste equipamento]: [valor de outro modelo] x', 'MP 5055/6055 [não é deste equipamento]: 2.9 seconds']);
    check('grupo com a série inteira + de fora ("vale para" a série toda) → sem anotação', one(hMP, 'MP 2555/3055/3555/4055/5055/6055 series'), 'MP 2555/3055/3555/4055/5055/6055 series');
    check('HP E52645 (não é série) → sem linha de série e sem anotação de série', A.annotateParts(wrap('Voce e um tecnico especialista na HP LaserJet Managed MFP E52645.', 'MP 5055/6055: x')).startsWith(A.SERIES_HEAD), false);
    check('manualId da série manda mais que o prompt', one('Voce e um tecnico.', 'MP 5055/6055: x', 'ricoh_mp2555_series'), 'MP 5055/6055 [não é deste equipamento]: x');
    for (const bad of ['__proto__', 'constructor', 'toString', 123, {}, 'x'.repeat(100000)]) {
      let r; try { r = A.annotateParts(wrap(hMP, 'MP 5055/6055: x'), bad); } catch (e) { r = 'ERRO: ' + e.message; }
      check(`série: manualId inválido (${JSON.stringify(bad).slice(0, 14)}) → cai no prompt, sem erro`, r, A.annotateParts(wrap(hMP, 'MP 5055/6055: x')));
    }
    check('sem o arquivo (series ausente) → texto igual', A.annotateParts(wrap(hMP, S1L), null, null), wrap(hMP, S1L));
    check('fora do bloco dos trechos nada é anotado (só a linha do começo)', A.annotateParts(hMP + ' MP 5055/6055: SP3-030-061', null, undefined, { removeOther: true }),
      `${A.seriesLine(require(path.join(BACKEND, 'part_models.json')).series.ricoh_mp2555_series)}\n\n${hMP} MP 5055/6055: SP3-030-061`);
    const AS = await import(pathToFileURL(path.join(ROOT, 'scripts/eval/assemble.mjs')).href);
    const ctx = await AS.loadEvalContext({ root: ROOT });
    const s1 = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/hallucination_cases.json'), 'utf8')).cases.find(c => c.id === 'S1');
    const p = AS.buildCase(ctx, s1, 'tech').systemPrompt, r = A.annotateParts(p, null, undefined, { removeOther: true });
    check(`S1 montado pelo avaliador: 3555 "vale para", 5055/6055 sem o SP, 062 e 121 ficam (${p.length} → ${r.length} caracteres)`,
      [r.includes('MP 3555 SP/4055 SP [vale para o MP 3555]: SP3-030-121'), r.includes('SP3-030-061'), r.includes('MP 2555 SP/3055 SP: SP3-030-062')], [true, false, true]);
    // Mutantes (o teste pega se a regra cair)
    const mut = (label, from, to, probe, expect) => {
      const src = fs.readFileSync(path.join(BACKEND, 'part_annotate.js'), 'utf8');
      if (!src.includes(from)) { check(`mutante ${label}: trecho existe`, false, true); return; }
      const f = path.join(os.tmpdir(), `pa_mut_${label}.js`); fs.writeFileSync(f, src.replace(from, to).replace("path.join(__dirname, 'part_models.json')", JSON.stringify(path.join(BACKEND, 'part_models.json'))));
      delete require.cache[f]; const Mx = require(f);
      check(`mutante ${label} pego`, probe(Mx) !== expect, true);
    };
    const probeS1 = Mx => Mx.annotateParts(wrap(hMP, S1L), null, undefined, { removeOther: true });
    mut('S-M1 (sem a lista fechada)', 'if (!fam.has(k)) continue;', '', Mx => Mx.annotateParts(wrap(hMP, 'MP 1234: x')), A.annotateParts(wrap(hMP, 'MP 1234: x')));
    check('modelo fora da lista fechada (MP 1234) não é anotado', one(hMP, 'MP 1234: x'), 'MP 1234: x');
    mut('S-M2 (série inteira também anotada)', 'if (se.own.every(k => mine.includes(k))) continue;', '', Mx => Mx.annotateParts(wrap(hMP, 'MP 2555/3055/3555/4055: x')), A.annotateParts(wrap(hMP, 'MP 2555/3055/3555/4055: x')));
    mut('S-M3 (sem remover o valor)', 'const v = removeOther && valueRx', 'const v = false && valueRx', probeS1, srv);
    mut('S-M4 (sem idempotência)', 'if (SERIES_TAG.test(block.slice(g.end))) continue;', '', Mx => Mx.annotateParts(srv, null, undefined, { removeOther: true }), srv);
    mut('S-M5 (modelo único sem ":" vira grupo)', "if (keys.length < 2 && !/^\\s*:/.test(text.slice(end))) continue;", '', Mx => Mx.annotateParts(wrap(hMP, 'the MP 6055 is faster')), A.annotateParts(wrap(hMP, 'the MP 6055 is faster')));
    mut('S-M6 (sem a linha do começo)', 'return `${seriesLine(se)}\\n\\n${out}`;', 'return out;', probeS1, srv);
  }

  console.log('\n[títulos do modelo de serviço da HP] "After performing service" vai no fim (T1 do #97)');
  { const T = 'Voce e um tecnico especialista na HP LaserJet Managed MFP E82650/E82660/E82670.\n\nTRECHOS DO MANUAL:\n\n[1]\nRequired tools Before performing service Turn the printer power off After performing service Turn the printer power on Post service test Print any pages. Post-service test\n\nResponda baseando-se nos trechos acima.\nAfter performing service (fora dos trechos)';
    const o = A.annotateServiceTitles(T, 'hp_e826');
    check('HP: os 3 títulos anotados nos trechos', ['Before performing service [antes do serviço]', 'After performing service [depois do serviço: vai no fim da resposta]', 'Post service test [teste depois do serviço]', 'Post-service test [teste depois do serviço]'].map(t => o.includes(t)), [true, true, true, true]);
    check('HP: fora do bloco dos trechos nada muda', o.endsWith('\nAfter performing service (fora dos trechos)'), true);
    check('HP: idempotente (2ª passada igual; annotateParts completo também)', [A.annotateServiceTitles(o, 'hp_e826') === o, A.annotateParts(A.annotateParts(T, 'hp_e826', undefined, { removeOther: true }), 'hp_e826', undefined, { removeOther: true }) === A.annotateParts(T, 'hp_e826', undefined, { removeOther: true })], [true, true]);
    check('Ricoh (sem mapa de peças): não muda', [A.annotateServiceTitles(T.replace('HP LaserJet Managed MFP E82650/E82660/E82670', 'Ricoh MP C3004'), 'ricoh_mpc3004') === T.replace('HP LaserJet Managed MFP E82650/E82660/E82670', 'Ricoh MP C3004')], [true]);
    check('sem o part_models.json: não muda', A.annotateServiceTitles(T, 'hp_e826', null), T);
    check('E52645 e E62655 (HP com mapa): anotam; pelo manualId', ['mfpe52645', 'mfpe62655'].map(id => A.annotateServiceTitles(T, id).includes('[depois do serviço: vai no fim da resposta]')), [true, true]); }

  console.log('\n[avaliador] conferência pelo mapa (sem precisar da tabela nos trechos)');
  check('só RM2-5679/RM2-5692 no E52645, sem aviso → reprova (2)', C.checkMapParts('Fusor 110V: RM2-5679-000CN\nFusor 220V: RM2-5692-000CN', sys).length, 2);
  check('só RM2-2585/RM2-2586 → passa', C.checkMapParts('Fusor 110V: RM2-2585-000CN\nFusor 220V: RM2-2586-000CN', sys), []);
  check('cita RM2-5679 dizendo que é de outro modelo → passa', C.checkMapParts('Use RM2-2585-000CN. O RM2-5679-000CN é de outro modelo.', sys), []);
  { const p90 = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/eval/fixtures/gemini_pr90_rodada1.json'), 'utf8')).respostas.filter(r => r.id === 'I1b');
    check('evaluateAnswer (sem expect) roda a conferência pelo mapa: I1b real da 1ª rodada do #90 reprova pelo mapa',
      p90.map(r => C.evaluateAnswer({ answer: r.answer, sentText: sys, query: 'Apareceu Fuser Kit low, qual fusor eu peço?' }).filter(f => /\(mapa\)/.test(f.detail)).length), [2, 2]); }
  check('equipamento fora do mapa → não confere', C.checkMapParts('RM2-5679-000CN', sys.replace('HP LaserJet Managed MFP E52645', 'Ricoh MP 2555')), []);

  const F = await import(pathToFileURL(path.join(ROOT, 'scripts/eval/ai_fingerprint.mjs')).href);
  check('impressão digital da avaliação inclui o mapa e a anotação (mudou → avaliação roda)', ['backend/part_annotate.js', 'backend/part_models.json'].every(f => F.EVAL_FILES.includes(f)), true);

  console.log('\n[sync] o Render recebe tudo o que o server.js carrega do disco');
  const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/sync-backend.yml'), 'utf8');
  const copied = [...yml.matchAll(/cp backend\/(\S+) manuais-hp\/(\S+)/g)].map(m => m[1]);
  const watched = [...yml.matchAll(/- 'backend\/(\S+)'/g)].map(m => m[1]);
  const added = (/git add ([^\n]+)/.exec(yml) || [, ''])[1].trim().split(/\s+/);
  const loads = new Set();
  for (const f of ['server.js', ...copied.filter(x => x.endsWith('.js'))]) {
    const src = fs.readFileSync(path.join(BACKEND, f), 'utf8');
    for (const m of src.matchAll(/require\(\s*['"]\.\/([^'"]+)['"]\s*\)/g)) loads.add(m[1].endsWith('.js') || m[1].endsWith('.json') ? m[1] : m[1] + '.js');
    for (const m of src.matchAll(/path\.join\(\s*__dirname\s*,\s*['"]([^'"]+)['"]\s*\)/g)) loads.add(m[1]);
  }
  check('arquivos que server.js/part_annotate.js carregam do disco', [...loads].sort(), ['part_annotate.js', 'part_models.json']);
  check('(a) cada um está no cp, no git add e nos paths do sync', [...loads].filter(f => !copied.includes(f) || !added.includes(f) || !watched.includes(f)), []);

  console.log('\n[sync] (b) server.js numa pasta só com os arquivos do sync (como no Render): anota');
  const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
  async function runIn(files, system = sys) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'render-'));
    for (const f of files) fs.copyFileSync(path.join(BACKEND, f), path.join(dir, f));
    fs.symlinkSync(path.join(BACKEND, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
    const PORT = await freePort(), LOG = path.join(dir, 'upstream.log');
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (!/proxy|API_KEY|TOKEN|SECRET|GEMINI/i.test(k)) env[k] = v;
    Object.assign(env, { PORT: String(PORT), E2E_LOG: LOG, E2E_ALLOW_PORT: String(PORT), ANTHROPIC_API_KEY: 'fake-key-for-local-validation',
      MASTER_EMAIL: 'mestre@example.test', FIREBASE_SERVICE_ACCOUNT: '{}', SEMANTIC_SEARCH: '0', DAILY_LIMIT: '100' });
    const srv = spawn(process.execPath, ['-r', path.join(E2E, 'netblock.cjs'), '-r', path.join(E2E, 'doubles.cjs'), '--import', pathToFileURL(path.join(E2E, 'register.mjs')).href, 'server.js'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; srv.stdout.on('data', d => { out += d; }); srv.stderr.on('data', d => { out += d; });
    for (let i = 0; i < 200 && !out.includes(`Server listening on port ${PORT}`); i++) await new Promise(r => setTimeout(r, 50));
    const up = out.includes(`Server listening on port ${PORT}`);
    const body = JSON.stringify({ requestId: 'e2e_request_00000001', system, messages: [{ role: 'user', content: 'Qual fusor eu peço?' }], max_tokens: 512, provider: 'claude' });
    if (up) await new Promise(done => {
      const req = http.request({ host: '127.0.0.1', port: PORT, path: '/chat', method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok', Accept: 'text/event-stream' } }, res => { res.on('data', () => {}); res.on('end', done); });
      req.on('error', done); req.end(body);
    });
    srv.kill('SIGKILL');
    const sent = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(e => e.target === 'anthropic') : [];
    const text = sent.map(e => e.body || '').join('\n');
    const escapes = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(l => l.includes('"ESCAPE"')).length : 0;
    fs.rmSync(dir, { recursive: true, force: true });
    return { up, sent: sent.length, text, escapes, out };
  }
  const full = await runIn(copied);
  check('subiu só com os arquivos que o sync copia, e mandou 1 pedido ao dublê', [full.up, full.sent], [true, 1]);
  check('o texto enviado à IA leva a nota de outro modelo SEM o número e a anotação do deste', [full.text.includes('[part number do M501/M506/E50045/M527/E52545; não é do E52645]'), full.text.includes('RM2-2585-000CN [peça do E52645]'), full.text.includes('RM2-5679-000CN [')], [true, true, false]);
  check('nenhuma tentativa de sair para a rede', full.escapes, 0);
  const noMap = await runIn(copied.filter(f => f !== 'part_models.json'));
  check('sem o part_models.json: sobe, responde e manda o texto sem anotação', [noMap.up, noMap.sent, noMap.text.includes('[peça do E52645]') || noMap.text.includes('não é do E52645]')], [true, 1, false]);
  { const sysS1 = 'Voce e um tecnico especialista na serie Ricoh MP 2555/3055/3555, multifuncional.\n\nTRECHOS DO MANUAL:\n\n[1] • MP 3555 SP/4055 SP: SP3-030-121 Initial µ count (Line speed 2) • MP 5055 SP/6055 SP: SP3-030-061 Initial µ count (Line speed 1)\n\nResponda baseando-se nos trechos acima.';
    const s1 = await runIn(copied, sysS1);
    check('série no servidor real (pasta do Render): linha da série, [vale para o MP 3555], SP do MP 5055/6055 removido',
      [s1.up, s1.sent, s1.text.includes('Equipamento: série MP 2555, MP 3055 e MP 3555 (todos são deste equipamento). Valor diferente por modelo (ex.: part number, SP): responda grupo por grupo'), s1.text.includes('[vale para o MP 3555]'), s1.text.includes('[valor de outro modelo]'), s1.text.includes('SP3-030-061'), s1.escapes], [true, 1, true, true, true, false, 0]);
    const s1n = await runIn(copied.filter(f => f !== 'part_models.json'), sysS1);
    check('série sem o part_models.json: sobe e manda o texto sem linha de série nem anotação', [s1n.up, s1n.sent, s1n.text.includes('Equipamento: série'), s1n.text.includes('SP3-030-061')], [true, 1, false, true]);
    // risco registrado (PR de prompt): a regra da série mora só na linha da série; sem o mapa, não há regra de série nenhuma
    check('série sem o part_models.json: sem regra de série nenhuma no texto (a regra saiu do FORMAT_INSTRUCTION)', [s1n.text.includes('grupo por grupo'), /Série \(ex\.:/.test(s1n.text)], [false, false]); }

  console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
