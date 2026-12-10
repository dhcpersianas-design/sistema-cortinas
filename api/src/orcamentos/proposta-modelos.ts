import { alturaBloco, desenharBloco, temBloco } from './proposta-pagamento.js';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { gerarFicha } from './proposta-ficha.js';
import { gerarFormal } from './proposta-formal.js';
import { gerarPremium } from './proposta-premium.js';
import { gerarPdf, type DadosProposta, type IconeItem, type ItemProposta } from './proposta.js';

/**
 * Layouts novos do PDF da proposta (Gabriel, 06/12/2026), escolhidos na tela "Configurar PDF":
 * - EXECUTIVO: faixa na cor principal com detalhes na cor de destaque, itens em tabela (prévia modelo 1).
 * - CARTOES: topo e total em cartões coloridos, cada item num cartão com desenho (prévia modelo 3).
 * - FICHA: layout exclusivo da 2ª empresa (proposta-ficha.ts), só produto, fixação, medidas e valor por linha.
 * - PREMIUM: cabeçalho com logo, tabela de itens, resumo financeiro e termo de aceite, em azul e dourado trocáveis (proposta-premium.ts, 10/12/2026).
 * - FORMAL: proposta sóbria em faixas cinza e tabelas finas, com Produtos e Serviços (proposta-formal.ts, 10/12/2026).
 * - ATUAL: o PDF de sempre (gerarPdf em proposta.ts), sem nenhuma mudança.
 * Cores: principal e destaque escolhidas pelo administrador; os tons claros saem delas.
 * Efeito DEGRADE: principal → destaque, só nos blocos coloridos (topo, total, marcadores); LISO: só a principal.
 * Mesmo conteúdo do PDF atual. NUNCA custo nem teto de desconto.
 */

export type LayoutPdf = 'ATUAL' | 'EXECUTIVO' | 'CARTOES' | 'FICHA' | 'FORMAL' | 'PREMIUM';
export type EfeitoPdf = 'LISO' | 'DEGRADE';
export type EstiloPdf = { layout: LayoutPdf; corPrincipal: string; corDestaque: string; efeito: EfeitoPdf; sigla: string; corEscura?: string | null; corFundo?: string | null };

/** Cores de cada layout novo, como nas prévias (usadas quando o administrador escolhe o layout). */
export const CORES_PADRAO: Record<Exclude<LayoutPdf, 'ATUAL'>, { corPrincipal: string; corDestaque: string }> = {
  EXECUTIVO: { corPrincipal: '#0E3B43', corDestaque: '#B8893B' },
  CARTOES: { corPrincipal: '#3730A3', corDestaque: '#A21CAF' },
  FICHA: { corPrincipal: '#1E2328', corDestaque: '#B7D63A' },
  FORMAL: { corPrincipal: '#3A3F44', corDestaque: '#B08D57' },
  PREMIUM: { corPrincipal: '#16365C', corDestaque: '#C5A572' },
};

export function gerarPdfComEstilo(p: DadosProposta, estilo: EstiloPdf): Promise<Buffer> {
  if (estilo.layout === 'EXECUTIVO') return gerarExecutivo(p, estilo);
  if (estilo.layout === 'CARTOES') return gerarCartoes(p, estilo);
  if (estilo.layout === 'FICHA') return gerarFicha(p, estilo);
  if (estilo.layout === 'FORMAL') return gerarFormal(p, estilo);
  if (estilo.layout === 'PREMIUM') return gerarPremium(p, estilo);
  return gerarPdf(p);
}

