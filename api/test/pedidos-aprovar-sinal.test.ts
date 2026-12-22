import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { appTeste, bancoLimpo, criarUsuario, entrar } from './ajuda.js';

let pool: pg.Pool;
let app: FastifyInstance;
let admin: string, ana: string, beto: string;
let clienteAna: string;
let costureira: string, tecidos: string, fabrica: string, instalador: string;

const cortina = {
  larguraTrilho: '3.00', alturaPronta: '2.60', numFolhas: 2, confeccao: 'WAVE',
  tecido: { sku: 'TEC-001', fator: '2.5', margemBarra: '0.30' },
  forro: { sku: 'TEC-002', fator: '2.0' },
  skus: { trilho: 'TRI-002' },
};
const persiana = {
  sku: 'PER-001', medida: { tipo: 'PRODUCAO', largura: '1.40', altura: '1.00' },
  acionamento: 'MOTORIZADO', ladoComando: 'DIREITO', sentidoEnrolamento: 'NORMAL', possuiBando: true,
};
// PNG 1x1 válido (assinatura de teste)
const PNG = 'data:image/png;base64,' + Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f30000000049454e44ae426082'
  + '00'.repeat(60), 'hex').toString('base64');

async function req(cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) {
  return app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
}

/** Cria um orçamento com cortina + persiana, envia e devolve o id. */
async function orcamentoEnviado(cookie: string, clienteId: string, medidasConferidas = false) {
  const id = randomUUID();
  const r = await req(cookie, 'PUT', `/api/orcamentos/${id}`, {
    clienteId, titulo: 'Apto 302',
    condicoes: { descontoTipo: 'PERCENTUAL', descontoValor: '0', acrescimo: '0', parcelas: 1, medidasConferidas, formaPagamento: 'PIX' },
    itens: [
      { id: randomUUID(), ambiente: 'Sala', tipo: 'CORTINA', entrada: cortina, ajustes: [] },
      { id: randomUUID(), ambiente: 'Quarto', tipo: 'PERSIANA', entrada: persiana, ajustes: [] },
    ],
  });
  expect(r.statusCode, r.body).toBe(200);
  const env = await req(cookie, 'POST', `/api/orcamentos/${id}/status`, { status: 'ENVIADO' });
  expect(env.statusCode, env.body).toBe(200);
  return id;
}

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'admin@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'ana@loja.com', perfil: 'VENDEDOR' });
  await criarUsuario(pool, { email: 'beto@loja.com', perfil: 'VENDEDOR' });
  app = await appTeste();
  admin = await entrar(app, 'admin@loja.com');
  ana = await entrar(app, 'ana@loja.com');
  beto = await entrar(app, 'beto@loja.com');
  clienteAna = (await req(ana, 'POST', '/api/clientes', { nomeCompleto: 'João da Conceição', telefoneWhatsapp: '11 98765-4321', cidade: 'São Paulo', uf: 'SP', obsAcessoInstalacao: 'Portaria só até 17h' })).json().cliente.id;
  const forn = async (nome: string, categoria: string, extra: object = {}) =>
    (await req(admin, 'POST', '/api/fornecedores', { nomeFantasia: nome, categoria, whatsapp: '11 91234-5678', ...extra })).json().fornecedor.id as string;
  tecidos = await forn('Tecidos Brasil', 'TECIDO', { prazoEntregaDias: 5 });
  costureira = await forn('Ateliê da Rosa', 'COSTUREIRA');
  fabrica = await forn('Fábrica Rolo', 'PERSIANA');
  instalador = await forn('Zé Instalações', 'INSTALADOR');
  // Fornecedor padrão no catálogo: tecido -> loja de tecidos; mão de obra -> costureira; persiana -> fábrica.
  await pool.query(`UPDATE produtos SET fornecedor_padrao_id = $1 WHERE categoria_id = 1`, [tecidos]);
  await pool.query(`UPDATE produtos SET fornecedor_padrao_id = $1 WHERE categoria_id = 5`, [costureira]);
  await pool.query(`UPDATE produtos SET fornecedor_padrao_id = $1 WHERE categoria_id IN (6, 7, 8)`, [fabrica]);
});
afterAll(async () => { await app.close(); await pool.end(); });


