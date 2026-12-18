import { sql } from 'drizzle-orm';
import { d, type Decimal } from '@sistema/motor-calculo';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import { inserirLancamento, type Exec } from '../financeiro/servico.js';

/**
 * Estoque de insumos (Gabriel, 17/12/2026): deslizante, entretela, garra, terminal. Tudo por empresa (loja_id).
 *  - O produto segue no catálogo com o MESMO custo unitário: o custo do pedido e a meta continuam pelo custo unitário.
 *  - Unidade de consumo = unidade do produto (UN, ML...); compra em pacote/rolo de N unidades (fator_embalagem).
 *  - O caixa sai só na COMPRA do pacote (lançamento origem ESTOQUE, conta 3.06). A linha do insumo fica na ordem de compra, mas fora do valor a pagar dela.
 *  - Todo movimento fica no log (estoque_movimentos). Nada é apagado: erro se corrige com estorno. Saldo negativo é permitido, com aviso.
 *  - Baixa automática por item ("momento da baixa"): COSTURA (ao enviar/receber a ordem de costura) ou INSTALACAO (ao registrar a instalação
 *    realizada), sempre pela quantidade dos componentes do pedido; MANUAL nunca baixa sozinho.
 */
export class ErroEstoque extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export const LOCAIS = ['COSTUREIRA', 'CASA', 'OUTRO'] as const;
export const MOMENTOS = ['COSTURA', 'INSTALACAO', 'MANUAL'] as const;
export const NOME_LOCAL: Record<string, string> = { COSTUREIRA: 'Costureira', CASA: 'Casa', OUTRO: 'Outro' };
export const NOME_MOMENTO: Record<string, string> = { COSTURA: 'Ao enviar a ordem de costura', INSTALACAO: 'Na instalação', MANUAL: 'Só manual' };

async function linhas<T>(db: Exec, q: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(q)).rows as T[];
}
const q4 = (x: Decimal) => x.toFixed(4);

type Item = {
  produtoId: string; lojaId: string; ativo: boolean; embalagem: string; fator: string; local: string; minimo: string; baixaEm: string;
  saldo: string; custoMedio: string; sku: string; nome: string; unidade: string;
};

async function lerItem(db: Exec, lojaId: string, produtoId: string, travar = false): Promise<Item | null> {
  const [i] = await linhas<Item>(db, sql`
    SELECT e.produto_id AS "produtoId", e.loja_id AS "lojaId", e.ativo, e.embalagem, e.fator_embalagem::text AS fator, e.local, e.minimo::text AS minimo,
           e.baixa_em AS "baixaEm", e.saldo::text AS saldo, e.custo_medio::text AS "custoMedio", p.sku, p.nome, p.unidade_medida::text AS unidade
      FROM estoque_itens e JOIN produtos p ON p.id = e.produto_id
     WHERE e.produto_id = ${produtoId} AND e.loja_id = ${lojaId} ${travar ? sql`FOR UPDATE OF e` : sql``}`);
  return i ?? null;
}

type Mov = {
  tipo: 'ENTRADA' | 'BAIXA' | 'AJUSTE' | 'ESTORNO'; delta: Decimal; data: string; motivo?: string | null; momento?: string | null;
  custoUnitario?: Decimal | null; custoTotal?: Decimal | null; embalagens?: Decimal | null; fornecedorId?: string | null;
  pedidoId?: string | null; lancamentoId?: string | null; estornoDe?: string | null; novoCustoMedio?: Decimal | null;
};

