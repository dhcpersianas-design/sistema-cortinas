import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';
import { excluirSemAtualizacao } from '../src/orcamentos/exclusao.js';

/** Lista por importância, bolinhas de situação e regras de exclusão (Gabriel, 30/11/2026). */

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, ana: string, beto: string;
let cliente: string;

const persiana = {
  sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.00' },
  acionamento: 'MANUAL', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL', possuiBando: false,
};

async function req(cookie: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
}

async function rascunho(cookie: string, titulo: string) {
  const id = randomUUID();
  const r = await req(cookie, 'PUT', `/api/orcamentos/${id}`, {
    clienteId: cliente, titulo,
    condicoes: { descontoTipo: 'PERCENTUAL', descontoValor: '0', acrescimo: '0', parcelas: 1, medidasConferidas: true, formaPagamento: 'PIX' },
    itens: [{ id: randomUUID(), ambiente: 'Sala', tipo: 'PERSIANA', entrada: persiana, ajustes: [] }],
  });
  expect(r.statusCode, r.body).toBe(200);
  return id;
}
async function enviado(cookie: string, titulo: string) {
  const id = await rascunho(cookie, titulo);
  expect((await req(cookie, 'POST', `/api/orcamentos/${id}/status`, { status: 'ENVIADO' })).statusCode).toBe(200);
  return id;
}
async function perdido(cookie: string, titulo: string) {
  const id = await enviado(cookie, titulo);
  expect((await req(cookie, 'POST', `/api/orcamentos/${id}/status`, { status: 'PERDIDO', motivoPerda: 'Preço' })).statusCode).toBe(200);
  return id;
}
async function pedido(cookie: string, titulo: string) {
  const id = await enviado(cookie, titulo);
  const r = await req(cookie, 'POST', `/api/orcamentos/${id}/aprovar`, { medidasConferidas: true });
  expect(r.statusCode, r.body).toBe(201);
  return { id, pedidoId: r.json().pedido.id as string };
}
const lista = async (cookie: string, qs = '') => (await req(cookie, 'GET', `/api/orcamentos${qs}`)).json().orcamentos as
  { id: string; titulo: string; situacao: string; etapa: string | null; ordem: number }[];

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  await criarUsuario(pool, { email: 'beto@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  ana = await entrar(app, 'ana@loja.com');
  beto = await entrar(app, 'beto@loja.com');
  cliente = (await req(ana, 'POST', '/api/clientes', { nomeCompleto: 'Maria Status', telefoneWhatsapp: '11 98888-1234' })).json().cliente.id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('lista por importância', () => {
  it('Não enviado, Aguardando retorno, Pedido fechado; Não fechou só nos arquivados', async () => {
    const p = await pedido(ana, 'Pedido');
    await perdido(ana, 'Perdido');
    await enviado(ana, 'Enviado');
    await rascunho(ana, 'Rascunho');
    // Pedido em instalação agendada vem depois do que está em produção.
    const p2 = await pedido(ana, 'Pedido agendado');
    await pool.query(`UPDATE pedidos SET status_operacional = 'INSTALACAO_AGENDADA' WHERE id = $1`, [p2.pedidoId]);

    const l = await lista(ana);
    expect(l.map((o) => o.titulo)).toEqual(['Rascunho', 'Enviado', 'Pedido', 'Pedido agendado']);
    expect(l.map((o) => o.situacao)).toEqual(['NAO_ENVIADO', 'AGUARDANDO_RETORNO', 'PEDIDO_FECHADO', 'PEDIDO_FECHADO']);
    expect(l[2]!.etapa).toBe('EM_PRODUCAO');
    expect(l[3]!.etapa).toBe('AGUARDANDO_INSTALACAO');

    const arq = await lista(ana, '?situacao=ARQUIVADOS');
    expect(arq.map((o) => o.titulo)).toEqual(['Perdido']);
    expect(arq[0]!.situacao).toBe('NAO_FECHOU');
    expect((await lista(ana, '?situacao=TODOS')).length).toBe(5);
    expect((await lista(ana, '?situacao=PEDIDO_FECHADO')).length).toBe(2);
    // Filtro antigo por status continua funcionando (inclusive perdidos).
    expect((await lista(ana, '?status=PERDIDO')).map((o) => o.titulo)).toEqual(['Perdido']);
    // Busca acha pelo número do pedido.
    const num = (await pool.query('SELECT numero_pedido FROM pedidos WHERE id = $1', [p.pedidoId])).rows[0].numero_pedido;
    expect((await lista(ana, `?q=${num}`)).map((o) => o.titulo)).toEqual(['Pedido']);
  });
});

describe('exclusão', () => {
  it('rascunho e enviado não podem ser excluídos; perdido com motivo pode', async () => {
    const r = await rascunho(ana, 'Não pode');
    expect((await req(ana, 'GET', `/api/orcamentos/${r}`)).json().exclusao).toMatchObject({ pode: false });
    expect((await req(ana, 'DELETE', `/api/orcamentos/${r}`, {})).statusCode).toBe(409);

    const id = await perdido(ana, 'Pode excluir');
    // Nova versão depois de perdido não existe; a exclusão leva o projeto todo.
    expect((await req(ana, 'GET', `/api/orcamentos/${id}`)).json().exclusao).toEqual({ pode: true, exigeSenha: false, explicacao: null });
    // Outro vendedor nem enxerga.
    expect((await req(beto, 'DELETE', `/api/orcamentos/${id}`, {})).statusCode).toBe(404);
    const del = await req(ana, 'DELETE', `/api/orcamentos/${id}`, {});
    expect(del.statusCode, del.body).toBe(200);
    expect((await req(ana, 'GET', `/api/orcamentos/${id}`)).statusCode).toBe(404);
    const log = (await pool.query(`SELECT motivo, motivo_perda FROM orcamentos_excluidos WHERE grupo_id = $1`, [id])).rows;
    expect(log).toEqual([{ motivo: 'PERDIDO', motivo_perda: 'Preço' }]);
  });

  it('virou pedido: vendedor nunca exclui; ADMIN só com a senha de exclusão', async () => {
    const { id, pedidoId } = await pedido(ana, 'Pedido para excluir');
    expect((await req(ana, 'GET', `/api/orcamentos/${id}`)).json().exclusao).toEqual({ pode: false, exigeSenha: false, explicacao: null });
    expect((await req(ana, 'DELETE', `/api/orcamentos/${id}`, { senha: '1234' })).statusCode).toBe(403);

    expect((await req(admin, 'GET', `/api/orcamentos/${id}`)).json().exclusao).toMatchObject({ pode: true, exigeSenha: true });
    expect((await req(admin, 'DELETE', `/api/orcamentos/${id}`, {})).statusCode).toBe(403);
    expect((await req(admin, 'DELETE', `/api/orcamentos/${id}`, { senha: '0000' })).statusCode).toBe(403);
    expect((await pool.query('SELECT 1 FROM pedidos WHERE id = $1', [pedidoId])).rowCount).toBe(1);

    // Dinheiro já recebido fica no caixa (sem vínculo); previsto sai junto.
    const plano = (await pool.query(`SELECT id FROM plano_contas ORDER BY id LIMIT 1`)).rows[0].id;
    const lanc = async (status: string) => (await pool.query(`INSERT INTO lancamentos_financeiros
        (loja_id, tipo, pedido_id, plano_conta_id, descricao, valor_bruto, valor_liquido, data_competencia, data_vencimento, status)
      VALUES ('00000000-0000-0000-0000-000000000001', 'RECEITA', $1, $2, 'teste', 100, 100, CURRENT_DATE, CURRENT_DATE, $3) RETURNING id`,
    [pedidoId, plano, status])).rows[0].id as string;
    const pago = await lanc('LIQUIDADO');
    const previsto = await lanc('PREVISTO');

    const del = await req(admin, 'DELETE', `/api/orcamentos/${id}`, { senha: '1234' });
    expect(del.statusCode, del.body).toBe(200);
    expect((await pool.query('SELECT 1 FROM pedidos WHERE id = $1', [pedidoId])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM orcamentos WHERE grupo_id = $1', [id])).rowCount).toBe(0);
    expect((await pool.query('SELECT pedido_id FROM lancamentos_financeiros WHERE id = $1', [pago])).rows).toEqual([{ pedido_id: null }]);
    expect((await pool.query('SELECT 1 FROM lancamentos_financeiros WHERE id = $1', [previsto])).rowCount).toBe(0);
    expect((await pool.query(`SELECT motivo FROM orcamentos_excluidos WHERE grupo_id = $1`, [id])).rows[0].motivo).toBe('PEDIDO_ADMIN');
  });
});

describe('exclusão automática (6 meses sem atualização)', () => {
  it('exclui só o que está parado e nunca o que virou pedido', async () => {
    const velho = await enviado(ana, 'Parado');
    const novo = await rascunho(ana, 'Recente');
    const { id: velhoPedido } = await pedido(ana, 'Pedido antigo');
    // Medição ligada ao orçamento parado: fica na agenda, só sem vínculo.
    const med = (await pool.query(`INSERT INTO medicoes (loja_id, orcamento_id, cliente_id, data_agendada)
      VALUES ('00000000-0000-0000-0000-000000000001', $1, $2, NOW() - interval '8 months') RETURNING id`, [velho, cliente])).rows[0].id;
    await pool.query(`UPDATE orcamentos SET atualizado_em = NOW() - interval '7 months' WHERE grupo_id IN ($1, $2)`, [velho, velhoPedido]);

    const r = await excluirSemAtualizacao(app.db, 6);
    expect(r.excluidos.length).toBe(1);
    expect((await pool.query('SELECT 1 FROM orcamentos WHERE grupo_id = $1', [velho])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM orcamentos WHERE grupo_id = $1', [novo])).rowCount).toBe(1);
    expect((await pool.query('SELECT 1 FROM orcamentos WHERE grupo_id = $1', [velhoPedido])).rowCount).toBe(1);
    expect((await pool.query('SELECT orcamento_id FROM medicoes WHERE id = $1', [med])).rows).toEqual([{ orcamento_id: null }]);
    expect((await pool.query(`SELECT motivo, excluido_por_id FROM orcamentos_excluidos WHERE grupo_id = $1`, [velho])).rows)
      .toEqual([{ motivo: 'SEM_ATUALIZACAO', excluido_por_id: null }]);
    // 0 desliga.
    expect((await excluirSemAtualizacao(app.db, 0)).excluidos).toEqual([]);
  });
  it('quente (09/12/2026): marca só o amarelo, sobe no topo, vai no log e some ao perder', async () => {
    const a = await enviado(ana, 'Quente A');
    const b = await enviado(ana, 'Quente B');
    const rasc = await rascunho(ana, 'Quente rascunho');
    // só amarelo
    expect((await req(ana, 'POST', `/api/orcamentos/${rasc}/quente`, { quente: true })).statusCode).toBe(409);
    // outro vendedor não enxerga
    expect((await req(beto, 'POST', `/api/orcamentos/${a}/quente`, { quente: true })).statusCode).toBe(404);
    expect((await req(ana, 'POST', `/api/orcamentos/${a}/quente`, { quente: 'sim' })).statusCode).toBe(400);
    expect((await req(ana, 'POST', `/api/orcamentos/${a}/quente`, { quente: true })).statusCode).toBe(200);
    const l = (await req(ana, 'GET', '/api/orcamentos')).json().orcamentos as { id: string; quente?: boolean; situacao: string }[];
    const amarelos = l.filter((x) => x.situacao === 'AGUARDANDO_RETORNO').map((x) => x.id);
    expect(amarelos.indexOf(a)).toBeLessThan(amarelos.indexOf(b));
    expect(l.find((x) => x.id === a)?.quente).toBe(true);
    expect(l.find((x) => x.id === b)?.quente).toBeFalsy();
    // log de auditoria
    const log = await pool.query(`SELECT acao FROM orcamento_auditoria WHERE orcamento_id = $1 AND acao = 'QUENTE'`, [a]);
    expect(log.rowCount).toBe(1);
    // desmarcar
    expect((await req(ana, 'POST', `/api/orcamentos/${a}/quente`, { quente: false })).statusCode).toBe(200);
    expect(((await req(ana, 'GET', '/api/orcamentos')).json().orcamentos as { id: string; quente?: boolean }[]).find((x) => x.id === a)?.quente).toBeFalsy();
    // perder limpa a marca
    expect((await req(ana, 'POST', `/api/orcamentos/${b}/quente`, { quente: true })).statusCode).toBe(200);
    expect((await req(ana, 'POST', `/api/orcamentos/${b}/status`, { status: 'PERDIDO', motivoPerda: 'Preço' })).statusCode).toBe(200);
    expect((await pool.query('SELECT quente FROM orcamentos WHERE id = $1', [b])).rows[0].quente).toBe(false);
  });
});
