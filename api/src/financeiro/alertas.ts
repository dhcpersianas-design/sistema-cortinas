import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import { publicar } from '../chat/barramento.js';
import { publicarAvisoSistema } from '../chat/avisos-sistema.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';

/**
 * Alertas de vencimento (Gabriel, 16/12/2026). Conta a pagar em aberto que vence em até DIAS_ANTECEDENCIA dias gera UM aviso
 * do Sistema (#Financeiro e #Geral, etiqueta FINANCEIRO); se passar do vencimento sem baixa, gera UM aviso de vencida.
 * A trava contra repetir é a tabela alertas_vencimento (única por lançamento e tipo). Tudo por empresa (loja_id do lançamento).
 *
 * Para estender a contas a receber: acrescentar 'RECEITA' em TIPOS_ALERTADOS (e ajustar o texto em `montarTexto`).
 */
export const DIAS_ANTECEDENCIA = 2;
export const TIPOS_ALERTADOS = ['DESPESA'] as const;
/** Vencidas há mais que isto não geram mensagem (evita enxurrada com dívida antiga); o contador do menu continua mostrando. */
const DIAS_MAX_VENCIDA = 30;

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBr = (iso: string) => iso.split('-').reverse().join('/');
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(ate) - Date.parse(de)) / 86_400_000);

type Candidato = {
  id: string; lojaId: string; descricao: string; valor: string; estimado: boolean; vencimento: string; origem: string; conta: string | null;
};

function montarTexto(c: Candidato, tipo: 'D2' | 'VENCIDA', hoje: string): string {
  const dias = diasEntre(hoje, c.vencimento);
  const quando = tipo === 'VENCIDA'
    ? `VENCIDA em ${dataBr(c.vencimento)} (${-dias} ${-dias === 1 ? 'dia' : 'dias'} sem baixa)`
    : dias === 0 ? `vence HOJE (${dataBr(c.vencimento)})` : `vence em ${dias} ${dias === 1 ? 'dia' : 'dias'} (${dataBr(c.vencimento)})`;
  const o = c.origem === 'FATURA_CARTAO' ? 'Fatura de cartão' : 'Conta a pagar';
  const ondeLabel = c.origem === 'FATURA_CARTAO' ? 'Cartão' : 'Conta';
  return `${o} ${quando}: ${c.descricao} — ${BRL.format(Number(c.valor))}${c.estimado ? ' (valor a confirmar)' : ''}.${c.conta ? ` ${ondeLabel}: ${c.conta}.` : ''}`;
}

/** Marca como resolvidas as mensagens de alerta de um lançamento (chamado na baixa/cancelamento e na varredura). */
export async function resolverAlertas(db: Banco, lojaId: string, lancamentoId?: string): Promise<number> {
  const { rows } = await db.execute<{ id: string; conversa: string }>(sql`
    UPDATE chat_mensagens m SET resolvida_em = NOW(), resolvida_por = 'Sistema'
     WHERE m.loja_id = ${lojaId} AND m.resolvida_em IS NULL AND m.apagada_em IS NULL
       AND m.id::text IN (
         SELECT unnest(a.mensagem_ids) FROM alertas_vencimento a JOIN lancamentos_financeiros l ON l.id = a.lancamento_id
          WHERE a.loja_id = ${lojaId} AND l.status <> 'PREVISTO'
            AND (${lancamentoId ?? null}::uuid IS NULL OR l.id = ${lancamentoId ?? null}::uuid))
    RETURNING m.id::text AS id, m.conversa`);
  for (const r of rows) publicar({ tipo: 'atualizada', lojaId, conversa: r.conversa, dados: { id: r.id } });
  return rows.length;
}

