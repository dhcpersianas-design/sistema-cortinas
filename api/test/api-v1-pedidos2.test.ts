import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, LOJA, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';

/** API da Gabrielly, item 7: detalhe do pedido, agendar/reagendar instalação (sem financeiro) e marcar realizada (só a data). */
let pool: pg.Pool;
let app: FastifyInstance;
let token: string, tokenSemPerm: string, pedidoId: string, instaladorId: string, fabricaId: string, gabriellyId: string;
const HTTPS = { 'x-forwarded-proto': 'https' };
type M = 'GET' | 'POST';
const api = (tk: string, method: M, url: string, payload?: object) => app.inject({ method, url, headers: { ...HTTPS, authorization: `Bearer ${tk}` }, ...(payload ? { payload } : {}) });
const g = (m: M, url: string, p?: object) => api(token, m, url, p);
const amanha = () => new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const quando = (h = '14:00') => `${amanha()}T${h}:00-03:00`;
const log = async (acao: string) => (await pool.query('SELECT usuario_nome AS u, detalhes FROM auditoria_log WHERE acao LIKE $1 ORDER BY em DESC', [acao + '%'])).rows;
const financeiro = async () => (await pool.query('SELECT count(*)::int AS n, COALESCE(sum(valor_bruto), 0)::text AS soma FROM lancamentos_financeiros')).rows[0];

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  gabriellyId = await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS' });
  await criarUsuario(pool, { email: 'social@loja.com', perfil: 'SOCIAL' });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  const admin = await entrar(app, 'presidente@loja.com');
  const gerar = async (email: string) => (await app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie: admin }, payload: {
    usuarioId: (await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])).rows[0].id, nome: 'teste' } })).json().token as string;
  token = await gerar('gabrielly@loja.com');
  tokenSemPerm = await gerar('social@loja.com');
  const forn = async (nome: string, categoria: string) => (await app.inject({ method: 'POST', url: '/api/fornecedores', headers: { cookie: admin }, payload: { nomeFantasia: nome, categoria, whatsapp: '11 91234-5678', prazoEntregaDias: 5 } })).json().fornecedor.id as string;
  instaladorId = await forn('Zé Instalações', 'INSTALADOR');
  fabricaId = await forn('Fábrica Rolo', 'PERSIANA');
  const cli = (await pool.query(`INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp) VALUES ($1, 'Cliente do Pedido', '11988887777') RETURNING id`, [LOJA])).rows[0].id;
  const { rows: [o] } = await pool.query(`INSERT INTO orcamentos (loja_id, codigo_sequencial, cliente_id, vendedor_id, status, valor_total_venda) VALUES ($1, 'ORC-P2-1', $2, $3, 'APROVADO', 1000) RETURNING id, grupo_id`, [LOJA, cli, gabriellyId]);
  const { rows: [p] } = await pool.query(`INSERT INTO pedidos (loja_id, numero_pedido, orcamento_id, grupo_orcamento_id, orcamento_aprovado_id, cliente_id, vendedor_id, status_operacional, valor_total_final)
    VALUES ($1, 'PED-P2-1', $2, $3, $2, $4, $5, 'EM_PRODUCAO', 1000) RETURNING id`, [LOJA, o.id, o.grupo_id, cli, gabriellyId]);
  pedidoId = p.id;
  const { rows: [oc] } = await pool.query(`INSERT INTO ordens_compra (loja_id, numero, pedido_id, fornecedor_id, tipo, status, custo_previsto, previsao_entrega)
    VALUES ($1, 'OC-P2-1', $2, $3, 'COMPRA', 'ENVIADA', 321.55, (CURRENT_DATE - 2)) RETURNING id`, [LOJA, pedidoId, fabricaId]);
  await pool.query(`INSERT INTO ordem_compra_itens (ordem_id, sku, descricao, unidade, quantidade, ambiente, custo_unitario, custo_total, ordem) VALUES ($1, 'PER-001', 'Persiana rolô', 'M2', 2.5, 'Sala', 128.62, 321.55, 1)`, [oc.id]);
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('ACEITE: pedidos e operação', () => {
  it('detalhe do pedido traz ordens de compra, status da fábrica e previsão, sem custo', async () => {
    const r = await g('GET', `/api/v1/pedidos/${pedidoId}`);
    expect(r.statusCode, r.body).toBe(200);
    const p = r.json().pedido;
    expect(p.ordensDeCompra).toHaveLength(1);
    expect(p.ordensDeCompra[0]).toMatchObject({ numero: 'OC-P2-1', status: 'ENVIADA', fornecedor: 'Fábrica Rolo', atrasada: true });
    expect(p.ordensDeCompra[0].itens[0]).toMatchObject({ sku: 'PER-001', ambiente: 'Sala' });
    expect(p.statusFabrica).toMatchObject({ ordens: 1, emAberto: 1, atrasadas: 1 });
    expect(r.body).not.toMatch(/321\.55|custo|whatsapp/i);
    expect(p).toHaveProperty('instalacaoAgendada');
    expect(p).toHaveProperty('saldoAReceber');
  });

  it('agendar: pedido não pronto pede confirmação expressa; sem compras liberadas é recusado; não mexe no financeiro', async () => {
    const lista = await g('GET', '/api/v1/instaladores');
    expect(lista.json().instaladores).toEqual([{ id: instaladorId, nome: 'Zé Instalações' }]);
    expect(lista.body).not.toMatch(/91234/);
    const corpo = { data: quando(), instaladorId, duracaoHoras: 2, observacoes: 'Portaria 24h' };
    const sem = await g('POST', `/api/v1/pedidos/${pedidoId}/instalacao/agendar`, corpo);
    expect(sem.statusCode).toBe(409);
    expect(sem.json()).toMatchObject({ codigo: 'PEDIDO_NAO_PRONTO' });
    const f0 = await financeiro();
    const ok = await g('POST', `/api/v1/pedidos/${pedidoId}/instalacao/agendar`, { ...corpo, confirmarPedidoNaoPronto: true });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ reagendado: false, preAgendado: true, pedido: { status: 'EM_PRODUCAO', instalador: { nome: 'Zé Instalações' } } });
    expect(ok.json().pedido.instalacaoAgendada).toBeTruthy();
    expect(await financeiro()).toEqual(f0); // trava: nenhuma escrita financeira
    const l = (await log('Instalação agendada ou reagendada (API)'))[0];
    expect(l.u).toMatch(/\(API\)$/);
    expect(l.detalhes.antes.instalacaoAgendada).toBeNull();
    expect(l.detalhes.depois).toMatchObject({ instalador: 'Zé Instalações', status: 'EM_PRODUCAO' });
    expect((await g('POST', `/api/v1/pedidos/${pedidoId}/instalacao/agendar`, { ...corpo, data: 'amanhã' })).statusCode).toBe(400);
    expect((await g('POST', `/api/v1/pedidos/${pedidoId}/instalacao/agendar`, { ...corpo, instaladorId: fabricaId, confirmarPedidoNaoPronto: true })).statusCode).toBe(400); // não é instalador
  });

  it('pedido pronto reagenda sem pedir confirmação e vira Instalação agendada', async () => {
    await pool.query("UPDATE pedidos SET status_operacional = 'PRONTO_ESTOQUE' WHERE id = $1", [pedidoId]);
    const r = await g('POST', `/api/v1/pedidos/${pedidoId}/instalacao/agendar`, { data: quando('16:00'), instaladorId });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ reagendado: true, preAgendado: false, pedido: { status: 'INSTALACAO_AGENDADA' } });
    expect((await log('Instalação agendada ou reagendada (API)'))[0].detalhes.depois.instalacaoAgendada).toBe(`${amanha()}T16:00`);
  });

  it('marcar realizada grava só a data: pedido segue aberto, sem pagamento, sem pós-venda', async () => {
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const f0 = await financeiro();
    const fut = await g('POST', `/api/v1/pedidos/${pedidoId}/instalacao/realizada`, { data: amanha() > hoje ? amanha() : hoje.replace(/\d\d$/, '31') });
    expect(fut.statusCode).toBe(400);
    const ok = await g('POST', `/api/v1/pedidos/${pedidoId}/instalacao/realizada`, { data: hoje, observacoes: 'Tudo certo, cliente em casa' });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().pedido).toMatchObject({ status: 'INSTALACAO_AGENDADA', obsInstalacao: 'Tudo certo, cliente em casa' });
    expect(ok.json().pedido.instalacaoRealizada).toBeTruthy();
    expect(await financeiro()).toEqual(f0);
    expect((await pool.query('SELECT count(*)::int AS n FROM pedido_aceites')).rows[0].n).toBe(0);
    expect((await pool.query("SELECT 1 FROM pedido_eventos WHERE pedido_id = $1 AND acao = 'INSTALACAO_REALIZADA'", [pedidoId])).rowCount).toBe(1);
    const l = (await log('Instalação marcada como realizada'))[0];
    expect(l.detalhes.antes.instalacaoRealizada).toBeNull();
    expect(l.detalhes.depois.instalacaoRealizada).toBe(hoje);
    expect((await g('POST', `/api/v1/pedidos/${pedidoId}/instalacao/realizada`, {})).statusCode).toBe(409); // já marcada
  });

  it('sem permissão de instalação: 403', async () => {
    expect((await api(tokenSemPerm, 'POST', `/api/v1/pedidos/${pedidoId}/instalacao/agendar`, { data: quando(), instaladorId })).statusCode).toBe(403);
    expect((await api(tokenSemPerm, 'GET', '/api/v1/instaladores')).statusCode).toBe(403);
  });
});
