import { sql } from 'drizzle-orm';
import { d } from '@sistema/motor-calculo';
import type { Banco } from '../db/conexao.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';

/**
 * Meta do mês (Gabriel, 17/12/2026). Meta de GANHO LÍQUIDO, não de faturamento bruto. Só LEITURA sobre os lançamentos;
 * não mexe no limite do MEI nem em nenhum lançamento. Tudo por empresa (loja_id), fuso America/Sao_Paulo, mês de calendário.
 *
 * Realizado do mês (pela data do recebimento/baixa) = DHC líquido + terceirizado + valor fixo + comissão.
 *  - DHC líquido: recebimentos de pedidos (já líquidos da taxa da maquininha; cartão conta quando o cliente paga, mesmo que o repasse caia no dia útil seguinte)
 *    menos o custo de fábrica, costura e material (ordens de compra) do pedido. O custo de cada pedido é descontado UMA vez só:
 *    no mês do primeiro recebimento do pedido, pago ou ainda em aberto; se foi pago antes, no mês do pagamento.
 *    Custo pago depois em outro mês não desconta de novo.
 *    Insumos com estoque (deslizante, entretela, garra, terminal): o pedido entra pelo CUSTO UNITÁRIO (linhas da ordem de compra marcadas
 *    `estoque`, mesmo mês do primeiro recebimento) e a compra do pacote NÃO entra na meta (é caixa à parte, origem ESTOQUE): nunca os dois.
 *  - Terceirizado: receita origem TERCEIRIZADO (conta 1.05) baixada no mês. Fixo: conta 1.06. Comissão: conta 1.07.
 *  - Não entram: empréstimo, Pronampe, venda de maquininha para cobrir caixa, transferência entre contas, fatura de cartão
 *    (nenhum deles tem a origem/conta acima).
 */
export const CHAVE_META = 'META_MENSAL_LIQUIDA';
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
export const mesValido = (m: string) => MES.test(m);

const ultimoDia = (mes: string) => { const [a, m] = mes.split('-').map(Number) as [number, number]; return new Date(Date.UTC(a, m, 0)).getUTCDate(); };
const mesAnterior = (mes: string) => { const [a, m] = mes.split('-').map(Number) as [number, number]; const t = a * 12 + (m - 2); return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };

/** Dias úteis (segunda a sexta, sem feriados) de `de` a `ate`, inclusive. Datas AAAA-MM-DD. */
export function diasUteisEntre(de: string, ate: string): number {
  let n = 0;
  for (let t = Date.parse(de); t <= Date.parse(ate); t += 86_400_000) { const w = new Date(t).getUTCDay(); if (w !== 0 && w !== 6) n++; }
  return n;
}

/** Meta vigente no mês (último valor com vigente_desde até o fim do mês) ou null se nunca cadastrada. */
export async function metaDoMes(db: Banco, lojaId: string, mes: string): Promise<string | null> {
  const { rows } = await db.execute(sql`
    SELECT valor::text AS valor FROM parametros_sistema
     WHERE loja_id = ${lojaId} AND chave = ${CHAVE_META} AND vigente_desde <= ${`${mes}-${String(ultimoDia(mes)).padStart(2, '0')}`}::date
     ORDER BY vigente_desde DESC LIMIT 1`);
  return (rows[0] as { valor: string } | undefined)?.valor ?? null;
}

/** Histórico das metas (mais nova primeiro). */
export async function historicoMetas(db: Banco, lojaId: string) {
  const { rows } = await db.execute(sql`
    SELECT to_char(vigente_desde, 'YYYY-MM') AS mes, valor::text AS valor FROM parametros_sistema
     WHERE loja_id = ${lojaId} AND chave = ${CHAVE_META} ORDER BY vigente_desde DESC LIMIT 24`);
  return rows as { mes: string; valor: string }[];
}

/** Grava a meta a valer a partir do mês `mes` (não reescreve meses anteriores). */
export async function gravarMeta(db: Banco, lojaId: string, mes: string, valor: string) {
  await db.execute(sql`INSERT INTO parametros_sistema (loja_id, chave, valor, vigente_desde) VALUES (${lojaId}, ${CHAVE_META}, ${valor}, ${`${mes}-01`}::date)
    ON CONFLICT (loja_id, chave, vigente_desde) DO UPDATE SET valor = EXCLUDED.valor`);
}

