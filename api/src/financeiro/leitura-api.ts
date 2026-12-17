import { sql } from 'drizzle-orm';
import { d } from '@sistema/motor-calculo';
import type { Banco } from '../db/conexao.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import { termoLike } from '../cadastros/campos.js';

/**
 * Leitura do Financeiro para a API da Gabrielly (Fase 2, 17/12/2026). SÓ LEITURA: nada aqui grava, nem a rotina financeira
 * que a tela dispara ao abrir (contas fixas do mês); a tela continua gerando os lançamentos recorrentes.
 * Sem dado bancário: nada de limite/fechamento de cartão, anexos, observações, conta financeira do lançamento nem plano de contas.
 */

export type SituacaoLancamento = 'ABERTO' | 'VENCIDO' | 'PAGO' | 'TODOS';

export async function saldosApi(db: Banco, lojaId: string) {
  const { rows } = await db.execute<{ id: string; nome: string; tipo: string; saldo: string }>(sql`
    SELECT c.id, c.nome, c.tipo,
           (COALESCE(c.saldo_inicial, 0)
            + COALESCE((SELECT SUM(CASE WHEN l.tipo = 'RECEITA' THEN l.valor_liquido ELSE -l.valor_liquido END)
                          FROM lancamentos_financeiros l WHERE l.conta_id = c.id AND l.status = 'LIQUIDADO'), 0))::text AS saldo
      FROM contas_financeiras c
     WHERE c.loja_id = ${lojaId} AND c.ativo AND c.tipo <> 'CARTAO_CREDITO'
     ORDER BY c.nome`);
  const total = rows.reduce((s, c) => s.plus(d(c.saldo)), d(0));
  return { contas: rows, saldoTotal: total.toFixed(2) };
}

/** Totais a receber e a pagar por faixa de vencimento (vencido, hoje, 7 e 30 dias, total em aberto). */
export async function faixasApi(db: Banco, lojaId: string) {
  const hoje = hojeLoja();
  const faixa = (t: 'RECEITA' | 'DESPESA', k: string) => {
    const base = sql.raw(`tipo = '${t}' AND status = 'PREVISTO'${t === 'RECEITA' ? ' AND NOT cartao' : ''}`);
    return sql`
      COALESCE(SUM(valor_bruto) FILTER (WHERE ${base} AND data_vencimento < ${hoje}::date), 0)::text AS ${sql.raw(`"${k}Vencido"`)},
      COALESCE(SUM(valor_bruto) FILTER (WHERE ${base} AND data_vencimento = ${hoje}::date), 0)::text AS ${sql.raw(`"${k}Hoje"`)},
      COALESCE(SUM(valor_bruto) FILTER (WHERE ${base} AND data_vencimento > ${hoje}::date AND data_vencimento <= ${hoje}::date + 7), 0)::text AS ${sql.raw(`"${k}7Dias"`)},
      COALESCE(SUM(valor_bruto) FILTER (WHERE ${base} AND data_vencimento > ${hoje}::date AND data_vencimento <= ${hoje}::date + 30), 0)::text AS ${sql.raw(`"${k}30Dias"`)},
      COALESCE(SUM(valor_bruto) FILTER (WHERE ${base}), 0)::text AS ${sql.raw(`"${k}Total"`)}`;
  };
  const { rows: [r] } = await db.execute<Record<string, string>>(sql`
    SELECT ${faixa('RECEITA', 'receber')}, ${faixa('DESPESA', 'pagar')},
           COALESCE(SUM(valor_liquido) FILTER (WHERE tipo = 'RECEITA' AND status = 'PREVISTO' AND cartao), 0)::text AS "aCaminhoDaMaquininha"
      FROM lancamentos_financeiros WHERE loja_id = ${lojaId}`);
  const x = r!;
  const bloco = (k: string) => ({ vencido: x[`${k}Vencido`], hoje: x[`${k}Hoje`], proximos7Dias: x[`${k}7Dias`], proximos30Dias: x[`${k}30Dias`], totalEmAberto: x[`${k}Total`] });
  return { hoje, aReceber: bloco('receber'), aPagar: bloco('pagar'), aCaminhoDaMaquininha: x['aCaminhoDaMaquininha'] };
}

