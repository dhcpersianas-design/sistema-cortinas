import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';

/** Sigla da empresa para o nome do arquivo: 1ª palavra se curta (ex.: DHC); senão as iniciais (até 4). */
export function siglaEmpresa(nome: string): string {
  const limpo = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').trim();
  const palavras = limpo.split(/\s+/).filter(Boolean);
  if (!palavras.length) return 'EMPRESA';
  // "D.H.C Persianas" / "D H C": letras soltas no começo formam a sigla (DHC), não só o "D".
  let n = 0;
  while (n < palavras.length && palavras[n]!.length === 1) n++;
  if (n >= 2) return palavras.slice(0, n).join('').toUpperCase().slice(0, 4);
  if (palavras[0]!.length <= 4) return palavras[0]!.toUpperCase();
  const ini = palavras.filter((p) => !/^(de|da|do|das|dos|e)$/i.test(p)).slice(0, 4).map((p) => p[0]!).join('');
  return ini.toUpperCase();
}

/** "ORC-2026-0008" -> "Ref-orc-2026-0008"; "ORC-062006.3" -> "Ref-orc-062006.3". */
export function referenciaOrcamento(codigo: string): string {
  return codigo.replace(/^ORC-/i, 'Ref-orc-');
}

const INVALIDOS = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

/** Nome do PDF: DHC-Nome do Cliente-Ref-orc-2026-0008-versão 17 (sem a extensão). */
export function nomeArquivoProposta(p: { empresa: string; cliente: string; codigo: string; versao: number }): string {
  const cliente = p.cliente.replace(INVALIDOS, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 40).trim() || 'Cliente';
  return `${siglaEmpresa(p.empresa)}-${cliente}-${referenciaOrcamento(p.codigo)}-versão ${p.versao}`;
}

/** Cabeçalho Content-Disposition com UTF-8 (RFC 5987) e alternativa ASCII. */
export function contentDisposition(tipo: 'inline' | 'attachment', nomeSemExtensao: string): string {
  const nome = `${nomeSemExtensao}.pdf`;
  const ascii = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const utf8 = encodeURIComponent(nome).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${tipo}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

/** Nome só com ASCII (versão -> versao), para o "compartilhar" do celular: o WhatsApp do Android lê o nome do arquivo compartilhado como Latin-1 e estraga o acento (versÃ£o). */
export function nomeArquivoSeguro(nome: string): string {
  return nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '_');
}

export async function nomeDoPdf(db: Pick<Banco, 'execute'>, orcamentoId: string): Promise<string> {
  const { rows } = await db.execute(sql`
    SELECT l.nome AS empresa, c.nome_completo AS cliente, o.codigo_sequencial AS codigo, o.versao
      FROM orcamentos o JOIN lojas l ON l.id = o.loja_id JOIN clientes c ON c.id = o.cliente_id WHERE o.id = ${orcamentoId}`);
  const r = rows[0] as { empresa: string; cliente: string; codigo: string; versao: number } | undefined;
  return r ? nomeArquivoProposta({ ...r, versao: Number(r.versao) }) : 'proposta';
}
