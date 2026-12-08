import { alturaBloco, desenharBloco, temBloco } from './proposta-pagamento.js';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { dimensoesDaImagem } from '../empresas/identidade.js';
import type { DadosProposta } from './proposta.js';
import { luminancia, misturar, type EstiloPdf } from './proposta-modelos.js';

/**
 * Layout FICHA ("Ficha técnica", escolhido pelo Gabriel em 06/12/2026) para a 2ª empresa.
 * Original: fonte Inter + JetBrains Mono, faixa lateral com o nome na vertical, logo no canto direito,
 * grade de dados, tabela com referência (A1, A2, B1...), total em faixa e caixa de aceite.
 * Sem ícones. Mostra, em cada linha, SÓ: ambiente, título do produto, fixação, medidas e valor total da linha.
 * Não mostra acionamento, instalação, garantia por item, tecido, forro, abertura, barra, componentes etc.
 * NUNCA custo nem teto de desconto.
 */
const FONTES = fileURLToPath(new URL('../../assets/fontes/', import.meta.url));
const FT = {
  M: `${FONTES}JetBrainsMono-Regular.ttf`, MM: `${FONTES}JetBrainsMono-Medium.ttf`,
  I: `${FONTES}Inter-Regular.otf`, IM: `${FONTES}Inter-Medium.otf`, IB: `${FONTES}Inter-SemiBold.otf`,
} as const;
type Fonte = keyof typeof FT;

const sobreCor = (...fundos: string[]) => (fundos.reduce((s, f) => s + luminancia(f), 0) / fundos.length > 0.45 ? '#1B1B1F' : '#FFFFFF');
const comoTexto = (c: string) => { let x = c; for (let k = 0; k < 6 && luminancia(x) > 0.2; k++) x = misturar(x, '#000000', 0.18); return x; };