/** Grava o movimento e atualiza o saldo (o item já veio travado com FOR UPDATE). */
async function movimentar(tx: Exec, item: Item, m: Mov, usuarioId: string | null): Promise<{ id: string; saldoApos: Decimal }> {
  const saldoApos = d(item.saldo).plus(m.delta);
  await tx.execute(sql`UPDATE estoque_itens SET saldo = ${q4(saldoApos)}, ultimo_movimento_em = NOW(), atualizado_em = NOW(),
    custo_medio = COALESCE(${m.novoCustoMedio ? m.novoCustoMedio.toFixed(6) : null}::numeric, custo_medio)
    WHERE produto_id = ${item.produtoId}`);
  const [r] = await linhas<{ id: string }>(tx, sql`
    INSERT INTO estoque_movimentos (loja_id, produto_id, tipo, quantidade, saldo_apos, custo_unitario, custo_total, embalagens, data, motivo, momento,
      fornecedor_id, pedido_id, lancamento_id, estorno_de, usuario_id)
    VALUES (${item.lojaId}, ${item.produtoId}, ${m.tipo}, ${q4(m.delta)}, ${q4(saldoApos)}, ${m.custoUnitario ? m.custoUnitario.toFixed(6) : null},
      ${m.custoTotal ? m.custoTotal.toFixed(2) : null}, ${m.embalagens ? q4(m.embalagens) : null}, ${m.data}::date, ${m.motivo ?? null}, ${m.momento ?? null},
      ${m.fornecedorId ?? null}, ${m.pedidoId ?? null}, ${m.lancamentoId ?? null}, ${m.estornoDe ?? null}, ${usuarioId})
    RETURNING id`);
  item.saldo = q4(saldoApos);
  return { id: r!.id, saldoApos };
}

const motivoObrigatorio = (motivo: string | null | undefined, para: string) => {
  const t = (motivo ?? '').trim();
  if (t.length < 3) throw new ErroEstoque(`Informe o motivo ${para}.`);
  return t.slice(0, 300);
};

// ------------------------------------------------------------------ configuração e consulta

export type ConfigItem = { embalagem: string; fatorEmbalagem: string; local: string; minimo: string; baixaEm: string; ativo: boolean };

/** Marca (ou ajusta) um produto do catálogo como "controla estoque". Não mexe em preço nem custo. */
export async function configurarItem(db: Banco, u: UsuarioSessao, produtoId: string, c: ConfigItem) {
  if (!d(c.fatorEmbalagem).gt(0)) throw new ErroEstoque('Informe quantas unidades vêm em cada pacote ou rolo.');
  if (d(c.minimo).lt(0)) throw new ErroEstoque('O estoque mínimo não pode ser negativo.');
  if (!(LOCAIS as readonly string[]).includes(c.local)) throw new ErroEstoque('Local inválido.');
  if (!(MOMENTOS as readonly string[]).includes(c.baixaEm)) throw new ErroEstoque('Momento da baixa inválido.');
  return db.transaction(async (tx) => {
    const [p] = await linhas<{ id: string }>(tx, sql`SELECT id FROM produtos WHERE id = ${produtoId} AND loja_id = ${u.lojaId}`);
    if (!p) throw new ErroEstoque('Produto não encontrado.', 404);
    await tx.execute(sql`
      INSERT INTO estoque_itens (produto_id, loja_id, ativo, embalagem, fator_embalagem, local, minimo, baixa_em)
      VALUES (${produtoId}, ${u.lojaId}, ${c.ativo}, ${c.embalagem.trim().slice(0, 30) || 'pacote'}, ${q4(d(c.fatorEmbalagem))}, ${c.local}, ${q4(d(c.minimo))}, ${c.baixaEm})
      ON CONFLICT (produto_id) DO UPDATE SET ativo = EXCLUDED.ativo, embalagem = EXCLUDED.embalagem, fator_embalagem = EXCLUDED.fator_embalagem,
        local = EXCLUDED.local, minimo = EXCLUDED.minimo, baixa_em = EXCLUDED.baixa_em, atualizado_em = NOW()`);
    return (await lerItem(tx, u.lojaId, produtoId))!;
  });
}

