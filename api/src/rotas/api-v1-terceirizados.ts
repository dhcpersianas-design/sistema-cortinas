import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import type { Banco } from '../db/conexao.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import { data } from '../terceirizados/servico.js';
import type { DepsFase2 } from './api-v1-fase2.js';

/**
 * API da Gabrielly, item 5: relatório mensal de serviços terceirizados, em leitura. "Empresa" = o campo Cliente do serviço
 * (a empresa para quem a instalação é feita). Cancelado não entra nos totais; fica só na contagem. Nada é gravado.
 */
export function registrarRelatorioTerceirizados(x: DepsFase2) {
  const { app, r, ErroApi, ler, u } = x;
  const db = app.db as unknown as Banco;
  const terc = { preHandler: exigir('terceirizados.gerenciar') };

  const ultimoDia = (mes: string) => {
    const [a, m] = mes.split('-').map(Number) as [number, number];
    return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  };

  r.get('/api/v1/terceirizados/relatorio', terc, async (req) => {
    const q = ler(z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês inválido (use AAAA-MM).').optional(), de: data.optional(), ate: data.optional(), empresa: z.string().trim().min(2).max(120).optional() }), req.query);
    const mes = q.mes ?? hojeLoja().slice(0, 7);
    const de = q.de ?? `${mes}-01`;
    const ate = q.ate ?? (q.de ? q.de : ultimoDia(mes));
    if (ate < de) throw new ErroApi('A data final não pode ser antes da inicial.', 400, 'VALIDACAO');
    const lojaId = u(req).lojaId;
    const termo = q.empresa ? `%${q.empresa.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const onde = sql`loja_id = ${lojaId} AND data_servico BETWEEN ${de}::date AND ${ate}::date AND (${termo}::text IS NULL OR cliente ILIKE ${termo})`;

    const { rows: porEmpresa } = await db.execute(sql`SELECT cliente AS empresa,
        COUNT(*) FILTER (WHERE situacao <> 'CANCELADO')::int AS servicos,
        COALESCE(SUM(quantidade) FILTER (WHERE situacao <> 'CANCELADO'), 0)::int AS pecas,
        COALESCE(SUM(total_receber) FILTER (WHERE situacao <> 'CANCELADO'), 0)::text AS "totalReceber",
        COALESCE(SUM(total_receber) FILTER (WHERE situacao <> 'CANCELADO' AND status = 'RECEBIDO'), 0)::text AS recebido,
        COALESCE(SUM(total_receber) FILTER (WHERE situacao <> 'CANCELADO' AND status = 'A_RECEBER'), 0)::text AS "aReceber",
        COUNT(*) FILTER (WHERE situacao = 'CANCELADO')::int AS cancelados
      FROM servicos_terceirizados WHERE ${onde} GROUP BY cliente ORDER BY lower(cliente)`);
    const { rows: [t] } = await db.execute(sql`SELECT
        COUNT(*) FILTER (WHERE situacao <> 'CANCELADO')::int AS servicos,
        COALESCE(SUM(quantidade) FILTER (WHERE situacao <> 'CANCELADO'), 0)::int AS pecas,
        COALESCE(SUM(total_receber) FILTER (WHERE situacao <> 'CANCELADO'), 0)::text AS "totalReceber",
        COUNT(*) FILTER (WHERE situacao <> 'CANCELADO' AND status = 'RECEBIDO')::int AS "servicosRecebidos",
        COALESCE(SUM(total_receber) FILTER (WHERE situacao <> 'CANCELADO' AND status = 'RECEBIDO'), 0)::text AS recebido,
        COUNT(*) FILTER (WHERE situacao <> 'CANCELADO' AND status = 'A_RECEBER')::int AS "servicosAReceber",
        COALESCE(SUM(total_receber) FILTER (WHERE situacao <> 'CANCELADO' AND status = 'A_RECEBER'), 0)::text AS "aReceber",
        COUNT(*) FILTER (WHERE situacao = 'CANCELADO')::int AS cancelados
      FROM servicos_terceirizados WHERE ${onde}`);
    const cols = sql`id, to_char(data_servico, 'YYYY-MM-DD') AS "dataServico", cliente AS empresa, pedido, endereco, numero, produto`;
    const { rows: semEndereco } = await db.execute(sql`SELECT ${cols} FROM servicos_terceirizados
      WHERE ${onde} AND situacao <> 'CANCELADO' AND (btrim(endereco) = '' OR lower(btrim(endereco)) IN ('-', '--', '?', 'n/a', 'a definir', 'sem endereço', 'sem endereco', 'não informado', 'nao informado'))
      ORDER BY data_servico, pedido`);
    const { rows: semHora } = await db.execute(sql`SELECT ${cols} FROM servicos_terceirizados
      WHERE ${onde} AND situacao = 'AGENDADO' AND hora_inicio IS NULL AND periodo IS NULL ORDER BY data_servico, pedido`);
    return {
      periodo: { de, ate }, empresaFiltro: q.empresa ?? null, totais: t, porEmpresa,
      pendencias: { semEndereco: { total: semEndereco.length, servicos: semEndereco }, semHora: { total: semHora.length, servicos: semHora } },
    };
  });
}
