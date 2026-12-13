import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { exigir } from '../auth/plugin.js';
import { ativarAuditoria, codigoAtual, codigoConfere, encerrarAuditoria, segredoDaEmpresa, situacaoAuditoria } from '../auth/codigo-modelos.js';
import { registrar } from '../auditoria/servico.js';

/** Erros seguidos de código (por usuário): 5 em 10 min bloqueiam novas tentativas. */
const tentativas = new Map<string, { n: number; desde: number }>();
const JANELA_MS = 10 * 60_000;

/** Senha provisória (código de 6 dígitos) e Modo Auditoria do Funcionário (0.0.98). O código só é devolvido ao Presidente. */
export async function rotasCodigoModelos(app: FastifyInstance) {
  app.get('/api/auditoria/codigo', { preHandler: exigir() }, async (req, res) => {
    const u = req.usuario!;
    if (u.perfil !== 'ADMIN') return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    res.header('cache-control', 'no-store');
    return codigoAtual(await segredoDaEmpresa(app.db, u.lojaId));
  });

  app.get('/api/auditoria/situacao', { preHandler: exigir() }, async (req, res) => {
    res.header('cache-control', 'no-store');
    return situacaoAuditoria(app.db, req.usuario!);
  });

  app.post('/api/auditoria/ativar', { preHandler: exigir('modelos.criar') }, async (req, res) => {
    const u = req.usuario!;
    const c = z.object({ codigo: z.string().trim() }).safeParse(req.body);
    if (!c.success) return res.code(400).send({ erro: 'Digite o código de 6 dígitos.' });
    if (!(await situacaoAuditoria(app.db, u)).necessario) return res.code(400).send({ erro: 'Só o Funcionário usa o código.' });
    const t = tentativas.get(u.id);
    const dentro = t && Date.now() - t.desde < JANELA_MS;
    if (t && dentro && t.n >= 5) return res.code(429).send({ erro: 'Muitas tentativas erradas. Aguarde alguns minutos e peça um código novo ao Presidente.' });
    if (!codigoConfere(await segredoDaEmpresa(app.db, u.lojaId), c.data.codigo)) {
      tentativas.set(u.id, { n: dentro ? t!.n + 1 : 1, desde: dentro ? t!.desde : Date.now() });
      await registrar(app.db, { tipo: 'ACESSO', acao: 'Código do Modo Auditoria recusado', usuario: u, ip: req.ip }, app.log); // nunca grava o código digitado
      return res.code(403).send({ erro: 'Código inválido ou vencido. Peça o código atual ao Presidente.' });
    }
    tentativas.delete(u.id);
    const ate = await ativarAuditoria(app.db, u.id);
    await registrar(app.db, { tipo: 'ACESSO', acao: 'MODO AUDITORIA ATIVADO (5 min)', usuario: u, ip: req.ip }, app.log);
    return { necessario: true, ativo: true, restanteSeg: Math.round((ate.getTime() - Date.now()) / 1000) };
  });

  app.post('/api/auditoria/encerrar', { preHandler: exigir('modelos.criar') }, async (req) => {
    const u = req.usuario!;
    if (u.modoAuditoria) {
      await encerrarAuditoria(app.db, u.id);
      await registrar(app.db, { tipo: 'ACESSO', acao: 'Modo Auditoria encerrado pelo Funcionário', usuario: u, ip: req.ip }, app.log);
    }
    return { necessario: true, ativo: false, restanteSeg: 0 };
  });

  /** O Presidente digita a senha provisória no campo do funcionário (Equipe) e clica Ativar: o funcionário entra em Modo Auditoria por 5 min. */
  app.post<{ Params: { id: string } }>('/api/auditoria/usuarios/:id/ativar', { preHandler: exigir() }, async (req, res) => {
    const u = req.usuario!;
    if (u.perfil !== 'ADMIN') return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    const c = z.object({ codigo: z.string().trim() }).safeParse(req.body);
    if (!c.success || !z.uuid().safeParse(req.params.id).success) return res.code(400).send({ erro: 'Digite o código de 6 dígitos.' });
    const { rows } = await app.db.execute(sql`SELECT id, nome FROM usuarios WHERE id = ${req.params.id} AND loja_id = ${u.lojaId} AND perfil = 'MASTER_VENDAS' AND ativo AND excluido_em IS NULL`);
    const alvo = rows[0] as { id: string; nome: string } | undefined;
    if (!alvo) return res.code(404).send({ erro: 'Funcionário não encontrado.' });
    if (!codigoConfere(await segredoDaEmpresa(app.db, u.lojaId), c.data.codigo)) {
      return res.code(403).send({ erro: 'Código inválido ou vencido. Use o código que está agora no painel inicial.' });
    }
    const ate = await ativarAuditoria(app.db, alvo.id);
    await registrar(app.db, { tipo: 'EQUIPE', acao: 'MODO AUDITORIA ATIVADO pelo Presidente (5 min)', alvo: alvo.nome, usuario: u, ip: req.ip }, app.log);
    return { auditoriaRestanteSeg: Math.round((ate.getTime() - Date.now()) / 1000) };
  });

  /** PRORROGAR: cada clique em +1 soma 1 minuto ao Modo Auditoria que está ativo (só o Presidente; teto de 120 min restantes). */
  app.post<{ Params: { id: string } }>('/api/auditoria/usuarios/:id/prorrogar', { preHandler: exigir() }, async (req, res) => {
    const u = req.usuario!;
    if (u.perfil !== 'ADMIN') return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    const c = z.object({ minutos: z.number().int().min(1).max(60).default(1) }).safeParse(req.body ?? {});
    if (!c.success || !z.uuid().safeParse(req.params.id).success) return res.code(400).send({ erro: 'Pedido inválido.' });
    const { rows } = await app.db.execute(sql`UPDATE usuarios SET auditoria_ate = LEAST(auditoria_ate + make_interval(mins => ${c.data.minutos}), NOW() + interval '120 minutes')
      WHERE id = ${req.params.id} AND loja_id = ${u.lojaId} AND perfil = 'MASTER_VENDAS' AND auditoria_ate > NOW()
      RETURNING nome, GREATEST(0, EXTRACT(EPOCH FROM (auditoria_ate - NOW())))::int AS r`);
    const alvo = rows[0] as { nome: string; r: number } | undefined;
    if (!alvo) return res.code(409).send({ erro: 'O Modo Auditoria não está ativo. Ative com a senha provisória.' });
    await registrar(app.db, { tipo: 'EQUIPE', acao: `Modo Auditoria prorrogado (+${c.data.minutos} min)`, alvo: alvo.nome, usuario: u, ip: req.ip }, app.log);
    return { auditoriaRestanteSeg: alvo.r };
  });

  app.post<{ Params: { id: string } }>('/api/auditoria/usuarios/:id/encerrar', { preHandler: exigir() }, async (req, res) => {
    const u = req.usuario!;
    if (u.perfil !== 'ADMIN') return res.code(403).send({ erro: 'Acesso não autorizado para o seu perfil' });
    if (!z.uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Funcionário não encontrado.' });
    const { rows } = await app.db.execute(sql`UPDATE usuarios SET auditoria_ate = NULL WHERE id = ${req.params.id} AND loja_id = ${u.lojaId} AND perfil = 'MASTER_VENDAS' RETURNING nome`);
    if (!rows[0]) return res.code(404).send({ erro: 'Funcionário não encontrado.' });
    await registrar(app.db, { tipo: 'EQUIPE', acao: 'Modo Auditoria encerrado pelo Presidente', alvo: (rows[0] as { nome: string }).nome, usuario: u, ip: req.ip }, app.log);
    return { auditoriaRestanteSeg: 0 };
  });
}
