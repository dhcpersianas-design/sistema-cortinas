import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';

export type Empresa = {
  id: string; nome: string; cnpj: string | null; telefone: string | null; email: string | null;
  instagram: string | null; site: string | null; endereco: string | null; temLogo: boolean; logoVersao: string | null;
  /** SISTEMA = logo que veio com o sistema (tela usa as versões clara/escura); ENVIADO = enviado pela empresa. */
  logoOrigem: 'SISTEMA' | 'ENVIADO' | null;
  /** Cor do sistema: DHC = visual areia/laranja original; PERSONALIZADA = gerada de fundo + destaque. */
  corModo: 'DHC' | 'PERSONALIZADA'; corFundo: string; corDestaque: string;
  /** Código da numeração dos documentos (ORC-<código>.N). Vazio na empresa original (formato de sempre). */
  codigoNumeracao: string | null;
  /** Texto que já vem nas Observações internas de todo orçamento novo (nunca vai para o PDF). */
  obsInternasPadrao: string | null;
  /** Botão flutuante da Muse (só o Presidente vê): foto do agente desta empresa e link (vazio = padrão https://muse.ai/). */
  temMuseFoto: boolean; museFotoVersao: string | null; museUrl: string | null;
  /** Recebimento do bloco "Pague com PIX" do PDF (por empresa; nunca no código). */
  pixChave: string | null; pixNome: string | null; pixCidade: string | null; infinitepayTag: string | null;
};

export async function lerEmpresa(db: Pick<Banco, 'execute'>, lojaId: string): Promise<Empresa | null> {
  const { rows } = await db.execute(sql`SELECT id, nome, cnpj, telefone, email, instagram, site, endereco,
    (logo_dados IS NOT NULL) AS "temLogo", logo_atualizado_em::text AS "logoVersao", logo_origem AS "logoOrigem",
    cor_modo AS "corModo", cor_fundo AS "corFundo", cor_destaque AS "corDestaque", codigo_numeracao AS "codigoNumeracao", obs_internas_padrao AS "obsInternasPadrao",
    (muse_foto_dados IS NOT NULL) AS "temMuseFoto", muse_foto_atualizado_em::text AS "museFotoVersao", muse_url AS "museUrl",
    pix_chave AS "pixChave", pix_nome AS "pixNome", pix_cidade AS "pixCidade", infinitepay_tag AS "infinitepayTag" FROM lojas WHERE id = ${lojaId}`);
  return (rows[0] as Empresa | undefined) ?? null;
}

export async function lerLogo(db: Pick<Banco, 'execute'>, lojaId: string): Promise<{ dados: Buffer; tipo: string } | null> {
  const { rows } = await db.execute(sql`SELECT logo_dados, logo_tipo FROM lojas WHERE id = ${lojaId} AND logo_dados IS NOT NULL`);
  const r = rows[0] as { logo_dados: Buffer; logo_tipo: string } | undefined;
  return r ? { dados: Buffer.from(r.logo_dados), tipo: r.logo_tipo } : null;
}

export async function lerMuseFoto(db: Pick<Banco, 'execute'>, lojaId: string): Promise<{ dados: Buffer; tipo: string } | null> {
  const { rows } = await db.execute(sql`SELECT muse_foto_dados, muse_foto_tipo FROM lojas WHERE id = ${lojaId} AND muse_foto_dados IS NOT NULL`);
  const r = rows[0] as { muse_foto_dados: Buffer; muse_foto_tipo: string } | undefined;
  return r ? { dados: Buffer.from(r.muse_foto_dados), tipo: r.muse_foto_tipo } : null;
}

/** Tipo da imagem pelos primeiros bytes (PNG ou JPEG); o PDF só aceita esses dois. */
export function tipoDaImagem(b: Buffer): 'image/png' | 'image/jpeg' | null {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

/**
 * A empresa original (a mais antiga) usava o arquivo logo-dhc.png do sistema. Na primeira subida depois da
 * migração 0039 o arquivo vira o logo dela no banco; depois disso o logo é sempre o do cadastro de cada empresa.
 * Só roda uma vez: quem tirar ou trocar o logo não o vê voltar.
 */
export async function semearLogoOriginal(db: Pick<Banco, 'execute'>): Promise<boolean> {
  const arquivo = fileURLToPath(new URL('../../assets/logo-dhc.png', import.meta.url));
  if (!existsSync(arquivo)) return false;
  const r = await db.execute(sql`UPDATE lojas SET logo_dados = ${readFileSync(arquivo)}, logo_tipo = 'image/png', logo_origem = 'SISTEMA', logo_atualizado_em = NOW()
    WHERE id = loja_padrao() AND logo_dados IS NULL AND logo_atualizado_em IS NULL`);
  return (r.rowCount ?? 0) > 0;
}

/** Largura e altura da imagem PNG/JPEG (lidas do cabeçalho), ou null se não der para ler. */
export function dimensoesDaImagem(b: Buffer): { width: number; height: number } | null {
  if (tipoDaImagem(b) === 'image/png') return b.length >= 24 ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
