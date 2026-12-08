import { matrizQr } from './pix-brcode.js';

/**
 * Bloco "Pague com PIX" (QR do valor integral e do sinal) e "Pague no cartão" (link InfinitePay),
 * desenhado logo abaixo do total em todos os layouts do PDF. Sem taxa e sem margem: só valores finais.
 */
export type OpcaoPix = { rotulo: string; valor: string; brcode: string };
export type PagamentoQr = {
  pix?: { opcoes: OpcaoPix[] };
  cartao?: { url: string; parcelas: number; valor: string };
};
export type EstiloBloco = {
  fontes: { n: string; b: string; m: string };
  txt: string; sec: string; acento: string; linha: string; fundo?: string;
};

const QR = 78;           // lado do QR
const PAD = 12;
const COPIA = 5.6;       // corpo do "copia e cola"

type Doc = PDFKit.PDFDocument;

export const temBloco = (p?: PagamentoQr) => !!(p && (p.pix?.opcoes.length || p.cartao));

function alturaCopia(doc: Doc, e: EstiloBloco, brcode: string, w: number) {
  doc.font(e.fontes.m).fontSize(COPIA);
  return doc.heightOfString(brcode, { width: w, lineGap: 0.5 });
}

/** Cor do texto sobre o fundo do botão (branco em fundo escuro, preto em fundo claro). */
function sobreFundo(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#FFFFFF';
  const n = parseInt(m[1]!, 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62 ? '#1A1A1A' : '#FFFFFF';
}

const BOTAO = 30;

/** Altura dos QR Codes em linha: cabeçalho + QR + rótulo + valor. `lado` já vem limitado à largura. */
export function ladoQr(p: PagamentoQr, w: number) {
  const n = p.pix?.opcoes.length ?? 0;
  return n ? Math.min(QR, Math.floor(w / n) - 10) : 0;
}
export function alturaQrs(p: PagamentoQr, w: number): number {
  const lado = ladoQr(p, w);
  return lado ? 14 + lado + 6 + 11 + 14 : 0;
}

/** QR Codes lado a lado (valor integral e sinal) num espaço livre: "Pague com PIX", QR, rótulo e valor. */
export function desenharQrs(doc: Doc, p: PagamentoQr, x: number, y: number, w: number, e: EstiloBloco): number {
  if (!p.pix?.opcoes.length) return y;
  const lado = ladoQr(p, w), n = p.pix.opcoes.length, col = w / n;
  doc.font(e.fontes.b).fontSize(8.5).fillColor(e.acento).text('Pague com PIX', x, y, { width: w, lineBreak: false });
  p.pix.opcoes.forEach((o, k) => {
    const cx = x + k * col;
    qrVetor(doc, o.brcode, cx, y + 14, lado);
    doc.font(e.fontes.b).fontSize(7.5).fillColor(e.txt).text(o.rotulo, cx, y + 14 + lado + 5, { width: col - 4, lineBreak: false });
    doc.font(e.fontes.b).fontSize(9.5).fillColor(e.acento).text(o.valor, cx, y + 14 + lado + 16, { width: col - 4, lineBreak: false });
  });
  return y + alturaQrs(p, w);
}

/**
 * `semQr`: os QR Codes já foram desenhados ao lado do total; aqui ficam só o "copia e cola" e o botão do cartão.
 */
export function alturaBloco(doc: Doc, p: PagamentoQr, w: number, e: EstiloBloco, semQr = false): number {
  let h = PAD * 2;
  if (p.pix?.opcoes.length) {
    const wc = (w - PAD * 2) / p.pix.opcoes.length - 8;
    const copia = Math.max(...p.pix.opcoes.map((o) => alturaCopia(doc, e, o.brcode, wc)));
    h += (semQr ? 0 : 16 + QR + 8) + 9 + copia + 8;
  }
  if (p.cartao) h += (p.pix ? 8 : 0) + BOTAO;
  return h;
}

export function desenharBloco(doc: Doc, p: PagamentoQr, x: number, y: number, w: number, e: EstiloBloco, semQr = false): number {
  const h = alturaBloco(doc, p, w, e, semQr);
  doc.save().roundedRect(x, y, w, h, 6).lineWidth(0.8).strokeColor(e.linha).stroke().restore();
  let yy = y + PAD;
  const xi = x + PAD, wi = w - PAD * 2;
  if (p.pix?.opcoes.length) {
    const n = p.pix.opcoes.length;
    if (!semQr) {
      doc.font(e.fontes.b).fontSize(10).fillColor(e.acento).text('Pague com PIX', xi, yy, { width: wi, lineBreak: false });
      doc.font(e.fontes.n).fontSize(7.5).fillColor(e.sec).text('Aponte a câmera do banco para o QR Code. O valor já vem preenchido.', xi + 82, yy + 2.5, { width: wi - 82, lineBreak: false });
      yy += 16;
      const col = wi / n;
      p.pix.opcoes.forEach((o, k) => {
        const cx = xi + k * col;
        qrVetor(doc, o.brcode, cx, yy, QR);
        const xt = cx + QR + 8, wt = col - QR - 16;
        doc.font(e.fontes.b).fontSize(8.5).fillColor(e.txt).text(o.rotulo, xt, yy + 18, { width: Math.max(wt, 60) });
        doc.font(e.fontes.b).fontSize(11).fillColor(e.acento).text(o.valor, xt, doc.y + 2, { width: Math.max(wt, 60), lineBreak: false });
      });
      yy += QR + 8;
    }
    doc.font(e.fontes.n).fontSize(6.5).fillColor(e.sec).text(`PIX copia e cola${semQr ? ' (valor integral à esquerda, sinal à direita)' : ''}:`, xi, yy, { width: wi, lineBreak: false });
    yy += 9;
    let hmax = 0;
    p.pix.opcoes.forEach((o, k) => {
      const wc = wi / n - 8;
      doc.font(e.fontes.m).fontSize(COPIA).fillColor(e.sec).text(o.brcode, xi + k * (wi / n), yy, { width: wc, lineGap: 0.5 });
      hmax = Math.max(hmax, alturaCopia(doc, e, o.brcode, wc));
    });
    yy += hmax + 8;
  }
  if (p.cartao) {
    if (p.pix) { doc.save().moveTo(xi, yy).lineTo(xi + wi, yy).lineWidth(0.5).strokeColor(e.linha).stroke().restore(); yy += 8; }
    // Botão clicável (sem mostrar a URL longa): a anotação de link cobre o botão inteiro.
    const wb = Math.min(290, wi);
    doc.save().roundedRect(xi, yy, wb, BOTAO, 6).fill(e.acento).restore();
    doc.font(e.fontes.b).fontSize(9.5).fillColor(sobreFundo(e.acento)).text(p.cartao.parcelas >= 2 ? `Pagar no cartão: até ${p.cartao.parcelas}x sem juros ou em até 12x` : 'Pagar no cartão: à vista ou em até 12x', xi, yy + 10, { width: wb, align: 'center', lineBreak: false });
    doc.link(xi, yy, wb, BOTAO, p.cartao.url);
    doc.font(e.fontes.n).fontSize(8).fillColor(e.sec).text(`Valor ${p.cartao.valor}. Toque no botão para abrir o pagamento seguro.`, xi + wb + 10, yy + 5, { width: Math.max(wi - wb - 10, 60) });
  }
  return y + h;
}

/** QR desenhado em vetor (nítido em qualquer zoom), com a borda branca exigida (quiet zone). */
function qrVetor(doc: Doc, texto: string, x: number, y: number, lado: number) {
  const m = matrizQr(texto);
  const n = m.length, quiet = 2, total = n + quiet * 2, u = lado / total;
  doc.save().rect(x, y, lado, lado).fill('#FFFFFF');
  doc.fillColor('#000000');
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r]![c]) doc.rect(x + (c + quiet) * u, y + (r + quiet) * u, u + 0.15, u + 0.15);
  doc.fill().restore();
  doc.save().rect(x, y, lado, lado).lineWidth(0.4).strokeColor('#D9D9D9').stroke().restore();
}
