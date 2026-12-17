import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, LOJA, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';

/** API da Gabrielly, item 8: Financeiro em leitura, mais fundo. Nenhuma escrita. */
let pool: pg.Pool;
let app: FastifyInstance;
let token: string, tokenSemCusto: string;
const HTTPS = { 'x-forwarded-proto': 'https' };
const api = (tk: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { ...HTTPS, authorization: `Bearer ${tk}` }, ...(payload ? { payload } : {}) });
const g = (url: string) => api(token, 'GET', url);
const somar = (n: number) => { const d = new Date(Date.now() + n * 864e5); return d.toISOString().slice(0, 10); };

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS', podeVerCustos: true });
  await criarUsuario(pool, { email: 'semcusto@loja.com', perfil: 'MASTER_VENDAS' });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  const admin = await entrar(app, 'presidente@loja.com');
  const gerar = async (email: string) => (await app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie: admin }, payload: {
    usuarioId: (await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])).rows[0].id, nome: 'teste',
  } })).json().token as string;
  token = await gerar('gabrielly@loja.com');
  tokenSemCusto = await gerar('semcusto@loja.com');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('ACEITE: Financeiro em leitura, mais fundo', () => {
  it('vencimentos por período com origem e cliente, contas a pagar por categoria, cartões e DRE; sem escrita', async () => {
    const { rows: planos } = await pool.query('SELECT id, codigo FROM plano_contas WHERE loja_id = $1 ORDER BY id LIMIT 2', [LOJA]);
    const ins = (pl: number, valor: number, venc: string, descr: string, origem = 'MANUAL') => pool.query(
      `INSERT INTO lancamentos_financeiros (loja_id, tipo, origem, descricao, plano_conta_id, valor_bruto, valor_liquido, data_competencia, data_vencimento, status)
       VALUES ($1, 'DESPESA', $2, $3, $4, $5, $5, $6, $6, 'PREVISTO')`, [LOJA, origem, descr, pl, valor, venc]);
    await ins(planos[0].id, 100, somar(-3), 'Conta atrasada');
    await ins(planos[0].id, 50, somar(2), 'Conta da semana');
    await ins(planos[1].id, 30, somar(20), 'Conta do mês');

    const v = await g(`/api/v1/financeiro/vencimentos?de=${somar(0)}&ate=${somar(5)}&tipo=DESPESA`);
    expect(v.statusCode, v.body).toBe(200);
    expect(v.json().lancamentos).toHaveLength(1);
    expect(v.json().lancamentos[0]).toMatchObject({ descricao: 'Conta da semana', origem: 'MANUAL', valor: '50.00' });
    expect(v.json().periodo).toEqual({ de: somar(0), ate: somar(5) });
    expect((await g(`/api/v1/financeiro/vencimentos?dias=7&tipo=DESPESA`)).json().lancamentos.length).toBe(2); // atrasada + semana

    const c = await g('/api/v1/financeiro/a-pagar/categorias');
    expect(c.statusCode, c.body).toBe(200);
    expect(c.json().total).toBe('180.00');
    expect(c.json().categorias[0]).toMatchObject({ codigo: planos[0].codigo, total: '150.00', quantidade: 2, vencidos: 1, totalVencido: '100.00' });
    expect((await g(`/api/v1/financeiro/a-pagar/categorias?situacao=VENCIDO`)).json().total).toBe('100.00');

    await pool.query(`INSERT INTO contas_financeiras (loja_id, nome, tipo, dia_fechamento, dia_vencimento) VALUES ($1, 'Cartão Teste', 'CARTAO_CREDITO', 5, 12)`, [LOJA]);
    const k = await g('/api/v1/financeiro/cartoes');
    expect(k.statusCode, k.body).toBe(200);
    expect(k.json().cartoes[0]).toMatchObject({ nome: 'Cartão Teste', diaFechamento: 5, diaVencimento: 12, faturas: [] });

    const mes = somar(0).slice(0, 7);
    const dre = await g(`/api/v1/financeiro/dre?mes=${mes}`);
    expect(dre.statusCode, dre.body).toBe(200);
    expect(dre.json()).toMatchObject({ mes, regime: 'competencia', relatorio: { tipo: 'dre' } });
    expect((await g('/api/v1/financeiro/dre?mes=2026-13')).statusCode).toBe(400);
    // DRE mostra custo e lucro: sem "Pode ver custos", 403.
    const sem = await api(tokenSemCusto, 'GET', '/api/v1/financeiro/dre');
    expect(sem.statusCode).toBe(403);
    expect(sem.json().codigo).toBe('SEM_PERMISSAO');

    for (const rota of ['cartoes', 'dre', 'a-pagar/categorias']) {
      expect((await api(token, 'POST', `/api/v1/financeiro/${rota}`, {})).statusCode).toBe(404);
    }
    expect((await pool.query("SELECT count(*)::int AS n FROM auditoria_log WHERE tipo = 'FINANCEIRO' AND acao LIKE '%(API)'")).rows[0].n).toBe(0);
  });
});