// ------------------------------------------------------------------ cores

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const hex = (c: number[]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
/** Mistura a cor com outra (t = quanto da outra). */
export const misturar = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i]! - v) * t)); };
/** Luminância relativa (WCAG), de 0 (preto) a 1 (branco). */
export function luminancia(h: string) {
  const [r, g, b] = rgb(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
/** Texto que se lê sobre a cor: branco nas escuras, quase preto nas claras. */
const textoSobre = (...fundos: string[]) => (fundos.reduce((s, f) => s + luminancia(f), 0) / fundos.length > 0.45 ? '#1B1B1F' : '#FFFFFF');
/** Cor usada como texto sobre branco: escurece a cor clara para continuar legível. */
const comoTexto = (c: string) => { let x = c; for (let k = 0; k < 6 && luminancia(x) > 0.2; k++) x = misturar(x, '#000000', 0.18); return x; };

// ------------------------------------------------------------------ base comum

const ASSETS = fileURLToPath(new URL('../../assets/', import.meta.url));
const FONTES = {
  N: `${ASSETS}fontes/Montserrat-Regular.ttf`, M: `${ASSETS}fontes/Montserrat-Medium.ttf`,
  S: `${ASSETS}fontes/Montserrat-SemiBold.ttf`, B: `${ASSETS}fontes/Montserrat-Bold.ttf`,
} as const;
type Fonte = keyof typeof FONTES;
type Doc = InstanceType<typeof PDFDocument>;
type Grad = ReturnType<Doc['linearGradient']>;

function base(p: DadosProposta, fundo: string) {
  const doc = new PDFDocument({
    size: 'A4', margin: 0, bufferPages: true, compress: true,
    info: { Title: `Proposta ${p.codigo}${p.versao > 1 ? ` v${p.versao}` : ''}`, Author: p.loja.nome },
  });
  for (const [k, f] of Object.entries(FONTES)) doc.registerFont(k, f);
  const W = doc.page.width, H = doc.page.height;
  const pintar = () => { doc.save().rect(0, 0, W, H).fill(fundo).restore(); };
  pintar();
  doc.on('pageAdded', pintar);
  const F = (f: Fonte, t: number, c: string | Grad) => doc.font(f).fontSize(t).fillColor(c);
  const T = (txt: string, x: number, y: number, o: PDFKit.Mixins.TextOptions = {}) => { doc.text(txt, x, y, { lineBreak: false, ...o }); };
  /** Altura do texto com quebra de linha. */
  const alt = (f: Fonte, t: number, txt: string, w: number, lineGap = 0) => { doc.font(f).fontSize(t); return doc.heightOfString(txt, { width: w, lineGap }); };
  /** Maior tamanho de fonte (até `max`) em que o texto cabe numa linha de largura `w`. */
  const caber = (f: Fonte, max: number, txt: string, w: number, espaco = 0) => {
    let t = max; doc.font(f);
    while (t > 7 && doc.fontSize(t).widthOfString(txt, { characterSpacing: espaco }) > w) t -= 0.5;
    return t;
  };
  const buffer = new Promise<Buffer>((ok, falha) => {
    const partes: Buffer[] = [];
    doc.on('data', (b: Buffer) => partes.push(b));
    doc.on('end', () => ok(Buffer.concat(partes)));
    doc.on('error', falha);
  });
  return { doc, W, H, F, T, alt, caber, buffer };
}

/** Detalhes "Rótulo: valor" em fluxo, quebrando a linha sem separar rótulo e valor. Devolve o y final. */
function detalhes(doc: Doc, lista: ItemProposta['detalhes'], x: number, y: number, xMax: number,
  cfg: { tam: number; alt: number; gap: number; rot: string; val: string; sep?: string }, desenhar: boolean): number {
  if (!lista.length) return y;
  let cx = x, cy = y;
  lista.forEach((d, k) => {
    const rot = `${d.rotulo}: `;
    doc.font('N').fontSize(cfg.tam); const wr = doc.widthOfString(rot);
    doc.font('M').fontSize(cfg.tam); const wv = doc.widthOfString(d.valor);
    if (cx > x && cx + wr + wv > xMax) { cx = x; cy += cfg.alt; }
    const livre = xMax - cx - wr;
    if (wv > livre) {
      // valor muito longo: quebra dentro da própria linha
      const h = doc.heightOfString(d.valor, { width: livre });
      if (desenhar) {
        doc.font('N').fontSize(cfg.tam).fillColor(cfg.rot).text(rot, cx, cy, { lineBreak: false });
        doc.font('M').fontSize(cfg.tam).fillColor(cfg.val).text(d.valor, cx + wr, cy, { width: livre });
      }
      cy += h - cfg.alt + cfg.alt; cx = x; return;
    }
    if (desenhar) {
      doc.font('N').fontSize(cfg.tam).fillColor(cfg.rot).text(rot, cx, cy, { lineBreak: false });
      doc.font('M').fontSize(cfg.tam).fillColor(cfg.val).text(d.valor, cx + wr, cy, { lineBreak: false });
      if (cfg.sep && k < lista.length - 1) doc.save().circle(cx + wr + wv + cfg.gap / 2, cy + cfg.tam / 2 + 0.5, 1.1).fill(cfg.sep).restore();
    }
    cx += wr + wv + cfg.gap;
  });
  return (cx === x ? cy : cy + cfg.alt);
}

function icone(doc: Doc, tipo: IconeItem, x: number, y: number, t: number, cor: string) {
  doc.save().lineWidth(1).strokeColor(cor).fillColor(cor);
  const l = x + t * 0.25, r = x + t * 0.75, top = y + t * 0.22, bot = y + t * 0.78;
  if (tipo === 'CORTINA') {
    doc.moveTo(l - 2, top).lineTo(r + 2, top).lineWidth(1.5).stroke(); doc.lineWidth(0.9);
    const m = (l + r) / 2;
    for (const [a, b] of [[l, m - 1.5], [m + 1.5, r]] as const) {
      const p = (b - a) / 3;
      for (let k = 0; k <= 3; k++) { const px = a + k * p; doc.moveTo(px, top + 1.5).bezierCurveTo(px - 1.5, top + 6, px + 1.5, bot - 6, px, bot).stroke(); }
    }
  } else if (tipo === 'HORIZONTAL') {
    doc.rect(l - 1, top, r - l + 2, 2.2).fill(); doc.lineWidth(1);
    for (let k = 0; k < 5; k++) { const py = top + 5 + k * ((bot - top - 5) / 4.5); doc.moveTo(l, py).lineTo(r, py).stroke(); }
  } else if (tipo === 'VERTICAL') {
    doc.rect(l - 1, top, r - l + 2, 2.2).fill(); doc.lineWidth(1.5);
    for (let k = 0; k < 5; k++) { const px = l + 1 + k * ((r - l - 2) / 4); doc.moveTo(px, top + 4).lineTo(px, bot).stroke(); }
  } else if (tipo === 'SERVICO') {
    doc.lineWidth(2).moveTo(l + 2, bot - 2).lineTo(r - 5, top + 5).stroke();
    doc.lineWidth(1.3).circle(r - 4, top + 4, 3.6).stroke();
  } else {
    doc.roundedRect(l - 2, top, r - l + 4, 3.5, 1.7).fill();
    doc.rect(l, top + 3.5, r - l - 3, bot - top - 6).lineWidth(0.9).stroke();
    doc.rect(l, bot - 3, r - l - 3, 2).fill();
  }
  doc.restore();
}

/** Textos comuns aos dois layouts, a partir dos dados da proposta. */
function resumo(p: DadosProposta) {
  const pecas = p.ambientes.reduce((s, a) => s + a.itens.reduce((t, i) => t + i.pecas, 0), 0);
  const prazoDias = p.prazoEntrega?.match(/^(\d+)/)?.[1] ?? null;
  const pagamento = p.linhasPagamento?.length ? p.linhasPagamento : [p.condicoesPagamento];
  const garantias = p.ambientes.flatMap((a) => a.itens.filter((i) => i.garantia).map((i) => [`${a.nome} · ${i.titulo}`, i.garantia] as const));
  const avisos: [string, string][] = [];
  if (p.avisoConferencia) avisos.push(['Medidas: ', 'Valores sujeitos à conferência técnica das medidas no local, antes da produção.']);
  avisos.push(['Validade: ', 'Esta proposta é válida até a data indicada. Depois disso, preços e prazos podem mudar.']);
  const contato = [[p.loja.cnpj ? `CNPJ ${p.loja.cnpj}` : null, p.loja.telefone], [p.loja.email, p.loja.instagram]]
    .map((l) => l.filter(Boolean).join('  ·  ')).filter(Boolean);
  const rodape = [p.loja.nome, p.loja.telefone, p.loja.instagram].filter(Boolean).join('  ·  ');
  const codigo = `${p.codigo}${p.versao > 1 ? ` · versão ${p.versao}` : ''}`;
  const qtdAmb = `${p.ambientes.length} ${p.ambientes.length === 1 ? 'ambiente' : 'ambientes'}`;
  const qtdPecas = pecas ? ` · ${pecas} ${pecas === 1 ? 'peça' : 'peças'}` : '';
  return { pecas, prazoDias, pagamento, garantias, avisos, contato, rodape, codigo, contagem: `${qtdAmb}${qtdPecas}` };
}
const pecasTxt = (i: ItemProposta) => (i.pecas > 0 ? `${i.pecas} ${i.pecas === 1 ? 'peça' : 'peças'}` : '');

// ------------------------------------------------------------------ EXECUTIVO

function gerarExecutivo(p: DadosProposta, e: EstiloPdf): Promise<Buffer> {
  const { doc, W, H, F, T, alt, caber, buffer } = base(p, '#FFFFFF');
  const pri = e.corPrincipal, des = e.corDestaque;
  const C = {
    pri, des, desTxt: comoTexto(des), priTxt: comoTexto(pri),
    sobre: textoSobre(...(e.efeito === 'DEGRADE' ? [pri, des] : [pri])),
    sobreFraco: misturar(textoSobre(pri), pri, 0.25),
    desClaro: misturar(des, '#FFFFFF', 0.86), zebra: misturar(pri, '#FFFFFF', 0.95),
    txt: '#1E2526', sec: '#5E6B6D', linha: '#DCE3E4',
  };
  const preencher = (x: number, w: number) => (e.efeito === 'DEGRADE' ? doc.linearGradient(x, 0, x + w, 0).stop(0, pri).stop(1, des) : pri);
  const r = resumo(p);
  const M = 40, L = W - 2 * M, LIM = H - 62;
  let y = 0;
  const topoInterno = () => {
    doc.rect(0, 0, W, 34).fill(preencher(0, W));
    F('B', 9, C.sobre); T(p.loja.nome.toUpperCase(), M, 13, { characterSpacing: 1, width: L - 170, ellipsis: true });
    F('M', 8.5, C.sobre); T(`Proposta ${p.codigo}`, M, 13, { width: L, align: 'right' });
    y = 56;
  };
  const novaPagina = () => { doc.addPage(); topoInterno(); };
  const quebra = (h: number) => { if (y + h > LIM) novaPagina(); };

  // ---------- cabeçalho
  const hTopo = 116;
  doc.rect(0, 0, W, hTopo).fill(preencher(0, W));
  doc.rect(0, hTopo, W, 4).fill(des);
  const corSelo = e.efeito === 'DEGRADE' ? C.sobre : (luminancia(des) > 0.06 && Math.abs(luminancia(des) - luminancia(pri)) > 0.08 ? des : C.sobre);
  doc.save().roundedRect(M, 32, 50, 50, 4).lineWidth(1.4).strokeColor(corSelo).stroke().restore();
  const sigla = e.sigla || p.loja.nome.slice(0, 3).toUpperCase();
  F('B', caber('B', 17, sigla, 42), corSelo); T(sigla, M, 50, { width: 50, align: 'center' });
  const wNome = L - 64 - 190;
  F('B', caber('B', 16, p.loja.nome.toUpperCase(), wNome, 1.2), C.sobre); T(p.loja.nome.toUpperCase(), M + 64, 34, { characterSpacing: 1.2 });
  r.contato.forEach((l, k) => { F('N', 8.5, C.sobreFraco); T(l, M + 64, 58 + k * 12, { width: wNome, ellipsis: true }); });
  F('N', 8, C.sobre); T('PROPOSTA COMERCIAL', M, 32, { width: L, align: 'right', characterSpacing: 2.5 });
  F('B', caber('B', 20, r.codigo, 190), C.sobre); T(r.codigo, M, 46, { width: L, align: 'right' });
  F('N', 8.5, C.sobre); T(`Emitida em ${p.data}`, M, 74, { width: L, align: 'right' });
  F('S', 8.5, C.sobre); T(`Válida até ${p.validadeAte}`, M, 88, { width: L, align: 'right' });

  // ---------- 3 caixas de informação
  y = hTopo + 22;
  const cw = (L - 20) / 3;
  const caixas: [string, string, string[]][] = [
    ['CLIENTE', p.cliente.nome, [p.cliente.telefone, p.cliente.endereco].filter(Boolean)],
    ['PROJETO', p.titulo || 'Proposta comercial', [`Vendedor: ${p.vendedor}`, r.contagem]],
    ['PRAZOS', p.validadeAte, ['Validade da proposta', ...(r.prazoDias ? [`Entrega em ${r.prazoDias} dias úteis`] : [])]],
  ];
  const hCaixa = Math.max(...caixas.map(([, t, ls]) => 26 + alt('B', 10.5, t, cw - 20) + 4 + ls.reduce((s, l) => s + alt('N', 8, l, cw - 20) + 1, 0) + 10), 72);
  caixas.forEach(([rot, tit, ls], k) => {
    const x = M + k * (cw + 10);
    doc.rect(x, y, cw, hCaixa).fill(C.zebra);
    doc.rect(x, y, 3, hCaixa).fill(des);
    F('B', 7.5, C.desTxt); T(rot, x + 12, y + 10, { characterSpacing: 1.5 });
    F('B', 10.5, C.txt); doc.text(tit, x + 12, y + 23, { width: cw - 20 });
    let yy = doc.y + 3;
    for (const l of ls) { F('N', 8, C.sec); doc.text(l, x + 12, yy, { width: cw - 20 }); yy = doc.y + 1; }
  });
  y += hCaixa + 22;

  // ---------- tabela de itens
  const col = { desc: M + 12, med: M + 300, pec: M + 392, fim: M + L - 12 };
  const wDesc = col.med - col.desc - 14, wMed = col.pec - col.med - 6;
  const cfgDet = { tam: 7.8, alt: 11.5, gap: 12, rot: C.sec, val: C.txt };
  const cabecalho = () => {
    doc.rect(M, y, L, 22).fill(pri);
    const s = textoSobre(pri);
    F('S', 7.5, s);
    T('DESCRIÇÃO', col.desc, y + 8, { characterSpacing: 1 });
    T('MEDIDAS (L × A)', col.med, y + 8, { characterSpacing: 1 });
    T('PEÇAS', col.pec, y + 8, { characterSpacing: 1 });
    T('VALOR', M, y + 8, { width: L - 12, align: 'right', characterSpacing: 1 });
    y += 22;
  };
  cabecalho();
  for (const a of p.ambientes) {
    if (y + 70 > LIM) { novaPagina(); cabecalho(); }
    doc.rect(M, y, L, 22).fill(C.desClaro);
    F('B', 9.5, C.priTxt); T(a.nome.toUpperCase(), col.desc, y + 7, { characterSpacing: 1, width: L - 150, ellipsis: true });
    F('S', 9, C.priTxt); T(a.subtotal, M, y + 7, { width: L - 12, align: 'right' });
    y += 22;
    a.itens.forEach((i, n) => {
      const hTit = alt('B', 10, i.titulo, wDesc);
      const hDet = detalhes(doc, i.detalhes, col.desc, 0, col.desc + wDesc, cfgDet, false);
      const hComp = (i.componentes ?? []).reduce((s, c) => s + alt('N', 7.5, `•  ${c.descricao}: ${c.quantidade}`, wDesc - 4) + 1, 0);
      const hGar = i.garantia ? alt('N', 7.5, `Garantia: ${i.garantia}`, wMed) + 2 : 0;
      const h = Math.max(9 + hTit + 3 + hDet + (hComp ? hComp + 3 : 0), 24 + hGar) + 8;
      if (y + h > LIM) { novaPagina(); cabecalho(); }
      if (n % 2 === 1) doc.rect(M, y, L, h).fill(C.zebra);
      F('B', 10, C.txt); doc.text(i.titulo, col.desc, y + 9, { width: wDesc });
      let yy = detalhes(doc, i.detalhes, col.desc, doc.y + 3, col.desc + wDesc, cfgDet, true);
      if (i.componentes?.length) {
        yy += 2;
        for (const c of i.componentes) { F('N', 7.5, C.sec); doc.text(`•  ${c.descricao}: ${c.quantidade}`, col.desc + 4, yy, { width: wDesc - 4 }); yy = doc.y + 1; }
      }
      F('M', 9, C.txt); T(i.medidas ? i.medidas.replace(/\s*m \(L × A\)$/, ' m') : '—', col.med, y + 10);
      T(i.pecas > 0 ? String(i.pecas) : '—', col.pec + 8, y + 10);
      F('B', 10, C.txt); T(i.valor, M, y + 9, { width: L - 12, align: 'right' });
      if (i.garantia) { F('N', 7.5, C.desTxt); doc.text(`Garantia: ${i.garantia}`, col.med, y + 24, { width: wMed }); }
      y += h;
      doc.save().moveTo(M, y).lineTo(M + L, y).lineWidth(0.5).strokeColor(C.linha).stroke().restore();
    });
  }
  y += 18;

  // ---------- pagamento + total
  const linhasTot: [string, string][] = [];
  if (p.desconto || p.acrescimo) linhasTot.push(['Subtotal', p.subtotal]);
  if (p.desconto) linhasTot.push(['Desconto à vista no PIX', p.desconto]);
  if (p.acrescimo) linhasTot.push(['Acréscimo', p.acrescimo]);
  const wT = 220, wPag = L - wT - 20;
  const hPag = 18 + r.pagamento.reduce((s, l) => s + alt('N', 9, l, wPag - 14, 1) + 5, 0);
  const hTot = 16 + linhasTot.length * 18 + (linhasTot.length ? 12 : 0) + 64;
  quebra(Math.max(hPag, hTot) + 10);
  const xT = M + L - wT;
  doc.rect(xT, y, wT, hTot).fill(preencher(xT, wT));
  let yt = y + 16;
  const sob = C.sobre, sobF = C.sobreFraco;
  for (const [rot, v] of linhasTot) { F('N', 9, sobF); T(rot, xT + 16, yt); F('M', 9, sob); T(v, xT, yt, { width: wT - 16, align: 'right' }); yt += 18; }
  if (linhasTot.length) { doc.save().moveTo(xT + 16, yt + 2).lineTo(xT + wT - 16, yt + 2).lineWidth(0.6).strokeColor(sobF).stroke().restore(); yt += 12; }
  F('B', 8, sobF); T('TOTAL À VISTA NO PIX', xT + 16, yt + 4, { characterSpacing: 1.5 });
  F('B', caber('B', 24, p.total, wT - 32), sob); T(p.total, xT + 16, yt + 20);
  F('B', 9, C.priTxt); T('FORMAS DE PAGAMENTO', M, y, { characterSpacing: 1.5 });
  let yp = y + 18;
  for (const l of r.pagamento) {
    doc.save().rect(M, yp + 3, 5, 5).fill(des).restore();
    F('N', 9, C.txt); doc.text(l, M + 14, yp, { width: wPag - 14, lineGap: 1 }); yp = doc.y + 5;
  }
  y = Math.max(yp, y + hTot) + 24;
  if (temBloco(p.pagamentoQr)) {
    const eb = { fontes: { n: 'N', b: 'B', m: 'M' }, txt: C.txt, sec: C.sec, acento: C.priTxt, linha: C.linha };
    quebra(alturaBloco(doc, p.pagamentoQr!, L, eb) + 10);
    y = desenharBloco(doc, p.pagamentoQr!, M, y, L, eb) + 24;
  }

  // ---------- condições em 2 colunas
  const blocos: [string, string][] = [];
  if (p.prazoEntrega) blocos.push(['Prazo de entrega e instalação', p.prazoEntrega]);
  blocos.push(['Validade da proposta', `Até ${p.validadeAte}.`]);
  if (p.garantia) blocos.push(['Garantia', p.garantia]);
  if (p.observacoes) blocos.push(['Observações', p.observacoes]);
  const bw = (L - 20) / 2;
  for (let k = 0; k < blocos.length; k += 2) {
    const par = blocos.slice(k, k + 2);
    const h = 22 + Math.max(...par.map(([, tx]) => alt('N', 9, tx, bw, 1)));
    quebra(h + 16);
    par.forEach(([t, tx], j) => {
      const x = M + j * (bw + 20);
      doc.save().moveTo(x, y).lineTo(x + bw, y).lineWidth(1.2).strokeColor(des).stroke().restore();
      F('B', 8.5, C.priTxt); T(t.toUpperCase(), x, y + 8, { characterSpacing: 1 });
      F('N', 9, C.txt); doc.text(tx, x, y + 22, { width: bw, lineGap: 1 });
    });
    y += h + 16;
  }
  if (r.garantias.length) {
    quebra(22 + Math.min(r.garantias.length, 3) * 13);
    doc.rect(M, y, L, 16).fill(C.desClaro);
    F('B', 8, C.priTxt); T('GARANTIA POR ITEM', M + 10, y + 5, { characterSpacing: 1 }); y += 22;
    for (const [n, g] of r.garantias) {
      quebra(13);
      F('M', 8.5, C.txt); const wg = doc.widthOfString(g);
      F('N', 8.5, C.sec); T(n, M + 10, y, { width: L - 30 - wg, ellipsis: true });
      F('M', 8.5, C.txt); T(g, M, y, { width: L - 10, align: 'right' }); y += 13;
    }
    y += 10;
  }
  quebra(40);
  F('B', 8.5, C.priTxt); T('AVISOS IMPORTANTES', M, y, { characterSpacing: 1 }); y += 15;
  for (const [f, t] of r.avisos) {
    quebra(alt('N', 8.5, f + t, L) + 4);
    F('S', 8.5, C.txt); doc.text(f, M, y, { continued: true, width: L }); F('N', 8.5, C.sec); doc.text(t); y = doc.y + 4;
  }

  // ---------- rodapé
  const pg = doc.bufferedPageRange();
  for (let k = 0; k < pg.count; k++) {
    doc.switchToPage(pg.start + k);
    doc.rect(0, H - 40, W, 40).fill(preencher(0, W));
    doc.rect(0, H - 40, W, 2).fill(des);
    F('N', 8, C.sobreFraco); T(r.rodape, M, H - 23, { width: L - 100, ellipsis: true });
    F('S', 8, C.sobre); T(`Página ${k + 1} de ${pg.count}`, M, H - 23, { width: L, align: 'right' });
  }
  doc.end();
  return buffer;
}

// ------------------------------------------------------------------ CARTÕES

function gerarCartoes(p: DadosProposta, e: EstiloPdf): Promise<Buffer> {
  const pri = e.corPrincipal, des = e.corDestaque;
  const C = {
    fundo: misturar(pri, '#FFFFFF', 0.955), borda: misturar(pri, '#FFFFFF', 0.86), sombra: misturar(pri, '#FFFFFF', 0.9),
    txt: misturar(pri, '#000000', 0.78), sec: misturar(misturar(pri, '#000000', 0.45), '#888888', 0.55),
    lil: misturar(pri, '#FFFFFF', 0.88), chip: misturar(des, '#FFFFFF', 0.88),
    priTxt: comoTexto(pri), desTxt: comoTexto(des), sep: misturar(des, '#FFFFFF', 0.55),
    sobre: textoSobre(...(e.efeito === 'DEGRADE' ? [pri, des] : [pri])),
  };
  const sobreFraco = misturar(C.sobre, pri, 0.22);
  const { doc, W, H, F, T, alt, caber, buffer } = base(p, C.fundo);
  const preencher = (x: number, y: number, w: number) => (e.efeito === 'DEGRADE' ? doc.linearGradient(x, y, x + w, y).stop(0, pri).stop(1, des) : pri);
  const r = resumo(p);
  const M = 36, L = W - 2 * M, LIM = H - 56;
  let y = 0;
  doc.on('pageAdded', () => { doc.rect(0, 0, W, 6).fill(preencher(0, 0, W)); y = 34; });
  const quebra = (h: number) => { if (y + h > LIM) doc.addPage(); };
  const cartao = (x: number, yy: number, w: number, h: number, raio = 12) => {
    doc.save().roundedRect(x, yy + 1.5, w, h, raio).fill(C.sombra).restore();
    doc.save().roundedRect(x, yy, w, h, raio).fill('#FFFFFF').restore();
    doc.save().roundedRect(x, yy, w, h, raio).lineWidth(0.6).strokeColor(C.borda).stroke().restore();
  };
  const pilula = (txt: string, xDir: number, yy: number, f: Fonte, tam: number, fundo: string | Grad, cor: string, alinhar: 'dir' | 'esq' = 'dir') => {
    F(f, tam, cor); const w = doc.widthOfString(txt) + 2 * Math.max(7, tam);
    const x = alinhar === 'dir' ? xDir - w : xDir; const h = tam + 2 * Math.max(3, tam * 0.55);
    doc.save().roundedRect(x, yy, w, h, h / 2).fill(fundo).restore();
    F(f, tam, cor); T(txt, x, yy + (h - tam) / 2 - 0.3, { width: w, align: 'center' });
    return w;
  };

  // ---------- topo em cartão colorido
  const hTopo = 150;
  doc.save().roundedRect(M, M, L, hTopo, 18).fill(preencher(M, M, L)).restore();
  doc.save().roundedRect(M, M, L, hTopo, 18).clip();
  doc.fillOpacity(0.08).circle(M + L - 40, M + 20, 90).fill(C.sobre).circle(M + L - 140, M + 150, 50).fill(C.sobre);
  doc.restore();
  const sigla = e.sigla || p.loja.nome.slice(0, 3).toUpperCase();
  F('B', 11, C.sobre); T(sigla, M + 24, M + 24, { characterSpacing: 3 });
  const wSig = doc.widthOfString(sigla, { characterSpacing: 3 });
  const resto = p.loja.nome.toUpperCase().startsWith(sigla.toUpperCase()) ? p.loja.nome.slice(sigla.length).trim() : p.loja.nome;
  if (resto) { F('N', 9, sobreFraco); T(resto, M + 30 + wSig, M + 25, { width: L - 260, ellipsis: true }); }
  F('B', 28, C.sobre); T('Proposta', M + 24, M + 54);
  const wProp = doc.widthOfString('Proposta ');
  F('N', 28, sobreFraco); T('comercial', M + 24 + wProp, M + 54);
  F('N', 9, sobreFraco); T(`${r.codigo}  ·  emitida em ${p.data}  ·  vendedor ${p.vendedor}`, M + 24, M + 94, { width: L - 230, ellipsis: true });
  const w1 = pilula(`Válida até ${p.validadeAte}`, M + 24, M + 114, 'S', 8.5, '#FFFFFF', C.priTxt, 'esq');
  if (r.prazoDias) {
    doc.save().fillOpacity(0.2); pilula(`Entrega em ${r.prazoDias} dias úteis`, M + 32 + w1, M + 114, 'S', 8.5, C.sobre, C.sobre, 'esq'); doc.restore();
    F('S', 8.5, C.sobre); const tx = `Entrega em ${r.prazoDias} dias úteis`; const w = doc.widthOfString(tx) + 17;
    T(tx, M + 32 + w1, M + 114 + 4.4, { width: w, align: 'center' });
  }
  F('N', 8, sobreFraco); T('TOTAL À VISTA NO PIX', M, M + 62, { width: L - 24, align: 'right', characterSpacing: 1.5 });
  F('B', caber('B', 22, p.total, 200), C.sobre); T(p.total, M, M + 76, { width: L - 24, align: 'right' });
  y = M + hTopo + 16;

  // ---------- cliente e loja
  const cw = (L - 12) / 2;
  const blocoInfo: [string, string, string[]][] = [
    ['CLIENTE', p.cliente.nome, [p.cliente.telefone, p.cliente.endereco, p.titulo ? `Projeto: ${p.titulo}` : ''].filter(Boolean)],
    ['EMPRESA', p.loja.nome, r.contato],
  ];
  const hInfo = Math.max(...blocoInfo.map(([, t, ls]) => 27 + alt('B', 11, t, cw - 32) + 4 + ls.reduce((s, l) => s + alt('N', 8.2, l, cw - 32) + 1.5, 0) + 12), 82);
  blocoInfo.forEach(([rot, tit, ls], k) => {
    const x = M + k * (cw + 12);
    cartao(x, y, cw, hInfo);
    F('B', 7, C.desTxt); T(rot, x + 16, y + 14, { characterSpacing: 1.6 });
    F('B', 11, C.txt); doc.text(tit, x + 16, y + 27, { width: cw - 32 });
    let yy = doc.y + 4;
    for (const l of ls) { F('N', 8.2, C.sec); doc.text(l, x + 16, yy, { width: cw - 32 }); yy = doc.y + 1.5; }
  });
  y += hInfo + 18;

  // ---------- ambientes e itens em cartões
  const xT = M + 64, xMax = M + L - 16;
  const cfgDet = { tam: 8, alt: 12, gap: 14, rot: C.sec, val: C.txt, sep: C.sep };
  for (const a of p.ambientes) {
    quebra(130);
    doc.save().roundedRect(M, y, 4, 16, 2).fill(preencher(M, y, 4)).restore();
    F('B', 13, C.txt); T(a.nome, M + 12, y + 1, { width: L - 140, ellipsis: true });
    pilula(a.subtotal, M + L, y - 1, 'S', 9, C.lil, C.priTxt);
    y += 28;
    for (const i of a.itens) {
      F('B', 12.5, C.priTxt); const wVal = doc.widthOfString(i.valor);
      const wTit = xMax - xT - wVal - 16;
      const hTit = alt('B', 11, i.titulo, wTit);
      const linhaSub = [i.medidas, pecasTxt(i)].filter(Boolean).join('  ·  ');
      const hDet = detalhes(doc, i.detalhes, xT, 0, xMax, cfgDet, false);
      const hComp = (i.componentes ?? []).reduce((s, c) => s + alt('N', 7.8, `•  ${c.descricao}: ${c.quantidade}`, xMax - xT - 4) + 1, 0);
      const hTopoItem = Math.max(14 + hTit + (linhaSub ? 14 : 0), i.garantia ? 46 : 30, 50);
      const h = hTopoItem + (hDet ? hDet + 2 : 0) + (hComp ? hComp + 4 : 0) + 10;
      quebra(h + 10);
      cartao(M, y, L, h);
      doc.save().roundedRect(M + 14, y + 14, 36, 36, 10).fill(C.chip).restore();
      icone(doc, i.icone, M + 14, y + 14, 36, C.desTxt);
      F('B', 11, C.txt); doc.text(i.titulo, xT, y + 14, { width: wTit });
      if (linhaSub) { F('N', 8.5, C.sec); T(linhaSub, xT, doc.y + 2); }
      F('B', 12.5, C.priTxt); T(i.valor, M, y + 14, { width: L - 16, align: 'right' });
      if (i.garantia) pilula(`Garantia ${i.garantia}`, xMax, y + 31, 'S', 7, C.chip, C.desTxt);
      let yy = detalhes(doc, i.detalhes, xT, y + hTopoItem - 4, xMax, cfgDet, true);
      if (i.componentes?.length) {
        yy += 2;
        for (const c of i.componentes) { F('N', 7.8, C.sec); doc.text(`•  ${c.descricao}: ${c.quantidade}`, xT + 4, yy, { width: xMax - xT - 4 }); yy = doc.y + 1; }
      }
      y += h + 8;
    }
    y += 10;
  }

  // ---------- pagamento + total
  const wR = 200, wP = L - wR - 12;
  const linhasTot: [string, string][] = [];
  if (p.desconto || p.acrescimo) linhasTot.push(['Subtotal', p.subtotal]);
  if (p.desconto) linhasTot.push(['Desconto PIX', p.desconto]);
  if (p.acrescimo) linhasTot.push(['Acréscimo', p.acrescimo]);
  const hP = 40 + r.pagamento.reduce((s, l, k) => s + alt(k === 0 ? 'S' : 'N', 8.8, l, wP - 66) + 8, 0);
  const hTotal = 18 + linhasTot.length * 16 + (linhasTot.length ? 14 : 0) + 66;
  const hR = Math.max(hP, hTotal);
  quebra(hR + 10);
  cartao(M, y, wP, hR);
  F('B', 7, C.desTxt); T('FORMAS DE PAGAMENTO', M + 16, y + 16, { characterSpacing: 1.6 });
  let yp = y + 34;
  const etiqueta = (l: string) => (/pix/i.test(l.slice(0, 18)) ? 'PIX' : /d[ée]bito/i.test(l) ? 'DÉB' : /cr[ée]dito/i.test(l) ? 'CRÉD' : '•');
  r.pagamento.forEach((l, k) => {
    doc.save().roundedRect(M + 16, yp - 2, 26, 14, 4).fill(k === 0 ? des : C.lil).restore();
    F('B', 6, k === 0 ? textoSobre(des) : C.priTxt); T(etiqueta(l), M + 16, yp + 2.5, { width: 26, align: 'center' });
    F(k === 0 ? 'S' : 'N', 8.8, C.txt); doc.text(l, M + 50, yp, { width: wP - 66 }); yp = doc.y + 8;
  });
  const xR = M + wP + 12;
  doc.save().roundedRect(xR, y, wR, hR, 12).fill(preencher(xR, y, wR)).restore();
  let yt = y + 18;
  for (const [rot, v] of linhasTot) { F('N', 8.5, sobreFraco); T(rot, xR + 16, yt); F('M', 8.5, C.sobre); T(v, xR, yt, { width: wR - 16, align: 'right' }); yt += 16; }
  if (linhasTot.length) { doc.save().moveTo(xR + 16, yt + 4).lineTo(xR + wR - 16, yt + 4).lineWidth(0.5).strokeOpacity(0.4).strokeColor(C.sobre).stroke().restore(); yt += 14; }
  F('B', 7.5, sobreFraco); T('TOTAL À VISTA NO PIX', xR + 16, yt, { characterSpacing: 1.5 });
  F('B', caber('B', 22, p.total, wR - 32), C.sobre); T(p.total, xR + 16, yt + 16);
  y += hR + 16;
  if (temBloco(p.pagamentoQr)) {
    const eb = { fontes: { n: 'N', b: 'B', m: 'M' }, txt: C.txt, sec: C.sec, acento: C.desTxt, linha: C.borda };
    quebra(alturaBloco(doc, p.pagamentoQr!, L, eb) + 10);
    y = desenharBloco(doc, p.pagamentoQr!, M, y, L, eb) + 16;
  }

  // ---------- condições em cartões
  const conds: [string, string, string][] = [];
  if (p.prazoEntrega) conds.push(['PRAZO', r.prazoDias ? `${r.prazoDias} dias úteis` : 'Entrega', p.prazoEntrega.replace(/^\d+ dias úteis\s*/, '').replace(/^\(|\)/g, '').replace(/^./, (c) => c.toUpperCase())]);
  conds.push(['VALIDADE', p.validadeAte, 'Depois desta data, preços e prazos podem mudar.']);
  if (p.garantia) conds.push(['GARANTIA', r.garantias.length ? 'Por item' : 'Garantia', p.garantia]);
  if (p.observacoes) conds.push(['OBSERVAÇÕES', 'Importante', p.observacoes]);
  const porLinha = Math.min(conds.length, 3);
  const g = (L - 12 * (porLinha - 1)) / porLinha;
  for (let k = 0; k < conds.length; k += porLinha) {
    const linha = conds.slice(k, k + porLinha);
    const wC = linha.length === porLinha ? g : L;
    const hC = 44 + Math.max(...linha.map(([, , tx]) => alt('N', 7.8, tx, wC - 28, 1))) + 14;
    quebra(hC + 12);
    linha.forEach(([rot, tit, tx], j) => {
      const x = M + j * (g + 12);
      cartao(x, y, wC, hC);
      F('B', 7, C.desTxt); T(rot, x + 14, y + 14, { characterSpacing: 1.6 });
      F('B', 11, C.txt); T(tit, x + 14, y + 27, { width: wC - 28, ellipsis: true });
      F('N', 7.8, C.sec); doc.text(tx, x + 14, y + 44, { width: wC - 28, lineGap: 1 });
    });
    y += hC + 12;
  }

  // ---------- garantias por item + avisos
  const hAvisos = r.avisos.reduce((s, [f, t]) => s + alt('N', 8.3, f + t, L - 46) + 6, 0);
  const hG = 34 + r.garantias.length * 13 + (r.garantias.length ? 8 : 0) + hAvisos + 10;
  quebra(Math.min(hG, LIM - 60));
  const yIni = y;
  const inicioPagina = doc.bufferedPageRange().count;
  cartao(M, y, L, Math.min(hG, LIM - y));
  F('B', 7, C.desTxt); T(r.garantias.length ? 'GARANTIA POR ITEM E AVISOS IMPORTANTES' : 'AVISOS IMPORTANTES', M + 16, y + 16, { characterSpacing: 1.6 });
  let yg = y + 34;
  for (const [n, gar] of r.garantias) {
    F('M', 8.3, C.txt); const wg = doc.widthOfString(gar);
    F('N', 8.3, C.sec); T(n, M + 16, yg, { width: L - 48 - wg, ellipsis: true }); F('M', 8.3, C.txt); T(gar, M, yg, { width: L - 16, align: 'right' }); yg += 13;
  }
  if (r.garantias.length) yg += 8;
  for (const [f, t] of r.avisos) {
    doc.save().circle(M + 20, yg + 4, 2.5).fill(des).restore();
    F('S', 8.3, C.txt); doc.text(f, M + 30, yg, { continued: true, width: L - 46 }); F('N', 8.3, C.sec); doc.text(t); yg = doc.y + 6;
  }
  void yIni; void inicioPagina;

  // ---------- rodapé
  const pg = doc.bufferedPageRange();
  for (let k = 0; k < pg.count; k++) {
    doc.switchToPage(pg.start + k);
    const txt = `${k + 1} de ${pg.count}`;
    F('S', 7.5, C.sobre); const wp = doc.widthOfString(txt) + 18;
    F('N', 7.8, C.sec); T([r.rodape, p.loja.email].filter(Boolean).join('  ·  '), M, H - 30, { width: L - wp - 10, ellipsis: true });
    doc.save().roundedRect(M + L - wp, H - 34, wp, 16, 8).fill(preencher(M + L - wp, H - 34, wp)).restore();
    F('S', 7.5, C.sobre); T(txt, M + L - wp, H - 30, { width: wp, align: 'center' });
  }
  doc.end();
  return buffer;
}