async function realizadoDoMes(db: Banco, lojaId: string, mes: string) {
  const ini = `${mes}-01`; const fim = `${mes}-${String(ultimoDia(mes)).padStart(2, '0')}`;
  const { rows } = await db.execute(sql`
    WITH rec AS (
      SELECT l.pedido_id, l.valor_liquido AS v,
             CASE WHEN l.cartao THEN COALESCE(l.data_liquidacao, l.data_vencimento) ELSE l.data_liquidacao END AS dt
        FROM lancamentos_financeiros l
       WHERE l.loja_id = ${lojaId} AND l.tipo = 'RECEITA' AND l.pedido_id IS NOT NULL
         AND l.origem IN ('SINAL', 'SALDO', 'ADITIVO', 'RECEBIDO', 'CARTAO') AND l.status <> 'CANCELADO'
         AND (l.cartao OR l.status = 'LIQUIDADO')),
    primeiro AS (SELECT pedido_id, date_trunc('month', MIN(dt))::date AS mes FROM rec WHERE dt IS NOT NULL GROUP BY pedido_id),
    custo AS (
      SELECT l.valor_bruto AS v, (l.status = 'LIQUIDADO') AS pago,
             CASE WHEN l.status = 'LIQUIDADO' AND (p.mes IS NULL OR date_trunc('month', COALESCE(l.data_liquidacao, l.data_vencimento))::date < p.mes)
                    THEN date_trunc('month', COALESCE(l.data_liquidacao, l.data_vencimento))::date
                  ELSE p.mes END AS mes_custo
        FROM lancamentos_financeiros l LEFT JOIN primeiro p ON p.pedido_id = l.pedido_id
       WHERE l.loja_id = ${lojaId} AND l.tipo = 'DESPESA' AND l.origem = 'ORDEM_COMPRA' AND l.status <> 'CANCELADO' AND l.pedido_id IS NOT NULL),
    est AS (
      SELECT o.pedido_id, SUM(it.custo_total) AS v FROM ordem_compra_itens it JOIN ordens_compra o ON o.id = it.ordem_id
       WHERE o.loja_id = ${lojaId} AND o.status <> 'CANCELADA' AND it.estoque GROUP BY o.pedido_id),
    custo_est AS (SELECT e.v, p.mes AS mes_custo FROM est e JOIN primeiro p ON p.pedido_id = e.pedido_id)
    SELECT
      (SELECT COALESCE(SUM(v), 0) FROM rec WHERE dt BETWEEN ${ini}::date AND ${fim}::date)::text AS "recebidoDhc",
      (SELECT COALESCE(SUM(v), 0) FROM custo WHERE pago AND mes_custo = ${ini}::date)::text AS "custoPago",
      (SELECT COALESCE(SUM(v), 0) FROM custo WHERE NOT pago AND mes_custo = ${ini}::date)::text AS "custoAberto",
      (SELECT COALESCE(SUM(v), 0) FROM custo_est WHERE mes_custo = ${ini}::date)::text AS "custoEstoque",
      (SELECT COALESCE(SUM(l.valor_liquido), 0) FROM lancamentos_financeiros l
        WHERE l.loja_id = ${lojaId} AND l.tipo = 'RECEITA' AND l.origem = 'TERCEIRIZADO' AND l.status = 'LIQUIDADO'
          AND l.data_liquidacao BETWEEN ${ini}::date AND ${fim}::date)::text AS terceirizado,
      (SELECT COALESCE(SUM(l.valor_liquido), 0) FROM lancamentos_financeiros l JOIN plano_contas pc ON pc.id = l.plano_conta_id
        WHERE l.loja_id = ${lojaId} AND l.tipo = 'RECEITA' AND pc.codigo = '1.06' AND l.status = 'LIQUIDADO'
          AND l.data_liquidacao BETWEEN ${ini}::date AND ${fim}::date)::text AS fixo,
      (SELECT COALESCE(SUM(l.valor_liquido), 0) FROM lancamentos_financeiros l JOIN plano_contas pc ON pc.id = l.plano_conta_id
        WHERE l.loja_id = ${lojaId} AND l.tipo = 'RECEITA' AND pc.codigo = '1.07' AND l.status = 'LIQUIDADO'
          AND l.data_liquidacao BETWEEN ${ini}::date AND ${fim}::date)::text AS comissao`);
  const r = rows[0] as Record<string, string>;
  const dhc = d(r.recebidoDhc!).minus(r.custoPago!).minus(r.custoAberto!).minus(r.custoEstoque!);
  const total = dhc.plus(r.terceirizado!).plus(r.fixo!).plus(r.comissao!);
  return {
    total, origens: {
      dhcLiquido: dhc.toFixed(2), terceirizado: d(r.terceirizado!).toFixed(2), fixo: d(r.fixo!).toFixed(2), comissao: d(r.comissao!).toFixed(2),
    },
    dhcDetalhe: { recebido: d(r.recebidoDhc!).toFixed(2), custoPago: d(r.custoPago!).toFixed(2), custoEmAberto: d(r.custoAberto!).toFixed(2), custoEstoque: d(r.custoEstoque!).toFixed(2) },
  };
}

