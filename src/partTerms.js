// Dicionário de peças — fonte única (app, site e avaliador leem daqui). Conferido pelo Maycon
// (respostas 1B–5B do PR da busca de peças). POR MARCA:
// - HP: "bandeja 1"/"tray 1" é a bandeja manual (multiuso); "gaveta 1" é a 1ª gaveta de papel = Tray 2;
//   "bandeja N"/"gaveta N"/"tray N"/"cassette N" com N ≥ 2 = Tray N (número da etiqueta).
// - Ricoh: "bandeja N" = "gaveta N" = Tray N desde o 1 (a Tray 1 é a 1ª gaveta); a manual é o bypass.
// Cada grupo: terms (valem uns pelos outros e são procurados nos trechos), aliases (só reconhecem a
// pergunta; não são procurados nos trechos), also (grupos que a pergunta também procura).
// status 'proposto' = achado nos manuais, ainda não conferido pelo Maycon.
import { PN_PATTERN } from './partPattern.js';

const HP = [
  { id: 'fusor', terms: ['fusor', 'unidade fusora', 'fusão', 'fuser', 'fuser unit', 'fuser assembly', 'fuser kit', 'kit de fusor', 'kit do fusor'] },
  { id: 'correia_fusor', terms: ['correia do fusor', 'fuser belt'], also: ['fusor'] },
  { id: 'rolo_pressao', terms: ['rolo de pressão', 'pressure roller', 'fuser pressure roller'], aliases: ['rolo pressor'], also: ['fusor'] },
  { id: 'cilindro', terms: ['cilindro', 'tambor', 'unidade de imagem', 'drum', 'drum unit', 'imaging drum'] },
  { id: 'revelador', terms: ['revelador', 'unidade de revelação', 'developer', 'developer unit'] },
  // rolo pegador, de alimentação e separador: na HP se trocam dentro do kit de rolos ("Tray 1 roller kit (pickup/forward/reverse)")
  { id: 'rolo_pegador', terms: ['rolo pegador', 'pickup roller', 'pick-up roller'],
    aliases: ['rolete pickup', 'rolo pickup', 'puxador de papel', 'rolete de captação', 'rolo de captação', 'rolo de tração', 'roletes de tração'], also: ['kit_rolos'] },
  { id: 'rolo_alimentacao', terms: ['rolo de alimentação', 'feed roller', 'forward roller'], also: ['kit_rolos'] },
  { id: 'rolo_separador', terms: ['rolo separador', 'separation roller', 'reverse roller', 'separation pad', 'roller, separation', 'almofada de separação'],
    aliases: ['separador', 'separador de papel'], also: ['kit_rolos'] },
  { id: 'kit_rolos', terms: ['kit de rolos', 'roller kit', 'roller and pad', 'roller, tray'],
    aliases: ['kit de roletes', 'rolo da bandeja manual', 'rolo da bandeja 1', 'rolo do bypass', 'rolo da gaveta'] },
  { id: 'rolete', terms: [], aliases: ['rolete', 'roletes', 'rolos'], also: ['rolo_pegador', 'rolo_alimentacao', 'rolo_separador', 'kit_rolos', 'kit_rolos_adf', 'bandeja_manual'] },
  { id: 'rolo_transferencia', terms: ['rolo de transferência', 'transfer roller', 'roller, transfer'] },
  { id: 'correia_transferencia', terms: ['correia de transferência', 'transfer belt', 'itb', 'ptb', 'paper transfer belt'] },
  { id: 'kit_manutencao', terms: ['kit de manutenção', 'maintenance kit'] },
  { id: 'bandeja_manual', terms: ['bandeja manual', 'bandeja 1', 'bypass', 'tray 1', 'multipurpose tray'], proposed: ['bandeja multiuso'] },
  { id: 'formatadora', terms: ['placa formatadora', 'placa lógica', 'formatadora', 'formatter', 'formatter board', 'formatter pca', 'formatador', 'placa do formatador'], aliases: ['placa principal'] },
  { id: 'fonte', terms: ['fonte', 'fonte de alimentação', 'fonte de baixa tensão', 'lvps', 'low-voltage power supply', 'low voltage power supply', 'power supply'], aliases: ['placa fonte', 'placa da fonte'] },
  { id: 'fonte_alta', terms: ['fonte de alta tensão', 'hvps', 'high-voltage power supply', 'high voltage power supply', 'power supply, high-voltage'] },
  { id: 'laser', terms: ['unidade laser', 'scanner laser', 'laser', 'laser scanner', 'laser/scanner assembly', 'lsu'], aliases: ['laser scan'] },
  { id: 'painel', terms: ['painel', 'painel de controle', 'control panel', 'tela do painel', 'tela sensível ao toque'] },
  { id: 'adf', terms: ['alimentador de documentos', 'adf', 'document feeder', 'alimentador automático de documentos', 'adf whole unit'] },
  { id: 'kit_rolos_adf', terms: ['kit de rolos do adf', 'adf roller kit', 'document feeder maintenance kit', 'adf roller replacement kit', 'adf maintenance replacement roller kit',
    'kit de substituição do cilindro do alimentador automático de documentos'],
    aliases: ['cilindro do adf', 'roletes do adf'], proposed: ['rolos do adf', 'document feeder rollers', 'document feeder roller kit'] },
  { id: 'toner', terms: ['toner', 'cartucho de toner', 'toner cartridge'] },
  // achados nos manuais, para o Maycon conferir
  { id: 'duplex', terms: ['duplex', 'unidade duplex', 'duplex unit', 'duplexer', 'duplex paper delivery assembly', 'duplex paper delivery', 'saída do duplex'], status: 'proposto' },
  { id: 'grampeador', terms: ['grampeador', 'stapler', 'stapler unit', 'stapler/stacker'], status: 'proposto' },
  { id: 'finalizador', terms: ['finalizador', 'finisher'], status: 'proposto' },
  // Levantamento completo do E52645 (revisor; nomes do dia a dia de anúncios/blogs e do Maycon), para o Maycon conferir
  ...[
    { id: 'pelicula_fusor', terms: ['película do fusor', 'filme do fusor', 'fuser film', 'fixing film', 'fuser sleeve'], aliases: ['película', 'película teflon'], also: ['fusor'] },
    { id: 'bucha', terms: ['bucha', 'bushing', 'rolamento', 'bearing'] },
    { id: 'resistencia_fusor', terms: ['resistência do fusor', 'lâmpada do fusor', 'lâmpada halógena', 'fuser heater', 'heater', 'halogen lamp'], aliases: ['resistência'], also: ['fusor'] },
    { id: 'termistor', terms: ['termistor', 'thermistor'], also: ['fusor'] },
    { id: 'termostato', terms: ['termostato', 'termofusível', 'thermostat', 'thermoswitch', 'thermal fuse'], also: ['fusor'] },
    { id: 'fonte_fusor', terms: ['fonte do fusor', 'fonte de alimentação do fusor', 'fixing (fuser) power supply', 'fuser power supply', 'fixing power supply', 'fps'], aliases: ['placa fonte do fusor'] },
    { id: 'placa_dc', terms: ['placa dc', 'placa controladora dc', 'controladora dc', 'dc controller', 'dc controller pc board', 'dc controller pca'] },
    { id: 'motor_principal', terms: ['motor principal', 'main motor', 'motor, main', 'motor m1'] },
    { id: 'acionamento_alimentacao', terms: ['acionamento da alimentação', 'acionamento do elevador', 'elevador da bandeja', 'paper feed drive', 'lifter drive'] },
    { id: 'alimentacao_intermediaria', terms: ['alimentação intermediária', 'intermediate paper feed'] },
    { id: 'ventoinha', terms: ['ventoinha', 'ventilador', 'fan', 'main fan'], aliases: ['cooler'] },
    { id: 'solenoide', terms: ['solenoide', 'solenoid'] },
    { id: 'embreagem', terms: ['embreagem', 'clutch'] },
    { id: 'engrenagem', terms: ['engrenagem', 'gear', 'drive gear'], aliases: ['engrenagem drive', 'engrenagem pião'] },
    { id: 'microchave', terms: ['microchave', 'micro chave', 'microswitch', 'micro switch', 'chave de alavanca', 'switch, lever', 'lever switch'] },
    { id: 'chave_liga', terms: ['chave liga/desliga', 'chave liga desliga', 'botão liga/desliga', 'botão liga desliga', 'interruptor liga/desliga', 'power switch', 'switch, power', 'switch, power pca'] },
    { id: 'sensor', terms: ['sensor flag', 'paper sensor flag', 'full detect sensor', 'cover, full detect sensor', 'sensor de bandeja cheia'], aliases: ['atuador do sensor', 'alavanca do sensor'] },
    { id: 'registro', terms: ['conjunto de registro', 'rolo de registro', 'registration assembly', 'registration roller'] },
    { id: 'bandeja_saida', terms: ['bandeja de saída', 'compartimento de saída', 'output bin', 'paper delivery output bin'] },
    { id: 'alimentador_opcional', terms: ['alimentador de papel opcional', 'alimentador de 550 folhas', 'bandeja de papel para 550 folhas', '550-sheet paper feeder', '1x550-sheet paper feeder', '550-sheet feeder', 'paper feeder'] },
    { id: 'placa_alimentador', terms: ['placa do alimentador', 'paper feeder controller', 'feeder controller pc board'] },
    { id: 'gabinete', terms: ['gabinete', 'armário', 'suporte da impressora', 'printer stand'] },
    { id: 'tampa_direita', terms: ['tampa direita', 'tampa lateral direita', 'right cover', 'cover, right', 'right side cover'] },
    { id: 'tampa_esquerda', terms: ['tampa esquerda', 'tampa lateral esquerda', 'left cover', 'cover, left'] },
    { id: 'tampa_superior', terms: ['tampa superior', 'tampa de cima', 'tampa superior esquerda', 'top cover', 'cover, top', 'top left cover'] },
    { id: 'tampa_formatadora', terms: ['tampa da formatadora', 'tampa do formatador', 'formatter cover', 'cover, formatter'] },
    { id: 'caixa_formatadora', terms: ['caixa da formatadora', 'caixa do formatador', 'formatter case', 'case, formatter'] },
    { id: 'tampa_hip', terms: ['tampa do hip', 'cover, hip', 'hip cover'] },
    { id: 'porta_traseira', terms: ['porta traseira', 'tampa traseira', 'rear door', 'door, rear'] },
    { id: 'porta_cartucho', terms: ['porta do cartucho', 'porta do toner', 'tampa do toner', 'tampa do cartucho', 'cartridge door', 'door, cartridge'] },
    { id: 'dobradica', terms: ['dobradiça', 'hinge'] },
    { id: 'haste', terms: ['haste de alívio de pressão', 'link, pressure release', 'pressure release link'] },
    { id: 'eixo', terms: ['eixo', 'shaft'] },
    { id: 'mola', terms: ['mola', 'spring'] },
    { id: 'suporte_rolo_transferencia', terms: ['suporte do rolo de transferência', 'holder, transfer roller', 'transfer roller holder'] },
    { id: 'film_bias', terms: ['film bias'] },
    { id: 'cabo_flat', terms: ['cabo flat', 'cabo flexível', 'flat cable', 'flat flexible cable', 'cable, flat flexible', 'cable, flat-flexible', 'ffc'], aliases: ['flat'] },
    { id: 'cabo_painel', terms: ['cabo do painel', 'cabo hdmi do painel', 'cabo usb do painel', 'control panel cable', 'cable, 18-pin control panel', 'cable, hdmi control panel', 'cable, hip usb control panel'] },
    { id: 'cabo_grampeador', terms: ['cabo do grampeador', 'stapler cable', 'cable, stapler'] },
    { id: 'cabo_wifi', terms: ['cabo do wi-fi', 'cabo da placa wireless', 'cable, wifi pca', 'wifi cable'] },
    { id: 'cabo_tag', terms: ['cabo tag', 'tag cable', 'cable, tag'] },
    { id: 'cabo_scanner', terms: ['cabo do scanner', 'cable, hdmi pab to scam'] },
    { id: 'scanner', terms: ['scanner', 'conjunto do scanner', 'mesa do scanner', 'vidro do scanner', 'image scanner', 'image scanner assembly', 'image scanner whole unit'] },
    { id: 'placa_scanner', terms: ['placa do scanner', 'placa de controle do scanner', 'scb', 'scan-control board', 'scan control board', 'scanner control board', 'scan control pc board'] },
    { id: 'fundo_branco', terms: ['fundo branco', 'fundo branco do adf', 'white backing'] },
    { id: 'grampos', terms: ['cartucho de grampos', 'refil do cartucho de grampos', 'refil de grampos', 'grampos', 'staple cartridge', 'staple cartridge pack', 'staples'] },
    { id: 'tampa_grampeador', terms: ['tampa do grampeador', 'porta do grampeador', 'stapler door', 'door, stapler flap', 'stapler blank cover', 'cover, stationary stapler'] },
    { id: 'plaqueta', terms: ['plaqueta', 'plaqueta de identificação', 'nameplate', 'plate, name'] },
    { id: 'hdd', terms: ['disco rígido', 'unidade de disco rígido', 'hd', 'hdd', 'hard disk', 'hard disk drive', 'hard-disk drive'] },
    { id: 'emmc', terms: ['emmc', 'embedded multimedia card', 'embedded multi-media card'] },
    { id: 'memoria', terms: ['memória', 'placa de memória', 'memory pca', 'dimm', 'sodimm'], aliases: ['pente de memória'] },
    { id: 'wireless', terms: ['placa wireless', 'placa wi-fi', 'placa wifi', 'wireless embedded pca', 'wireless pca', 'wifi pca', 'servidor de impressão', 'print server', 'jetdirect 2900nw'] },
    { id: 'nfc', terms: ['nfc', 'near-field communication', 'near-field communications', 'jetdirect 3000w', 'jetdirect 3100w'] },
    { id: 'fax', terms: ['fax', 'placa de fax', 'fax pca', 'acessório de fax', 'analog fax accessory'] },
    { id: 'tpm', terms: ['tpm', 'trusted platform module', 'módulo hp trusted platform'] },
    { id: 'usb_interno', terms: ['portas usb internas', 'internal usb ports', 'internal usb'] },
    { id: 'fih', terms: ['fih', 'foreign interface harness'] },
    { id: 'leitor_cartao', terms: ['leitor de cartão', 'leitor de crachá', 'card reader', 'proximity card reader', 'legic reader'] },
    { id: 'kit_acessibilidade', terms: ['kit de acessibilidade', 'accessibility kit'] },
    { id: 'teclado', terms: ['teclado', 'teclado físico', 'keyboard', 'keyboard kit', 'physical keyboard'] },
    { id: 'sobreposicao_teclado', terms: ['sobreposição do teclado', 'adesivo do teclado', 'keyboard overlay', 'keyboard overlay kit', 'overlay'] },
    { id: 'tampa_teclado', terms: ['tampa do teclado', 'keyboard cover', 'cover, keyboard'] },
    { id: 'moldura_painel', terms: ['moldura do painel', 'bezel', 'bezel, control panel', 'control panel bezel'] },
  ].map(g => ({ ...g, status: 'proposto' })),
];

