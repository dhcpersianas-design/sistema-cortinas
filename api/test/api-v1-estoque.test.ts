import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { bancoLimpo, criarUsuario, entrar, LOJA, URL_TESTE } from './ajuda.js';
import { criarApp } from '../src/app.js';

/** API da Gabrielly: estoque de insumos, SÓ leitura (0.0.135). */
let pool: pg.Pool;
let app: FastifyInstance;
let tokenComCusto: string, tokenSemCusto: string, tokenSemPermissao: string;
const HTTPS = { 'x-forwarded-proto': 'https' };
const api = (tk: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { ...HTTPS, authorization: `Bearer ${tk}` }, ...(payload ? { payload } : {}) });

beforeAll(async () => {
  pool = await bancoLimpo();
  await criarUsuario(pool, { email: 'presidente@loja.com', perfil: 'ADMIN' });
  await criarUsuario(pool, { email: 'gabrielly@loja.com', perfil: 'MASTER_VENDAS', podeVerCustos: true });
  await criarUsuario(pool, { email: 'semcusto@loja.com', perfil: 'MASTER_VENDAS' });
  await criarUsuario(pool, { email: 'atendente@loja.com', perfil: 'ATENDENTE' });
  app = await criarApp({ databaseUrl: URL_TESTE, porta: 0, sessaoDias: 30, cookieSeguro: false, limiteLoginPorMinuto: 1000 }, { log: false });
  const admin = await entrar(app, 'presidente@loja.com');
  const gerar = async (email: string) => (await app.inject({ method: 'POST', url: '/api/api-tokens', headers: { cookie: admin }, payload: {
    usuarioId: (await pool.query('SELECT id FROM usuarios WHERE email = $1', [email])).rows[0].id, nome: 'teste',
  } })).json().token as string;
  tokenComCusto = await gerar('gabrielly@loja.com');
  tokenSemCusto = await gerar('semcusto@loja.com');
  tokenSemPermissao = await gerar('atendente@loja.com');
  const ins = async (sku: string, fator: number, local: string, minimo: number, saldo: number, baixa: string) => pool.query(
    `INSERT INTO estoque_itens (produto_id, loja_id, embalagem, fator_embalagem, local, minimo, baixa_em, saldo, custo_medio)
     SELECT id, loja_id, 'pacote', $2, $3, $4, $6, $5, 0.35 FROM produtos WHERE sku = $1 AND loja_id = $7`, [sku, fator, local, minimo, saldo, baixa, LOJA]);
  await ins('DES-001', 1000, 'COSTUREIRA', 200, 850, 'COSTURA');
  await ins('DES-003', 150, 'COSTUREIRA', 20, 12, 'COSTURA'); // abaixo do mínimo
  await ins('FIX-001', 100, 'CASA', 10, -4, 'MANUAL'); // negativo
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('ACEITE: API de estoque (leitura)', () => {
  it('GET /api/v1/estoque lista saldo, local, mínimo e situação; custo médio só com "Pode ver custos"', async () => {
    const r = await api(tokenComCusto, 'GET', '/api/v1/estoque');
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json();
    expect(j).toMatchObject({ total: 3, abaixoDoMinimo: 2 });
    const des = j.itens.find((i: { sku: string }) => i.sku === 'DES-001');
    expect(des).toMatchObject({ saldo: '850.0000', minimo: '200.0000', local: 'COSTUREIRA', localNome: 'Costureira', situacao: 'OK', embalagem: 'pacote', baixaEm: 'COSTURA', custoMedio: '0.350000' });
    expect(j.itens.find((i: { sku: string }) => i.sku === 'DES-003').situacao).toBe('BAIXO');
    expect(j.itens.find((i: { sku: string }) => i.sku === 'FIX-001').situacao).toBe('NEGATIVO');
    const sem = (await api(tokenSemCusto, 'GET', '/api/v1/estoque')).json();
    expect(sem.itens[0]).not.toHaveProperty('custoMedio');
  });
  it('GET /api/v1/estoque/alertas traz só o que precisa repor', async () => {
    const j = (await api(tokenComCusto, 'GET', '/api/v1/estoque/alertas')).json();
    expect(j.total).toBe(2);
    expect(j.alertas.map((a: { sku: string }) => a.sku).sort()).toEqual(['DES-003', 'FIX-001']);
  });
  it('sem permissão de compras: 403; escrita de estoque não existe na API', async () => {
    expect((await api(tokenSemPermissao, 'GET', '/api/v1/estoque')).statusCode).toBe(403);
    for (const [m, u] of [['POST', '/api/v1/estoque'], ['PUT', '/api/v1/estoque/x'], ['DELETE', '/api/v1/estoque/x'], ['POST', '/api/v1/estoque/entradas'], ['POST', '/api/v1/estoque/ajustes']] as const) {
      expect([404, 405], `${m} ${u}`).toContain((await api(tokenComCusto, m, u, {})).statusCode);
    }
    expect((await app.inject({ method: 'GET', url: '/api/v1/estoque' })).statusCode).toBeGreaterThanOrEqual(400);
  });
});