/** Pedidos entregues com saldo ainda a receber (o que a Gabrielly precisa cobrar). */
export async function saldosDePedidosApi(db: Banco, lojaId: string) {
  const { rows } = await db.execute(sql`
    SELECT p.id AS "pedidoId", p.numero_pedido AS "pedidoNumero", c.nome_completo AS cliente, SUM(l.valor_bruto)::text AS saldo,
           to_char(MIN(l.data_vencimento), 'YYYY-MM-DD') AS "primeiroVencimento"
      FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
      JOIN lancamentos_financeiros l ON l.pedido_id = p.id AND l.tipo = 'RECEITA' AND l.status = 'PREVISTO' AND NOT l.cartao
     WHERE p.loja_id = ${lojaId} AND p.status_operacional = 'INSTALADO_CONCLUIDO'
     GROUP BY p.id, p.numero_pedido, c.nome_completo ORDER BY MIN(l.data_vencimento) LIMIT 100`);
  return rows;
}

export interface FiltroLancamentos {
  tipo?: 'RECEITA' | 'DESPESA'; situacao: SituacaoLancamento; de?: string; ate?: string; busca?: string; pedidoId?: string; limite: number;
}

export async function lancamentosApi(db: Banco, lojaId: string, f: FiltroLancamentos) {
  const hoje = hojeLoja();
  const sit = {
    ABERTO: sql`l.status = 'PREVISTO'`,
    VENCIDO: sql`l.status = 'PREVISTO' AND l.data_vencimento < ${hoje}::date`,
    PAGO: sql`l.status = 'LIQUIDADO'`,
    TODOS: sql`l.status <> 'CANCELADO'`,
  }[f.situacao];
  const campoData = f.situacao === 'PAGO' ? sql`l.data_liquidacao` : sql`l.data_vencimento`;
  const termo = f.busca ? termoLike(f.busca) : null;
  const { rows } = await db.execute(sql`
    SELECT l.id, l.tipo, l.descricao, l.pedido_id AS "pedidoId", p.numero_pedido AS "pedidoNumero",
           c.nome_completo AS cliente, fo.nome_fantasia AS fornecedor, l.forma_pagamento AS forma, l.origem,
           l.numero_parcela AS parcela, l.total_parcelas AS "totalParcelas", l.valor_bruto::text AS valor,
           to_char(l.data_vencimento, 'YYYY-MM-DD') AS vencimento, to_char(l.data_liquidacao, 'YYYY-MM-DD') AS liquidacao,
           l.status, l.cartao AS "viaMaquininha", (l.status = 'PREVISTO' AND l.data_vencimento < ${hoje}::date) AS vencido
      FROM lancamentos_financeiros l
      LEFT JOIN pedidos p ON p.id = l.pedido_id
      LEFT JOIN clientes c ON c.id = COALESCE(l.cliente_id, p.cliente_id)
      LEFT JOIN fornecedores fo ON fo.id = l.fornecedor_id
     WHERE l.loja_id = ${lojaId} AND ${sit}
       AND (${f.tipo ?? null}::text IS NULL OR l.tipo::text = ${f.tipo ?? null})
       AND (${f.de ?? null}::date IS NULL OR ${campoData} >= ${f.de ?? null}::date)
       AND (${f.ate ?? null}::date IS NULL OR ${campoData} <= ${f.ate ?? null}::date)
       AND (${f.pedidoId ?? null}::uuid IS NULL OR l.pedido_id = ${f.pedidoId ?? null}::uuid)
       AND (${termo}::text IS NULL OR f_busca(CONCAT_WS(' ', l.descricao, c.nome_completo, fo.nome_fantasia, p.numero_pedido)) LIKE f_busca(${termo}))
     ORDER BY ${f.situacao === 'PAGO' ? sql`l.data_liquidacao DESC` : sql`l.data_vencimento`}, l.criado_em
     LIMIT ${f.limite}`);
  const total = rows.reduce((s, r) => s.plus(d(String((r as { valor: string }).valor))), d(0));
  return { lancamentos: rows, total: total.toFixed(2), hoje };
}