/** Situação da meta do mês `mes` (AAAA-MM; padrão o mês de hoje). `semMeta: true` quando a empresa ainda não cadastrou meta. */
export async function situacaoMeta(db: Banco, lojaId: string, mesPedido?: string, hoje = hojeLoja()) {
  const mes = mesPedido ?? hoje.slice(0, 7);
  const meta = await metaDoMes(db, lojaId, mes);
  const re = await realizadoDoMes(db, lojaId, mes);
  const anterior = mesAnterior(mes);
  const metaAnt = await metaDoMes(db, lojaId, anterior);
  const reAnt = await realizadoDoMes(db, lojaId, anterior);
  const mesAnt = {
    mes: anterior, meta: metaAnt ? d(metaAnt).toFixed(2) : null, realizado: reAnt.total.toFixed(2),
    percentual: metaAnt && d(metaAnt).gt(0) ? reAnt.total.div(metaAnt).mul(100).toFixed(1) : null,
  };
  const base = { mes, realizado: re.total.toFixed(2), origens: re.origens, dhcDetalhe: re.dhcDetalhe, mesAnterior: mesAnt };
  if (!meta || d(meta).lte(0)) return { ...base, semMeta: true as const, meta: null, faltam: null, percentual: null, batida: false, ritmo: null, faltaPorDiaUtil: null };

  const metaD = d(meta);
  const dias = ultimoDia(mes);
  const fim = `${mes}-${String(dias).padStart(2, '0')}`;
  const diaAtual = mes === hoje.slice(0, 7) ? Number(hoje.slice(8, 10)) : mes < hoje.slice(0, 7) ? dias : 0;
  const esperado = metaD.mul(diaAtual).div(dias);
  let selo: 'NO_RITMO' | 'ATRAS' | 'ADIANTADO' = 'NO_RITMO';
  if (esperado.gt(0)) {
    const razao = re.total.div(esperado);
    selo = razao.gte(1.1) ? 'ADIANTADO' : razao.gte(0.9) ? 'NO_RITMO' : 'ATRAS';
  }
  const faltam = metaD.minus(re.total);
  const faltamPos = faltam.gt(0) ? faltam : d(0);
  const inicioUteis = mes === hoje.slice(0, 7) ? hoje : mes > hoje.slice(0, 7) ? `${mes}-01` : null;
  const diasUteisRestantes = inicioUteis ? diasUteisEntre(inicioUteis, fim) : 0;
  return {
    ...base, semMeta: false as const, meta: metaD.toFixed(2), faltam: faltamPos.toFixed(2),
    percentual: re.total.div(metaD).mul(100).toFixed(1), batida: re.total.gte(metaD),
    ritmo: { dia: diaAtual, diasNoMes: dias, esperadoAteHoje: esperado.toFixed(2), selo },
    faltaPorDiaUtil: {
      diasUteisRestantes, valor: diasUteisRestantes > 0 ? faltamPos.div(diasUteisRestantes).toFixed(2) : null,
    },
  };
}