/** Gera os avisos pendentes de todas as empresas (cada lançamento publica na própria empresa). Devolve quantos avisos novos. */
export async function gerarAlertasVencimento(db: Banco, hoje = hojeLoja(), lojaId?: string): Promise<number> {
  const tipos = sql.join(TIPOS_ALERTADOS.map((t) => sql`${t}`), sql`, `);
  const { rows } = await db.execute<Candidato>(sql`
    SELECT l.id, l.loja_id AS "lojaId", l.descricao, l.valor_bruto::text AS valor, COALESCE(l.valor_estimado, FALSE) AS estimado,
           to_char(l.data_vencimento, 'YYYY-MM-DD') AS vencimento, l.origem,
           COALESCE(cf.nome, cc.nome) AS conta
      FROM lancamentos_financeiros l
      LEFT JOIN contas_financeiras cc ON cc.id = l.conta_id
      LEFT JOIN cartao_faturas f ON f.lancamento_id = l.id
      LEFT JOIN contas_financeiras cf ON cf.id = f.cartao_id
     WHERE l.tipo::text IN (${tipos}) AND l.status = 'PREVISTO'
       AND l.data_vencimento <= ${hoje}::date + ${DIAS_ANTECEDENCIA}::int
       AND l.data_vencimento >= ${hoje}::date - ${DIAS_MAX_VENCIDA}::int
       AND (${lojaId ?? null}::uuid IS NULL OR l.loja_id = ${lojaId ?? null}::uuid)
     ORDER BY l.data_vencimento`);
  let novos = 0;
  for (const c of rows) {
    const tipo = c.vencimento < hoje ? 'VENCIDA' : 'D2';
    // Reserva o aviso primeiro (chave única): duas rodadas ao mesmo tempo nunca duplicam.
    const { rows: reservado } = await db.execute<{ id: string }>(sql`
      INSERT INTO alertas_vencimento (loja_id, lancamento_id, tipo) VALUES (${c.lojaId}, ${c.id}, ${tipo})
      ON CONFLICT (lancamento_id, tipo) DO NOTHING RETURNING id`);
    if (!reservado.length) continue;
    const ids = await publicarAvisoSistema(db, { lojaId: c.lojaId, setor: 'FINANCEIRO', texto: montarTexto(c, tipo, hoje) });
    await db.execute(sql`UPDATE alertas_vencimento SET mensagem_ids = string_to_array(${ids.join(",")}, ',') WHERE id = ${reservado[0]!.id}`);
    novos++;
  }
  // Quem foi pago/cancelado por qualquer caminho: mensagens viram "resolvidas".
  const { rows: lojas } = await db.execute<{ lojaId: string }>(sql`SELECT DISTINCT loja_id AS "lojaId" FROM alertas_vencimento`);
  for (const l of lojas) await resolverAlertas(db, l.lojaId);
  return novos;
}

/** O que o ícone do menu Financeiro mostra: contas a pagar em aberto vencendo em até 2 dias + vencidas. Calculado na hora (some na baixa). */
export async function contarAlertas(db: Banco, lojaId: string, hoje = hojeLoja()) {
  const tipos = sql.join(TIPOS_ALERTADOS.map((t) => sql`${t}`), sql`, `);
  const { rows: [r] } = await db.execute<{ vencidas: number; vencendo: number }>(sql`
    SELECT COUNT(*) FILTER (WHERE data_vencimento < ${hoje}::date)::int AS vencidas,
           COUNT(*) FILTER (WHERE data_vencimento >= ${hoje}::date)::int AS vencendo
      FROM lancamentos_financeiros
     WHERE loja_id = ${lojaId} AND tipo::text IN (${tipos}) AND status = 'PREVISTO'
       AND data_vencimento <= ${hoje}::date + ${DIAS_ANTECEDENCIA}::int`);
  return { vencidas: r!.vencidas, vencendo: r!.vencendo, total: r!.vencidas + r!.vencendo };
}

/** Roda na subida e a cada hora. */
export function agendarAlertasVencimento(opts: { db: Banco; log: { info: (m: string) => void; error: (m: unknown) => void } }): void {
  const rodar = () => gerarAlertasVencimento(opts.db)
    .then((n) => { if (n) opts.log.info(`Alertas de vencimento: ${n} aviso(s) no chat.`); })
    .catch((e) => opts.log.error(e));
  setTimeout(() => void rodar(), 30_000).unref();
  setInterval(rodar, 3_600_000).unref();
}
