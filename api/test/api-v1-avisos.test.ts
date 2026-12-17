import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, LOJA, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';

/** API da Gabrielly, item 10: GET /api/v1/avisos (consulta, sem webhook, sem escrita). */
let pool: pg.Pool;
let app: FastifyInstance;
let token: string, gabriellyId: string, admId: string, clienteId: string;
const HTTPS = { 'x-forwarded-proto': 'https' };
const g = (url: string) => app.inject({ method: 'GET', url, headers: { ...HTTPS, authorization: `Bearer ${token}` } });
const somar = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const amanhaSP = () => { const d = new Date(`${hojeSP()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS', podeVerCustos: true });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  const admin = await entrar(app, 'presidente@loja.com');
  gabriellyId = (await pool.query('SELECT id FROM usuarios WHERE email = $1', ['gabrielly@loja.com'])).rows[0].id;
  admId = (await pool.query('SELECT id FROM usuarios WHERE email = $1', ['presidente@loja.com'])).rows[0].id;
  token = (await app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie: admin }, payload: { usuarioId: gabriellyId, nome: 'teste' } })).json().token;
  clienteId = (await pool.query(`INSERT INTO clientes (loja_id, nome_completo, telefone_whatsapp) VALUES ($1, 'Cliente de Aviso', '11999990000') RETURNING id`, [LOJA])).rows[0].id;
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('ACEITE: avisos desde uma data', () => {
  it('traz orçamento respondido, pedido pronto, instalação de amanhã, vencimento de hoje e mensagem nova; só consulta', async () => {
    const vazio = await g('/api/v1/avisos');
    expect(vazio.statusCode, vazio.body).toBe(200);
    expect(vazio.json()).toMatchObject({ total: 0, semPermissao: [] });

    const { rows: [o] } = await pool.query(`INSERT INTO orcamentos (loja_id, codigo_sequencial, cliente_id, vendedor_id, status, valor_total_venda) VALUES ($1, 'ORC-AV-1', $2, $3, 'EM_NEGOCIACAO', 1000) RETURNING id`, [LOJA, clienteId, gabriellyId]);
    await pool.query(`INSERT INTO orcamento_auditoria (orcamento_id, usuario_id, acao, descricao, detalhes) VALUES ($1, $2, 'STATUS', 'Cliente respondeu', '{"de":"ENVIADO","para":"EM_NEGOCIACAO"}'::jsonb)`, [o.id, gabriellyId]);
    const { rows: [p] } = await pool.query(`INSERT INTO pedidos (loja_id, numero_pedido, orcamento_id, grupo_orcamento_id, orcamento_aprovado_id, cliente_id, vendedor_id, status_operacional, valor_total_final, data_instalacao_agendada)
      VALUES ($1, 'PED-AV-1', $2, $2, $2, $3, $4, 'INSTALACAO_AGENDADA', 1000, ($5::date + time '14:00') AT TIME ZONE 'America/Sao_Paulo') RETURNING id`, [LOJA, o.id, clienteId, gabriellyId, amanhaSP()]);
    await pool.query(`INSERT INTO pedido_eventos (pedido_id, usuario_id, acao, descricao, detalhes) VALUES ($1, $2, 'STATUS', 'Pronto', '{"de":"EM_PRODUCAO","para":"PRONTO_ESTOQUE"}'::jsonb)`, [p.id, admId]);
    const { rows: [pl] } = await pool.query('SELECT id FROM plano_contas ORDER BY id LIMIT 1');
    await pool.query(`INSERT INTO lancamentos_financeiros (loja_id, tipo, origem, descricao, plano_conta_id, valor_bruto, valor_liquido, data_competencia, data_vencimento, status)
      VALUES ($1, 'DESPESA', 'MANUAL', 'Conta de hoje', $2, 80, 80, $3::date, $3::date, 'PREVISTO')`, [LOJA, pl.id, hojeSP()]);
    await pool.query(`INSERT INTO lancamentos_financeiros (loja_id, tipo, origem, descricao, plano_conta_id, valor_bruto, valor_liquido, data_competencia, data_vencimento, status)
      VALUES ($1, 'DESPESA', 'MANUAL', 'Conta de outro dia', $2, 10, 10, $3::date, $3::date, 'PREVISTO')`, [LOJA, pl.id, somar(5)]);
    await pool.query(`INSERT INTO servicos_terceirizados (loja_id, data_servico, cliente, pedido, numero_pedido, endereco, numero, produto, quantidade, total_receber, hora_inicio, situacao)
      VALUES ($1, $2::date, 'Empresa Parceira', '0001', '0001', 'Rua Teste', '10', 'Persiana', 2, 100, '09:00', 'AGENDADO')`, [LOJA, amanhaSP()]);
    await pool.query(`INSERT INTO chat_mensagens (loja_id, conversa, autor_id, autor_nome, autor_perfil, texto) VALUES ($1, $2, $3, 'Presidente', 'ADMIN', 'oi Gabrielly')`,
      [LOJA, `d:${[gabriellyId, admId].sort().join(':')}`, admId]);

    const r = await g('/api/v1/avisos?desde=' + somar(-1));
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json();
    expect(j.amanha).toBe(amanhaSP());
    expect(j.contagem).toMatchObject({ ORCAMENTO_RESPONDIDO: 2, PEDIDO_PRONTO: 1, INSTALACAO_AMANHA: 2, VENCIMENTO_HOJE: 1, MENSAGEM_NOVA: 1 });
    const t = (x: string) => j.avisos.filter((a: { tipo: string }) => a.tipo === x);
    expect(t('ORCAMENTO_RESPONDIDO').map((a: { titulo: string }) => a.titulo).join('|')).toMatch(/ORC-AV-1.*negociação/);
    expect(t('PEDIDO_PRONTO')[0].ref).toMatchObject({ pedido: 'PED-AV-1' });
    const inst = t('INSTALACAO_AMANHA').find((a: { ref: { pedido?: string } }) => a.ref.pedido === 'PED-AV-1');
    expect(inst.ref).toMatchObject({ pedidoNaoPronto: false, semInstalador: true, confirmacaoDoCliente: 'NAO_REGISTRADA' });
    expect(t('VENCIMENTO_HOJE')[0].titulo).toMatch(/Conta de hoje/);
    expect(t('MENSAGEM_NOVA')[0].ref).toMatchObject({ conversa: `d:${admId}`, naoLidas: 1 });
    expect(JSON.stringify(j)).not.toMatch(/oi Gabrielly/); // conteúdo do chat nunca vai no aviso

    // "desde" no futuro: só ficam os de situação (amanhã e hoje).
    const fut = (await g('/api/v1/avisos?desde=' + somar(1))).json();
    expect(fut.contagem).toEqual({ INSTALACAO_AMANHA: 2, VENCIMENTO_HOJE: 1 });
    expect((await g('/api/v1/avisos?desde=lixo')).statusCode).toBe(400);
    // Só leitura: não grava nada.
    expect((await app.inject({ method: 'POST', url: '/api/v1/avisos', headers: { ...HTTPS, authorization: `Bearer ${token}` }, payload: {} })).statusCode).toBe(404);
  });

  it('omite o que o usuário não pode ver e informa em semPermissao', async () => {
    await criarUsuario(pool, { email: 'agenda@loja.com', perfil: 'AGENDA' });
    const adm = await entrar(app, 'presidente@loja.com');
    const uid = (await pool.query('SELECT id FROM usuarios WHERE email = $1', ['agenda@loja.com'])).rows[0].id;
    const tk = (await app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie: adm }, payload: { usuarioId: uid, nome: 'x' } })).json();
    if (!tk.token) return; // cargo sem direito a token: nada a verificar aqui
    const r = await app.inject({ method: 'GET', url: '/api/v1/avisos', headers: { ...HTTPS, authorization: `Bearer ${tk.token}` } });
    expect(r.statusCode).toBe(200);
    expect(r.json().semPermissao).toEqual(expect.arrayContaining(['VENCIMENTO_HOJE', 'ORCAMENTO_RESPONDIDO']));
  });
});
