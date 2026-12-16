/**
 * Leitura do XML de nota fiscal já emitida no portal do governo (sem emitir nada pelo sistema).
 * Aceita NF-e (modelo 55/65, chave de 44 dígitos) e NFS-e nacional (chave de 50 dígitos). Sem dependências:
 * leitura por marcas, com recusa de DOCTYPE/ENTITY (XML malicioso).
 */
export type TipoNota = 'NFE' | 'NFSE';
export interface NotaLida {
  tipo: TipoNota; chave: string; numero: string; serie: string | null; emissao: string | null;
  emitenteNome: string | null; emitenteDoc: string | null; destinatarioNome: string | null; destinatarioDoc: string | null;
  valorTotal: string;
}
export class ErroXml extends Error {}

const MAX_BYTES = 2_000_000;

/** Conteúdo da primeira marca <nome>…</nome> (aceita prefixo de namespace e atributos). */
function bloco(xml: string, nome: string): string | null {
  const m = new RegExp(`<(?:[\\w-]+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${nome}\\s*>`).exec(xml);
  return m ? m[1]! : null;
}
function texto(xml: string | null, nome: string): string | null {
  if (!xml) return null;
  const b = bloco(xml, nome);
  if (b == null || /</.test(b)) return null;
  const t = b.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();
  return t || null;
}
const corta = (v: string | null, n: number) => (v ? v.slice(0, n) : null);
const digitos = (v: string | null) => (v ? v.replace(/\D/g, '') || null : null);
function dinheiro(v: string | null): string | null {
  if (!v) return null;
  const s = v.trim().replace(',', '.');
  return /^\d+(\.\d{1,4})?$/.test(s) ? Number(s).toFixed(2) : null;
}
function dataIso(v: string | null): string | null {
  const m = v ? /^(\d{4})-(\d{2})-(\d{2})/.exec(v.trim()) : null;
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
const doc = (b: string | null) => digitos(texto(b, 'CNPJ') ?? texto(b, 'CPF'));

export function lerNotaXml(entrada: string): NotaLida {
  const xml = entrada.replace(/^\uFEFF/, '').trim();
  if (!xml) throw new ErroXml('Arquivo vazio.');
  if (Buffer.byteLength(xml) > MAX_BYTES) throw new ErroXml('Arquivo grande demais (máximo 2 MB).');
  if (!xml.startsWith('<') || !xml.endsWith('>')) throw new ErroXml('O arquivo não é um XML.');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ErroXml('XML recusado: contém declaração não permitida.');

  const infNFe = /<(?:[\w-]+:)?infNFe\s[^>]*Id\s*=\s*"NFe(\d{44})"/.exec(xml);
  if (infNFe) {
    const ide = bloco(xml, 'ide'); const emit = bloco(xml, 'emit'); const dest = bloco(xml, 'dest');
    const tot = bloco(xml, 'ICMSTot');
    const numero = texto(ide, 'nNF'); const valor = dinheiro(texto(tot, 'vNF'));
    if (!numero || valor == null) throw new ErroXml('NF-e incompleta: número ou valor total não encontrados.');
    return {
      tipo: 'NFE', chave: infNFe[1]!, numero: corta(numero, 20)!, serie: corta(texto(ide, 'serie'), 10),
      emissao: dataIso(texto(ide, 'dhEmi') ?? texto(ide, 'dEmi')),
      emitenteNome: corta(texto(emit, 'xNome'), 160), emitenteDoc: doc(emit),
      destinatarioNome: corta(texto(dest, 'xNome'), 160), destinatarioDoc: doc(dest), valorTotal: valor,
    };
  }
  const infNFSe = /<(?:[\w-]+:)?infNFSe\s[^>]*Id\s*=\s*"NFS(\d{50})"/.exec(xml);
  if (infNFSe) {
    const inf = bloco(xml, 'infNFSe') ?? '';
    const dps = bloco(xml, 'infDPS') ?? '';
    const emit = bloco(inf, 'emit'); const toma = bloco(dps, 'toma');
    const numero = texto(inf, 'nNFSe');
    const valor = dinheiro(texto(bloco(inf, 'valores'), 'vLiq')) ?? dinheiro(texto(bloco(dps, 'vServPrest'), 'vServ'));
    if (!numero || valor == null) throw new ErroXml('NFS-e incompleta: número ou valor não encontrados.');
    return {
      tipo: 'NFSE', chave: infNFSe[1]!, numero: corta(numero, 20)!, serie: corta(texto(dps, 'serie'), 10),
      emissao: dataIso(texto(dps, 'dhEmi') ?? texto(inf, 'dhProc')),
      emitenteNome: corta(texto(emit, 'xNome'), 160), emitenteDoc: doc(emit),
      destinatarioNome: corta(texto(toma, 'xNome'), 160), destinatarioDoc: doc(toma), valorTotal: valor,
    };
  }
  throw new ErroXml('Este XML não é uma NF-e nem uma NFS-e nacional reconhecida (baixe o XML da nota no portal).');
}
