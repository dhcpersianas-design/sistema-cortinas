import PDFDocument from 'pdfkit';
import { dimensoesDaImagem } from '../empresas/identidade.js';
import type { DadosProposta, ItemProposta } from './proposta.js';
import { alturaBloco, desenharBloco, temBloco } from './proposta-pagamento.js';
import { luminancia, misturar, type EstiloPdf } from './proposta-modelos.js';

/**
 * Layout FORMAL ("Proposta formal", pedido do Gabriel em 10/12/2026): proposta sóbria em faixas cinza e tabelas de
 * linhas finas (cabeçalho em moldura, faixa do número, dados do cliente, PRODUTOS, SERVIÇOS, totais, pagamento,
 * observações e assinatura), com toque de persianas e cortinas: ambiente por linha e descrição do produto
 * (tecido, cor, acionamento, fixação, medidas L x A). Fonte Helvetica (já embutida no PDF, sem arquivo).
 * Segue as regras do PDF do cliente: medidas só quando já vierem liberadas em `medidas`, nunca custo, margem,
 * teto de desconto nem avisos internos. Tabela de preço, cálculo e permissões não são tocados aqui.
 */
const F = { n: 'Helvetica', b: 'Helvetica-Bold', i: 'Helvetica-Oblique' } as const;
const FAIXA = '#E7E7E7', FIO = '#CFCFCF', TXT = '#1A1A1A', CZ = '#5C5C5C';

/** "R$ 4.180,00" -> 4180 (itens vêm formatados; só usado para o valor unitário = total da linha / peças). */
const numero = (s: string) => Number(s.replace(/[^\d,-]/g, '').replace(/\./g, '').replace(',', '.')) || 0;
const br = (v: number) => v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d),)/g, '.');
const dinheiro = (v: number) => `R$ ${br(v)}`;
const sobre = (f: string) => (luminancia(f) > 0.45 ? '#1A1A1A' : '#FFFFFF');

type Linha = { nome: string; sub: string; desc: string; und: string; qtd: number; unit: number; total: number; garantia: string };

function descricao(it: ItemProposta): string {
  const g = (re: RegExp) => it.detalhes.find((d) => re.test(d.rotulo))?.valor;
  const partes = [g(/^tecido/i), g(/^forro/i), g(/^cor/i), g(/^abertura/i), g(/^barra/i), g(/^acionamento/i), g(/^fixa/i), g(/^acabamento/i)].filter(Boolean) as string[];
  const medidas = it.medidas ? `(${it.medidas.replace(/\s*\(\s*L\s*[×x]\s*A\s*\)\s*$/i, '')} Larg. × Alt.)` : '';
  return [partes.join(' · '), medidas].filter(Boolean).join(' ');
}

