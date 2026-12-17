export interface Config {
  databaseUrl: string;
  porta: number;
  sessaoDias: number;
  /** Cookie só via HTTPS (produção). */
  cookieSeguro: boolean;
  /** Tentativas de login por minuto por IP. */
  limiteLoginPorMinuto: number;
  /** Pasta dos backups do banco. Sem ela, o backup fica desligado. */
  pastaBackups?: string;
  /** Quantos backups diários manter. */
  backupsManter?: number;
  /** Hora local (0-23) a partir da qual o backup diário roda. */
  backupHora?: number;
  /**
   * Senha que o ADMIN digita para excluir um orçamento que virou pedido (Gabriel, 30/11/2026:
   * "1234"). É fraca de propósito (só uma trava contra clique errado); troque pela variável
   * SENHA_EXCLUSAO_PEDIDO. Nunca vai para a tela nem para o vendedor.
   */
  senhaExclusaoPedido?: string;
  /** Meses sem atualização até o orçamento (que não virou pedido) ser excluído sozinho. 0 desliga. */
  excluirOrcamentosAposMeses?: number;
  /**
   * Integração com o vendedor do WhatsApp (n8n + Chatwoot + Groq), rotas /api/integracao/*. Sem os hashes dos tokens
   * e a conta do robô, as rotas respondem 503 (integração desligada).
   */
  integracao?: ConfigIntegracao;
  /**
   * DESATIVADO por padrão (Gabriel, 13/12/2026): cada login fica preso à SUA empresa; ninguém troca nem lista outras empresas.
   * Só liga com TROCA_EMPRESA_ATIVA=true (uso de desenvolvimento/testes; nunca em produção).
   */
  trocaEmpresaAtiva?: boolean;
  /**
   * Chave de recuperação do Presidente (variável RECUPERACAO_CHAVE no Easypanel). Quem a digita na tela "Redefinir senha"
   * devolve a senha de um Presidente para @123. Sem a variável, a redefinição fica DESLIGADA. Nunca vai para a tela nem para o log.
   */
  recuperacaoChave?: string;
  /** API /api/v1 (Gabrielly): exige HTTPS (X-Forwarded-Proto). Padrão true; só desligue em teste local (API_EXIGIR_HTTPS=false). */
  apiExigirHttps?: boolean;
}

export interface ConfigIntegracao {
  /** SHA-256 (hex) do token do agente (Workflow 1 e REVISAR): monta rascunho, nunca envia nem libera. */
  tokenAgenteHash?: string;
  /** SHA-256 (hex) do token de controle (Workflow 2, APROVAR/DESC pela Nota Privada do Presidente). */
  tokenControleHash?: string;
  /** Conta Funcionário (MASTER_VENDAS) dedicada ao robô (ex.: robo@). */
  usuarioId?: string;
  /** Conta ADMIN (Presidente) em nome de quem o token de controle libera margem/PIX e envia a proposta. */
  adminId?: string;
  /** Chamadas por minuto por token. */
  limitePorMinuto?: number;
}

export function lerConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL não definida (veja .env.example).');
  return {
    databaseUrl,
    porta: Number(env.API_PORTA ?? 3333),
    sessaoDias: Number(env.SESSAO_DIAS ?? 30),
    cookieSeguro: env.NODE_ENV === 'production',
    limiteLoginPorMinuto: Number(env.LIMITE_LOGIN_POR_MINUTO ?? 10),
    pastaBackups: env.BACKUP_PASTA || undefined,
    backupsManter: Number(env.BACKUP_MANTER ?? 14),
    backupHora: Number(env.BACKUP_HORA ?? 3),
    senhaExclusaoPedido: env.SENHA_EXCLUSAO_PEDIDO || '1234',
    excluirOrcamentosAposMeses: Number(env.ORCAMENTOS_EXCLUIR_APOS_MESES ?? 6),
    trocaEmpresaAtiva: env.TROCA_EMPRESA_ATIVA === 'true',
    recuperacaoChave: env.RECUPERACAO_CHAVE?.trim() || undefined,
    apiExigirHttps: env.API_EXIGIR_HTTPS !== 'false',
    integracao: {
      tokenAgenteHash: env.INTEGRACAO_TOKEN_AGENTE_HASH?.trim().toLowerCase() || undefined,
      tokenControleHash: env.INTEGRACAO_TOKEN_CONTROLE_HASH?.trim().toLowerCase() || undefined,
      usuarioId: env.INTEGRACAO_USUARIO_ID?.trim() || undefined,
      adminId: env.INTEGRACAO_ADMIN_ID?.trim() || undefined,
      limitePorMinuto: Number(env.INTEGRACAO_LIMITE_POR_MINUTO ?? 120),
    },
  };
}