const RICOH = [
  { id: 'unidade_fusao', terms: ['unidade de fusão', 'fusor', 'fusing unit'] },
  { id: 'rolo_aquecedor', terms: ['rolo aquecedor', 'hot roller', 'heat roller', 'heating roller'] },
  { id: 'rolo_pressao', terms: ['rolo de pressão', 'pressure roller'] },
  { id: 'pcdu', terms: ['pcdu', 'unidade de cilindro e revelação'] },
  { id: 'unidade_cilindro', terms: ['unidade do cilindro', 'drum unit'] },
  { id: 'cilindro', terms: ['cilindro', 'tambor', 'drum', 'opc'] },
  { id: 'unidade_revelacao', terms: ['unidade de revelação', 'development unit'] },
  { id: 'revelador', terms: ['revelador', 'developer'], also: ['unidade_revelacao'] },
  { id: 'correia_transferencia', terms: ['correia de transferência', 'itb', 'transfer belt', 'image transfer belt'] },
  { id: 'rolo_transferencia', terms: ['rolo de transferência', 'transfer roller', 'ptr'] },
  { id: 'bandeja_manual', terms: ['bandeja manual', 'bypass', 'bypass tray'] },
  { id: 'rolo_pegador', terms: ['rolo pegador', 'pickup roller', 'pick-up roller'] },
  { id: 'rolo_alimentacao', terms: ['rolo de alimentação', 'paper feed roller', 'feed roller'] },
  { id: 'rolo_separador', terms: ['rolo separador', 'separation roller', 'friction pad'] },
  { id: 'frasco_toner', terms: ['frasco de toner', 'toner bottle'] },
  { id: 'frasco_residual', terms: ['frasco de toner residual', 'waste toner bottle'] },
  { id: 'rolo_carga', terms: ['rolo de carga', 'charge roller'] },
  { id: 'lamina_limpeza', terms: ['lâmina de limpeza', 'cleaning blade'] },
  // achados nos manuais, para o Maycon conferir
  { id: 'duplex', terms: ['duplex', 'unidade duplex', 'duplex unit'], status: 'proposto' },
  { id: 'finalizador', terms: ['finalizador', 'finisher'], status: 'proposto' },
  { id: 'adf', terms: ['alimentador de documentos', 'adf', 'ardf', 'spdf', 'dspf', 'document feeder'], status: 'proposto' },
];

