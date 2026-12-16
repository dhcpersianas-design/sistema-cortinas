import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';

/**
 * Autenticação da integração com o vendedor do WhatsApp (Gabriel, 12/12/2026). Nada de cookie: o n8n manda
 * `Authorization: Bearer <token>`. O servidor guarda só o SHA-256 de cada token (variáveis de ambiente).
 *
 * Dois escopos:
 *  - AGENTE (Workflow 1 e REVISAR): age como a conta Funcionário do robô. Monta cliente e orçamento em RASCUNHO,
 *    gera PDF de conferência e avisa o Presidente. Nunca libera margem nem envia proposta.
 *  - CONTROLE (Workflow 2, comandos APROVAR/DESC da Nota Privada do Presidente): age como a conta ADMIN do Presidente
 *    para liberar margem/PIX e congelar a proposta (status ENVIADO).
 */
export type EscopoIntegracao = 'AGENTE' | 'CONTROLE';

declare module 'fastify' {
  interface FastifyRequest {
    integracao: { escopo: EscopoIntegracao; robo: UsuarioSessao; admin: UsuarioSessao | null } | null;
  }
}

export const hashTokenIntegracao = (token: string) => createHash('sha256').update(token).digest('hex');

function igual(hexA: string, hexB: string): boolean {
  const a = Buffer.from(hexA, 'hex');
  const b = Buffer.from(hexB, 'hex');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

/** Usuário ativo, no formato da sessão (as mesmas permissões e escopo de empresa da tela). */
export async function usuarioDaIntegracao(db: Banco, id: string): Promise<UsuarioSessao | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { rows } = await db.execute(sql`
    SELECT id, loja_id AS "lojaId", nome, email, perfil, pode_ver_custos AS "podeVerCustos", desconto_max_pct AS "descontoMaxPct"
      FROM usuarios WHERE id = ${id} AND ativo AND excluido_em IS NULL`);
  const u = rows[0] as { id: string; lojaId: string; nome: string; email: string; perfil: UsuarioSessao['perfil']; podeVerCustos: boolean | null; descontoMaxPct: string | null } | undefined;
  if (!u) return null;
  return { ...u, lojaOrigemId: u.lojaId, lerAvisosFinanceiros: false, deveTrocarSenha: false, modoAuditoria: false };
}

/** onRequest das rotas /api/integracao/*: confere o token, o escopo e carrega as contas. */
export function autenticarIntegracao(app: FastifyInstance) {
  return async (req: FastifyRequest, res: FastifyReply) => {
    req.integracao = null;
    const cfg = app.config.integracao ?? {};
    if (!cfg.usuarioId || (!cfg.tokenAgenteHash && !cfg.tokenControleHash)) {
      return res.code(503).send({ erro: 'Integração com o WhatsApp desligada (faltam as variáveis INTEGRACAO_*).' });
    }
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    if (!m) return res.code(401).send({ erro: 'Token de integração ausente.' });
    const h = hashTokenIntegracao(m[1]!);
    const escopo: EscopoIntegracao | null = cfg.tokenControleHash && igual(h, cfg.tokenControleHash) ? 'CONTROLE'
      : cfg.tokenAgenteHash && igual(h, cfg.tokenAgenteHash) ? 'AGENTE' : null;
    if (!escopo) return res.code(401).send({ erro: 'Token de integração inválido.' });
    const robo = await usuarioDaIntegracao(app.db, cfg.usuarioId);
    // A conta do robô é sempre Funcionário: nunca ADMIN (Manual v3.0).
    if (!robo || robo.perfil !== 'MASTER_VENDAS') {
      return res.code(503).send({ erro: 'Conta do robô (INTEGRACAO_USUARIO_ID) inativa ou não é Funcionário.' });
    }
    let admin: UsuarioSessao | null = null;
    if (escopo === 'CONTROLE') {
      admin = cfg.adminId ? await usuarioDaIntegracao(app.db, cfg.adminId) : null;
      if (!admin || admin.perfil !== 'ADMIN' || admin.lojaId !== robo.lojaId) {
        return res.code(503).send({ erro: 'Conta do Presidente (INTEGRACAO_ADMIN_ID) inválida: precisa ser ADMIN da mesma empresa do robô.' });
      }
    }
    req.integracao = { escopo, robo, admin };
    // As regras de escopo e permissão do sistema valem iguais: quem age é a conta do robô (ou o Presidente, no controle).
    req.usuario = escopo === 'CONTROLE' ? admin : robo;
  };
}

/** preHandler: só o token de controle (comandos do Presidente). */
export async function soControle(req: FastifyRequest, res: FastifyReply) {
  if (req.integracao?.escopo !== 'CONTROLE') return res.code(403).send({ erro: 'Só o token de controle (comando do Presidente) faz esta ação.' });
}

/** preHandler: só o token do agente (o controle não monta orçamento). */
export async function soAgente(req: FastifyRequest, res: FastifyReply) {
  if (req.integracao?.escopo !== 'AGENTE') return res.code(403).send({ erro: 'Só o token do agente faz esta ação.' });
}
