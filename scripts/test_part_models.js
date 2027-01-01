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
  check('equipamento que o mapa não conhece (Ricoh) → texto igual', A.annotateParts(sys.replace('HP LaserJet Managed MFP E52645', 'Ricoh MP 2555/3055/3555')), sys.replace('HP LaserJet Managed MFP E52645', 'Ricoh MP 2555/3055/3555'));
  check('E826 (série, sem tabela por modelo) → texto igual', A.annotateParts(sys.replace('MFP E52645', 'MFP E82650/E82660/E82670')), sys.replace('MFP E52645', 'MFP E82650/E82660/E82670'));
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
  async function runIn(files) {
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
    const body = JSON.stringify({ requestId: 'e2e_request_00000001', system: sys, messages: [{ role: 'user', content: 'Qual fusor eu peço?' }], max_tokens: 512, provider: 'claude' });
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

  console.log(`\n=== ${pass + fail} testes: ${pass} passaram, ${fail} falharam ===`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
