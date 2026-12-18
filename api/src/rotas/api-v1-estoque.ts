import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import type { Banco } from '../db/conexao.js';
import { listarEstoque, NOME_LOCAL, NOME_MOMENTO, type LinhaEstoque } from '../estoque/servico.js';
import type { DepsFase2 } from './api-v1-fase2.js';

/**
 * API da Gabrielly: estoque de insumos (deslizante, entretela, garra, terminal) em LEITURA. Escrita de estoque (entrada, ajuste,
 * inventário, estorno) só na tela. Custo médio só com "Pode ver custos". Mesmo serviço da tela (estoque/servico.ts).
 */
export function registrarEstoque(x: DepsFase2) {
  const { app, r, u } = x;
  const db = app.db as unknown as Banco;
  const gerir = { preHandler: exigir('compras.gerenciar') };

  const saida = (req: Parameters<typeof u>[0], i: LinhaEstoque) => ({
    produtoId: i.produtoId, sku: i.sku, nome: i.nome, unidade: i.unidade, local: i.local, localNome: NOME_LOCAL[i.local],
    saldo: i.saldo, minimo: i.minimo, situacao: i.situacao, abaixoDoMinimo: i.situacao !== 'OK',
    embalagem: i.embalagem, unidadesPorEmbalagem: i.fator, embalagensNoSaldo: i.embalagensNoSaldo,
    baixaEm: i.baixaEm, baixaEmNome: NOME_MOMENTO[i.baixaEm], ultimoMovimento: i.ultimoMovimento,
    mediaPorPedido: i.mediaPorPedido, pedidosQueAtende: i.pedidosQueAtende,
    ...(pode(u(req), 'custos.ver') ? { custoMedio: i.custoMedio } : {}),
  });

  /** Saldo de todos os itens que controlam estoque na empresa do token. */
  r.get('/api/v1/estoque', gerir, async (req) => {
    const itens = await listarEstoque(db, u(req).lojaId);
    return { total: itens.length, abaixoDoMinimo: itens.filter((i) => i.situacao !== 'OK').length, itens: itens.map((i) => saida(req, i)) };
  });

  /** Só os itens zerados, negativos ou no mínimo ou abaixo dele (precisam de reposição). */
  r.get('/api/v1/estoque/alertas', gerir, async (req) => {
    const itens = await listarEstoque(db, u(req).lojaId, { alertas: true });
    return { total: itens.length, alertas: itens.map((i) => saida(req, i)) };
  });
}
