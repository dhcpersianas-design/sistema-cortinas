import PDFDocument from 'pdfkit';
import { PNG } from 'pngjs';
import { fileURLToPath } from 'node:url';
import { dimensoesDaImagem } from '../empresas/identidade.js';
import type { DadosProposta, ItemProposta } from './proposta.js';
import { alturaBloco, desenharBloco, temBloco } from './proposta-pagamento.js';
import { luminancia, misturar, type EstiloPdf } from './proposta-modelos.js';

/**
 * Layout PREMIUM ("Proposta Premium", pedido do Gabriel em 10/12/2026): cabeçalho com logo, nome e contatos da
 * empresa, "ORÇAMENTO / PROPOSTA COMERCIAL" à direita, dados do cliente, tabela de itens (ambiente, produto,
 * tecido/acabamento, medidas, m², qtd, unitário, total), condições de pagamento e garantia, resumo financeiro,
 * termo de aceite com duas assinaturas e rodapé com paginação.
 * Só duas cores (principal = cabeçalhos e total; destaque = filetes dourados e valor do total): o fundo claro e as
 * bordas saem da principal. Campos que o sistema não tem (CPF, e-mail, tipo de imóvel) somem quando vazios.
 * Segue as regras do PDF do cliente: medidas só quando já vierem liberadas em `medidas`; nunca custo, margem, teto
 * de desconto nem avisos internos. Cálculo, tabelas de preço e permissões não são tocados aqui.
 */
const FONTES = fileURLToPath(new URL('../../assets/fontes/', import.meta.url));
const FT = { M: `${FONTES}JetBrainsMono-Regular.ttf`, I: `${FONTES}Inter-Regular.otf`, IM: `${FONTES}Inter-Medium.otf`, IB: `${FONTES}Inter-SemiBold.otf` } as const;
const TXT = '#1F2430', CZ = '#5B6272';

const numero = (s: string) => Number(s.replace(/[^\d,-]/g, '').replace(/\./g, '').replace(',', '.')) || 0;
const br = (v: number) => v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d),)/g, '.');
const rs = (v: number) => `R$ ${br(v)}`;
const sobre = (f: string) => (luminancia(f) > 0.45 ? '#1F2430' : '#FFFFFF');

type Linha = { amb: string; prod: string; tec: string; med: string; m2: string; qtd: number; unit: number; total: number; incluso?: boolean };

const medidasLimpas = (m: string) => m.replace(/\s*\(\s*L\s*[×x]\s*A\s*\)\s*$/i, '').trim();
function m2Da(m: string): string {
  const n = medidasLimpas(m).match(/([\d.,]+)\s*[×x]\s*([\d.,]+)/);
  if (!n) return '—';
  const v = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));
  const area = v(n[1]!) * v(n[2]!);
  return area > 0 ? `${br(area)} m²` : '—';
}
function acabamento(it: ItemProposta): string {
  const g = (re: RegExp) => it.detalhes.find((d) => re.test(d.rotulo))?.valor;
  return [g(/^tecido/i), g(/^forro/i), g(/^cor/i), g(/^abertura/i), g(/^barra/i), g(/^acionamento/i), g(/^fixa/i), g(/^acabamento/i)].filter(Boolean).join(' / ');
}

/**
 * Logo PNG com fundo chapado (os 4 cantos iguais e opacos): o fundo vira transparente para a logo se fundir à faixa do topo,
 * qualquer que seja a cor de fundo escolhida. PNG com transparência, JPEG ou outro caso: devolve o arquivo como veio.
 */
function semFundo(b: Buffer): Buffer {
  try {
    const png = PNG.sync.read(b);
    const { width: w, height: h, data: d } = png;
    const px = (x: number, y: number) => { const i = (y * w + x) * 4; return [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!]; };
    const cantos = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
    const [r0, g0, b0, a0] = cantos[0]!;
    if (a0! < 250 || cantos.some((c) => c.some((v, k) => Math.abs(v - cantos[0]![k]!) > 3))) return b;
    for (let i = 0; i < d.length; i += 4) {
      const dist = Math.max(Math.abs(d[i]! - r0!), Math.abs(d[i + 1]! - g0!), Math.abs(d[i + 2]! - b0!));
      if (dist <= 6) d[i + 3] = 0; else if (dist < 40) d[i + 3] = Math.round(255 * ((dist - 6) / 34));
    }
    return PNG.sync.write(png);
  } catch { return b; }
}