// Bandejas numeradas (1 a 5). HP: a 1 é a manual (grupo acima); "gaveta 1" = 1ª gaveta = Tray 2.
for (let n = 2; n <= 5; n++) {
  HP.push({ id: `tray_${n}`, terms: [`bandeja ${n}`, `gaveta ${n}`, `tray ${n}`, `cassette ${n}`],
    aliases: [`cassete ${n}`, ...(n === 2 ? ['gaveta 1', 'primeira gaveta', 'primeira gaveta de papel'] : [])] });
}
for (let n = 1; n <= 5; n++) {
  RICOH.push({ id: `tray_${n}`, terms: [`bandeja ${n}`, `gaveta ${n}`, `tray ${n}`],
    ...(n === 1 ? { aliases: ['primeira gaveta', 'primeira gaveta de papel'] } : {}) });
}

export const PART_GROUPS = { hp: HP, ricoh: RICOH };

// Minúsculas, sem acento, espaços simples; "gaveta 02"/"bandeja02"/"cassette 02"/"cassete 02" → "gaveta 2"…
export function normalizeText(s) {
  return String(s == null ? '' : s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(gaveta|bandeja|tray|cassette|cassete)\s*0*([1-9])\b/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

const escapeRx = t => t.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
export const termRegex = (t, flags = '') => new RegExp(`(^|[^a-z0-9])(${escapeRx(normalizeText(t))})(?=$|[^a-z0-9])`, flags);

// Grupos da marca citados na pergunta. O termo mais longo ganha ("fonte de alta tensão" é só a HVPS,
// não a "fonte"; "drum unit" não é o "drum"). Depois entram os grupos de "also". Marca desconhecida → [].
// Ocorrências dos termos na pergunta (texto normalizado), sem sobreposição; o termo mais longo ganha.
function partHits(text, brand) {
  const groups = PART_GROUPS[brand];
  if (!groups) return [];
  const t = normalizeText(text);
  const hits = [];
  for (const g of groups) {
    for (const term of [...g.terms, ...(g.aliases || []), ...(g.proposed || [])]) {
      for (const m of t.matchAll(termRegex(term, 'g'))) {
        const start = m.index + m[1].length;
        hits.push({ g, start, end: start + m[2].length });
      }
    }
  }
  hits.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const taken = [];
  for (const h of hits) if (!taken.some(x => h.start < x.end && x.start < h.end)) taken.push(h);
  // "rolo da gaveta 1": o número da bandeja passa do fim do termo mais longo ("rolo da gaveta") → vale também a bandeja
  for (const h of hits) if (!taken.includes(h) && /\d$/.test(t.slice(h.start, h.end))
    && taken.every(x => !(h.start < x.end && x.start < h.end) || (h.start > x.start && h.end > x.end))) taken.push(h);
  return taken;
}

export function partGroupsIn(text, brand, { also = true } = {}) {
  const groups = PART_GROUPS[brand];
  if (!groups) return [];
  const found = [];
  for (const h of partHits(text, brand)) if (!found.includes(h.g)) found.push(h.g);
  if (!also) return found;
  for (const g of [...found]) for (const id of g.also || []) {
    const extra = groups.find(x => x.id === id);
    if (extra && !found.includes(extra)) found.push(extra);
  }
  return found;
}

// Termos procurados nos trechos (sem os aliases: "gaveta 1" da HP procura a Tray 2, não "gaveta 1").
export function searchTermsOf(groups) {
  return [...new Set(groups.flatMap(g => [...g.terms, ...(g.proposed || [])]).map(normalizeText))];
}

// ── Troca dentro da limpeza (PR "troca na limpeza") ──
// Rolos (o que as seções "Clean the … roller(s)" do service HP trocam). Bandeja e ADF NÃO são peça da seção: só
// escolhem o lugar (ajuste A do revisor: "como trocar a bandeja manual" não traz a troca dos rolos).
export const ROLLER_GROUP_IDS = new Set(['rolo_pegador', 'rolo_alimentacao', 'rolo_separador', 'kit_rolos', 'rolete', 'kit_rolos_adf']);
// Lugar citado na pergunta: 'tray1' (bandeja 1/manual/bypass), 'tray2' (bandejas 2–5, gaveta, cassete), 'adf' ou null.
export function placeOf(text) {
  const t = normalizeText(text);
  if (/\b(adf|alimentador (automatico )?de (documentos|originais)|document feeder)\b/.test(t)) return 'adf';
  if (/\b(bandeja (1|um|manual|multiuso|multiproposito)|bypass|tray 1|multipurpose tray)\b/.test(t)) return 'tray1';
  if (/\b(bandejas? ([2-5]|dois|tres|quatro|cinco)|gavetas?|cassetes?|cassettes?|tray [2-5])\b/.test(t)) return 'tray2';
  return null;
}
// "rolo"/"rolo pegador" + ADF na mesma pergunta = kit de rolos do ADF (decisão 2): "como trocar o rolo do ADF" e
// "… o rolo pegador do ADF" procuram o R&R "Document feeder rollers (MFP)", como "os rolos do ADF" já faziam.
// Devolve o grupo kit_rolos_adf da marca, ou null.
export function adfRollerGroup(text, brand) {
  const g = (PART_GROUPS[brand] || []).find(x => x.id === 'kit_rolos_adf');
  if (!g || placeOf(text) !== 'adf') return null;
  const t = normalizeText(text);
  return /\b(rolos?|roletes?|rollers?)\b/.test(t) ? g : null;
}

// "rolo"/"rolos"/"rolete" + bandeja ou gaveta, SEM outra peça na pergunta = kit de rolos daquele lugar (PR "troca na
// limpeza", acréscimo A): "como trocar o rolo da bandeja 3" / "… da gaveta 3". "rolo de transferência", "rolo pegador" etc.
// ficam na peça deles (outra peça achada → null). Só no caminho de procedimento. Devolve o grupo kit_rolos, ou null.
const TRAY_ONLY_IDS = /^(tray_\d|bandeja_manual|rolete|kit_rolos)$/;
export function trayRollerGroup(text, brand) {
  const g = (PART_GROUPS[brand] || []).find(x => x.id === 'kit_rolos');
  const place = placeOf(text);
  if (!g || (place !== 'tray1' && place !== 'tray2')) return null;
  if (!/\b(rolos?|roletes?|rollers?)\b/.test(normalizeText(text))) return null;
  return partGroupsIn(text, brand, { also: false }).every(x => TRAY_ONLY_IDS.test(x.id)) ? g : null;
}

// A pergunta pede o número da peça (e não o procedimento)?
export function asksPartNumber(text) {
  const t = normalizeText(text);
  return /\bpart\s*numbers?\b|\bp\/n\b|\bpn\b|\bcodigo\b|\bnumero d[ao] peca\b|\bqual (a )?peca\b|\bqual o numero\b/.test(t)
    // "qual fusor eu peço?", "qual rolo eu compro?"
    || /\bqual (o |a )?[a-z ]{2,30}? (eu )?(peco|pedir|compro|comprar|encomendo)\b/.test(t);
}

// ── Procedimento (PR-1b) ─────────────────────────────────────────────────────
// Tipo de procedimento pedido, pelas formas do verbo (PT e EN). "zerar/resetar" só conta como zerar contador
// com contador/kit/suprimento ou peça do dicionário na pergunta ("reset" sozinho é reiniciar).
const PROC_KINDS = [
  { id: 'reset', rx: /\b(zer(ar|o|a|ei|ou|ando|ado)|reset(ar|ei|o|e|a|ando|ado)?|redefin(ir|o|a|i|indo))\b/ },
  { id: 'clean', rx: /\b(limp(ar|o|a|e|ei|ou|ando|eza)|clean(ing)?)\b/ },
  { id: 'adjust', rx: /\b(ajust(ar|o|a|e|ei|ou|ando|ado)|adjust(ment|ing)?)\b/ },
  { id: 'replace', rx: /\b(troc(ar|a|o|ando|ou|ado|ada|as)|troqu(ei|e|em|es)|substitu(ir|i|o|a|indo|iu|icao|ido|ida)|remov(er|o|a|e|endo|eu|i|ido|ida|al|ing)|retir(ar|o|a|e|ando|ou|ei|ada|ado)|tir(ar|o|a|e|ando|ei|ou)|desmont(ar|o|a|e|agem)|remont(ar|o|a|e|agem)|mont(ar|o|e|agem)|instal(ar|o|a|e|ando|acao|ei|ou)|coloc(ar|o|a|ando|ou)|coloqu(ei|e|em)|replac(e|ing|ement)|remove|install(ation|ing)?|reinstall|reassembl(e|y)|disassembl(e|y)|procedimento|passo a passo)\b/ },
];
const RESET_CONTEXT = /\b(contador|contadores|counter|counters|kit|suprimento|suprimentos|supplies|supply|pm)\b/;

export function procedureKind(text, brand) {
  const t = normalizeText(text);
  for (const k of PROC_KINDS) {
    if (!k.rx.test(t)) continue;
    if (k.id === 'reset' && !RESET_CONTEXT.test(t) && !partGroupsIn(text, brand || 'hp').length) continue;
    return k.id;
  }
  return null;
}

// O verbo do procedimento pega a peça do dicionário? Entre o verbo e a peça só artigo/preposição ("trocar o rolo
// pegador", "tirar a unidade de fusão"), ou a peça vem antes ("o fusor, como eu troco?"). "trocar o idioma do painel"
// e "tirar o papel preso do fusor" não: o objeto do verbo é outra coisa. Verbo SEM objeto (fim da frase, "?",
// "isso", "ele/ela") + peça em outra parte da pergunta também vale: "o fusor está fazendo barulho, como trocar?".
const GLUE_AFTER = new Set(['o', 'a', 'os', 'as', 'um', 'uma', 'do', 'da', 'dos', 'das', 'de', 'no', 'na', 'meu', 'minha', 'esse', 'essa', 'este', 'esta',
  'novo', 'nova', 'the', 'an', 'of', 'new']);
const GLUE_BEFORE = new Set(['como', 'eu', 'faco', 'para', 'pra', 'posso', 'devo', 'se', 'que', 'e', 'o', 'a', 'how', 'to', 'do', 'i']);
const NO_OBJECT = new Set(['isso', 'isto', 'ele', 'ela', 'eles', 'elas', 'lo', 'la', 'los', 'las', 'it', 'them', 'agora', 'entao', 'ai']);
export function procedureOnPart(text, brand) {
  const t = normalizeText(text);
  const k = PROC_KINDS.find(x => x.rx.test(t));
  if (!k) return false;
  const verbs = [...t.matchAll(new RegExp(k.rx.source, 'g'))].map(m => ({ start: m.index, end: m.index + m[0].length }));
  const gap = (a, b, glue) => (t.slice(a, b).match(/[a-z0-9]+/g) || []).every(w => glue.has(w));
  const hits = partHits(text, brand);
  if (!hits.length) return false;
  const objectless = v => (t.slice(v.end).split(/[.?!,;:]/)[0].match(/[a-z0-9]+/g) || []).every(w => NO_OBJECT.has(w));
  if (verbs.some(objectless)) return true;
  return hits.some(h => verbs.some(v =>
    (v.end <= h.start && gap(v.end, h.start, GLUE_AFTER)) || (h.end <= v.start && t.slice(h.end, v.start).split(/\s+/).length <= 6 && gap(h.end, v.start, GLUE_BEFORE))));
}

// Verbo só no passado ("Troquei a PCDU. Em qual SP…", "já troquei o fusor e continua"): a troca já foi feita e a
// pergunta é outra coisa; a busca de troca/limpeza/ajuste não entra (zerar contador entra: "troquei o fusor, como zerar").
const PROC_PAST = /\b(troquei|trocou|trocamos|trocaram|substituiu|substituimos|substituiram|coloquei|colocou|instalei|instalou|retirei|retirou|removi|removeu|tirei|tirou|montei|remontei|desmontei|limpei|limpou|ajustei|ajustou|replaced|removed|installed|cleaned|adjusted)\b/;
export function procedureDone(text) {
  const t = normalizeText(text);
  if (!PROC_PAST.test(t)) return false;
  const rest = t.replace(new RegExp(PROC_PAST.source, 'g'), ' ');
  return !PROC_KINDS.some(k => k.id !== 'reset' && k.rx.test(rest));
}

// A pergunta pede um procedimento ("como trocar o fusor")?
export function asksProcedure(text) {
  return procedureKind(text) !== null;
}

// Texto dobrado (minúsculas, sem acento) de um trecho, para a busca de procedimento.
export function foldText(text) {
  return String(text == null ? '' : text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
}

const PROC_VERBS = {
  replace: 'remove|removing|removal and replacement:|remove and replace|replace|replacing|install|reinstall|substituir|substitua|substituicao d[oa]|trocar|troque|troca d[oa]|remover|remova|retire|retirar|instalar|instale',
  clean: 'clean|cleaning|limpar|limpe|limpeza d[oa]',
  adjust: 'adjust|adjustment of|ajustar|ajuste|ajuste d[oa]',
};
const PROC_FILLER = '(?:(?:the|a|an|new|o|os|as|um|uma|novo|nova|secondary|primary|tray\\s+\\d(?:\\s*[,/-]\\s*\\d)*)\\s+)*';
// Frases de zerar contador. "Reset Supplies Level" é outra função (alertas de suprimento, MPS): sai antes.
const RESET_STRONG = [
  /\breset supplies\b/, /\breset(?:ting)? (?:the )?(?:\w+ ){0,3}counters?\b/, /\b(?:select|touch|click|press)(?: the)? reset\b/,
  /\bresets? to zero\b/, /\bcounter reset after\b/, /\bnew unit set\b/, /\bpm counter\b/, /\bredefinir suprimentos\b/,
  /\b(?:zerar|redefinir) o contador\b/,
];
const RESET_WEAK = /\bcounters? reset\b/;
const STEPS_RX = /(?:^|\s)\d{1,2}\.\s+[a-z]{3,}/g;
const procCache = new Map();

// Pontos de um trecho (texto dobrado) para o procedimento pedido. Troca/limpeza/ajuste: o verbo colado ao
// nome da peça ("Remove the fuser", "Removal and replacement: Fuser", "substituir o cartucho"), sem subpeça
// ("Remove the fuser out sensor" não conta) e sem linha de sumário ("....."); +1 se o trecho tem passos
// numerados. Vale a melhor ocorrência (título "Removal and replacement:" ou "steps to remove" = 5, passo
// "3. Remove the fuser" = 3), +1 por ocorrência extra (até 2) — trecho de desatolamento que repete o verbo
// não passa o procedimento da peça. Zerar contador: 3 + 2 por frase forte distinta (menu "Reset Supplies", botão
// Reset, "reset the … counter"; até 4); só "counter reset" (linha de tabela) = 1; +3 se cita a peça; +1 pelos passos.
// detail (opcional): recebe detail.best = 5 quando achou o título do procedimento ("Removal and replacement: …",
// "steps to …", título numerado Ricoh) e 3 quando só a frase (verbo + peça).
export function procedureScore(fold, kind, terms, detail) {
  if (detail) detail.best = 0;
  if (!fold) return 0;
  const steps = (fold.match(STEPS_RX) || []).length >= 2 ? 1 : 0;
  if (kind === 'reset') {
    const f = fold.replace(/\breset supplies level\b/g, ' ');
    const strong = RESET_STRONG.filter(rx => rx.test(f)).length;
    if (!strong && !RESET_WEAK.test(f)) return 0;
    const part = terms.some(t => f.includes(normalizeText(t))) ? 3 : 0;
    return (strong ? 3 + 2 * Math.min(strong, 4) : 1) + part + steps;
  }
  const verbs = PROC_VERBS[kind];
  if (!verbs || !terms.length) return 0;
  let best = 0, hits = 0;
  for (const term of terms) {
    const first = normalizeText(term).split(' ')[0];
    if (!first || !fold.includes(first)) continue;
    const key = kind + '|' + term;
    if (!procCache.has(key)) {
      const body = normalizeText(term).split(' ').map(escapeRx).join('\\s+');
      procCache.set(key, new RegExp(`\\b(${verbs})\\s+${PROC_FILLER}(${body}s?)(?=$|[^a-z0-9])`, 'g'));
      // Ricoh: título de seção numerado ("4.13.1 fusing unit") ou nome da peça seguido do passo 1 ("Fusing Unit 1. Remove").
      if (kind === 'replace') procCache.set(key + '|h', new RegExp(`(?:\\b\\d\\.\\d{1,2}\\.\\d{1,2}\\s+(?:paper\\s+|image\\s+)?(${body}s?)(?=\\s)(?!\\s*\\.{3})|\\b(${body}s?)\\s+(?:\\[[a-z]\\]\\s+)?1\\.\\s+[a-z])`, 'g'));
    }
    const rx = procCache.get(key);
    rx.lastIndex = 0;
    let h;
    while ((h = rx.exec(fold))) {
      const end = h.index + h[0].length;
      const next = fold.slice(end, end + 40);
      if (/\.{5,}/.test(next)) continue;
      if (/\b(not|nao|never|nunca)\s+$/.test(fold.slice(Math.max(0, h.index - 12), h.index))) continue;
      const after = next.split(/[^a-z0-9]+/).filter(Boolean).slice(0, 2);
      const sub = after.find(w => SUBPART_AFTER.test(w) && !terms.some(x => normalizeText(x).split(' ').includes(w)));
      if (/^\s*(,|and\b)/.test(next) || sub) continue;
      const intro = /removal and replacement:|remove and replace/.test(h[1]) || /(steps|procedure) to $/.test(fold.slice(Math.max(0, h.index - 14), h.index));
      best = Math.max(best, intro ? 5 : 3);
      hits++;
    }
    const hx = procCache.get(key + '|h');
    if (hx) {
      hx.lastIndex = 0;
      while ((h = hx.exec(fold))) {
        const end = h.index + h[0].length;
        const after = fold.slice(end, end + 30).split(/[^a-z0-9]+/).filter(Boolean)[0];
        if (h[1] && after && SUBPART_AFTER.test(after) && !terms.some(x => normalizeText(x).split(' ').includes(after))) continue;
        best = Math.max(best, 5);
        hits++;
      }
    }
  }
  if (detail) detail.best = best;
  return best ? best + Math.min(hits - 1, 2) + steps : 0;
}

// Tensão pedida (110/220 V…), para preferir a linha certa da tabela.
export function voltageOf(text) {
  const m = normalizeText(text).match(/\b(100|110|115|120|127|220|230|240)\s?v(ac)?\b/);
  return m ? m[1] : null;
}

// Part number nas tabelas: o padrão único do mapa (src/partPattern.js, gerado junto com backend/part_models.json)
// + o formato Samsung das peças do E826 ("JC93-01850A", "JC44-00235C"), que o mapa ainda não reconhece (mapa v2).
export const SAMSUNG_PN = '\\b[A-Z]{2}\\d{2}-\\d{5}[A-Z]\\b';
export const PART_NUMBER_SOURCE = `(?:${PN_PATTERN})|${SAMSUNG_PN}`;

// Palavras que, coladas ao nome da peça, indicam uma subpeça ("Holder, transfer roller", "Fuser motor",
// "Cable, control panel", "Formatter cover"): a linha não é a da peça pedida.
// Também: linha de chicote ("Control panel 22pin"), placa ("Control panel PCA", a não ser que a PCA seja a peça
// pedida, como "formatter PCA") e peça do ADF ("document feeder pickup roller"). "For duplex models" não é o duplex;
// "Sticker, stapler cartridge replacement" não é o grampeador.
const SUBPART = /^(\d*pin|pca|usb|host|adf|feeder|holder|cable|cover|gear|spring|bezel|case|lever|guide|shaft|bushing|screw|label|nameplate|sensor|motor|fan|solenoid|clutch|switch|duct|frame|plate|bracket|connector|harness|crum|drive|film|sleeve|door|hinge|interface|thermistor|powder|damper|stopper|seal|flag|lock|knob|arm|link|cap|shutter|mount|base|rail|foot|pin|bearing|collar|ring|tape|sheet|pad|belt|sticker|cradle|models|model|tool)$/;

// Texto em minúsculas e sem acento, com o MESMO comprimento (as posições batem com o original).
function foldSameLength(text) {
  let out = '';
  for (const ch of String(text)) {
    const f = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    out += (f.length === ch.length ? f : ' '.repeat(ch.length));
  }
  return out.replace(/\s/g, ' ');
}

// Preparo de um trecho (feito uma vez por trecho): texto dobrado + posições dos part numbers.
export function prepareChunk(text) {
  const src = String(text == null ? '' : text);
  const pns = [...src.matchAll(new RegExp(PART_NUMBER_SOURCE, 'g'))].map(m => ({ start: m.index, end: m.index + m[0].length }));
  return { fold: pns.length ? foldSameLength(src) : '', pns };
}

// Termo nos trechos: espaços/quebras de linha quaisquer entre as palavras; plural com "s" aceito.
const termCache = new Map();
function looseTermRegex(term) {
  if (!termCache.has(term)) {
    const body = normalizeText(term).split(' ').map(escapeRx).join('\\s+');
    termCache.set(term, new RegExp(`(^|[^a-z0-9])(${body}s?)(?=$|[^a-z0-9])`, 'g'));
  }
  const rx = termCache.get(term);
  rx.lastIndex = 0;
  return rx;
}

// O termo mais longo ganha também DENTRO do trecho: acerto de um termo pedido que fica dentro de um acerto
// mais longo de termo de OUTRO grupo da mesma marca não conta ("fonte"/"fusor" em "Fixing (fuser) power supply",
// "teclado" em "Keyboard overlay kit", "adf" em "Document feeder maintenance kit"). Vale também o parêntese logo
// depois do termo do outro grupo ("White backing (document feeder)" não é o ADF).
const otherCache = new Map();
function otherTerms(brand, terms) {
  const groups = PART_GROUPS[brand];
  if (!groups) return null;
  const key = brand + '\u0001' + terms.join('\u0001');
  if (!otherCache.has(key)) {
    const asked = new Set(terms.map(normalizeText));
    const all = [...new Set(groups.flatMap(g => [...g.terms, ...(g.proposed || [])]).map(normalizeText))].filter(t => !asked.has(t));
    const containing = new Map();
    otherCache.set(key, { all, containing });
  }
  return otherCache.get(key);
}
const endCache = new Map();
function endsWithTerm(text, term) {
  if (!endCache.has(term)) endCache.set(term, new RegExp(`(^|[^a-z0-9])${normalizeText(term).split(' ').map(escapeRx).join('\\s+')}s?\\s*$`));
  return endCache.get(term).test(text);
}
// Também não conta quando o termo (mais longo) do outro grupo começa dentro do acerto e vai além dele: em inglês a
// peça é a última palavra ("1x550-sheet paper feeder controller PC board" é a placa, não o alimentador); "Transfer
// Roller Kit" continua sendo o rolo de transferência ("roller kit" é mais curto que "transfer roller").
function insideOther(fold, start, end, term, other) {
  const t = normalizeText(term);
  if (!other.containing.has(t)) {
    const words = t.split(' ');
    other.containing.set(t, other.all.filter(o => o.includes(t) ? o.length > t.length : o.split(' ').some(w => words.includes(w))));
  }
  for (const o of other.containing.get(t)) {
    const ws = Math.max(0, start - o.length - 20), win = fold.slice(ws, end + o.length + 20);
    const rx = looseTermRegex(o); // o termo pedido usa outra regex (o não está entre os pedidos)
    let m;
    while ((m = rx.exec(win))) {
      const a = ws + m.index + m[1].length, b = a + m[2].length;
      if (b - a > end - start && ((a <= start && b >= end) || (a > start && a < end && b > end))) return true;
    }
  }
  // dentro de um parêntese aberto logo depois de termo de outro grupo: "White backing (document feeder)",
  // "Image scanner assembly (includes white backing …)"
  const pre = fold.slice(Math.max(0, start - 80), start);
  const open = pre.lastIndexOf('(');
  if (open >= 0 && pre.indexOf(')', open) < 0 && other.all.some(o => endsWithTerm(pre.slice(0, open), o))) return true;
  return false;
}

// Palavra logo depois do nome da peça que indica outra peça ("Remove the fuser out sensor", "developer suction duct").
const SUBPART_AFTER = /^(dispense|dispenser|out|gap|exit|sensor|motor|fan|cable|harness|cover|gear|drive|solenoid|clutch|switch|guide|holder|bracket|power|connector|door|frame|hinge|base|lock|duct|thermistor|case|suction|fdb|color|powder|crum|shutter|interface|\d*pin)$/;

// Pontos de um trecho para a peça. Cada vez que o nome da peça aparece, ele é ligado ao part number
// MAIS PRÓXIMO (antes ou depois, até 60 caracteres): é a linha da tabela. Pegador, alimentação e
// separador da mesma tabela não se misturam. Nome com palavra de subpeça colada ("Holder, transfer
// roller", "Fuser motor") não conta. 2 pontos por part number ligado, +1 se a linha tem a tensão pedida.
export function partScorePrepared(prep, terms, volt, brand) {
  if (!prep || !prep.pns.length) return 0;
  const { fold, pns } = prep;
  const linked = new Map();
  const other = brand ? otherTerms(brand, terms) : null;
  for (const term of terms) {
    const first = normalizeText(term).split(' ')[0];
    if (!first || !fold.includes(first)) continue;
    const rx = looseTermRegex(term);
    let h;
    while ((h = rx.exec(fold))) {
      const start = h.index + h[1].length, end = start + h[2].length;
      let best = null, dist = 61;
      for (const p of pns) {
        const d = p.start >= end ? p.start - end : (p.end <= start ? start - p.end : 0);
        if (d < dist) { dist = d; best = p; }
      }
      if (!best) continue;
      // "550-sheet"/"1x550-sheet" é capacidade, não a subpeça "sheet" ("1x550-sheet paper feeder controller PC board")
      const before = fold.slice(Math.max(0, start - 30), start).replace(/\d+-?sheet\b/g, ' ').split(/[^a-z0-9]+/).filter(Boolean).slice(-3);
      const after = fold.slice(end).split(/[^a-z0-9]+/).filter(Boolean).slice(0, 1);
      const sub = w => SUBPART.test(w) && !terms.some(x => x.split(' ').includes(w));
      if (before.some(sub) || after.some(sub)) continue;
      if (other && insideOther(fold, start, end, term, other)) continue;
      // "Spring, compression (included in the multipurpose tray roller … kit) RU8-2935-000CN": o número é da mola, não da
      // peça citada dentro do "(included in …)" (PR "selo geral falso", decisão 2)
      if (/\((?:[^()]{0,60}\s)?(?:included in|part of)\s[^()]*$/.test(fold.slice(Math.max(0, start - 80), start))) continue;
      const a = Math.min(start, best.start), b = Math.max(end, best.end);
      const row = fold.slice(a, Math.min(fold.length, b + 25));
      const v = volt ? new RegExp(`\\b${volt}\\s?v`).test(row) : false;
      linked.set(best.start, (linked.get(best.start) || false) || v);
    }
  }
  let s = 0;
  for (const v of linked.values()) s += v ? 3 : 2;
  return Math.min(s, 6);
}

export function partScore(text, terms, volt, brand) {
  return partScorePrepared(prepareChunk(text), terms, volt, brand);
}