/** Estado financeiro e de estoque do pedido, para comparar caminhos diferentes até o mesmo resultado. */
async function retrato(pedidoId: string) {
  const lanc = await pool.query(
    `SELECT tipo, origem, valor_bruto, taxa_transacao, valor_liquido, forma_pagamento, status, numero_parcela, total_parcelas, data_vencimento, plano_conta_id FROM lancamentos_financeiros WHERE pedido_id = $1 ORDER BY tipo, origem, numero_parcela, valor_bruto, data_vencimento`, [pedidoId]);
  const ordens = await pool.query(
    `SELECT o.tipo, o.status, o.custo_previsto, COUNT(i.*)::int AS itens FROM ordens_compra o LEFT JOIN ordem_compra_itens i ON i.ordem_id = o.id WHERE o.pedido_id = $1 GROUP BY o.id ORDER BY o.tipo, itens, o.custo_previsto`, [pedidoId]);
  const mov = await pool.query(`SELECT COUNT(*)::int AS n FROM estoque_movimentos WHERE pedido_id = $1`, [pedidoId]);
  const [p] = (await pool.query(`SELECT status_operacional AS status, sinal_valor, sinal_forma FROM pedidos WHERE id = $1`, [pedidoId])).rows;
  return { lanc: lanc.rows, ordens: ordens.rows, movimentos: mov.rows[0].n, pedido: p };
}

const sinal = { valor: '1.000,00', forma: 'PIX', recebidoEm: '2026-12-22' };

