import { ehAdminOuGerente, pode } from '../auth/permissoes.js';
import { timingSafeEqual, createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { ErroOrcamento, lerCabecalho, noEscopo } from './servico.js';

/**
 * Exclusão de orçamentos (Gabriel, 30/11/2026). Sempre o projeto inteiro (todas as versões).
 * - Perdido COM motivo: pode excluir (vendedor nos dele, ADMIN em todos).
 * - Virou pedido: NUNCA, a não ser pelo ADMIN com a senha de exclusão (config.senhaExclusaoPedido).
 *   O pedido vai junto (compras, agenda, aceite, pós-venda). Contas a receber/pagar em aberto do
 *   pedido saem; o que já foi pago/recebido (LIQUIDADO) fica no caixa, só sem o vínculo.
 * - Sem atualização há N meses (padrão 6) e sem pedido: a rotina do servidor exclui sozinha.
 * Medições da agenda ficam (perdem só o vínculo com o orçamento). Cada exclusão deixa uma linha em
 * orcamentos_excluidos.
 */

type Tx = Parameters<Parameters<Banco['transaction']>[0]>[0];
type Exec = Banco | Tx;
type Motivo = 'PERDIDO' | 'VAZIO' | 'PEDIDO_ADMIN' | 'SEM_ATUALIZACAO';

async function linhas<T>(db: Exec, q: SQL): Promise<T[]> {
  return (await db.execute(q)).rows as T[];
}

type Grupo = {
  grupoId: string; lojaId: string; codigo: string; versoes: number; status: string; motivoPerda: string | null;
  clienteNome: string | null; vendedorNome: string | null; total: string | null;
  pedidoId: string | null; pedidoNumero: string | null; virouPedido: boolean;
  /** Rascunho v1 nunca enviado e sem nenhum item (ex.: incluiu um produto e removeu). */
  vazio?: boolean;
};

/** Situação do projeto para excluir. `virouPedido` também pega versão APROVADA ou aditivo (por segurança). */
async function lerGrupo(db: Exec, grupoId: string, travar = false): Promise<Grupo | null> {
  if (travar) await db.execute(sql`SELECT id FROM orcamentos WHERE grupo_id = ${grupoId} FOR UPDATE`);
  const [g] = await linhas<Grupo>(db, sql`
    SELECT o.grupo_id AS "grupoId", o.loja_id AS "lojaId", o.codigo_sequencial AS codigo,
           (SELECT COUNT(*)::int FROM orcamentos x WHERE x.grupo_id = o.grupo_id) AS versoes,
           o.status::text AS status, o.motivo_perda AS "motivoPerda", c.nome_completo AS "clienteNome", u.nome AS "vendedorNome",
           o.valor_total_venda AS total, p.id AS "pedidoId", p.numero_pedido AS "pedidoNumero",
           (p.id IS NOT NULL OR EXISTS (SELECT 1 FROM orcamentos x WHERE x.grupo_id = o.grupo_id
              AND (x.status = 'APROVADO' OR x.aditivo_pedido_id IS NOT NULL))
              OR EXISTS (SELECT 1 FROM pedidos px WHERE px.orcamento_id IN (SELECT id FROM orcamentos x WHERE x.grupo_id = o.grupo_id)
                                                     OR px.orcamento_aprovado_id IN (SELECT id FROM orcamentos x WHERE x.grupo_id = o.grupo_id))) AS "virouPedido",
           ((SELECT COUNT(*) FROM orcamentos x WHERE x.grupo_id = o.grupo_id) = 1 AND o.status = 'RASCUNHO'
              AND NOT EXISTS (SELECT 1 FROM orcamento_itens_compostos ic WHERE ic.orcamento_id = o.id)) AS vazio
      FROM orcamentos o
      JOIN clientes c ON c.id = o.cliente_id
      JOIN usuarios u ON u.id = o.vendedor_id
      LEFT JOIN pedidos p ON p.grupo_orcamento_id = o.grupo_id
     WHERE o.grupo_id = ${grupoId}
     ORDER BY o.versao DESC LIMIT 1`);
  return g ?? null;
}

export type Exclusao = { pode: boolean; exigeSenha: boolean; explicacao: string | null };

/** O que a tela mostra. A opção com senha nem existe para quem não é ADMIN. */
export function regraExclusao(u: UsuarioSessao, g: Pick<Grupo, 'status' | 'motivoPerda' | 'virouPedido' | 'vazio'>): Exclusao {
  // Interruptor "Excluir orçamento" (Permissões do Gerente Geral): desligado, não exclui nada.
  if (!pode(u, 'orcamentos.excluir')) return { pode: false, exigeSenha: false, explicacao: null };
  if (g.virouPedido) {
    return ehAdminOuGerente(u)
      ? { pode: true, exigeSenha: true, explicacao: 'Virou pedido: a exclusão apaga também o pedido e precisa da senha de exclusão.' }
      : { pode: false, exigeSenha: false, explicacao: null };
  }
  // Gabriel (14/12/2026): rascunho que ficou sem itens não precisa de motivo; pode sair da lista.
  if (g.vazio && !g.virouPedido) return { pode: true, exigeSenha: false, explicacao: null };
  if (g.status === 'PERDIDO' && g.motivoPerda?.trim()) return { pode: true, exigeSenha: false, explicacao: null };
  return { pode: false, exigeSenha: false, explicacao: 'Para excluir, marque como perdido e informe o motivo.' };
}

export async function exclusaoDoOrcamento(db: Exec, u: UsuarioSessao, grupoId: string): Promise<Exclusao> {
  const g = await lerGrupo(db, grupoId);
  return g ? regraExclusao(u, g) : { pode: false, exigeSenha: false, explicacao: null };
}

export function senhaConfere(digitada: string | undefined, certa: string): boolean {
  // Compara o hash (mesmo tamanho) para não vazar nada pelo tempo de resposta.
  const h = (s: string) => createHash('sha256').update(s).digest();
  return typeof digitada === 'string' && timingSafeEqual(h(digitada), h(certa));
}

/** Apaga o projeto inteiro (e o pedido, se houver) dentro da transação já aberta. */
async function apagarGrupo(tx: Tx, g: Grupo, motivo: Motivo, usuarioId: string | null) {
  const ids = sql`(SELECT id FROM orcamentos WHERE grupo_id = ${g.grupoId})`;
  await tx.execute(sql`INSERT INTO orcamentos_excluidos (loja_id, grupo_id, codigo, versoes, status, cliente_nome, vendedor_nome,
      valor_total, motivo_perda, pedido_numero, motivo, excluido_por_id)
    VALUES (${g.lojaId}, ${g.grupoId}, ${g.codigo}, ${g.versoes}, ${g.status}, ${g.clienteNome}, ${g.vendedorNome},
      ${g.total}, ${g.motivoPerda}, ${g.pedidoNumero}, ${motivo}, ${usuarioId})`);
  // Medição da agenda continua existindo (só perde o vínculo).
  await tx.execute(sql`UPDATE medicoes SET orcamento_id = NULL WHERE orcamento_id IN ${ids}`);
  await tx.execute(sql`UPDATE medicoes SET orcamento_gerado_id = NULL WHERE orcamento_gerado_id IN ${ids}`);
  // Versão de outro projeto que tenha nascido desta (não deveria existir): só solta a referência.
  await tx.execute(sql`UPDATE orcamentos SET orcamento_origem_id = NULL WHERE orcamento_origem_id IN ${ids} AND grupo_id <> ${g.grupoId}`);
  const pedidos = await linhas<{ id: string }>(tx, sql`
    SELECT id FROM pedidos WHERE grupo_orcamento_id = ${g.grupoId} OR orcamento_id IN ${ids} OR orcamento_aprovado_id IN ${ids}`);
  if (pedidos.length) {
    if (motivo !== 'PEDIDO_ADMIN') throw new ErroOrcamento('Orçamento que virou pedido não pode ser excluído.', 409);
    const pids = sql.join(pedidos.map((p) => sql`${p.id}::uuid`), sql`, `);
    await tx.execute(sql`UPDATE orcamentos SET aditivo_pedido_id = NULL WHERE aditivo_pedido_id IN (${pids})`);
    // Dinheiro que já entrou ou saiu fica no caixa; o que estava só previsto sai com o pedido.
    await tx.execute(sql`DELETE FROM lancamentos_financeiros WHERE pedido_id IN (${pids}) AND status <> 'LIQUIDADO'`);
    await tx.execute(sql`UPDATE lancamentos_financeiros SET pedido_id = NULL WHERE pedido_id IN (${pids})`);
    await tx.execute(sql`DELETE FROM pedidos WHERE id IN (${pids})`);
  }
  // Itens, componentes, auditoria e links públicos saem em cascata.
  await tx.execute(sql`DELETE FROM orcamentos WHERE grupo_id = ${g.grupoId}`);
}

/** Exclusão pedida na tela. A regra vale aqui no servidor, não só no botão. */
export async function excluirOrcamento(db: Banco, u: UsuarioSessao, id: string, senha: string | undefined, senhaCerta: string) {
  const c = await lerCabecalho(db, id);
  if (!c || !noEscopo(u, c)) throw new ErroOrcamento('Orçamento não encontrado.', 404);
  return db.transaction(async (tx) => {
    const g = await lerGrupo(tx, c.grupoId, true);
    if (!g) throw new ErroOrcamento('Orçamento não encontrado.', 404);
    const regra = regraExclusao(u, g);
    if (g.virouPedido) {
      if (!regra.pode) throw new ErroOrcamento('Orçamento que virou pedido não pode ser excluído.', 403);
      if (!senhaConfere(senha, senhaCerta)) throw new ErroOrcamento('Senha de exclusão incorreta.', 403);
      await apagarGrupo(tx, g, 'PEDIDO_ADMIN', u.id);
    } else {
      if (!regra.pode) throw new ErroOrcamento('Só dá para excluir orçamento marcado como perdido, com o motivo informado (ou rascunho sem itens).', 409);
      await apagarGrupo(tx, g, g.vazio ? 'VAZIO' : 'PERDIDO', u.id);
    }
    return { grupoId: g.grupoId, codigo: g.codigo, pedidoNumero: g.pedidoNumero };
  });
}

/**
 * Rotina do servidor: exclui projetos sem atualização há `meses` que nunca viraram pedido.
 * Confere de novo, travado, dentro da transação de cada projeto (nada com pedido sai daqui).
 */
export async function excluirSemAtualizacao(db: Banco, meses: number, agora = new Date()): Promise<{ excluidos: string[] }> {
  if (!(meses > 0)) return { excluidos: [] };
  const limite = new Date(agora);
  limite.setMonth(limite.getMonth() - meses);
  const candidatos = await linhas<{ grupoId: string }>(db, sql`
    SELECT o.grupo_id AS "grupoId" FROM orcamentos o
     GROUP BY o.grupo_id
    HAVING MAX(o.atualizado_em) < ${limite.toISOString()}::timestamptz
       AND NOT BOOL_OR(o.status = 'APROVADO' OR o.aditivo_pedido_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM pedidos p WHERE p.grupo_orcamento_id = o.grupo_id)
     LIMIT 500`);
  const excluidos: string[] = [];
  for (const { grupoId } of candidatos) {
    const codigo = await db.transaction(async (tx) => {
      const g = await lerGrupo(tx, grupoId, true);
      if (!g || g.virouPedido) return null;
      const [r] = await linhas<{ ultima: string }>(tx, sql`SELECT MAX(atualizado_em)::text AS ultima FROM orcamentos WHERE grupo_id = ${grupoId}`);
      if (!r || new Date(r.ultima) >= limite) return null; // mexeram nele agora há pouco
      await apagarGrupo(tx, g, 'SEM_ATUALIZACAO', null);
      return g.codigo;
    });
    if (codigo) excluidos.push(codigo);
  }
  return { excluidos };
}

/** Roda a limpeza 2 min depois de subir e a cada 6 horas. */
export function agendarLimpezaOrcamentos(opcoes: {
  db: Banco; meses: number; log: { info: (m: string) => void; error: (m: string) => void };
}): () => void {
  if (!(opcoes.meses > 0)) return () => {};
  let rodando = false;
  const rodar = async () => {
    if (rodando) return;
    rodando = true;
    try {
      const r = await excluirSemAtualizacao(opcoes.db, opcoes.meses);
      if (r.excluidos.length) opcoes.log.info(`Orçamentos sem atualização há ${opcoes.meses} meses excluídos: ${r.excluidos.join(', ')}`);
    } catch (e) {
      opcoes.log.error(`Limpeza de orçamentos falhou: ${(e as Error).message}`);
    } finally { rodando = false; }
  };
  const t = setInterval(rodar, 6 * 60 * 60_000);
  t.unref();
  setTimeout(rodar, 2 * 60_000).unref();
  return () => clearInterval(t);
}


/** O que está ligado a um cliente (para o resumo da exclusão definitiva). */
export async function vinculosDoCliente(db: Exec, clienteId: string) {
  const [r] = await linhas<Record<string, number>>(db, sql`
    SELECT (SELECT COUNT(DISTINCT grupo_id) FROM orcamentos WHERE cliente_id = ${clienteId})::int AS orcamentos,
           (SELECT COUNT(*) FROM pedidos WHERE cliente_id = ${clienteId})::int AS pedidos,
           (SELECT COUNT(*) FROM lancamentos_financeiros WHERE cliente_id = ${clienteId} AND status <> 'LIQUIDADO')::int AS financeiro_aberto,
           (SELECT COUNT(*) FROM lancamentos_financeiros WHERE cliente_id = ${clienteId} AND status = 'LIQUIDADO')::int AS financeiro_pago,
           (SELECT COUNT(*) FROM medicoes WHERE cliente_id = ${clienteId})::int AS medicoes,
           (SELECT COUNT(*) FROM reunioes WHERE cliente_id = ${clienteId})::int AS reunioes,
           (SELECT COUNT(*) FROM viagens_combustivel WHERE cliente_id = ${clienteId})::int AS combustivel`);
  return r ?? {};
}

/**
 * Exclusão definitiva do cliente COM o histórico (Gabriel, 12/12/2026), só o Presidente.
 * Apaga orçamentos (todas as versões), pedidos, medições/instalações, reuniões e viagens de combustível.
 * O que já foi pago/recebido fica no financeiro sem vínculo; o previsto sai. Cada projeto deixa
 * sua linha em orcamentos_excluidos.
 */
export async function excluirClienteComHistorico(db: Banco, u: UsuarioSessao, clienteId: string) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM clientes WHERE id = ${clienteId} FOR UPDATE`);
    const grupos = await linhas<{ grupoId: string }>(tx, sql`SELECT DISTINCT grupo_id AS "grupoId" FROM orcamentos WHERE cliente_id = ${clienteId}`);
    for (const { grupoId } of grupos) {
      const g = await lerGrupo(tx, grupoId, true);
      if (g) await apagarGrupo(tx, g, 'PEDIDO_ADMIN', u.id);
    }
    // Pedidos que sobraram ligados ao cliente (sem orçamento do mesmo grupo).
    const resto = await linhas<{ id: string }>(tx, sql`SELECT id FROM pedidos WHERE cliente_id = ${clienteId}`);
    if (resto.length) {
      const pids = sql.join(resto.map((p) => sql`${p.id}::uuid`), sql`, `);
      await tx.execute(sql`UPDATE orcamentos SET aditivo_pedido_id = NULL WHERE aditivo_pedido_id IN (${pids})`);
      await tx.execute(sql`DELETE FROM lancamentos_financeiros WHERE pedido_id IN (${pids}) AND status <> 'LIQUIDADO'`);
      await tx.execute(sql`UPDATE lancamentos_financeiros SET pedido_id = NULL WHERE pedido_id IN (${pids})`);
      await tx.execute(sql`DELETE FROM pedidos WHERE id IN (${pids})`);
    }
    await tx.execute(sql`DELETE FROM lancamentos_financeiros WHERE cliente_id = ${clienteId} AND status <> 'LIQUIDADO'`);
    await tx.execute(sql`UPDATE lancamentos_financeiros SET cliente_id = NULL WHERE cliente_id = ${clienteId}`);
    await tx.execute(sql`DELETE FROM medicoes WHERE cliente_id = ${clienteId}`);
    await tx.execute(sql`DELETE FROM reunioes WHERE cliente_id = ${clienteId}`);
    await tx.execute(sql`DELETE FROM viagens_combustivel WHERE cliente_id = ${clienteId}`);
    await tx.execute(sql`DELETE FROM clientes WHERE id = ${clienteId} AND loja_id = ${u.lojaId}`);
  });
}
