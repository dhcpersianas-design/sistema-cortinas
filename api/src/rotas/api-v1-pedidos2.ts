import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import type { Banco } from '../db/conexao.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import { agendarInstalacao, ErroPedido, marcarInstalacaoRealizada, montarPedido } from '../pedidos/servico.js';
import type { DepsFase2 } from './api-v1-fase2.js';

/**
 * API da Gabrielly, item 7: agendar/reagendar instalação e marcar a instalação como realizada. Mesmo gravador da tela (pedidos/servico.ts).
 * Gabriel (17/12/2026): "realizada" grava SÓ a data (não conclui o pedido, não mexe em pagamento); concluir segue pelo aceite assinado na tela.
 * Agendar pela API NÃO mexe no financeiro (trava permanente); a previsão da conta do instalador se acerta quando o agendamento é salvo na tela.
 */
export function registrarPedidos2(x: DepsFase2) {
  const { app, r, ErroApi, ler, u } = x;
  const db = app.db as unknown as Banco;
  const inst = { preHandler: exigir('instalacao.gerenciar') };
  const uuid = z.uuid();
  const PRONTOS = ['PRONTO_ESTOQUE', 'INSTALACAO_AGENDADA'];

  async function regra<T>(f: () => Promise<T>): Promise<T> {
    try { return await f(); } catch (e) {
      if (e instanceof ErroPedido) throw new ErroApi(e.message, e.status, e.status === 404 ? 'NAO_ENCONTRADO' : e.status === 409 ? 'CONFLITO' : 'VALIDACAO');
      throw e;
    }
  }
  const pedidoApi = async (req: Parameters<typeof u>[0], id: string) => {
    const p = (await montarPedido(db, u(req), id)) as unknown as Record<string, any> | null; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!p) throw new ErroApi('Pedido não encontrado.', 404, 'NAO_ENCONTRADO');
    return {
      id: p['id'], numero: p['numero'], status: p['status'], statusNome: p['statusNome'], previsaoEntrega: p['previsaoEntrega'],
      instalacaoAgendada: p['instalacaoAgendada'], duracaoHoras: p['duracaoHoras'], instalacaoRealizada: p['instalacaoRealizada'],
      instalador: p['instaladorId'] ? { id: p['instaladorId'], nome: p['instaladorNome'] } : null, obsInstalacao: p['obsInstalacao'],
    };
  };
  const idDe = (req: { params: unknown }) => {
    const id = (req.params as { id: string }).id;
    if (!uuid.safeParse(id).success) throw new ErroApi('Pedido não encontrado.', 404, 'NAO_ENCONTRADO');
    return id;
  };

  /** Instaladores cadastrados (só id e nome, sem telefone nem dado bancário), para usar em agendar. */
  r.get('/api/v1/instaladores', inst, async (req) => {
    const { rows } = await db.execute(sql`SELECT id, nome_fantasia AS nome FROM fornecedores WHERE loja_id = ${u(req).lojaId} AND ativo AND categoria = 'INSTALADOR' ORDER BY nome_fantasia`);
    return { total: rows.length, instaladores: rows };
  });

  r.post<{ Params: { id: string } }>('/api/v1/pedidos/:id/instalacao/agendar', inst, async (req) => {
    const b = ler(z.object({
      data: z.iso.datetime({ offset: true, message: 'Informe data e hora com fuso, ex.: 2026-12-18T14:00:00-03:00.' }),
      instaladorId: uuid, duracaoHoras: z.number().positive().max(24).optional(), observacoes: z.string().trim().max(500).optional(),
      confirmarPedidoNaoPronto: z.boolean().default(false),
    }).strict(), req.body);
    const id = idDe(req);
    const antes = await pedidoApi(req, id);
    const pronto = PRONTOS.includes(String(antes.status));
    if (!pronto && !b.confirmarPedidoNaoPronto) {
      throw new ErroApi(`O pedido ${antes.numero} ainda não está pronto (${antes.statusNome}). Agendar agora é um pré-agendamento. Para seguir, envie "confirmarPedidoNaoPronto": true.`, 409, 'PEDIDO_NAO_PRONTO', { status: antes.status });
    }
    const avisos = await regra(() => agendarInstalacao(db, u(req), id, { data: b.data, instaladorId: b.instaladorId, duracaoHoras: b.duracaoHoras != null ? String(b.duracaoHoras) : null, observacoes: b.observacoes ?? null }, { semFinanceiro: true }));
    const reagendado = Boolean(antes.instalacaoAgendada);
    return {
      pedido: await pedidoApi(req, id), reagendado, preAgendado: !pronto, avisos,
      aviso: !pronto ? 'Pré-agendamento: o pedido ainda está em produção.' : undefined,
    };
  });

  r.post<{ Params: { id: string } }>('/api/v1/pedidos/:id/instalacao/realizada', inst, async (req) => {
    const b = ler(z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (AAAA-MM-DD).').optional(), observacoes: z.string().trim().max(500).optional() }).strict(), req.body ?? {});
    const id = idDe(req);
    await regra(() => marcarInstalacaoRealizada(db, u(req), id, { data: b.data ?? hojeLoja(), observacoes: b.observacoes ?? null }));
    return {
      pedido: await pedidoApi(req, id),
      aviso: 'Só a data foi gravada: o pedido continua aberto, sem pagamento e sem aceite assinado. A conclusão segue pela tela (aceite do cliente).',
    };
  });
}