describe('aprovar e já registrar o sinal (tela de aprovação em um passo)', () => {
  it('aprovar e depois liberar com sinal deixa o pedido igual ao caminho de duas telas', async () => {
    // Caminho A: aprova e libera em seguida (o que a tela nova faz). Caminho B: idem, mas o pedido é aberto e consultado no meio.
    const a = await orcamentoEnviado(ana, clienteAna, true);
    const pa = (await req(ana, 'POST', `/api/orcamentos/${a}/aprovar`, {})).json().pedido;
    expect(pa.status).toBe('AGUARDANDO_SINAL');
    expect((await req(admin, 'POST', `/api/pedidos/${pa.id}/liberar-compras`, sinal)).statusCode).toBe(200);

    const b = await orcamentoEnviado(ana, clienteAna, true);
    const pb = (await req(ana, 'POST', `/api/orcamentos/${b}/aprovar`, {})).json().pedido;
    expect((await req(admin, 'GET', `/api/pedidos/${pb.id}`)).json().pedido.status).toBe('AGUARDANDO_SINAL');
    expect((await req(admin, 'POST', `/api/pedidos/${pb.id}/liberar-compras`, sinal)).statusCode).toBe(200);

    const ra = await retrato(pa.id), rb = await retrato(pb.id);
    expect(ra.pedido.status).toBe('EM_COMPRA');
    expect(ra.lanc.length).toBeGreaterThan(0);
    expect(ra.ordens.length).toBeGreaterThan(0);
    expect(ra).toEqual(rb);
  });

  it('sem o sinal junto o pedido fica aguardando sinal, sem recebimento e sem ordens', async () => {
    const id = await orcamentoEnviado(ana, clienteAna, true);
    const p = (await req(ana, 'POST', `/api/orcamentos/${id}/aprovar`, {})).json().pedido;
    const r = await retrato(p.id);
    expect(r.pedido.status).toBe('AGUARDANDO_SINAL');
    expect(r.ordens).toHaveLength(0);
    expect(r.lanc.filter((l: { status: string }) => l.status === 'LIQUIDADO')).toHaveLength(0); // só previsão, nada recebido
  });

  it('clique duplo: a segunda aprovação e o segundo sinal são recusados e nada duplica', async () => {
    const id = await orcamentoEnviado(ana, clienteAna, true);
    const [x, y] = await Promise.all([req(ana, 'POST', `/api/orcamentos/${id}/aprovar`, {}), req(ana, 'POST', `/api/orcamentos/${id}/aprovar`, {})]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([201, 409]);
    const pedidoId = (x.statusCode === 201 ? x : y).json().pedido.id;
    const { rows: peds } = await pool.query('SELECT COUNT(*)::int AS n FROM pedidos WHERE grupo_orcamento_id = (SELECT grupo_id FROM orcamentos WHERE id = $1)', [id]);
    expect(peds[0].n).toBe(1);

    const [s1, s2] = await Promise.all([
      req(admin, 'POST', `/api/pedidos/${pedidoId}/liberar-compras`, sinal), req(admin, 'POST', `/api/pedidos/${pedidoId}/liberar-compras`, sinal),
    ]);
    expect([s1.statusCode, s2.statusCode].sort()).toEqual([200, 409]);
    const um = await retrato(pedidoId);
    // Repetir depois também não muda nada.
    expect((await req(admin, 'POST', `/api/pedidos/${pedidoId}/liberar-compras`, sinal)).statusCode).toBe(409);
    expect(await retrato(pedidoId)).toEqual(um);
    const { rows: ordens } = await pool.query(`SELECT COUNT(*)::int AS n FROM ordens_compra WHERE pedido_id = $1`, [pedidoId]);
    expect(ordens[0].n).toBe(um.ordens.length);
  });

  it('sinal recusado no meio não deixa recebimento nem ordens: o pedido segue aguardando sinal e dá para repetir', async () => {
    const id = await orcamentoEnviado(ana, clienteAna, true);
    const p = (await req(ana, 'POST', `/api/orcamentos/${id}/aprovar`, {})).json().pedido;
    const ruim = await req(admin, 'POST', `/api/pedidos/${p.id}/liberar-compras`, { ...sinal, valor: '9.999.999,00' });
    expect(ruim.statusCode).toBe(400);
    const depois = await retrato(p.id);
    expect(depois.pedido.status).toBe('AGUARDANDO_SINAL');
    expect(depois.ordens).toHaveLength(0);
    expect(depois.lanc.filter((l: { status: string; origem: string }) => l.status === 'LIQUIDADO')).toHaveLength(0);
    expect(depois.pedido.sinal_valor).toBeNull();
    // Quem não pode registrar sinal (vendedor) recebe 403 e o pedido continua igual.
    expect((await req(ana, 'POST', `/api/pedidos/${p.id}/liberar-compras`, sinal)).statusCode).toBe(403);
    expect(await retrato(p.id)).toEqual(depois);
    // E a repetição correta funciona.
    expect((await req(admin, 'POST', `/api/pedidos/${p.id}/liberar-compras`, sinal)).statusCode).toBe(200);
    expect((await retrato(p.id)).pedido.status).toBe('EM_COMPRA');
  });

  it('com medidas não conferidas o sinal não é aceito junto (fica na conferência)', async () => {
    const id = await orcamentoEnviado(ana, clienteAna, false);
    const p = (await req(ana, 'POST', `/api/orcamentos/${id}/aprovar`, {})).json().pedido;
    expect(p.status).toBe('CONFERENCIA_MEDIDAS');
    expect((await req(admin, 'POST', `/api/pedidos/${p.id}/liberar-compras`, sinal)).statusCode).toBe(409);
    expect((await retrato(p.id)).ordens).toHaveLength(0);
  });
});

describe('compras em lote (enviar e receber todas as ordens, uma a uma)', () => {
  it('enviar e receber todas pelo mesmo POST de cada ordem leva o pedido adiante; ordem sem fornecedor fica de fora', async () => {
    const id = await orcamentoEnviado(ana, clienteAna, true);
    const p = (await req(ana, 'POST', `/api/orcamentos/${id}/aprovar`, {})).json().pedido;
    const lib = (await req(admin, 'POST', `/api/pedidos/${p.id}/liberar-compras`, sinal)).json().pedido;
    const ordens = lib.compras as { id: string; fornecedorId: string | null; tipo: string }[];
    expect(ordens.length).toBeGreaterThan(1);
    for (const o of ordens.filter((x) => x.fornecedorId)) {
      expect((await req(admin, 'POST', `/api/compras/${o.id}`, { acao: 'ENVIAR' })).statusCode).toBe(200);
    }
    const semForn = ordens.find((o) => !o.fornecedorId)!;
    expect((await req(admin, 'POST', `/api/compras/${semForn.id}`, { acao: 'ENVIAR' })).statusCode).toBe(409);
    for (const o of ordens) expect((await req(admin, 'POST', `/api/compras/${o.id}`, { acao: 'RECEBER' })).statusCode).toBe(200);
    const fim = (await req(admin, 'GET', `/api/pedidos/${p.id}`)).json().pedido;
    expect(fim.status).toBe('PRONTO_ESTOQUE');
    // Repetir o lote (clique duplo) é recusado e não muda nada.
    const antes = await retrato(p.id);
    for (const o of ordens) expect((await req(admin, 'POST', `/api/compras/${o.id}`, { acao: 'RECEBER' })).statusCode).toBe(409);
    expect(await retrato(p.id)).toEqual(antes);
  });
});
