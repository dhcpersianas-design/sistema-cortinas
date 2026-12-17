import { exigirUsuario } from '@/lib/sessao';
import { TokensApi } from './tokens';

/** Só o Presidente (permissão exclusiva dele): gerar e revogar o token da API da agente. */
export default async function PaginaTokensApi() {
  await exigirUsuario('gerente.permissoes');
  return <TokensApi />;
}
