import type { FastifyInstance } from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { usuarios } from '../db/schema.js';
import { gerarHashSenha } from '../auth/senha.js';
import { SENHA_PADRAO, tipoDeIdentificador } from '../auth/login.js';
import { encerrarSessoesDoUsuario } from '../auth/sessao.js';
import { registrar } from '../auditoria/servico.js';

/** Erros seguidos da chave (por IP): 5 em 10 min bloqueiam novas tentativas. */
const tentativas = new Map<string, { n: number; desde: number }>();
const JANELA_MS = 10 * 60_000;
const MAX_ERROS = 5;

const iguais = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/**
 * Redefinir senha de PRESIDENTE (Gabriel, 16/12/2026): sem login, exige a chave RECUPERACAO_CHAVE (guardada só no Easypanel).
 * Volta a senha para @123, exige troca no próximo acesso e derruba as sessões. Só contas ADMIN; as demais vão pela Equipe.
 */
export async function rotasRecuperarSenha(app: FastifyInstance) {
  app.post('/api/auth/redefinir-senha-presidente', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (req, res) => {
    const chaveConfigurada = app.config.recuperacaoChave;
    if (!chaveConfigurada) return res.code(503).send({ erro: 'A redefinição de senha não está ativada. Peça ao responsável pelo sistema.' });
    const corpo = z.object({ usuario: z.string().trim().min(1).max(150), chave: z.string().min(1).max(300) }).safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: 'Informe o nome do usuário e a chave.' });

    const ip = req.ip ?? 'ip';
    const t = tentativas.get(ip);
    const dentro = !!t && Date.now() - t.desde < JANELA_MS;
    if (t && dentro && t.n >= MAX_ERROS) return res.code(429).send({ erro: 'Muitas tentativas erradas. Aguarde alguns minutos.' });

    const id = tipoDeIdentificador(corpo.data.usuario);
    if (!iguais(corpo.data.chave, chaveConfigurada)) {
      tentativas.set(ip, { n: dentro ? t!.n + 1 : 1, desde: dentro ? t!.desde : Date.now() });
      await registrar(app.db, { tipo: 'ACESSO', acao: 'Redefinição de senha recusada (chave errada)', alvo: 'login' in id ? id.login.slice(0, 60) : 'e-mail', nome: 'Desconhecido', ip }, app.log); // nunca grava a chave digitada
      return res.code(403).send({ erro: 'Chave incorreta.' });
    }
    tentativas.delete(ip);

    const [u] = await app.db.select().from(usuarios).where(and(
      'login' in id ? eq(usuarios.login, id.login) : eq(usuarios.email, id.email), eq(usuarios.perfil, 'ADMIN'), eq(usuarios.ativo, true)));
    // Mesma resposta para "não existe" e "não é Presidente": não revela quem existe.
    if (!u) return res.code(404).send({ erro: 'Presidente não encontrado com esse nome de usuário.' });

    await app.db.update(usuarios).set({ senhaHash: await gerarHashSenha(SENHA_PADRAO), deveTrocarSenha: true }).where(eq(usuarios.id, u.id));
    await encerrarSessoesDoUsuario(app.db, u.id);
    await registrar(app.db, { tipo: 'ACESSO', acao: 'Senha do Presidente redefinida para a padrão (chave de recuperação)', usuario: { id: u.id, nome: u.nome, perfil: u.perfil, lojaId: u.lojaId }, ip }, app.log);
    return { ok: true };
  });
}
