import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import type { Banco } from '../db/conexao.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import { gerarRelatorio } from '../relatorios/relatorios.js';
import { situacaoMeta } from '../financeiro/meta.js';
import type { DepsFase2 } from './api-v1-fase2.js';

/**
 * API da Gabrielly, item 8: Financeiro em leitura, mais fundo (contas a pagar por categoria, cartões e faturas, DRE do mês).
 * NENHUMA escrita: baixa, lançamento e conciliação continuam só na tela. Sem anexos, sem observações e sem dado de conta bancária.
 * A DRE mostra custo (CMV) e lucro: por isso exige também "Pode ver custos".
 */
export function registrarFinanceiro2(x: DepsFase2) {
  const { app, r, ErroApi, ler, u } = x;
  const db = app.db as unknown as Banco;
  const fin = { preHandler: exigir('financeiro.gerenciar') };
  const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (AAAA-MM-DD).');
  const mesTxt = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido (use AAAA-MM).');
  const ultimoDia = (mes: string) => { const [a, m] = mes.split('-').map(Number) as [number, number]; return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };

  /** Despesas por categoria do plano de contas (código e nome), no período, pela data de vencimento (ou de pagamento, em PAGO). */
  r.get('/api/v1/financeiro/a-pagar/categorias', fin, async (req) => {
    const q = ler(z.object({
      de: data.optional(), ate: data.optional(), situacao: z.enum(['ABERTO', 'VENCIDO', 'PAGO', 'TODOS']).default('ABERTO'),
    }), req.query);
    if (q.de && q.ate && q.ate < q.de) throw new ErroApi('A data final não pode ser antes da inicial.', 400, 'VALIDACAO');
    const hoje = hojeLoja();
    const sit = {
      ABERTO: sql`l.status = 'PREVISTO'`, VENCIDO: sql`l.status = 'PREVISTO' AND l.data_vencimento < ${hoje}::date`,
      PAGO: sql`l.status = 'LIQUIDADO'`, TODOS: sql`l.status <> 'CANCELADO'`,
    }[q.situacao];
    const campo = q.situacao === 'PAGO' ? sql`l.data_liquidacao` : sql`l.data_vencimento`;
    const { rows } = await db.execute(sql`
      SELECT pc.codigo, pc.nome AS categoria, pc.grupo_dre AS grupo, COUNT(*)::int AS quantidade, SUM(l.valor_bruto)::text AS total,
             COUNT(*) FILTER (WHERE l.status = 'PREVISTO' AND l.data_vencimento < ${hoje}::date)::int AS vencidos,
             COALESCE(SUM(l.valor_bruto) FILTER (WHERE l.status = 'PREVISTO' AND l.data_vencimento < ${hoje}::date), 0)::text AS "totalVencido"
        FROM lancamentos_financeiros l JOIN plano_contas pc ON pc.id = l.plano_conta_id
       WHERE l.loja_id = ${u(req).lojaId} AND l.tipo = 'DESPESA' AND ${sit}
         AND (${q.de ?? null}::date IS NULL OR ${campo} >= ${q.de ?? null}::date) AND (${q.ate ?? null}::date IS NULL OR ${campo} <= ${q.ate ?? null}::date)
       GROUP BY pc.codigo, pc.nome, pc.grupo_dre ORDER BY SUM(l.valor_bruto) DESC, pc.codigo`);
    const total = (rows as { total: string }[]).reduce((s, c) => s + Math.round(Number(c.total) * 100), 0) / 100;
    return { hoje, periodo: { de: q.de ?? null, ate: q.ate ?? null }, situacao: q.situacao, total: total.toFixed(2), categorias: rows };
  });

  /** Cartões de crédito (nome, dia de fechamento e de vencimento) e as faturas de 2 meses atrás em diante, com total e situação. Sem número, limite nem compras. */
  r.get('/api/v1/financeiro/cartoes', fin, async (req) => {
    const lojaId = u(req).lojaId;
    const hoje = hojeLoja();
    const { rows: cartoes } = await db.execute(sql`SELECT id, nome, dia_fechamento AS "diaFechamento", dia_vencimento AS "diaVencimento"
      FROM contas_financeiras WHERE loja_id = ${lojaId} AND tipo = 'CARTAO_CREDITO' AND ativo ORDER BY nome`);
    const { rows: faturas } = await db.execute(sql`
      SELECT f.cartao_id AS "cartaoId", to_char(f.referencia, 'YYYY-MM') AS mes, to_char(f.fechamento, 'YYYY-MM-DD') AS fechamento,
             to_char(f.vencimento, 'YYYY-MM-DD') AS vencimento, f.unica, l.valor_bruto::text AS total,
             CASE WHEN l.status = 'LIQUIDADO' THEN 'PAGA' WHEN f.vencimento < ${hoje}::date THEN 'VENCIDA'
                  WHEN f.fechamento IS NOT NULL AND f.fechamento < ${hoje}::date THEN 'FECHADA' ELSE 'ABERTA' END AS situacao,
             to_char(l.data_liquidacao, 'YYYY-MM-DD') AS "pagoEm"
        FROM cartao_faturas f JOIN lancamentos_financeiros l ON l.id = f.lancamento_id
       WHERE f.loja_id = ${lojaId} AND f.vencimento >= ${hoje}::date - 62 AND l.status <> 'CANCELADO' ORDER BY f.vencimento`);
    const lista = cartoes as { id: string; nome: string; diaFechamento: number | null; diaVencimento: number | null }[];
    return {
      hoje,
      cartoes: lista.map((c) => ({ ...c, faturas: (faturas as { cartaoId: string }[]).filter((f) => f.cartaoId === c.id).map(({ cartaoId: _c, ...f }) => f) })),
      aviso: 'Só leitura: lançar compra, pagar fatura e configurar cartão continuam na tela.',
    };
  });

  /** DRE gerencial do mês (mesma do relatório da tela). Mostra CMV e lucro: exige também "Pode ver custos". */
  r.get('/api/v1/financeiro/dre', fin, async (req) => {
    if (!pode(u(req), 'custos.ver')) throw new ErroApi('A DRE mostra custo e lucro: peça ao Presidente para ligar "Pode ver custos".', 403, 'SEM_PERMISSAO');
    const q = ler(z.object({ mes: mesTxt.optional(), regime: z.enum(['competencia', 'caixa']).default('competencia') }), req.query);
    const mes = q.mes ?? hojeLoja().slice(0, 7);
    const rel = await gerarRelatorio(db, u(req).lojaId, 'dre', { de: `${mes}-01`, ate: ultimoDia(mes), regime: q.regime });
    return { mes, regime: q.regime, relatorio: rel };
  });

  /** Meta do mês (ganho líquido): meta, realizado, faltam, percentual, ritmo, falta por dia útil e quebra por origem. Só leitura.
   *  O detalhe do DHC líquido (recebido menos custo de fábrica/costura/material) mostra custo: só com "Pode ver custos". */
  r.get('/api/v1/financeiro/meta', fin, async (req) => {
    const q = ler(z.object({ mes: mesTxt.optional() }), req.query);
    const m = await situacaoMeta(db, u(req).lojaId, q.mes);
    if (pode(u(req), 'custos.ver')) return m;
    const { dhcDetalhe: _oculto, ...semCusto } = m;
    return semCusto;
  });
}
