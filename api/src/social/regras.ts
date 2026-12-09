/**
 * Regras do setor Social Mídia (Gabriel, 09/12/2026).
 * Status da postagem: Ideia -> Em produção -> Aprovado -> Enviado ao Presidente -> Publicado.
 * O Social Mídia vai até "Enviado ao Presidente"; só o Administrador (Presidente) marca "Publicado".
 */
export const STATUS = ['IDEIA', 'EM_PRODUCAO', 'APROVADO', 'ENVIADO', 'PUBLICADO'] as const;
export type StatusPostagem = (typeof STATUS)[number];
export const NOMES_STATUS: Record<StatusPostagem, string> = {
  IDEIA: 'Ideia', EM_PRODUCAO: 'Em produção', APROVADO: 'Aprovado', ENVIADO: 'Enviado ao Presidente', PUBLICADO: 'Publicado',
};
export const REDES = ['INSTAGRAM', 'FACEBOOK', 'WHATSAPP_STATUS'] as const;
export const FORMATOS = ['FOTO', 'CARROSSEL', 'VIDEO'] as const;

const MB = 1024 * 1024;
export const TIPOS_ARQUIVO = {
  jpg: { tipo: 'FOTO', mime: 'image/jpeg', max: 15 * MB }, jpeg: { tipo: 'FOTO', mime: 'image/jpeg', max: 15 * MB },
  png: { tipo: 'FOTO', mime: 'image/png', max: 15 * MB }, webp: { tipo: 'FOTO', mime: 'image/webp', max: 15 * MB },
  mp4: { tipo: 'VIDEO', mime: 'video/mp4', max: 100 * MB }, mov: { tipo: 'VIDEO', mime: 'video/quicktime', max: 100 * MB },
  zip: { tipo: 'ZIP', mime: 'application/zip', max: 100 * MB },
} as const;
export type Extensao = keyof typeof TIPOS_ARQUIVO;
export const DIAS_ARQUIVO_ANTIGO = 90;

/** Confere os primeiros bytes: o conteúdo precisa ser mesmo do tipo da extensão (não basta o nome). */
export function conteudoConfere(ext: Extensao, b: Buffer): boolean {
  if (b.length < 12) return false;
  if (ext === 'jpg' || ext === 'jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (ext === 'png') return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === 'webp') return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
  if (ext === 'zip') return b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5);
  return b.subarray(4, 8).toString('latin1') === 'ftyp'; // mp4 / mov
}

/** O pacote está completo para o Presidente? Devolve o que falta. */
export function faltaNoPacote(p: { legenda: string; dataPostagem: string | null; horario: string | null }, qtdArquivos: number): string[] {
  const f: string[] = [];
  if (qtdArquivos < 1) f.push('pelo menos 1 arquivo (foto, vídeo ou .zip)');
  if (!p.legenda.trim()) f.push('legenda');
  if (!p.dataPostagem) f.push('data de postagem');
  if (!p.horario) f.push('horário de postagem');
  return f;
}
