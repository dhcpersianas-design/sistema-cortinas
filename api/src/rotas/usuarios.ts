import type { FastifyInstance } from 'fastify';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { acessosLog, lojas, usuarios } from '../db/schema.js';
import { gerarHashSenha } from '../auth/senha.js';
import { encerrarSessoesDoUsuario } from '../auth/sessao.js';
import { exigir } from '../auth/plugin.js';
import { idUuid } from '../cadastros/campos.js';
import { NOMES_PERFIL, PERFIS_ATIVOS } from '../auth/permissoes.js';
import { registrar } from '../auditoria/servico.js';
import { LOG_DIAS, ONLINE_MINUTOS, SENHA_PADRAO, limparLogAcessos, proximoLogin } from '../auth/login.js';

const pct = z.string().regex(/^\d{1,3}([.,]\d{1,2})?$/, 'Percentual inválido').transform((v) => v.replace(',', '.'))
  .refine((v) => Number(v) <= 100, 'Máximo 100%');

const corpoCriar = z.object({
  nome: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(150),
  cargo: z.string().trim().max(80).optional(),
  perfil: z.enum(PERFIS_ATIVOS).default('MASTER_VENDAS'),
  podeVerCustos: z.boolean().default(false),
  lerAvisosFinanceiros: z.boolean().default(false),
  descontoMaxPct: pct.default('10.00'),
  comissaoPadrao: pct.default('0.00'),
  /** Empresa do usuário: definida só no cadastro (depois não muda). Vazio = a empresa em uso. */
  lojaId: idUuid.optional(),
});

const corpoEditar = z.object({
  nome: z.string().trim().min(2).max(120).optional(),
  perfil: z.enum(PERFIS_ATIVOS).optional(),
  podeVerCustos: z.boolean().optional(),
  lerAvisosFinanceiros: z.boolean().optional(),
  descontoMaxPct: pct.optional(),
  comissaoPadrao: pct.optional(),
  cargo: z.string().trim().max(80).optional(),
  ativo: z.boolean().optional(),
}).strict();

/** Salvaguarda (09/12/2026): a conta do Presidente (ADMIN) só o próprio Presidente altera, desativa, exclui ou redefine a senha. */
const MSG_PRESIDENTE = 'A conta do Presidente só pode ser alterada por ele mesmo.';
const MSG_PRESIDENTE_CRIAR = 'Só o Administrador (Presidente) cria ou promove outro Administrador.';
const contaDoPresidente = (alvo: { perfil: string; id: string }, quemPede: string) => alvo.perfil === 'ADMIN' && alvo.id !== quemPede;

const colunasPublicas = {
  id: usuarios.id, nome: usuarios.nome, login: usuarios.login, cargo: usuarios.cargo, perfil: usuarios.perfil,
  podeVerCustos: usuarios.podeVerCustos, lerAvisosFinanceiros: usuarios.lerAvisosFinanceiros, descontoMaxPct: usuarios.descontoMaxPct,
  comissaoPadrao: usuarios.comissaoPadrao, ativo: usuarios.ativo, ultimoLoginEm: usuarios.ultimoLoginEm,
  deveTrocarSenha: usuarios.deveTrocarSenha, lojaId: usuarios.lojaId, empresa: lojas.nome,
  online: sql<boolean>`COALESCE(${usuarios.ultimoAcessoEm} > NOW() - make_interval(mins => ${ONLINE_MINUTOS}), false)`,
};

