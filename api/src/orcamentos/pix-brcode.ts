import QRCode from 'qrcode';

/**
 * BR Code PIX estático (padrão EMV do Banco Central) com valor fixo.
 * A chave PIX vem da configuração da empresa; nada fica no código.
 */
const campo = (id: string, valor: string) => `${id}${String(valor.length).padStart(2, '0')}${valor}`;

/** Remove acentos e caracteres fora do ASCII imprimível, como o padrão exige. */
export function textoBrCode(t: string, max: number) {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e]/g, '').trim().toUpperCase().slice(0, max);
}

/** CRC16/CCITT-FALSE (poly 0x1021, init 0xFFFF), 4 dígitos hexadecimais maiúsculos. */
export function crc16(s: string) {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export type EntradaBrCode = { chave: string; nome: string; cidade: string; valor: string; txid?: string };

export function gerarBrCode(e: EntradaBrCode): string {
  const valor = Number(e.valor);
  if (!(valor > 0) || valor > 9_999_999.99) throw new Error('Valor do PIX inválido.');
  const conta = campo('00', 'br.gov.bcb.pix') + campo('01', e.chave.trim());
  const txid = (e.txid ?? '').replace(/[^0-9A-Za-z]/g, '').slice(0, 25) || '***';
  const sem = [
    campo('00', '01'), campo('01', '11'), campo('26', conta), campo('52', '0000'), campo('53', '986'),
    campo('54', valor.toFixed(2)), campo('58', 'BR'),
    campo('59', textoBrCode(e.nome, 25) || 'RECEBEDOR'), campo('60', textoBrCode(e.cidade, 15) || 'BRASIL'),
    campo('62', campo('05', txid)),
  ].join('') + '6304';
  return sem + crc16(sem);
}

/** Matriz de módulos do QR (true = escuro) para desenhar em vetor no PDF. */
export function matrizQr(texto: string): boolean[][] {
  const q = QRCode.create(texto, { errorCorrectionLevel: 'M' });
  const n = q.modules.size;
  const out: boolean[][] = [];
  for (let r = 0; r < n; r++) { const l: boolean[] = []; for (let c = 0; c < n; c++) l.push(!!q.modules.get(r, c)); out.push(l); }
  return out;
}