export function gerarPremium(p: DadosProposta, e: EstiloPdf): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4', margin: 0, bufferPages: true, compress: true,
    info: { Title: `Orçamento ${p.codigo}${p.versao > 1 ? ` v${p.versao}` : ''}`, Author: p.loja.nome },
  });
  for (const [k, f] of Object.entries(FT)) doc.registerFont(k, f);
  const buffer = new Promise<Buffer>((ok, falha) => {
    const partes: Buffer[] = [];
    doc.on('data', (b: Buffer) => partes.push(b)); doc.on('end', () => ok(Buffer.concat(partes))); doc.on('error', falha);
  });
  const W = doc.page.width, H = doc.page.height;
  const ML = 40, MR = W - 40, CW = MR - ML, LIM = H - 48;
  const pri = e.corPrincipal, des = e.corDestaque;
  // Cores: principal (barras, selo e total), destaque (filetes), escura (cabeçalho da tabela, título e termo) e fundo
  // (faixa do topo e caixas). Escura e fundo vazios = calculadas a partir da principal (visual azul-marinho e dourado).
  const escura = e.corEscura || pri;
  const claro = e.corFundo || misturar(pri, '#FFFFFF', 0.94);               // fundo das faixas e caixas
  const fundoPagina = e.corFundo ? misturar(e.corFundo, '#FFFFFF', 0.6) : '#FFFFFF';
  const fio = e.corFundo ? misturar(e.corFundo, '#000000', 0.13) : misturar(pri, '#FFFFFF', 0.75); // bordas
  const sobreEscura = sobre(escura);
  const termoBarra = !!e.corEscura && e.corEscura.toUpperCase() !== pri.toUpperCase();
  const sobrePri = sobre(pri);
  // Cor do valor do total: o destaque, se ler bem sobre a cor principal; senão branco/preto.
  const valorTotal = Math.abs(luminancia(des) - luminancia(pri)) > 0.25 ? des : sobrePri;
  const grad = e.efeito === 'DEGRADE';
  let y = 0;

  const t = (s: string, x: number, yy: number, f: keyof typeof FT, tam: number, cor = TXT, o: PDFKit.Mixins.TextOptions = {}) => { doc.font(f).fontSize(tam).fillColor(cor).text(s, x, yy, { lineBreak: false, ...o }); };
  const alt = (s: string, f: keyof typeof FT, tam: number, w: number) => { doc.font(f).fontSize(tam); return doc.heightOfString(s, { width: w }); };
  const par = (s: string, x: number, yy: number, f: keyof typeof FT, tam: number, cor: string, w: number, o: PDFKit.Mixins.TextOptions = {}) => { doc.font(f).fontSize(tam).fillColor(cor).text(s, x, yy, { width: w, ...o }); };
  const preenchePri = (x: number, yy: number, w: number, h: number) => {
    if (grad) { const g = doc.linearGradient(x, yy, x + w, yy); g.stop(0, pri).stop(1, misturar(pri, des, 0.4)); doc.fill(g); } else doc.fill(pri);
  };
  /** Barra de título arredondada na cor principal, com filete de destaque embaixo. */
  const barra = (s: string, x: number, yy: number, w: number, h = 24) => {
    doc.save().roundedRect(x, yy, w, h, 5); preenchePri(x, yy, w, h); doc.restore();
    doc.save().roundedRect(x, yy, w, h, 5).clip().rect(x, yy + h - 2.4, w, 2.4).fill(des).restore();
    t(s, x + 12, yy + (h - 2.4) / 2 - 5, 'IB', 10.5, sobrePri, { width: w - 20, characterSpacing: 0.2 });
  };
  const caixa = (x: number, yy: number, w: number, h: number, fundo = '#FFFFFF') => {
    doc.save().roundedRect(x, yy, w, h, 6).fillAndStroke(fundo, fio).restore();
  };
  const fundo = () => { if (fundoPagina !== '#FFFFFF') doc.save().rect(0, 0, W, H).fill(fundoPagina).restore(); };
  const novaPagina = () => {
    doc.addPage(); y = 0; fundo();
    // cabeçalho compacto nas páginas seguintes
    doc.save().rect(0, 0, W, 44).fill(claro).restore();
    doc.save().rect(0, 44, W, 1.6).fill(des).restore();
    t(p.loja.nome.toUpperCase(), ML, 17, 'IB', 11, escura, { width: 300, ellipsis: true });
    t(`ORÇAMENTO Nº ${p.codigo}${p.versao > 1 ? ` v${p.versao}` : ''}`, MR - 240, 17, 'IB', 10, escura, { width: 240, align: 'right' });
    y = 62;
  };
  const garantir = (h: number) => { if (y + h > LIM) { novaPagina(); return true; } return false; };

  // ================= CABEÇALHO (página 1)
  fundo();
  const HC = 112;
  doc.save().rect(0, 0, W, HC).fill(claro).restore();
  doc.save().rect(0, HC, W, 2.4).fill(des).restore();
  // ornamento central sobre o filete: dois traços duplos e um losango
  const cx = W / 2;
  doc.save().rect(cx - 42, HC - 7, 82, 16).fill(fundoPagina).restore();
  doc.save().lineWidth(0.9).strokeColor(des);
  for (const dy of [-2, 1.2]) { doc.moveTo(cx - 62, HC + dy + 0.5).lineTo(cx - 14, HC + dy + 0.5).stroke(); doc.moveTo(cx + 14, HC + dy + 0.5).lineTo(cx + 62, HC + dy + 0.5).stroke(); }
  doc.restore();
  // folha no centro
  doc.save().lineWidth(0.9).strokeColor(des)
    .moveTo(cx - 5, HC + 7).bezierCurveTo(cx - 8, HC - 3, cx, HC - 8, cx + 7, HC - 6).bezierCurveTo(cx + 8, HC + 3, cx + 2, HC + 8, cx - 5, HC + 7).stroke()
    .moveTo(cx - 6, HC + 8).lineTo(cx + 3, HC - 2).stroke().restore();

  // logo: símbolo (cabe em 64 x 64, nome ao lado) ou logo horizontal já com o nome (até 232 x 64, sem repetir o nome)
  const LH = 62;
  let xLogo = ML, larguraLogo = 0, logoTemNome = false;
  if (p.loja.logo) {
    try {
      const img = dimensoesDaImagem(p.loja.logo);
      if (!img?.width || !img?.height) throw new Error('logo ilegível');
      logoTemNome = img.width / img.height > 2.2;
      const maxW = logoTemNome ? 232 : 84;
      const esc = Math.min(maxW / img.width, LH / img.height);
      larguraLogo = img.width * esc;
      doc.image(semFundo(p.loja.logo), xLogo, 18 + (LH - img.height * esc) / 2, { width: larguraLogo });
    } catch { larguraLogo = 0; logoTemNome = false; }
  }
  if (!larguraLogo) {
    // sem logo: selo com as letras da empresa
    doc.save().roundedRect(ML, 20, 58, 58, 6).fill(pri).restore();
    const sigla = e.sigla || p.loja.nome.slice(0, 3).toUpperCase();
    let z = 20; doc.font('IB'); while (z > 8 && doc.fontSize(z).widthOfString(sigla) > 50) z -= 1;
    t(sigla, ML, 20 + (58 - z) / 2 - 1, 'IB', z, sobrePri, { width: 58, align: 'center' });
    larguraLogo = 58;
  }
  const xNome = ML + larguraLogo + 14, wNome = 330 - larguraLogo;
  if (!logoTemNome) {
    let z = 24; doc.font('IB'); const nome = p.loja.nome.toUpperCase();
    while (z > 12 && doc.fontSize(z).widthOfString(nome) > wNome) z -= 1;
    t(nome, xNome, 18 + (LH - z) / 2 - 2, 'IB', z, escura, { width: wNome + 10, ellipsis: true });
  }
  // contatos (1ª linha: telefone • e-mail • site; 2ª: endereço) — só o que a empresa tem cadastrado
  const contatos = [p.loja.telefone, p.loja.email, p.loja.site].filter(Boolean).join('   •   ');
  const WC = 330;
  let yc = 86;
  const cabe = (s: string) => { let z = 8.6; doc.font('I'); while (z > 6.5 && doc.fontSize(z).widthOfString(s) > WC) z -= 0.2; return z; };
  if (contatos) {
    // separadores (•) na cor de destaque
    const z = cabe(contatos); let xx = ML;
    [p.loja.telefone, p.loja.email, p.loja.site].filter(Boolean).forEach((c2, k) => {
      if (k) { t('•', xx + 7, yc, 'I', z, des, { lineBreak: false }); xx += 21; }
      t(c2!, xx, yc, 'I', z, TXT, { lineBreak: false }); xx += doc.font('I').fontSize(z).widthOfString(c2!);
    });
    yc += 12;
  }
  if (p.loja.endereco) t(p.loja.endereco, ML, yc, 'I', cabe(p.loja.endereco), TXT, { lineBreak: false });

  // direita: ORÇAMENTO, pílula, número, data/validade, consultor
  t('ORÇAMENTO', MR - 220, 18, 'IB', 24, escura, { width: 220, align: 'right' });
  const pw = 118, ph = 17;
  doc.save().roundedRect(MR - pw, 49, pw, ph, 4); preenchePri(MR - pw, 49, pw, ph); doc.restore();
  t('PROPOSTA COMERCIAL', MR - pw, 49 + 4.6, 'IB', 7.6, sobrePri, { width: pw, align: 'center', characterSpacing: 0.3 });
  t(`Nº ${p.codigo}${p.versao > 1 ? ` v${p.versao}` : ''}`, MR - 220, 73, 'IB', 11.5, escura, { width: 220, align: 'right' });
  t(`Data: ${p.data}   |   Validade: ${p.validadeAte}`, MR - 220, 89, 'I', 8.4, TXT, { width: 220, align: 'right' });
  if (p.vendedor) t(`Consultor: ${p.vendedor}`, MR - 220, 100, 'I', 8.4, TXT, { width: 220, align: 'right' });
  y = HC + 20;

  // ================= DADOS DO CLIENTE
  const c = p.cliente;
  const esq: [string, string][] = ([['Cliente', c.nome], ['CPF/CNPJ', c.cpfCnpj ?? ''], ['Endereço', c.endereco], ['Telefone', c.telefone]] as [string, string][]).filter(([, v]) => v);
  const dir: [string, string][] = ([['E-mail', c.email ?? ''], ['Tipo de imóvel', c.tipoImovel ?? ''], ['Medidas', p.medidasConferidas === undefined ? '' : p.medidasConferidas ? 'Confirmadas em visita técnica' : 'A conferir no local, antes da produção'], ['Projeto', p.titulo ?? '']] as [string, string][]).filter(([, v]) => v);
  const colunas = dir.length ? 2 : 1;
  const wCol = colunas === 2 ? CW / 2 - 24 : CW - 24;
  const campo = (r: string, v: string) => alt(`${r}: ${v}`, 'I', 9, wCol) + 4;
  const hCol = (l: [string, string][]) => l.reduce((s, [r, v]) => s + campo(r, v), 0);
  const hCli = Math.max(hCol(esq), colunas === 2 ? hCol(dir) : 0) + 20;
  garantir(24 + hCli + 20);
  barra('DADOS DO CLIENTE', ML, y, CW); y += 24;
  caixa(ML, y + 0.5, CW, hCli, fundoPagina); // moldura (a barra cobre o topo)
  const desenhaCampos = (l: [string, string][], x: number) => {
    let yy = y + 12;
    for (const [r, v] of l) {
      doc.font('IB').fontSize(9).fillColor(TXT).text(`${r}: `, x, yy, { width: wCol, continued: true, lineBreak: true });
      doc.font('I').fontSize(9).fillColor(TXT).text(v);
      yy += campo(r, v);
    }
  };
  desenhaCampos(esq, ML + 14);
  if (colunas === 2) { doc.save().moveTo(ML + CW / 2 - 4, y + 12).lineTo(ML + CW / 2 - 4, y + hCli - 12).lineWidth(0.8).strokeColor(fio).stroke().restore(); desenhaCampos(dir, ML + CW / 2 + 10); }
  y += hCli + 14;

  // ================= TABELA DE ITENS
  const produtos: Linha[] = [], servicos: Linha[] = [];
  let pecasComInstalacao = 0;
  for (const a of p.ambientes) {
    for (const it of a.itens) {
      const valor = numero(it.valor);
      if (it.icone === 'SERVICO') {
        const extra = it.detalhes.map((d) => (d.valor === 'Incluso' ? d.rotulo : `${d.rotulo}: ${d.valor}`)).join(' · ');
        servicos.push({ amb: 'Serviços', prod: it.titulo, tec: extra, med: '—', m2: '—', qtd: 1, unit: valor, total: valor });
        continue;
      }
      const q = Math.max(1, it.pecas || 1);
      if (it.detalhes.some((d) => /^instala/i.test(d.rotulo))) pecasComInstalacao += q;
      const med = it.medidas ? medidasLimpas(it.medidas) : '—';
      produtos.push({ amb: a.nome, prod: it.titulo, tec: acabamento(it) || '—', med: med === '—' ? med : `${med} m`.replace(/ m m$/, ' m'), m2: it.medidas ? m2Da(it.medidas) : '—', qtd: q, unit: valor / q, total: valor });
    }
  }
  const totProd = produtos.reduce((s, l) => s + l.total, 0);
  const totServ = servicos.reduce((s, l) => s + l.total, 0);
  const todas: Linha[] = [...produtos, ...servicos];
  if (pecasComInstalacao > 0 && totServ === 0) todas.push({ amb: 'Serviços', prod: 'Mão de obra e instalação técnica', tec: 'Fixação, suportes e regulagem inclusos nos produtos', med: '—', m2: '—', qtd: pecasComInstalacao, unit: 0, total: 0, incluso: true });

  const cols = [26, 56, 98, 96, 58, 36, 26, 56, 63];
  const rot = ['ITEM', 'AMBIENTE', 'PRODUTO / MODELO', 'TECIDO / ACABAMENTO', 'MEDIDAS (L x A)', 'M²', 'QTD', 'V. UNIT.', 'V. TOTAL'];
  const xs: number[] = []; cols.reduce((s, w) => { xs.push(ML + s); return s + w; }, 0);
  const somaCols = cols.reduce((s, w) => s + w, 0); // = CW
  void somaCols;
  const cabTabela = () => {
    doc.save().rect(ML, y, CW, 22).fill(escura).restore();
    doc.save().rect(ML, y + 20, CW, 2).fill(des).restore();
    rot.forEach((r, i) => {
      const dir2 = i >= 7, centro = i === 0 || i === 4 || i === 5 || i === 6;
      t(r, xs[i]! + (dir2 || centro ? 0 : 6), y + 7.2, 'IB', r.length > 10 ? 6.4 : 7.4, sobreEscura, { width: cols[i]! - (dir2 ? 6 : 0), align: dir2 ? 'right' : centro ? 'center' : 'left' });
    });
    y += 22;
  };
  garantir(24 + 22 + 50);
  barra('ESPECIFICAÇÃO DOS PRODUTOS E SERVIÇOS', ML, y, CW); y += 30;
  cabTabela();
  todas.forEach((l, k) => {
    const wA = cols[1]! - 10, wP = cols[2]! - 10, wT = cols[3]! - 10;
    const h = Math.max(alt(l.amb, 'IM', 8.2, wA), alt(l.prod, 'I', 8.2, wP), alt(l.tec, 'I', 8.2, wT), alt(l.med, 'I', 8.2, cols[4]! - 6)) + 14;
    if (y + h > LIM - 6) { novaPagina(); cabTabela(); }
    const fundoLinha = k % 2 ? claro : fundoPagina;
    doc.save().rect(ML, y, CW, h).fill(fundoLinha).restore();
    // grade fina
    doc.save().lineWidth(0.6).strokeColor(fio);
    xs.forEach((x) => doc.moveTo(x, y).lineTo(x, y + h).stroke());
    doc.moveTo(MR, y).lineTo(MR, y + h).stroke().moveTo(ML, y + h).lineTo(MR, y + h).stroke().restore();
    const ym = y + 7;
    t(String(k + 1).padStart(2, '0'), xs[0]!, y + h / 2 - 4.5, 'IB', 8.6, TXT, { width: cols[0], align: 'center' });
    par(l.amb, xs[1]! + 5, ym, 'IM', 8.2, TXT, wA);
    par(l.prod, xs[2]! + 5, ym, 'I', 8.2, TXT, wP);
    par(l.tec, xs[3]! + 5, ym, 'I', 8.2, TXT, wT);
    const centrar = (s: string, i: number) => t(s, xs[i]!, y + h / 2 - 4.2, 'I', 8.2, TXT, { width: cols[i], align: 'center' });
    if (l.med.length * 4 > cols[4]! - 4) par(l.med, xs[4]! + 3, ym, 'I', 8.2, TXT, cols[4]! - 6, { align: 'center' }); else centrar(l.med, 4);
    centrar(l.m2, 5);
    centrar(`${l.qtd} un`, 6);
    t(l.incluso ? '—' : rs(l.unit), xs[7]!, y + h / 2 - 4.2, 'I', 7.9, TXT, { width: cols[7]! - 6, align: 'right' });
    t(l.incluso ? 'Incluso' : rs(l.total), xs[8]!, y + h / 2 - 4.2, 'IB', 7.9, TXT, { width: cols[8]! - 6, align: 'right' });
    y += h;
  });
  y += 14;

  // ================= CONDIÇÕES + RESUMO (lado a lado)
  const wL = Math.floor(CW * 0.56) - 6, wR = CW - wL - 12, xR = ML + wL + 12;
  const pag = (p.linhasPagamento?.length ? p.linhasPagamento : [p.condicoesPagamento].filter(Boolean));
  const garPorValor = new Map<string, string[]>();
  for (const a of p.ambientes) for (const it of a.itens) if (it.garantia && it.icone !== 'SERVICO') {
    const l = garPorValor.get(it.garantia) ?? []; if (!l.includes(it.titulo)) l.push(it.titulo); garPorValor.set(it.garantia, l);
  }
  type Bullet = { rot: string; txt: string };
  const bullets: Bullet[] = [];
  if (pag.length) bullets.push({ rot: 'Forma de Pagamento', txt: pag.join('\n') });
  if (p.prazoEntrega) bullets.push({ rot: 'Prazo de Entrega', txt: p.prazoEntrega });
  if (p.garantia || garPorValor.size) {
    const por = [...garPorValor].map(([g, ts]) => `${g}: ${ts.join(', ')}`).join('\n');
    bullets.push({ rot: 'Garantia', txt: [p.garantia, por].filter(Boolean).join('\n') });
  }
  const obsTxt = [p.observacoes, p.avisoConferencia ? 'Valores sujeitos à conferência técnica das medidas no local, antes da produção.' : null, `Proposta válida até ${p.validadeAte}.`].filter(Boolean).join(' ');
  bullets.push({ rot: 'Observações', txt: obsTxt });
  const hBul = (b: Bullet) => alt(`• ${b.rot}: ${b.txt}`, 'I', 8.6, wL - 28) + 5;
  const hEsq = 40 + bullets.reduce((s, b) => s + hBul(b), 0);
  const linhasRes: [string, string, boolean?][] = [['Subtotal dos Produtos:', rs(totProd)]];
  linhasRes.push(['Mão de Obra / Instalação:', totServ > 0 ? rs(totServ) : pecasComInstalacao > 0 ? 'Incluso' : rs(0)]);
  if (p.desconto) linhasRes.push(['Desconto à vista (PIX):', p.desconto.replace(/^- ?/, '- '), true]);
  if (p.acrescimo) linhasRes.push(['Acréscimo:', p.acrescimo]);
  const hDir = 38 + linhasRes.length * 24 + 48;
  const hBox = Math.max(hEsq, hDir);
  garantir(hBox + 10);
  caixa(ML, y, wL, hBox, claro);
  t('CONDIÇÕES DE PAGAMENTO & GARANTIA', ML + 14, y + 14, 'IB', 10.5, escura, { width: wL - 24 });
  let yb = y + 36;
  for (const b of bullets) {
    doc.font('IB').fontSize(8.6).fillColor(TXT).text(`• ${b.rot}: `, ML + 14, yb, { width: wL - 28, continued: true });
    doc.font('I').fontSize(8.6).fillColor(TXT).text(b.txt);
    yb += hBul(b);
  }
  caixa(xR, y, wR, hBox, claro);
  t('RESUMO FINANCEIRO', xR + 14, y + 14, 'IB', 10.5, escura, { width: wR - 24 });
  let yr = y + 36;
  linhasRes.forEach(([r, v, forte], i) => {
    t(r, xR + 14, yr + 5, forte ? 'IB' : 'I', 8.8, TXT, { width: wR - 28 });
    t(v, xR + 14, yr + 5, 'IB', 8.8, TXT, { width: wR - 28, align: 'right' });
    yr += 24;
    if (i < linhasRes.length - 1) doc.save().moveTo(xR + 14, yr).lineTo(xR + wR - 14, yr).lineWidth(0.6).strokeColor(fio).stroke().restore();
  });
  const yt = y + hBox - 48;
  doc.save().roundedRect(xR, yt, wR, 48, 6).clip();
  doc.rect(xR, yt, wR, 48); preenchePri(xR, yt, wR, 48); doc.rect(xR, yt, wR, 2.4).fill(des); doc.restore();
  t('VALOR TOTAL', xR + 14, yt + (p.desconto ? 15 : 19), 'IB', 10, valorTotal, { width: 100 });
  if (p.desconto) t('à vista no PIX', xR + 14, yt + 28, 'I', 7.4, valorTotal, { width: 100 });
  t(p.total, xR + 14, yt + 17, 'IB', 14, valorTotal, { width: wR - 28, align: 'right' });
  y += hBox + 12;

  // ================= link de pagamento / cartão (quando ligado na empresa)
  if (temBloco(p.pagamentoQr)) {
    const eb = { fontes: { n: 'I', b: 'IB', m: 'M' }, txt: TXT, sec: CZ, acento: pri, linha: fio };
    garantir(alturaBloco(doc, p.pagamentoQr!, CW, eb) + 10);
    y = desenharBloco(doc, p.pagamentoQr!, ML, y, CW, eb) + 16;
  }

  // ================= TERMO DE ACEITE
  const hTermo = 98;
  garantir(hTermo + 10);
  caixa(ML, y, CW, hTermo, claro);
  const yTxt = termoBarra ? y + 36 : y + 33;
  if (termoBarra) {
    doc.save().roundedRect(ML, y, CW, 26, 6).clip().rect(ML, y, CW, 26).fill(escura).rect(ML, y + 23.6, CW, 2.4).fill(des).restore();
    t('TERMO DE ACEITE / ASSINATURAS', ML + 14, y + 8, 'IB', 10.5, sobreEscura, { width: CW - 28 });
  } else t('TERMO DE ACEITE / ASSINATURAS', ML + 14, y + 14, 'IB', 10.5, escura, { width: CW - 28 });
  t('De acordo com os itens, modelos, tecidos e valores descritos acima, autorizo a produção do pedido.', ML + 14, yTxt, 'I', 8.8, TXT, { width: CW - 28 });
  const ys = y + 72, wl = 190;
  const assina = (x: number, nome: string, sub: string) => {
    doc.save().moveTo(x, ys).lineTo(x + wl, ys).lineWidth(0.9).strokeColor(escura).stroke().restore();
    const ajusta = (s2: string, f: keyof typeof FT, z0: number) => { let z = z0; doc.font(f); while (z > 5.5 && doc.fontSize(z).widthOfString(s2) > wl + 40) z -= 0.2; return z; };
    t(nome, x - 20, ys + 5, 'IB', ajusta(nome, 'IB', 8.8), TXT, { width: wl + 40, align: 'center' });
    if (sub) t(sub, x - 20, ys + 17, 'I', ajusta(sub, 'I', 7.8), CZ, { width: wl + 40, align: 'center' });
  };
  assina(ML + 50, 'Assinatura do Cliente', p.cliente.nome);
  assina(MR - 50 - wl, `${p.loja.nome} - Responsável`, p.vendedor ? `${p.vendedor} (Consultor)` : '');
  
  // ================= RODAPÉ com paginação (todas as páginas)
  const n = doc.bufferedPageRange().count;
  for (let i = 0; i < n; i++) {
    doc.switchToPage(i);
    doc.save().rect(ML, H - 44, CW, 1.2).fill(des).restore();
    const rodape = [p.loja.nome, p.loja.cnpj ? `CNPJ ${p.loja.cnpj}` : null, 'Obrigado pela preferência!', `Página ${i + 1} de ${n}`].filter(Boolean).join('   •   ');
    t(rodape, ML, H - 31, 'I', 7.6, TXT, { width: CW, align: 'center' });
  }
  doc.end();
  return buffer;
}