export function gerarFormal(p: DadosProposta, e: EstiloPdf): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4', margin: 0, bufferPages: true, compress: true,
    info: { Title: `Proposta ${p.codigo}${p.versao > 1 ? ` v${p.versao}` : ''}`, Author: p.loja.nome },
  });
  const buffer = new Promise<Buffer>((ok, falha) => {
    const partes: Buffer[] = [];
    doc.on('data', (b: Buffer) => partes.push(b)); doc.on('end', () => ok(Buffer.concat(partes))); doc.on('error', falha);
  });
  const W = doc.page.width, H = doc.page.height;
  const ML = 40, MR = W - 40, CW = MR - ML, LIM = H - 50;
  const pri = e.corPrincipal, des = e.corDestaque;
  const corTitulo = luminancia(pri) > 0.3 ? misturar(pri, '#000000', 0.45) : pri;
  let y = 40;

  const t = (s: string, x: number, yy: number, f: keyof typeof F, tam: number, cor = TXT, o: PDFKit.Mixins.TextOptions = {}) => { doc.font(F[f]).fontSize(tam).fillColor(cor).text(s, x, yy, { lineBreak: false, ...o }); };
  const alt = (s: string, f: keyof typeof F, tam: number, w: number) => { doc.font(F[f]).fontSize(tam); return doc.heightOfString(s, { width: w }); };
  const quebrado = (s: string, x: number, yy: number, f: keyof typeof F, tam: number, cor: string, w: number, o: PDFKit.Mixins.TextOptions = {}) => { doc.font(F[f]).fontSize(tam).fillColor(cor).text(s, x, yy, { width: w, ...o }); };
  const retangulo = (x: number, yy: number, w: number, h: number, fill?: string, linha?: string) => {
    doc.save().rect(x, yy, w, h);
    if (fill && linha) doc.fillAndStroke(fill, linha); else if (fill) doc.fill(fill); else doc.lineWidth(0.7).stroke(linha ?? FIO);
    doc.restore();
  };
  const hl = (yy: number, x0 = ML, x1 = MR) => doc.save().moveTo(x0, yy).lineTo(x1, yy).lineWidth(0.6).strokeColor(FIO).stroke().restore();
  const garantir = (h: number) => { if (y + h > LIM) { doc.addPage(); y = 40; return true; } return false; };
  const faixaTitulo = (s: string, minimo = 60) => { garantir(minimo); retangulo(ML, y, CW, 20, FAIXA, FIO); t(s, ML + 6, y + 6, 'b', 9.5, TXT); y += 20; };

  // ---------- cabeçalho em moldura: logo | dados da empresa | contato
  const HC = 84;
  retangulo(ML, y, CW, HC, undefined, FIO);
  const LOGO = 66;
  let logoOk = false;
  if (p.loja.logo) {
    try {
      const img = dimensoesDaImagem(p.loja.logo);
      if (!img?.width || !img?.height) throw new Error('logo ilegível');
      const esc = Math.min(LOGO / img.width, LOGO / img.height);
      doc.image(p.loja.logo, ML + 18 + (LOGO - img.width * esc) / 2, y + (HC - img.height * esc) / 2, { width: img.width * esc });
      logoOk = true;
    } catch { /* imagem inválida: usa o selo */ }
  }
  if (!logoOk) {
    retangulo(ML + 18, y + 9, LOGO, LOGO, pri);
    const sigla = e.sigla || p.loja.nome.slice(0, 3).toUpperCase();
    let z = 20; doc.font(F.b); while (z > 8 && doc.fontSize(z).widthOfString(sigla) > LOGO - 8) z -= 1;
    t(sigla, ML + 18, y + 9 + (LOGO - z) / 2 - 1, 'b', z, sobre(pri), { width: LOGO, align: 'center' });
  }
  const xe = ML + 18 + LOGO + 22, we = 205;
  t(p.loja.nome.toUpperCase(), xe, y + 20, 'b', 12, TXT, { width: we, ellipsis: true });
  let ye = y + 36;
  if (p.loja.cnpj) { t(`CNPJ: ${p.loja.cnpj}`, xe, ye, 'n', 8.2, TXT, { width: we }); ye += 11; }
  if (p.loja.instagram) { t(p.loja.instagram, xe, ye, 'n', 8.2, TXT, { width: we, ellipsis: true }); }
  const xc = MR - 14 - 170;
  let yc = y + 20;
  for (const s of [p.loja.telefone, p.loja.email]) { if (s) { t(s, xc, yc, 'b', 8.6, TXT, { width: 170, align: 'right', ellipsis: true }); yc += 12; } }
  t('Vendedor: ', xc, yc, 'n', 8.6, TXT, { width: 170 - doc.font(F.b).fontSize(8.6).widthOfString(p.vendedor), align: 'right' });
  t(p.vendedor, MR - 14 - doc.font(F.b).fontSize(8.6).widthOfString(p.vendedor), yc, 'b', 8.6, TXT);
  y += HC + 8;

  // ---------- faixa do número e data (+ filete da cor da empresa)
  retangulo(ML, y, CW, 26, FAIXA, FIO);
  doc.save().rect(ML, y, 4, 26).fill(des).restore();
  t(`ORÇAMENTO Nº ${p.codigo}${p.versao > 1 ? ` v${p.versao}` : ''}`, ML, y + 7, 'b', 13, TXT, { width: CW, align: 'center' });
  t(p.data, MR - 120, y + 7, 'b', 11, TXT, { width: 112, align: 'right' });
  y += 34;

  // ---------- apresentação
  const nomeObra = p.titulo ? ` (${p.titulo})` : '';
  const intro = `Apresentamos abaixo a nossa proposta comercial detalhada para o projeto de cortinas e persianas sob medida${nomeObra}, desenvolvida para garantir o máximo de exclusividade, qualidade e harmonia para o seu ambiente.`;
  quebrado(intro, ML, y, 'n', 9.5, TXT, CW); y += alt(intro, 'n', 9.5, CW) + 10;

  // ---------- previsão de entrega e validade
  if (p.prazoEntrega) {
    const txt = `PREVISÃO DE ENTREGA: ${p.prazoEntrega}`;
    const h = Math.max(20, alt(txt, 'b', 9, CW - 12) + 10);
    retangulo(ML, y, CW, h, FAIXA, FIO); quebrado(txt, ML + 6, y + 6, 'b', 9, TXT, CW - 12); y += h + 8;
  }

  // ---------- dados do cliente (tabela de 4 colunas)
  faixaTitulo('DADOS DO CLIENTE');
  const c1 = 62, c2 = CW / 2 - 62, c3 = 74, c4 = CW / 2 - 74;
  const parLinha = (r1: string, v1: string, r2: string, v2: string) => {
    const h = Math.max(19, alt(v1, 'n', 9, c2 - 10) + 9, alt(v2, 'n', 9, c4 - 10) + 9);
    garantir(h);
    retangulo(ML, y, c1, h, undefined, FIO); retangulo(ML + c1, y, c2, h, undefined, FIO);
    retangulo(ML + c1 + c2, y, c3, h, undefined, FIO); retangulo(ML + c1 + c2 + c3, y, c4, h, undefined, FIO);
    t(r1, ML + 5, y + 5.5, 'b', 9); quebrado(v1, ML + c1 + 5, y + 5.5, 'n', 9, TXT, c2 - 10);
    t(r2, ML + c1 + c2 + 5, y + 5.5, 'b', 9); quebrado(v2, ML + c1 + c2 + c3 + 5, y + 5.5, 'n', 9, TXT, c4 - 10);
    y += h;
  };
  parLinha('Cliente:', p.cliente.nome, 'Telefone:', p.cliente.telefone || '');
  const hEnd = Math.max(19, alt(p.cliente.endereco || '-', 'n', 9, CW - c1 - 10) + 9);
  retangulo(ML, y, c1, hEnd, undefined, FIO); retangulo(ML + c1, y, CW - c1, hEnd, undefined, FIO);
  t('Endereço:', ML + 5, y + 5.5, 'b', 9); quebrado(p.cliente.endereco || '-', ML + c1 + 5, y + 5.5, 'n', 9, TXT, CW - c1 - 10); y += hEnd;
  parLinha('Vendedor:', p.vendedor, 'Validade:', p.validadeAte);
  y += 12;

  // ---------- PRODUTOS e SERVIÇOS
  const produtos: Linha[] = [], servicos: Linha[] = [];
  let pecasComInstalacao = 0;
  for (const a of p.ambientes) {
    for (const it of a.itens) {
      const valor = numero(it.valor);
      if (it.icone === 'SERVICO') {
        const extra = it.detalhes.map((d) => (d.valor === 'Incluso' ? d.rotulo : `${d.rotulo}: ${d.valor}`)).join(' · ');
        servicos.push({ nome: it.titulo, sub: a.nome, desc: extra, und: 'SV', qtd: 1, unit: valor, total: valor, garantia: '' });
        continue;
      }
      const q = Math.max(1, it.pecas || 1);
      if (it.detalhes.some((d) => /^instala/i.test(d.rotulo))) pecasComInstalacao += q;
      produtos.push({ nome: it.titulo, sub: a.nome, desc: descricao(it), und: q > 0 ? 'PÇ' : 'UN', qtd: q, unit: valor / q, total: valor, garantia: it.garantia });
    }
  }
  const cI = 36, cU = 36, cQ = 40, cV = 76, cS = 82, cN = CW - cI - cU - cQ - cV - cS;
  const colX = [ML, ML + cI, ML + cI + cN, ML + cI + cN + cU, ML + cI + cN + cU + cQ, ML + cI + cN + cU + cQ + cV];
  const colW = [cI, cN, cU, cQ, cV, cS];
  const cab = (comUnd: boolean) => {
    const rot = ['ITEM', 'NOME', comUnd ? 'UND.' : '', 'QTD.', 'VR. UNIT.', 'SUBTOTAL'];
    rot.forEach((r, i) => { retangulo(colX[i]!, y, colW[i]!, 20, undefined, FIO); if (r) t(r, colX[i]! + (i < 2 ? 5 : 0), y + 6, 'b', 9, TXT, i < 2 ? {} : { width: colW[i]! - 6, align: 'right' }); });
    y += 20;
  };
  const tabela = (titulo: string, linhas: Linha[], comUnd: boolean) => {
    faixaTitulo(titulo, 130); cab(comUnd);
    linhas.forEach((l, k) => {
      const wn = cN - 10;
      const hSub = alt(l.sub.toUpperCase(), 'b', 6.8, wn) + 2;
      const hNome = alt(l.nome, 'b', 9, wn);
      const hDesc = l.desc ? alt(l.desc, 'i', 8, wn) + 1 : 0;
      const hGar = l.garantia ? alt(`Garantia: ${l.garantia}`, 'n', 7.4, wn) + 1 : 0;
      const h = hSub + hNome + hDesc + hGar + 10;
      if (garantir(h + 40)) { faixaTitulo(`${titulo} (continuação)`); cab(comUnd); }
      colX.forEach((x, i) => retangulo(x, y, colW[i]!, h, undefined, FIO));
      const ym = y + h / 2 - 4.5;
      t(String(k + 1), colX[0]! + 5, ym, 'n', 9);
      let yy = y + 5;
      t(l.sub.toUpperCase(), colX[1]! + 5, yy, 'b', 6.8, des === '#FFFFFF' ? CZ : misturar(des, '#000000', 0.25), { width: wn, characterSpacing: 0.6, ellipsis: true }); yy += hSub;
      quebrado(l.nome, colX[1]! + 5, yy, 'b', 9, TXT, wn); yy += hNome;
      if (l.desc) { quebrado(l.desc, colX[1]! + 5, yy, 'i', 8, CZ, wn); yy += hDesc; }
      if (l.garantia) quebrado(`Garantia: ${l.garantia}`, colX[1]! + 5, yy, 'n', 7.4, CZ, wn);
      if (comUnd) t(l.und, colX[2]!, ym, 'n', 9, TXT, { width: colW[2]!, align: 'center' });
      t(br(l.qtd).replace(/,00$/, ',00'), colX[3]!, ym, 'n', 9, TXT, { width: colW[3]! - 6, align: 'right' });
      const incl = l.total === 0 && l.unit === 0;
      t(incl ? '—' : br(l.unit), colX[4]!, ym, 'n', 9, TXT, { width: colW[4]! - 6, align: 'right' });
      t(incl ? 'Incluso' : br(l.total), colX[5]!, ym, 'n', 9, TXT, { width: colW[5]! - 6, align: 'right' });
      y += h;
    });
    garantir(24);
    const qt = linhas.reduce((s, l) => s + l.qtd, 0), tot = linhas.reduce((s, l) => s + l.total, 0);
    retangulo(ML, y, CW, 20, FAIXA, FIO);
    t('TOTAL', ML + 5, y + 6, 'b', 9);
    t(br(qt), colX[3]!, y + 6, 'b', 9, TXT, { width: colW[3]! - 6, align: 'right' });
    t(tot > 0 ? br(tot) : 'Incluso', colX[5]!, y + 6, 'b', 9, TXT, { width: colW[5]! - 6, align: 'right' });
    y += 30;
    return tot;
  };
  const totProd = tabela('PRODUTOS', produtos, true);
  // Instalação já inclusa no valor das peças: aparece em SERVIÇOS como informação (sem somar de novo).
  const incluidos: Linha[] = pecasComInstalacao > 0
    ? [{ nome: 'Instalação profissional', sub: 'Todos os ambientes', desc: 'Inclusa no valor dos produtos.', und: 'PÇ', qtd: pecasComInstalacao, unit: 0, total: 0, garantia: '' }]
    : [];
  const totServ = servicos.length || incluidos.length ? tabela('SERVIÇOS', [...servicos, ...incluidos], false) : 0;

  // ---------- totais em faixas
  garantir(110);
  const linhasTot: [string, string][] = [['PRODUTOS', dinheiro(totProd).replace('R$ ', '')], ['SERVIÇOS', totServ > 0 ? dinheiro(totServ).replace('R$ ', '') : 'Incluso nos produtos']];
  if (p.desconto) linhasTot.push(['DESCONTO', p.desconto.replace(/^- ?/, '- ')]);
  if (p.acrescimo) linhasTot.push(['ACRÉSCIMO', p.acrescimo]);
  for (const [r, v] of linhasTot) { retangulo(ML, y, CW, 15, FAIXA, FIO); t(`${r}: ${v}`, ML, y + 4, 'b', 9, TXT, { width: CW - 6, align: 'right' }); y += 15; }
  retangulo(ML, y, CW, 20, FAIXA, FIO);
  doc.save().rect(ML, y, 4, 20).fill(des).restore();
  t(`TOTAL: ${p.total}`, ML, y + 5.5, 'b', 11, corTitulo, { width: CW - 6, align: 'right' });
  y += 32;
  if (temBloco(p.pagamentoQr)) {
    const eb = { fontes: { n: F.n, b: F.b, m: 'Courier' }, txt: TXT, sec: CZ, acento: corTitulo, linha: FIO };
    garantir(alturaBloco(doc, p.pagamentoQr!, CW, eb) + 10);
    y = desenharBloco(doc, p.pagamentoQr!, ML, y, CW, eb) + 14;
  }

  // ---------- dados do pagamento (forma | condição)
  const pag = (p.linhasPagamento?.length ? p.linhasPagamento : [p.condicoesPagamento].filter(Boolean)).map((s) => {
    const k = s.indexOf(': ');
    return k > 0 ? [s.slice(0, k), s.slice(k + 2)] as const : [s, ''] as const;
  });
  if (pag.length) {
    faixaTitulo('DADOS DO PAGAMENTO');
    const w1 = 170, w2 = CW - w1;
    retangulo(ML, y, w1, 20, undefined, FIO); retangulo(ML + w1, y, w2, 20, undefined, FIO);
    t('FORMA DE PAGAMENTO', ML + 5, y + 6, 'b', 9); t('CONDIÇÃO', ML + w1 + 5, y + 6, 'b', 9); y += 20;
    for (const [forma, cond] of pag) {
      const h = Math.max(19, alt(cond, 'n', 9, w2 - 10) + 9, alt(forma, 'n', 9, w1 - 10) + 9);
      garantir(h);
      retangulo(ML, y, w1, h, undefined, FIO); retangulo(ML + w1, y, w2, h, undefined, FIO);
      quebrado(forma, ML + 5, y + 5.5, 'n', 9, TXT, w1 - 10); quebrado(cond, ML + w1 + 5, y + 5.5, 'n', 9, TXT, w2 - 10);
      y += h;
    }
    y += 12;
  }

  // ---------- observações
  const obs = [
    p.garantia,
    p.observacoes,
    p.avisoConferencia ? 'Valores sujeitos à conferência técnica das medidas no local, antes da produção.' : null,
    'O início da produção está condicionado à confirmação do pagamento do sinal ou à aprovação formal desta proposta.',
    `Proposta válida até ${p.validadeAte}. Depois dessa data, preços e prazos podem mudar.`,
  ].filter(Boolean) as string[];
  faixaTitulo('OBSERVAÇÕES');
  y += 5;
  for (const s of obs) { const h = alt(s, 'n', 9, CW) + 3; garantir(h + 4); quebrado(s, ML, y, 'n', 9, TXT, CW); y += h; }
  y += 14;

  // ---------- assinatura do cliente
  garantir(70);
  const ay = Math.max(y, Math.min(H - 110, y + 10));
  retangulo(ML, ay, CW, 62, undefined, '#1A1A1A');
  doc.save().moveTo(ML + 70, ay + 36).lineTo(MR - 70, ay + 36).lineWidth(0.6).strokeColor(TXT).stroke().restore();
  t('Assinatura do cliente', ML, ay + 42, 'n', 9, TXT, { width: CW, align: 'center' });

  doc.end();
  return buffer;
}
