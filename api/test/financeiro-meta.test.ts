import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { bancoLimpo, criarUsuario, entrar, LOJA, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';
import { gravarMeta, metaDoMes, situacaoMeta } from '../src/financeiro/meta.js';

/** Meta do mês (ganho líquido): realizado por origem, custo uma vez por pedido, ritmo, histórico e isolamento. */
let pool: pg.Pool;
let app: FastifyInstance;
let vendedorId: string;
let clienteId: string;
let n = 0;
const plano = async (codigo: string) => (await pool.query('SELECT id FROM plano_contas WHERE loja_id = $1 AND codigo = $2', [LOJA, codigo])).rows[0].id as number;

async function pedido(): Promise<string> {
  n++;
  const { rows: [o] } = await pool.query(`INSERT INTO orcamentos (loja_id, codigo_sequencial, cliente_id, vendedor_id, status, valor_total_venda) VALUES ($1, $2, $3, $4, 'APROVADO', 1000) RETURNING id, grupo_id`, [LOJA, `ORC-M-${n}`, clienteId, vendedorId]);
  const { rows: [p] } = await pool.query(`INSERT INTO pedidos (loja_id, numero_pedido, orcamento_id, grupo_orcamento_id, orcamento_aprovado_id, cliente_id, vendedor_id, status_operacional, valor_total_final)
    VALUES ($1, $2, $3, $4, $3, $5, $6, 'EM_PRODUCAO', 1000) RETURNING id`, [LOJA, `PED-M-${n}`, o.id, o.grupo_id, clienteId, vendedorId]);
  return p.id;
}
async function lanc(l: { tipo: 'RECEITA' | 'DESPESA'; origem: string; conta: string; valor: number; taxa?: number; venc: string; liq?: string; status?: string; pedido?: string; cartao?: boolean }) {
  await pool.query(`INSERT INTO lancamentos_financeiros (loja_id, tipo, origem, descricao, plano_conta_id, valor_bruto, taxa_transacao, valor_liquido, data_competencia, data_vencimento, data_liquidacao, status, pedido_id, cartao)
    VALUES ($1, $2, $3, 'teste', $4, $5, $6, $7, $8, $8, $9, $10, $11, $12)`,
  [LOJA, l.tipo, l.origem, await plano(l.conta), l.valor, l.taxa ?? 0, l.valor - (l.taxa ?? 0), l.venc, l.liq ?? null, l.status ?? (l.liq ? 'LIQUIDADO' : 'PREVISTO'), l.pedido ?? null, l.cartao ?? false]);
}

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  vendedorId = await criarUsuario(pool, { email: 'vendedor@loja.com', perfil: 'VENDEDOR' });
  await criarUsuario(pool, { email: 'funcionaria@loja.com', perfil: 'MASTER_VENDAS' });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  clienteId = (await pool.query(`INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp) VALUES ($1, 'Cliente Meta', '11977776666') RETURNING id`, [LOJA])).rows[0].id;

  // Março/2026: A recebe sinal e tem custo em aberto; B é cartão (taxa) com custo pago antes; C recebeu em fevereiro e paga o custo em março.
  const A = await pedido(); const B = await pedido(); const C = await pedido();
  await lanc({ tipo: 'RECEITA', origem: 'SINAL', conta: '1.01', valor: 500, venc: '2026-03-05', liq: '2026-03-05', pedido: A });
  await lanc({ tipo: 'DESPESA', origem: 'ORDEM_COMPRA', conta: '3.02', valor: 200, venc: '2026-03-20', pedido: A }); // em aberto
  await lanc({ tipo: 'RECEITA', origem: 'CARTAO', conta: '1.01', valor: 1000, taxa: 40, venc: '2026-03-12', pedido: B, cartao: true }); // repasse ainda previsto
  await lanc({ tipo: 'DESPESA', origem: 'ORDEM_COMPRA', conta: '3.04', valor: 300, venc: '2026-03-02', liq: '2026-03-02', pedido: B }); // paga antes do recebimento
  await lanc({ tipo: 'RECEITA', origem: 'SINAL', conta: '1.01', valor: 400, venc: '2026-02-20', liq: '2026-02-20', pedido: C });
  await lanc({ tipo: 'DESPESA', origem: 'ORDEM_COMPRA', conta: '3.02', valor: 100, venc: '2026-03-08', liq: '2026-03-08', pedido: C }); // paga depois: conta em fevereiro
  await lanc({ tipo: 'RECEITA', origem: 'SALDO', conta: '1.01', valor: 600, venc: '2026-03-09', liq: '2026-03-09', pedido: C });
  await lanc({ tipo: 'RECEITA', origem: 'TERCEIRIZADO', conta: '1.05', valor: 150, venc: '2026-03-03', liq: '2026-03-03' });
  await lanc({ tipo: 'RECEITA', origem: 'MANUAL', conta: '1.06', valor: 200, venc: '2026-03-01', liq: '2026-03-01' });
  await lanc({ tipo: 'RECEITA', origem: 'MANUAL', conta: '1.07', valor: 80, venc: '2026-03-04', liq: '2026-03-04' });
  // Não entram: empréstimo (outras receitas), receita ainda prevista e venda de pedido em aberto.
  await lanc({ tipo: 'RECEITA', origem: 'MANUAL', conta: '1.04', valor: 3000, venc: '2026-03-06', liq: '2026-03-06' });
  await lanc({ tipo: 'RECEITA', origem: 'SALDO', conta: '1.01', valor: 900, venc: '2026-03-25', pedido: A });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('ACEITE: Meta do mês', () => {
  it('sem meta cadastrada: convite, nunca barra zerada fingindo meta', async () => {
    const r = await situacaoMeta(app.db as never, LOJA, '2026-03', '2026-03-10');
    expect(r.semMeta).toBe(true);
    expect(r.meta).toBeNull();
    expect(r.percentual).toBeNull();
    expect(r.realizado).toBe('1990.00'); // o realizado existe, mas não há meta para medir
  });

  it('realizado por origem: DHC líquido, terceirizado, fixo e comissão; custo em aberto e custo uma vez por pedido', async () => {
    await gravarMeta(app.db as never, LOJA, '2026-03', '4000');
    const r = await situacaoMeta(app.db as never, LOJA, '2026-03', '2026-03-10');
    // A: 500 - 200 aberto = 300 | B: 960 (cartão líquido da taxa) - 300 = 660 | C: 600 (custo de 100 ficou em fevereiro) | = 1560
    expect(r.origens).toEqual({ dhcLiquido: '1560.00', terceirizado: '150.00', fixo: '200.00', comissao: '80.00' });
    expect(r.realizado).toBe('1990.00');
    expect(r.dhcDetalhe).toEqual({ recebido: '2060.00', custoPago: '300.00', custoEmAberto: '200.00', custoEstoque: '0.00' });
    expect(r.meta).toBe('4000.00');
    expect(r.percentual).toBe('49.8');
    expect(r.faltam).toBe('2010.00');
    expect(r.ritmo).toMatchObject({ dia: 10, diasNoMes: 31, selo: 'ADIANTADO' });
    expect(r.ritmo!.esperadoAteHoje).toBe('1290.32');
    expect(r.faltaPorDiaUtil).toMatchObject({ diasUteisRestantes: 16, valor: '125.63' });
    // mês anterior (fevereiro): sinal de C 400 menos o custo de 100 pago só em março = 300
    expect(r.mesAnterior).toMatchObject({ mes: '2026-02', realizado: '300.00', meta: null });
  });

  it('mês batido acima de 100%: faltam 0 e falta por dia útil zerada', async () => {
    await gravarMeta(app.db as never, LOJA, '2026-03', '1000');
    const r = await situacaoMeta(app.db as never, LOJA, '2026-03', '2026-03-10');
    expect(r.percentual).toBe('199.0');
    expect(r.faltam).toBe('0.00');
    expect(r.batida).toBe(true);
    expect(r.faltaPorDiaUtil!.valor).toBe('0.00');
  });

  it('troca de mês: meta com histórico (não reescreve o passado), mês fechado e mês futuro', async () => {
    await gravarMeta(app.db as never, LOJA, '2026-01', '3000');
    await gravarMeta(app.db as never, LOJA, '2026-03', '4000');
    expect(await metaDoMes(app.db as never, LOJA, '2026-02')).toBe('3000.0000');
    expect(await metaDoMes(app.db as never, LOJA, '2026-03')).toBe('4000.0000');
    expect(await metaDoMes(app.db as never, LOJA, '2025-12')).toBeNull();
    const fechado = await situacaoMeta(app.db as never, LOJA, '2026-03', '2026-04-05'); // março já acabou
    expect(fechado.ritmo).toMatchObject({ dia: 31, selo: 'ATRAS' }); // 1.990 de 4.000 no fim do mês
    expect(fechado.faltaPorDiaUtil).toMatchObject({ diasUteisRestantes: 0, valor: null });
    const fev = await situacaoMeta(app.db as never, LOJA, '2026-02', '2026-03-10');
    expect(fev.meta).toBe('3000.00');
    const futuro = await situacaoMeta(app.db as never, LOJA, '2026-05', '2026-03-10');
    expect(futuro.ritmo).toMatchObject({ dia: 0, selo: 'NO_RITMO' });
    expect(futuro.realizado).toBe('0.00');
  });

  it('empresas isoladas: outra empresa não vê meta nem realizado', async () => {
    const outra = randomUUID();
    const r = await situacaoMeta(app.db as never, outra, '2026-03', '2026-03-10');
    expect(r.semMeta).toBe(true);
    expect(r.realizado).toBe('0.00');
    expect(r.origens.dhcLiquido).toBe('0.00');
  });

  it('rotas: só o Presidente cadastra; o Funcionário lê; API v1 esconde o detalhe de custo sem "Pode ver custos"', async () => {
    const admin = await entrar(app, 'presidente@loja.com');
    const func = await entrar(app, 'funcionaria@loja.com');
    const vend = await entrar(app, 'vendedor@loja.com');
    const mes = new Date().toISOString().slice(0, 7);
    expect((await app.inject({ method: 'PUT', url: '/api/financeiro/meta', headers: { cookie: func }, payload: { valor: '5000' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/api/financeiro/meta', headers: { cookie: admin }, payload: { valor: '0' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/financeiro/meta', headers: { cookie: admin }, payload: { valor: '5000', mes: '2020-01' } })).statusCode).toBe(400);
    const ok = await app.inject({ method: 'PUT', url: '/api/financeiro/meta', headers: { cookie: admin }, payload: { valor: '5.000,50' } });
    expect(ok.statusCode, ok.body).toBe(200);
    const lido = await app.inject({ method: 'GET', url: `/api/financeiro/meta?mes=${mes}`, headers: { cookie: func } });
    expect(lido.statusCode, lido.body).toBe(200);
    expect(lido.json().meta).toBe('5000.50');
    expect((await app.inject({ method: 'GET', url: '/api/financeiro/meta?mes=2026-13', headers: { cookie: admin } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/financeiro/meta', headers: { cookie: vend } })).statusCode).toBe(403);
    const hist = await app.inject({ method: 'GET', url: '/api/financeiro/meta/historico', headers: { cookie: admin } });
    expect(hist.json().historico.some((h: { mes: string }) => h.mes === mes)).toBe(true);
    expect((await app.inject({ method: 'GET', url: '/api/financeiro/meta/historico', headers: { cookie: func } })).statusCode).toBe(403);
  });

  it('API v1: GET /api/v1/financeiro/meta, detalhe de custo só com "Pode ver custos"', async () => {
    await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS', podeVerCustos: true });
    await criarUsuario(pool, { email: 'semcusto@loja.com', perfil: 'MASTER_VENDAS' });
    const admin = await entrar(app, 'presidente@loja.com');
    const gerar = async (email: string) => (await app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie: admin }, payload: {
      usuarioId: (await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])).rows[0].id, nome: 'teste' } })).json().token as string;
    const get = (tk: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-forwarded-proto': 'https', authorization: `Bearer ${tk}` } });
    const com = await get(await gerar('gabrielly@loja.com'), '/api/v1/financeiro/meta?mes=2026-03');
    expect(com.statusCode, com.body).toBe(200);
    expect(com.json()).toMatchObject({ mes: '2026-03', meta: '4000.00', realizado: '1990.00', origens: { terceirizado: '150.00' } });
    expect(com.json().dhcDetalhe).toBeDefined();
    const tkSem = await gerar('semcusto@loja.com');
    const sem = await get(tkSem, '/api/v1/financeiro/meta?mes=2026-03');
    expect(sem.statusCode).toBe(200);
    expect(sem.json().dhcDetalhe).toBeUndefined();
    expect((await get(tkSem, '/api/v1/financeiro/meta?mes=03-2026')).statusCode).toBe(400);
  });
});