export function gerarFicha(p: DadosProposta, e: EstiloPdf): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4', margin: 0, bufferPages: true, compress: true,
    info: { Title: `Proposta ${p.codigo}${p.versao > 1 ? ` v${p.versao}` : ''}`, Author: p.loja.nome },
  });
  for (const [k, f] of Object.entries(FT)) doc.registerFont(k, f);
  const W = doc.page.width, H = doc.page.height;
  const pri = e.corPrincipal, des = e.corDestaque;
  const sobre = sobreCor(pri);
  const sobreFraco = misturar(sobre, pri, 0.45);
  const txt = comoTexto(pri), CZ = '#6A7178', FIO = '#D5D9DC', ZEBRA = misturar(pri, '#FFFFFF', 0.95), TINT = misturar(des, '#FFFFFF', 0.72);
  const degrade = e.efeito === 'DEGRADE';
  const acento = (x0: number, y0: number, x1: number, y1: number) => (degrade ? doc.linearGradient(x0, y0, x1, y1).stop(0, des).stop(1, pri) : des);
  const BX = 44, ML = 70, MR = W - 36, LIM = H - 60;

  const lateral = () => {
    doc.save().rect(0, 0, BX, H).fill(pri).restore();
    doc.save().rect(BX, 0, 5, H).fill(acento(0, 0, 0, H)).restore();
    const nome = `${p.loja.nome.toUpperCase()}   ·   ${p.codigo}`;
    let tam = 7.5; doc.font('MM');
    while (tam > 5 && doc.fontSize(tam).widthOfString(nome, { characterSpacing: 2.2 }) > H - 90) tam -= 0.5;
    doc.save().rotate(-90, { origin: [0, 0] }).font('MM').fontSize(tam).fillColor(sobreFraco).text(nome, -H + 40, 16, { lineBreak: false, characterSpacing: 2.2 }).restore();
  };
  lateral();
  doc.on('pageAdded', () => { doc.save().rect(0, 0, W, H).fill('#FFFFFF').restore(); lateral(); });
  const buffer = new Promise<Buffer>((ok, falha) => {
    const partes: Buffer[] = [];
    doc.on('data', (b: Buffer) => partes.push(b)); doc.on('end', () => ok(Buffer.concat(partes))); doc.on('error', falha);
  });
  const t = (s: string, x: number, y: number, f: Fonte, tam: number, cor: string, o: PDFKit.Mixins.TextOptions = {}) => { doc.font(f).fontSize(tam).fillColor(cor).text(s, x, y, { lineBreak: false, ...o }); };
  const alt = (s: string, f: Fonte, tam: number, w: number) => { doc.font(f).fontSize(tam); return doc.heightOfString(s, { width: w }); };
  const quebrado = (s: string, x: number, y: number, f: Fonte, tam: number, cor: string, w: number) => { doc.font(f).fontSize(tam).fillColor(cor).text(s, x, y, { width: w }); };
  const caber = (f: Fonte, max: number, s: string, w: number) => { let z = max; doc.font(f); while (z > 7 && doc.fontSize(z).widthOfString(s) > w) z -= 0.5; return z; };

  // ---------- cabeçalho: título à esquerda, logo ao canto direito
  const LOGO = 70;
  let logoOk = false;
  if (p.loja.logo) {
    try {
      const img = dimensoesDaImagem(p.loja.logo);
      if (!img || !img.width || !img.height) throw new Error('logo ilegível');
      const esc = Math.min(LOGO / img.width, LOGO / img.height);
      doc.image(p.loja.logo, MR - LOGO + (LOGO - img.width * esc) / 2, 36 + (LOGO - img.height * esc) / 2, { width: img.width * esc });
      logoOk = true;
    } catch { /* imagem inválida: usa o selo */ }
  }
  if (!logoOk) {
    doc.save().rect(MR - LOGO, 36, LOGO, LOGO).fill(pri).restore();
    const sigla = e.sigla || p.loja.nome.slice(0, 3).toUpperCase();
    t(sigla, MR - LOGO, 62, 'IB', caber('IB', 19, sigla, LOGO - 10), degrade ? sobre : (luminancia(des) > luminancia(pri) ? des : sobre), { width: LOGO, align: 'center' });
  }
  t('PROPOSTA', ML, 38, 'MM', 9, CZ, { characterSpacing: 3 });
  const titulo = p.titulo || 'Proposta comercial';
  doc.font('IB').fontSize(24); const hTit = Math.min(alt(titulo, 'IB', 24, MR - ML - LOGO - 20), 60);
  quebrado(titulo, ML, 54, 'IB', 24, txt, MR - ML - LOGO - 20);
  let y = Math.max(54 + hTit + 6, 90);
  t([p.loja.nome, p.loja.cnpj && `CNPJ ${p.loja.cnpj}`].filter(Boolean).join('  ·  '), ML, y, 'I', 8.2, CZ, { width: MR - ML - LOGO - 20 }); y += 12;
  const contato = [p.loja.telefone, p.loja.email, p.loja.instagram].filter(Boolean).join('  ·  ');
  if (contato) { t(contato, ML, y, 'I', 8.2, CZ, { width: MR - ML - LOGO - 20 }); y += 12; }
  y = Math.max(y + 10, 124);

  // ---------- grade de dados
  const cols: [string, string][] = [['Nº', `${p.codigo}${p.versao > 1 ? ` v${p.versao}` : ''}`], ['Emissão', p.data], ['Validade', p.validadeAte], ['Vendedor', p.vendedor]];
  const cw = (MR - ML) / 4;
  cols.forEach(([r, v], i) => {
    const x = ML + i * cw;
    doc.save().rect(x, y, cw - 4, 38).lineWidth(0.7).strokeColor(FIO).stroke().restore();
    t(r.toUpperCase(), x + 8, y + 7, 'MM', 6.5, CZ, { characterSpacing: 1.5 });
    t(v, x + 8, y + 20, 'M', caber('M', 9.2, v, cw - 20), txt, { width: cw - 16 });
  });
  y += 46;
  const hCli = 24 + (p.cliente.endereco ? alt(p.cliente.endereco, 'I', 7.8, MR - ML - 16) + 2 : 0) + 8;
  doc.save().rect(ML, y, MR - ML, hCli).fill(ZEBRA).restore();
  t('CLIENTE', ML + 8, y + 7, 'MM', 6.5, CZ, { characterSpacing: 1.5 });
  t(p.cliente.nome, ML + 8, y + 19, 'IB', 9.5, txt, { width: 250 });
  if (p.cliente.telefone) t(p.cliente.telefone, ML + 270, y + 19, 'I', 9, txt);
  if (p.cliente.endereco) quebrado(p.cliente.endereco, ML + 8, y + 33, 'I', 7.8, CZ, MR - ML - 16);
  y += hCli + 18;

  const garantir = (h: number) => { if (y + h > LIM) { doc.addPage(); y = 40; return true; } return false; };
  const cabecalhoTabela = () => {
    t('REF', ML, y, 'MM', 7, CZ, { characterSpacing: 1.5 }); t('PRODUTO', ML + 34, y, 'MM', 7, CZ, { characterSpacing: 1.5 });
    t('MEDIDAS', MR - 190, y, 'MM', 7, CZ, { characterSpacing: 1.5 }); t('VALOR', MR - 90, y, 'MM', 7, CZ, { characterSpacing: 1.5, width: 90, align: 'right' });
    y += 12; doc.save().rect(ML, y, MR - ML, 1.5).fill(pri).restore(); y += 8;
  };
  cabecalhoTabela();
  const wDesc = MR - 190 - (ML + 34) - 12;
  p.ambientes.forEach((a, ai) => {
    const L = ai < 26 ? String.fromCharCode(65 + ai) : String(ai + 1);
    if (garantir(70)) cabecalhoTabela();
    doc.save().rect(ML, y, MR - ML, 17).fill(TINT).restore();
    doc.save().rect(ML, y, 4, 17).fill(acento(0, y, 0, y + 17)).restore();
    t(L, ML + 10, y + 4.5, 'M', 8.5, txt); t(a.nome.toUpperCase(), ML + 34, y + 4.5, 'MM', 8, txt, { characterSpacing: 1.6, width: wDesc + 100, ellipsis: true });
    t(a.subtotal, MR - 90, y + 4.5, 'MM', 8.5, txt, { width: 82, align: 'right' });
    y += 25;
    a.itens.forEach((it, j) => {
      // Só o que o Gabriel quer ver: produto, fixação, medidas e valor da linha.
      const fixacao = it.detalhes.find((d) => /^fixa/i.test(d.rotulo))?.valor ?? null;
      const hTitulo = alt(it.titulo, 'IB', 9.8, wDesc);
      const h = hTitulo + (fixacao ? 13 : 0);
      if (garantir(h + 14)) cabecalhoTabela();
      t(`${L}${j + 1}`, ML + 4, y + 1, 'M', 8, CZ);
      quebrado(it.titulo, ML + 34, y, 'IB', 9.8, txt, wDesc);
      if (fixacao) {
        const yf = y + hTitulo + 3, rot = 'FIXAÇÃO', fx = ML + 34;
        doc.font('MM').fontSize(6.5); const wr = doc.widthOfString(rot, { characterSpacing: 1 }) + 10;
        doc.font('I').fontSize(7.6); const wv = doc.widthOfString(fixacao) + 10;
        doc.save().rect(fx, yf, wr + wv, 11).lineWidth(0.6).strokeColor(FIO).stroke().rect(fx, yf, wr, 11).fill(ZEBRA).restore();
        t(rot, fx + 5, yf + 2.8, 'MM', 6.5, CZ, { characterSpacing: 1 }); t(fixacao, fx + wr + 5, yf + 1.8, 'I', 7.6, txt);
      }
      const medidas = it.medidas.replace(/\s*\(\s*L\s*[×x]\s*A\s*\)\s*$/i, '');
      if (medidas) t(medidas, MR - 190, y + 1, 'M', 8, txt, { width: 100 });
      t(it.valor, MR - 90, y, 'MM', 9.5, txt, { width: 90, align: 'right' });
      y += h + 6; doc.save().moveTo(ML, y).lineTo(MR, y).lineWidth(0.5).strokeColor(FIO).stroke().restore(); y += 9;
    });
    y += 4;
  });

  // ---------- total em faixa
  garantir(86);
  const extra = p.acrescimo ? 1 : 0;
  doc.save().rect(ML, y, MR - ML, 62).fill(pri).restore();
  doc.save().rect(ML, y, 5, 62).fill(acento(0, y, 0, y + 62)).restore();
  let cx = ML + 20;
  const mini = (rot: string, v: string, cor: string) => { t(rot, cx, y + 12, 'MM', 7, sobreFraco, { characterSpacing: 1.4 }); t(v, cx, y + 25, 'M', 10, cor); cx += 130; };
  mini('SUBTOTAL', p.subtotal, sobre);
  if (p.desconto) mini('DESCONTO', p.desconto, sobre);
  if (p.acrescimo && extra) mini('ACRÉSCIMO', p.acrescimo, sobre);
  t('TOTAL', MR - 200, y + 12, 'MM', 7, sobreFraco, { characterSpacing: 1.4, width: 186, align: 'right' });
  t(p.total, MR - 200, y + 24, 'MM', caber('MM', 20, p.total, 180), sobre, { width: 186, align: 'right' });
  y += 80;
  if (temBloco(p.pagamentoQr)) {
    const eb = { fontes: { n: 'I', b: 'IB', m: 'M' }, txt, sec: CZ, acento: txt, linha: FIO };
    garantir(alturaBloco(doc, p.pagamentoQr!, MR - ML, eb) + 10);
    y = desenharBloco(doc, p.pagamentoQr!, ML, y, MR - ML, eb) + 16;
  }

  // ---------- pagamento em grade 2 colunas
  const pag = p.linhasPagamento?.length ? p.linhasPagamento : [p.condicoesPagamento].filter(Boolean);
  if (pag.length) {
    garantir(80);
    t('PAGAMENTO', ML, y, 'MM', 7.5, CZ, { characterSpacing: 2 }); y += 14;
    const gw = (MR - ML - 8) / 2;
    for (let i = 0; i < pag.length; i += 2) {
      const par = pag.slice(i, i + 2);
      const hl = Math.max(...par.map((s) => alt(s, 'I', 8, gw - 18))) + 24;
      garantir(hl + 6);
      par.forEach((s, k) => {
        const x = ML + k * (gw + 8);
        doc.save().rect(x, y, gw, hl).lineWidth(0.7).strokeColor(FIO).stroke().rect(x, y, 3, hl).fill(i + k === 0 ? des : pri).restore();
        t(String(i + k + 1).padStart(2, '0'), x + 10, y + 6, 'M', 7.5, CZ);
        quebrado(s, x + 10, y + 17, 'I', 8, txt, gw - 18);
      });
      y += hl + 6;
    }
    y += 10;
  }

  // ---------- prazo e observações (sem bloco de garantia: o PDF desta empresa não mostra garantia)
  const blocos: [string, string][] = [];
  if (p.prazoEntrega) blocos.push(['PRAZO DE ENTREGA', p.prazoEntrega]);
  const obs = [p.observacoes, p.avisoConferencia ? 'Valores sujeitos à conferência técnica das medidas no local, antes da produção.' : null,
    'Proposta válida até a data indicada. Depois disso, preços e prazos podem mudar.'].filter(Boolean).join(' ');
  blocos.push(['OBSERVAÇÕES', obs]);
  const wb = (MR - ML - 14 * (blocos.length - 1)) / blocos.length;
  const hb = Math.max(...blocos.map(([, s]) => 13 + alt(s, 'I', 8.6, wb)));
  garantir(hb + 20);
  blocos.forEach(([r, s], k) => { const x = ML + k * (wb + 14); t(r, x, y, 'MM', 7.5, CZ, { characterSpacing: 2 }); quebrado(s, x, y + 13, 'I', 8.6, txt, wb); });
  y += hb + 24;

  // ---------- aceite
  garantir(70);
  const ay = Math.max(y, H - 118);
  doc.save().rect(ML, ay, MR - ML, 58).lineWidth(0.7).strokeColor(pri).stroke().restore();
  t('ACEITE', ML + 10, ay + 8, 'MM', 7, CZ, { characterSpacing: 2 });
  const meio = (MR - ML) / 2;
  for (const [x, r] of [[ML + 10, 'Assinatura do cliente'], [ML + meio + 6, `${p.loja.nome} — ${p.vendedor}`]] as const) {
    doc.save().moveTo(x, ay + 42).lineTo(x + meio - 22, ay + 42).lineWidth(0.5).strokeColor(pri).stroke().restore();
    t(r, x, ay + 46, 'I', 7, CZ, { width: meio - 22 });
  }
  doc.end();
  return buffer;
}
