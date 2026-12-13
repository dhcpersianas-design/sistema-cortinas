/** Empresa em uso na sessão (identidade completa; cada empresa tem a sua). */
export type EmpresaAtual = {
  id: string; nome: string; cnpj: string | null; telefone: string | null; email: string | null; instagram: string | null;
  site: string | null; endereco: string | null; temLogo: boolean; logoVersao: string | null; logoOrigem: 'SISTEMA' | 'ENVIADO' | null;
  corModo: 'DHC' | 'PERSONALIZADA'; corFundo: string; corDestaque: string;
  codigoNumeracao?: string | null;
  obsInternasPadrao?: string | null;
  temMuseFoto?: boolean; museFotoVersao?: string | null; museUrl?: string | null;
  pixChave?: string | null; pixNome?: string | null; pixCidade?: string | null; infinitepayTag?: string | null;
};
export type EmpresaResumo = { id: string; nome: string };