/** Produtos do catálogo que ainda não controlam estoque (para escolher na tela). Sem custo. */
export async function candidatos(db: Exec, lojaId: string, busca: string) {
  const like = `%${busca.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  return linhas<{ id: string; sku: string; nome: string; unidade: string }>(db, sql`
    SELECT p.id, p.sku, p.nome, p.unidade_medida::text AS unidade FROM produtos p
     WHERE p.loja_id = ${lojaId} AND p.ativo AND p.categoria_id <> 9
       AND NOT EXISTS (SELECT 1 FROM estoque_itens e WHERE e.produto_id = p.id)
       AND (p.sku ILIKE ${like} OR p.nome ILIKE ${like}) ORDER BY p.nome LIMIT 30`);
}

export type LinhaEstoque = Item & {
  situacao: 'OK' | 'BAIXO' | 'ZERADO' | 'NEGATIVO'; ultimoMovimento: string | null; mediaPorPedido: string | null; pedidosQueAtende: number | null;
  embalagensNoSaldo: string;
};

/**
 * Saldo por item. "Pedidos que o saldo ainda atende" = saldo / consumo médio por pedido (pedidos dos últimos 120 dias
 * que usaram o item, pelos componentes do orçamento do pedido); sem histórico, fica sem estimativa.
 */
export async function listarEstoque(db: Exec, lojaId: string, f: { alertas?: boolean; incluirDesligados?: boolean } = {}): Promise<LinhaEstoque[]> {
  const itens = await linhas<Item & { ultimo: string | null }>(db, sql`
    SELECT e.produto_id AS "produtoId", e.loja_id AS "lojaId", e.ativo, e.embalagem, e.fator_embalagem::text AS fator, e.local, e.minimo::text AS minimo,
           e.baixa_em AS "baixaEm", e.saldo::text AS saldo, e.custo_medio::text AS "custoMedio", p.sku, p.nome, p.unidade_medida::text AS unidade,
           to_char(e.ultimo_movimento_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI') AS ultimo
      FROM estoque_itens e JOIN produtos p ON p.id = e.produto_id
     WHERE e.loja_id = ${lojaId} ${f.incluirDesligados ? sql`` : sql`AND e.ativo`} ORDER BY p.nome`);
  if (itens.length === 0) return [];
  const ids = sql`ARRAY[${sql.join(itens.map((i) => sql`${i.produtoId}::uuid`), sql`, `)}]`;
  const medias = await linhas<{ produtoId: string; media: string }>(db, sql`
    SELECT x.produto_id AS "produtoId", AVG(x.q)::text AS media FROM (
      SELECT p.id, oc.produto_id, SUM(oc.quantidade_final) AS q
        FROM pedidos p JOIN orcamento_itens_compostos i ON i.orcamento_id = p.orcamento_id
        JOIN orcamento_componentes oc ON oc.item_composto_id = i.id
       WHERE p.loja_id = ${lojaId} AND p.status_operacional <> 'CANCELADO' AND oc.produto_id = ANY(${ids})
         AND p.data_compra >= NOW() - INTERVAL '120 days' GROUP BY p.id, oc.produto_id) x GROUP BY x.produto_id`);
  const mediaDe = new Map(medias.map((m) => [m.produtoId, d(m.media)]));
  const lista = itens.map((i): LinhaEstoque => {
    const saldo = d(i.saldo);
    const situacao = saldo.lt(0) ? 'NEGATIVO' : saldo.eq(0) ? 'ZERADO' : saldo.lte(d(i.minimo)) && d(i.minimo).gt(0) ? 'BAIXO' : 'OK';
    const media = mediaDe.get(i.produtoId);
    return {
      ...i, situacao, ultimoMovimento: i.ultimo, embalagensNoSaldo: saldo.div(d(i.fator)).toFixed(2),
      mediaPorPedido: media && media.gt(0) ? media.toFixed(2) : null,
      pedidosQueAtende: media && media.gt(0) ? Math.max(0, Math.floor(saldo.div(media).toNumber())) : null,
    };
  });
  return f.alertas ? lista.filter((l) => l.situacao !== 'OK') : lista;
}

export async function listarMovimentos(db: Exec, lojaId: string, produtoId: string, limite = 100) {
  return linhas<Record<string, unknown>>(db, sql`
    SELECT m.id, m.tipo, m.quantidade::text AS quantidade, m.saldo_apos::text AS "saldoApos", m.custo_unitario::text AS "custoUnitario",
           m.custo_total::text AS "custoTotal", m.embalagens::text AS embalagens, to_char(m.data, 'YYYY-MM-DD') AS data, m.motivo, m.momento,
           f.nome_fantasia AS fornecedor, pe.numero_pedido AS "pedidoNumero", m.pedido_id AS "pedidoId", m.lancamento_id AS "lancamentoId",
           m.estorno_de AS "estornoDe", (m.estornado_em IS NOT NULL) AS estornado, us.nome AS usuario,
           to_char(m.criado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI') AS "criadoEm"
      FROM estoque_movimentos m LEFT JOIN fornecedores f ON f.id = m.fornecedor_id LEFT JOIN pedidos pe ON pe.id = m.pedido_id
      LEFT JOIN usuarios us ON us.id = m.usuario_id
     WHERE m.loja_id = ${lojaId} AND m.produto_id = ${produtoId} ORDER BY m.criado_em DESC, m.id LIMIT ${Math.min(Math.max(limite, 1), 500)}`);
}

// ------------------------------------------------------------------ entrada (compra de pacote/rolo)

export type EntradaCompra = {
  produtoId: string; data: string; embalagens?: string; quantidade?: string; custoTotal: string; fornecedorId?: string | null;
  vencimento?: string | null; pago?: boolean; contaFinanceiraId?: string | null; observacoes?: string | null;
};

/**
 * Compra de pacote/rolo: soma ao saldo, calcula o custo unitário da compra e o custo médio, e lança UMA conta a pagar (origem ESTOQUE,
 * conta 3.06) ligada ao movimento. Sem pedido: não duplica o custo que o pedido já leva pelo custo unitário.
 */
export async function registrarEntrada(db: Banco, u: UsuarioSessao, e: EntradaCompra) {
  const custo = d(e.custoTotal);
  if (!custo.gt(0)) throw new ErroEstoque('Informe o custo total da compra.');
  return db.transaction(async (tx) => {
    const item = await lerItem(tx, u.lojaId, e.produtoId, true);
    if (!item) throw new ErroEstoque('Este produto não controla estoque.', 404);
    if (!item.ativo) throw new ErroEstoque('O controle de estoque deste item está desligado.', 409);
    const emb = e.embalagens ? d(e.embalagens) : null;
    const qtd = emb ? emb.mul(d(item.fator)) : e.quantidade ? d(e.quantidade) : null;
    if (!qtd || !qtd.gt(0)) throw new ErroEstoque(`Informe quantos ${item.embalagem}s foram comprados.`);
    if (e.fornecedorId) {
      const [f] = await linhas<{ id: string }>(tx, sql`SELECT id FROM fornecedores WHERE id = ${e.fornecedorId} AND loja_id = ${u.lojaId}`);
      if (!f) throw new ErroEstoque('Fornecedor não encontrado.', 404);
    }
    const unit = custo.div(qtd);
    const base = d(item.saldo).gt(0) ? d(item.saldo) : d(0);
    const novoMedio = base.mul(d(item.custoMedio)).plus(custo).div(base.plus(qtd));
    const pago = e.pago === true;
    const lancId = await inserirLancamento(tx, {
      lojaId: u.lojaId, tipo: 'DESPESA', origem: 'ESTOQUE', planoConta: '3.06', descricao: `Compra de estoque: ${item.nome} (${emb ? `${emb.toFixed(2)} ${item.embalagem}` : `${qtd.toFixed(2)} ${item.unidade}`})`,
      valor: custo, competencia: e.data, vencimento: e.vencimento ?? e.data, fornecedorId: e.fornecedorId ?? null, usuarioId: u.id,
      status: pago ? 'LIQUIDADO' : 'PREVISTO', liquidacao: pago ? e.data : null, contaFinanceiraId: pago ? e.contaFinanceiraId ?? null : null,
      observacoes: e.observacoes ?? null,
    });
    const m = await movimentar(tx, item, {
      tipo: 'ENTRADA', delta: qtd, data: e.data, custoUnitario: unit, custoTotal: custo, embalagens: emb, fornecedorId: e.fornecedorId ?? null,
      lancamentoId: lancId, motivo: e.observacoes ?? null, novoCustoMedio: novoMedio,
    }, u.id);
    return { movimentoId: m.id, lancamentoId: lancId, quantidade: qtd.toFixed(2), custoUnitario: unit.toFixed(4), saldo: m.saldoApos.toFixed(2) };
  });
}

// ------------------------------------------------------------------ ajuste e inventário

/** Ajuste manual (contagem com a costureira ou correção). Informe a CONTAGEM (saldo certo) ou a DIFERENÇA, e sempre o motivo. */
export async function ajustarSaldo(db: Banco, u: UsuarioSessao, e: { produtoId: string; contagem?: string; diferenca?: string; motivo: string; data?: string }) {
  const motivo = motivoObrigatorio(e.motivo, 'do ajuste');
  if ((e.contagem == null) === (e.diferenca == null)) throw new ErroEstoque('Informe a contagem OU a diferença.');
  return db.transaction(async (tx) => {
    const item = await lerItem(tx, u.lojaId, e.produtoId, true);
    if (!item) throw new ErroEstoque('Este produto não controla estoque.', 404);
    const anterior = d(item.saldo);
    const delta = e.contagem != null ? d(e.contagem).minus(anterior) : d(e.diferenca!);
    const m = await movimentar(tx, item, { tipo: 'AJUSTE', delta, data: e.data ?? hojeLoja(), motivo, momento: 'MANUAL' }, u.id);
    return { movimentoId: m.id, saldoAnterior: anterior.toFixed(2), diferenca: delta.toFixed(2), saldo: m.saldoApos.toFixed(2), avisos: m.saldoApos.lt(0) ? ['O saldo ficou negativo.'] : [] };
  });
}

/** Estorno: movimento contrário ligado ao original (que fica marcado). A conta a pagar de uma ENTRADA ainda em aberto é cancelada. */
export async function estornarMovimento(db: Banco, u: UsuarioSessao, movimentoId: string, motivoTxt: string) {
  const motivo = motivoObrigatorio(motivoTxt, 'do estorno');
  return db.transaction(async (tx) => {
    const [m] = await linhas<{
      id: string; produtoId: string; tipo: string; quantidade: string; estornado: boolean; lancamentoId: string | null; pedidoId: string | null; momento: string | null;
      custoTotal: string | null;
    }>(tx, sql`
      SELECT id, produto_id AS "produtoId", tipo, quantidade::text AS quantidade, (estornado_em IS NOT NULL) AS estornado, lancamento_id AS "lancamentoId",
             pedido_id AS "pedidoId", momento, custo_total::text AS "custoTotal"
        FROM estoque_movimentos WHERE id = ${movimentoId} AND loja_id = ${u.lojaId} FOR UPDATE`);
    if (!m) throw new ErroEstoque('Movimento não encontrado.', 404);
    if (m.tipo === 'ESTORNO') throw new ErroEstoque('Um estorno não pode ser estornado: faça um ajuste.', 409);
    if (m.estornado) throw new ErroEstoque('Este movimento já foi estornado.', 409);
    const item = await lerItem(tx, u.lojaId, m.produtoId, true);
    if (!item) throw new ErroEstoque('Item não encontrado.', 404);
    const r = await movimentar(tx, item, { tipo: 'ESTORNO', delta: d(m.quantidade).neg(), data: hojeLoja(), motivo, estornoDe: m.id, pedidoId: m.pedidoId, momento: m.momento, custoTotal: m.custoTotal ? d(m.custoTotal) : null }, u.id);
    await tx.execute(sql`UPDATE estoque_movimentos SET estornado_em = NOW() WHERE id = ${m.id}`);
    const avisos: string[] = [];
    if (m.tipo === 'ENTRADA' && m.lancamentoId) {
      const [l] = await linhas<{ status: string }>(tx, sql`SELECT status FROM lancamentos_financeiros WHERE id = ${m.lancamentoId} FOR UPDATE`);
      if (l?.status === 'PREVISTO') await tx.execute(sql`UPDATE lancamentos_financeiros SET status = 'CANCELADO', atualizado_em = NOW() WHERE id = ${m.lancamentoId}`);
      else if (l?.status === 'LIQUIDADO') avisos.push('A compra já estava paga no Financeiro: desfaça o pagamento por lá se for o caso.');
    }
    if (r.saldoApos.lt(0)) avisos.push('O saldo ficou negativo.');
    return { movimentoId: r.id, saldo: r.saldoApos.toFixed(2), avisos };
  });
}

// ------------------------------------------------------------------ consumo do pedido (prévia, baixa e aviso)

export type LinhaConsumo = {
  produtoId: string; sku: string; nome: string; unidade: string; local: string; momento: string; necessario: string; baixado: string; pendente: string;
  saldo: string; saldoApos: string; falta: boolean;
};

/** Quantidade que os componentes de um orçamento pedem de cada item que controla estoque. */
async function necessarioDoOrcamento(db: Exec, lojaId: string, orcamentoId: string) {
  return linhas<{ produtoId: string; necessario: string }>(db, sql`
    SELECT oc.produto_id AS "produtoId", SUM(oc.quantidade_final)::text AS necessario
      FROM orcamento_itens_compostos i JOIN orcamento_componentes oc ON oc.item_composto_id = i.id
      JOIN estoque_itens e ON e.produto_id = oc.produto_id AND e.loja_id = ${lojaId} AND e.ativo
     WHERE i.orcamento_id = ${orcamentoId} GROUP BY oc.produto_id`);
}

/**
 * O que o pedido consome de cada item com estoque e o que já foi baixado (baixas automáticas ou manuais ligadas ao pedido; estorno
 * não "devolve" a baixa automática: quem estorna acerta o saldo à mão). `momento` filtra pelo momento da baixa do item.
 */
export async function previaDoPedido(db: Exec, lojaId: string, pedidoId: string, momento?: string): Promise<LinhaConsumo[]> {
  const [p] = await linhas<{ orcamentoId: string }>(db, sql`SELECT orcamento_id AS "orcamentoId" FROM pedidos WHERE id = ${pedidoId} AND loja_id = ${lojaId}`);
  if (!p) return [];
  const nec = await necessarioDoOrcamento(db, lojaId, p.orcamentoId);
  if (nec.length === 0) return [];
  const ids = sql`ARRAY[${sql.join(nec.map((n) => sql`${n.produtoId}::uuid`), sql`, `)}]`;
  const baixas = await linhas<{ produtoId: string; q: string }>(db, sql`
    SELECT produto_id AS "produtoId", COALESCE(-SUM(quantidade), 0)::text AS q FROM estoque_movimentos
     WHERE pedido_id = ${pedidoId} AND tipo = 'BAIXA' AND produto_id = ANY(${ids}) GROUP BY produto_id`);
  const jaBaixado = new Map(baixas.map((b) => [b.produtoId, d(b.q)]));
  const out: LinhaConsumo[] = [];
  for (const n of nec) {
    const it = await lerItem(db, lojaId, n.produtoId);
    if (!it) continue;
    if (momento && it.baixaEm !== momento) continue;
    const necessario = d(n.necessario);
    const baixado = jaBaixado.get(n.produtoId) ?? d(0);
    const pendente = necessario.minus(baixado).gt(0) && it.baixaEm !== 'MANUAL' ? necessario.minus(baixado) : d(0);
    out.push({
      produtoId: it.produtoId, sku: it.sku, nome: it.nome, unidade: it.unidade, local: it.local, momento: it.baixaEm, necessario: necessario.toFixed(2),
      baixado: baixado.toFixed(2), pendente: pendente.toFixed(2), saldo: d(it.saldo).toFixed(2), saldoApos: d(it.saldo).minus(pendente).toFixed(2),
      falta: d(it.saldo).lt(necessario.minus(baixado).gt(0) ? necessario.minus(baixado) : d(0)),
    });
  }
  return out.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

export type AjusteBaixa = { produtoId: string; quantidade: string; motivo?: string | null };

/**
 * Baixa os insumos do pedido do `momento` informado (idempotente: só baixa o que ainda não foi baixado). `ajustes` troca a
 * quantidade de um item, com motivo obrigatório quando difere do calculado. Retorna as linhas baixadas e os avisos (saldo negativo).
 */
export async function baixarPedido(tx: Exec, u: UsuarioSessao, pedidoId: string, momento: 'COSTURA' | 'INSTALACAO', ajustes: AjusteBaixa[] = []) {
  await tx.execute(sql`SELECT id FROM pedidos WHERE id = ${pedidoId} FOR UPDATE`);
  const linhasPrevia = (await previaDoPedido(tx, u.lojaId, pedidoId, momento)).filter((l) => d(l.pendente).gt(0));
  const [p] = await linhas<{ numero: string; orcamentoId: string }>(tx, sql`SELECT numero_pedido AS numero, orcamento_id AS "orcamentoId" FROM pedidos WHERE id = ${pedidoId}`);
  const custos = await linhas<{ produtoId: string; q: string; c: string }>(tx, sql`
    SELECT oc.produto_id AS "produtoId", SUM(oc.quantidade_final)::text AS q, SUM(oc.custo_total)::text AS c
      FROM orcamento_itens_compostos i JOIN orcamento_componentes oc ON oc.item_composto_id = i.id
     WHERE i.orcamento_id = ${p!.orcamentoId} GROUP BY oc.produto_id`);
  const custoDe = new Map(custos.map((c) => [c.produtoId, d(c.q).gt(0) ? d(c.c).div(d(c.q)) : d(0)]));
  const feitas: { produtoId: string; sku: string; nome: string; quantidade: string; saldo: string }[] = [];
  const avisos: string[] = [];
  const hoje = hojeLoja();
  for (const l of linhasPrevia) {
    const aj = ajustes.find((a) => a.produtoId === l.produtoId);
    let qtd = d(l.pendente);
    let motivo: string | null = null;
    if (aj) {
      const q = d(aj.quantidade);
      if (q.lt(0)) throw new ErroEstoque(`Quantidade inválida para ${l.nome}.`);
      if (!q.eq(qtd)) motivo = motivoObrigatorio(aj.motivo, `da mudança na baixa de ${l.nome}`);
      qtd = q;
    }
    if (qtd.lte(0) && !motivo) continue;
    const item = (await lerItem(tx, u.lojaId, l.produtoId, true))!;
    const cu = custoDe.get(l.produtoId) ?? d(0);
    const m = await movimentar(tx, item, {
      tipo: 'BAIXA', delta: qtd.neg(), data: hoje, pedidoId, momento, custoUnitario: cu, custoTotal: qtd.mul(cu), motivo: motivo ?? `Pedido ${p!.numero}`,
    }, u.id);
    feitas.push({ produtoId: l.produtoId, sku: l.sku, nome: l.nome, quantidade: qtd.toFixed(2), saldo: m.saldoApos.toFixed(2) });
    if (m.saldoApos.lt(0)) avisos.push(`${l.nome}: o saldo ficou negativo (${m.saldoApos.toFixed(2)} ${l.unidade}).`);
  }
  if (feitas.length) {
    await tx.execute(sql`INSERT INTO pedido_eventos (pedido_id, usuario_id, acao, descricao, detalhes, offline)
      VALUES (${pedidoId}, ${u.id}, 'ESTOQUE', ${`Baixa de estoque (${momento === 'COSTURA' ? 'ordem de costura' : 'instalação'}): ${feitas.map((f) => `${f.nome} ${f.quantidade}`).join('; ')}.${avisos.length ? ` ${avisos.join(' ')}` : ''}`},
        ${JSON.stringify({ baixas: feitas })}::jsonb, false)`);
  }
  return { baixas: feitas, avisos };
}

/** Aviso (sem bloquear a venda) quando o saldo não cobre um orçamento. `pedidoId` desconta o que o pedido já baixou. */
export async function avisoDoOrcamento(db: Exec, lojaId: string, orcamentoId: string) {
  const nec = await necessarioDoOrcamento(db, lojaId, orcamentoId);
  const out: { produtoId: string; sku: string; nome: string; unidade: string; local: string; precisa: string; saldo: string; falta: string }[] = [];
  for (const n of nec) {
    const it = await lerItem(db, lojaId, n.produtoId);
    if (!it) continue;
    const precisa = d(n.necessario);
    if (d(it.saldo).lt(precisa)) {
      out.push({
        produtoId: it.produtoId, sku: it.sku, nome: it.nome, unidade: it.unidade, local: it.local, precisa: precisa.toFixed(2), saldo: d(it.saldo).toFixed(2),
        falta: precisa.minus(d(it.saldo).gt(0) ? d(it.saldo) : d(0)).toFixed(2),
      });
    }
  }
  return out;
}

/** Aviso do pedido: só o que ainda falta baixar (o que já saiu do saldo não conta de novo). */
export async function avisoDoPedido(db: Exec, lojaId: string, pedidoId: string) {
  return (await previaDoPedido(db, lojaId, pedidoId)).filter((l) => l.falta).map((l) => ({
    produtoId: l.produtoId, sku: l.sku, nome: l.nome, unidade: l.unidade, local: l.local, precisa: d(l.necessario).minus(d(l.baixado)).toFixed(2), jaBaixado: l.baixado, saldo: l.saldo,
  }));
}

/** Quais produtos controlam estoque (ativos) nesta empresa: usado ao gerar a ordem de compra. */
export async function produtosComEstoque(db: Exec, lojaId: string, produtoIds: string[]): Promise<Set<string>> {
  if (produtoIds.length === 0) return new Set();
  const ids = sql`ARRAY[${sql.join(produtoIds.map((i) => sql`${i}::uuid`), sql`, `)}]`;
  const rs = await linhas<{ id: string }>(db, sql`SELECT produto_id AS id FROM estoque_itens WHERE loja_id = ${lojaId} AND ativo AND produto_id = ANY(${ids})`);
  return new Set(rs.map((r) => r.id));
}