/** Gestão da equipe: só ADMIN. */
export async function rotasUsuarios(app: FastifyInstance) {
  const soAdmin = { preHandler: exigir('usuarios.gerenciar') };

  // Equipe de todas as empresas (o administrador enxerga e escolhe a empresa de cada vendedor).
  // Separação de logins (13/12/2026): só a equipe da empresa do login (todas só com TROCA_EMPRESA_ATIVA, uso de testes).
  const daEmpresa = (req: { usuario?: { lojaId: string } | null }) => (app.config.trocaEmpresaAtiva ? sql`TRUE` : sql`${usuarios.lojaId} = ${req.usuario!.lojaId}`);
  app.get('/api/usuarios', soAdmin, async (req) => ({
    usuarios: await app.db.select(colunasPublicas).from(usuarios)
      .innerJoin(lojas, eq(lojas.id, usuarios.lojaId)).where(and(isNull(usuarios.excluidoEm), daEmpresa(req))).orderBy(asc(lojas.nome), asc(usuarios.nome)),
  }));

  // Acessos (entradas no sistema) dos últimos 14 dias; o que passar disso é apagado.
  app.get('/api/usuarios/acessos', soAdmin, async (req) => {
    await limparLogAcessos(app.db);
    const { rows } = await app.db.execute(sql`
      SELECT a.id, a.nome, a.login, a.em, l.nome AS empresa FROM acessos_log a LEFT JOIN lojas l ON l.id = a.loja_id
      WHERE a.em >= NOW() - make_interval(days => ${LOG_DIAS}) ${app.config.trocaEmpresaAtiva ? sql`` : sql`AND a.loja_id = ${req.usuario!.lojaId}`} ORDER BY a.em DESC LIMIT 1000`);
    return { dias: LOG_DIAS, acessos: rows };
  });

  async function lojaExiste(id: string) {
    const [l] = await app.db.select({ id: lojas.id }).from(lojas).where(eq(lojas.id, id));
    return !!l;
  }

  app.post('/api/usuarios', soAdmin, async (req, res) => {
    const corpo = corpoCriar.safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: corpo.error.issues[0]?.message ?? 'Dados inválidos.' });
    if (corpo.data.perfil === 'ADMIN' && req.usuario!.perfil !== 'ADMIN') return res.code(403).send({ erro: MSG_PRESIDENTE_CRIAR });
    // E-mail só para cadastro (não aparece para ninguém). Excluído libera o e-mail.
    const [existe] = await app.db.select({ id: usuarios.id }).from(usuarios).where(eq(usuarios.email, corpo.data.email));
    if (existe) return res.code(409).send({ erro: 'Já existe usuário com este e-mail.' });
    const { lojaId: lojaEscolhida, ...dados } = corpo.data;
    if (dados.perfil === 'ATENDENTE' || dados.perfil === 'PRESENCIAL') dados.lerAvisosFinanceiros = false;
    // Presencial (23/12/2026): teto de desconto à vista de 7% (nunca acima; ver tetoPresencial em orcamentos/servico.ts).
    if (dados.perfil === 'PRESENCIAL') { dados.podeVerCustos = false; if (Number(dados.descontoMaxPct) > 7 || !corpo.data.descontoMaxPct) dados.descontoMaxPct = '7.00'; }
    const lojaId = app.config.trocaEmpresaAtiva ? (lojaEscolhida ?? req.usuario!.lojaId) : req.usuario!.lojaId;
    if (!(await lojaExiste(lojaId))) return res.code(400).send({ erro: 'Empresa não encontrada.' });
    const [novo] = await app.db.insert(usuarios).values({
      ...dados, lojaId, login: await proximoLogin(app.db, dados.nome), senhaHash: await gerarHashSenha(SENHA_PADRAO), deveTrocarSenha: true,
    }).returning({ id: usuarios.id });
    const [completo] = await app.db.select(colunasPublicas).from(usuarios).innerJoin(lojas, eq(lojas.id, usuarios.lojaId)).where(eq(usuarios.id, novo!.id));
    return res.code(201).send({ usuario: completo });
  });

  app.patch<{ Params: { id: string } }>('/api/usuarios/:id', soAdmin, async (req, res) => {
    const corpo = corpoEditar.safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: corpo.error.issues[0]?.message ?? 'Dados inválidos.' });
    if (!z.string().uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Usuário não encontrado.' });
    const [alvo] = await app.db.select().from(usuarios).where(and(eq(usuarios.id, req.params.id), isNull(usuarios.excluidoEm), daEmpresa(req)));
    if (!alvo) return res.code(404).send({ erro: 'Usuário não encontrado.' });

    const proprio = alvo.id === req.usuario!.id;
    if (contaDoPresidente(alvo, req.usuario!.id)) return res.code(403).send({ erro: MSG_PRESIDENTE });
    if (corpo.data.perfil === 'ADMIN' && req.usuario!.perfil !== 'ADMIN') return res.code(403).send({ erro: MSG_PRESIDENTE_CRIAR });
    if (proprio && (corpo.data.ativo === false || (corpo.data.perfil && corpo.data.perfil !== 'ADMIN'))) {
      return res.code(400).send({ erro: 'Você não pode desativar nem rebaixar o próprio acesso.' });
    }
    // Cargo aposentado (09/12/2026): para reativar quem tinha um deles, escolha Administrador ou Gerente Geral.
    if (corpo.data.ativo === true && !corpo.data.perfil && !(PERFIS_ATIVOS as readonly string[]).includes(alvo.perfil)) {
      return res.code(400).send({ erro: 'Este cargo não existe mais. Escolha Funcionário, Atendente - Nível 1, Presencial ou Administrador para reativar.' });
    }
    const mudancas: Partial<typeof usuarios.$inferInsert> = { ...corpo.data };
    // Atendente - Nível 1 não lê avisos do sistema: a chave fica desligada para ele (inclusive ao ser rebaixado).
    if ((corpo.data.perfil ?? alvo.perfil) === 'ATENDENTE') mudancas.lerAvisosFinanceiros = false;
    // Presencial: sem avisos financeiros, sem custos e desconto no máximo 7% (o servidor também limita ao calcular).
    if ((corpo.data.perfil ?? alvo.perfil) === 'PRESENCIAL') {
      mudancas.lerAvisosFinanceiros = false; mudancas.podeVerCustos = false;
      const atual = Number(corpo.data.descontoMaxPct ?? alvo.descontoMaxPct ?? 7);
      if (corpo.data.perfil === 'PRESENCIAL' || corpo.data.descontoMaxPct !== undefined) mudancas.descontoMaxPct = String(Math.min(atual, 7).toFixed(2));
    }
    if (Object.keys(mudancas).length === 0) return res.code(400).send({ erro: 'Nada para alterar.' });
    await app.db.update(usuarios).set(mudancas).where(eq(usuarios.id, alvo.id));
    const [atualizado] = await app.db.select(colunasPublicas).from(usuarios).innerJoin(lojas, eq(lojas.id, usuarios.lojaId)).where(eq(usuarios.id, alvo.id));
    // Desativou ou mudou o perfil: derruba as sessões abertas.
    if (corpo.data.ativo === false || (corpo.data.perfil && corpo.data.perfil !== alvo.perfil)) {
      await encerrarSessoesDoUsuario(app.db, alvo.id);
    }
    // Promover/rebaixar (16/12/2026): vale no próximo login (a sessão acima é derrubada) e fica no log: quem mudou, de qual cargo para qual.
    if (corpo.data.perfil && corpo.data.perfil !== alvo.perfil) {
      await registrar(app.db, {
        tipo: 'EQUIPE', acao: `Cargo alterado: ${NOMES_PERFIL[alvo.perfil]} → ${NOMES_PERFIL[corpo.data.perfil]}`, alvo: alvo.nome,
        detalhes: { antes: NOMES_PERFIL[alvo.perfil], depois: NOMES_PERFIL[corpo.data.perfil] }, usuario: req.usuario!, ip: req.ip,
      }, app.log);
    }
    return { usuario: atualizado };
  });

  // O administrador não vê senha de ninguém (ficam embaralhadas): redefine para a padrão e a pessoa troca no próximo acesso.
  app.post<{ Params: { id: string } }>('/api/usuarios/:id/redefinir-senha', soAdmin, async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Usuário não encontrado.' });
    const [alvo] = await app.db.select({ id: usuarios.id, perfil: usuarios.perfil }).from(usuarios).where(and(eq(usuarios.id, req.params.id), isNull(usuarios.excluidoEm), daEmpresa(req)));
    if (!alvo) return res.code(404).send({ erro: 'Usuário não encontrado.' });
    if (contaDoPresidente(alvo, req.usuario!.id)) return res.code(403).send({ erro: MSG_PRESIDENTE });
    await app.db.update(usuarios).set({ senhaHash: await gerarHashSenha(SENHA_PADRAO), deveTrocarSenha: true }).where(eq(usuarios.id, alvo.id));
    await encerrarSessoesDoUsuario(app.db, alvo.id);
    return { ok: true };
  });

  // Exclusão lógica: some da equipe, não entra mais e libera o login e o e-mail para um novo cadastro.
  // Orçamentos e pedidos dele continuam (ligados ao id, com o nome).
  app.delete<{ Params: { id: string } }>('/api/usuarios/:id', soAdmin, async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success) return res.code(404).send({ erro: 'Usuário não encontrado.' });
    const [alvo] = await app.db.select().from(usuarios).where(and(eq(usuarios.id, req.params.id), isNull(usuarios.excluidoEm), daEmpresa(req)));
    if (!alvo) return res.code(404).send({ erro: 'Usuário não encontrado.' });
    if (alvo.id === req.usuario!.id) return res.code(400).send({ erro: 'Você não pode excluir o próprio acesso.' });
    if (contaDoPresidente(alvo, req.usuario!.id)) return res.code(403).send({ erro: MSG_PRESIDENTE });
    await app.db.update(usuarios).set({
      ativo: false, excluidoEm: new Date(), login: null, ultimoAcessoEm: null,
      email: `excluido-${alvo.id}@removido.invalid`,
    }).where(eq(usuarios.id, alvo.id));
    await encerrarSessoesDoUsuario(app.db, alvo.id);
    return { ok: true };
  });
}
